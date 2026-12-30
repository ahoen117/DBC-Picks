-- Keep site admin roster edits through sync, and enroll claimed players in the current season.

-- True once a site admin has edited the driver, so sync leaves the driver's details and roster status alone.
alter table public.drivers add column roster_locked boolean not null default false;

create or replace function public.admin_upsert_driver(
  p_full_name text,
  p_driver_id uuid default null,
  p_short_name text default null,
  p_car_number text default null,
  p_team text default null,
  p_is_active boolean default true
) returns public.drivers
language plpgsql security definer set search_path = '' as $$
declare
  v_driver public.drivers;
begin
  perform private.require_site_admin();
  if p_driver_id is null then
    insert into public.drivers (full_name, short_name, car_number, team, is_active, roster_locked)
    values (private.clean_name(p_full_name, 80), p_short_name, p_car_number, p_team, p_is_active, true)
    returning * into v_driver;
  else
    update public.drivers d set full_name = private.clean_name(p_full_name, 80), short_name = p_short_name,
      car_number = p_car_number, team = p_team, is_active = p_is_active, roster_locked = true
    where d.id = p_driver_id returning * into v_driver;
    if not found then
      raise exception 'Driver not found' using errcode = 'P0002';
    end if;
  end if;
  return v_driver;
end;
$$;

create or replace function private.sync_driver(p_provider text, p_driver jsonb) returns uuid
language plpgsql set search_path = '' as $$
declare
  v_ext text := nullif(btrim(p_driver ->> 'external_id'), '');
  v_name text := btrim(coalesce(p_driver ->> 'full_name', ''));
  v_car text := nullif(btrim(p_driver ->> 'car_number'), '');
  v_team text := nullif(btrim(p_driver ->> 'team'), '');
  v_id uuid;
begin
  if v_ext is null or v_name = '' then
    raise exception 'A driver needs an external_id and full_name' using errcode = '22023';
  end if;

  select m.driver_id into v_id from public.driver_provider_ids m where m.provider = p_provider and m.external_id = v_ext;
  if v_id is null then
    select d.id into v_id from public.drivers d
    where private.driver_key(d.full_name) = private.driver_key(v_name)
      and not exists (select 1 from public.driver_provider_ids m where m.provider = p_provider and m.driver_id = d.id)
    order by d.is_active desc, d.created_at limit 1;

    if v_id is null then
      insert into public.drivers (full_name, short_name, car_number, team, is_active)
      values (v_name, private.driver_short_name(v_name), v_car, v_team, false)
      returning id into v_id;
    end if;
    insert into public.driver_provider_ids (provider, external_id, driver_id) values (p_provider, v_ext, v_id);
  end if;

  update public.drivers d set car_number = coalesce(v_car, d.car_number), team = coalesce(v_team, d.team)
  where d.id = v_id and not d.roster_locked and (d.car_number, d.team) is distinct from (coalesce(v_car, d.car_number), coalesce(v_team, d.team));
  return v_id;
end;
$$;

create or replace function public.sync_roster(p_provider text, p_year integer, p_drivers jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_season uuid;
  v_item jsonb;
  v_lineup uuid[] := '{}'::uuid[];
  v_roster uuid[];
  v_races integer := 0;
  v_race uuid;
  v_now timestamptz := private.game_now();
begin
  select s.id into v_season from public.seasons s where s.year = p_year for no key update;
  if v_season is null then
    raise exception 'Season not found' using errcode = 'P0002';
  end if;

  if private.is_imported_season(v_season) then
    return jsonb_build_object('season_id', v_season, 'drivers', 0, 'races', 0);
  end if;

  for v_item in select e from jsonb_array_elements(coalesce(p_drivers, '[]'::jsonb)) e loop
    v_lineup := v_lineup || private.sync_driver(p_provider, v_item);
  end loop;

  -- Lineups plus anyone who raced in one of the last three points races.
  select coalesce(array_agg(distinct x.id), '{}') into v_roster from (
    select unnest(v_lineup) as id
    union
    select rr.driver_id from public.race_results rr
    where rr.did_race and rr.race_id in (
      select r.id from public.races r
      where r.season_id = v_season and r.kind = 'points' and r.results_finalized_at is not null
      order by r.sequence desc limit 3
    )
  ) x;

  if coalesce(array_length(v_roster, 1), 0) = 0 then
    return jsonb_build_object('season_id', v_season, 'drivers', 0, 'races', 0);
  end if;

  -- Drivers a site admin edited follow the admin's choice.
  select coalesce(array_agg(d.id), '{}'::uuid[]) into v_roster from public.drivers d
  where case when d.roster_locked then d.is_active else d.id = any(v_roster) end;

  update public.drivers d set is_active = true where d.id = any(v_roster) and not d.is_active;
  -- Only retire drivers the provider manages, and only from a full roster.
  if array_length(v_roster, 1) >= 30 then
    update public.drivers d set is_active = false
    where d.is_active and not d.roster_locked and d.id <> all(v_roster)
      and exists (select 1 from public.driver_provider_ids m where m.driver_id = d.id and m.provider not like 'legacy-%');
  end if;

  for v_race in
    select r.id from public.races r
    where r.season_id = v_season and r.results_finalized_at is null and r.status in ('scheduled', 'postponed')
      and coalesce(r.starts_at, r.race_date::timestamptz + interval '1 day') > v_now
  loop
    delete from public.race_entries e
    where e.race_id = v_race and e.source = 'provider' and e.driver_id <> all(v_roster);
    insert into public.race_entries as e (race_id, driver_id, car_number, source)
    select v_race, d.id, d.car_number, 'provider' from public.drivers d where d.id = any(v_roster)
    on conflict (race_id, driver_id) do update set car_number = excluded.car_number
    where e.source = 'provider' and e.car_number is distinct from excluded.car_number;
    v_races := v_races + 1;
  end loop;

  return jsonb_build_object('season_id', v_season, 'drivers', array_length(v_roster, 1), 'races', v_races);
end;
$$;

create or replace function public.accept_invite(p_token text, p_display_name text default null)
returns public.members
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  v_invite public.invites;
  v_member public.members;
  v_email text;
  v_name text;
begin
  select * into v_invite from public.invites i where i.token_hash = private.hash_token(coalesce(p_token, ''));
  if not found then
    raise exception 'This invite is invalid or has expired' using errcode = 'P0002';
  end if;

  perform 1 from public.leagues l where l.id = v_invite.league_id for update;

  select * into v_member from public.members m where m.league_id = v_invite.league_id and m.user_id = v_uid;
  if found and v_member.status = 'active' then
    return v_member;
  end if;

  v_invite := private.find_valid_invite(p_token);

  if v_invite.email is not null then
    select lower(u.email) into v_email from auth.users u where u.id = v_uid;
    if v_email is distinct from v_invite.email then
      raise exception 'This invite is for a different email address' using errcode = '42501';
    end if;
  end if;

  if v_invite.claim_member_id is not null then
    if v_member.id is not null then
      raise exception 'You already have a spot in this league' using errcode = '22023';
    end if;
    update public.members m set user_id = v_uid, role = v_invite.role
    where m.id = v_invite.claim_member_id and m.user_id is null and m.status = 'active'
    returning * into v_member;
    if not found then
      raise exception 'This player has already been claimed' using errcode = '22023';
    end if;
    update public.invites i set revoked_at = now()
    where i.claim_member_id = v_member.id and i.id <> v_invite.id and i.revoked_at is null;
    -- A player imported from a past season joins the seasons still to be played.
    if not exists (
      select 1 from public.league_season_members lsm join public.league_seasons ls on ls.id = lsm.league_season_id
      where lsm.member_id = v_member.id and ls.status <> 'completed'
    ) then
      perform private.enroll_member(v_member.id, v_member.league_id);
    end if;
  else
    v_name := private.clean_name(
      coalesce(p_display_name, v_member.display_name, (select p.display_name from public.profiles p where p.id = v_uid)),
      60);
    if v_member.id is not null then
      update public.members m set status = 'active', removed_at = null, role = v_invite.role, display_name = v_name
      where m.id = v_member.id
      returning * into v_member;
    else
      insert into public.members (league_id, user_id, display_name, role)
      values (v_invite.league_id, v_uid, v_name, v_invite.role)
      returning * into v_member;
    end if;
    perform private.enroll_member(v_member.id, v_member.league_id);
  end if;

  update public.invites i set use_count = i.use_count + 1 where i.id = v_invite.id;
  perform private.log_action(v_member.league_id, 'invite.accepted', 'member', v_member.id,
    jsonb_build_object('invite_id', v_invite.id, 'role', v_member.role));
  return v_member;
end;
$$;
