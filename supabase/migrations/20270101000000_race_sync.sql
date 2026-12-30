-- Writes from the race data sync. Providers map onto internal IDs through race_provider_ids and driver_provider_ids.

-- Lowercase, unaccented name without punctuation or a suffix, for matching drivers across providers.
create function private.driver_key(p_name text) returns text
language sql immutable set search_path = '' as $$
  select case k when 'darrell wallace' then 'bubba wallace' else k end from (
    select btrim(regexp_replace(regexp_replace(regexp_replace(
      translate(lower(coalesce(p_name, '')), 'áàâäãåéèêëíìîïóòôöõúùûüñç', 'aaaaaaeeeeiiiiooooouuuunc'),
      '[.''’]', '', 'g'), '[^a-z0-9]+', ' ', 'g'), '\s+(jr|sr|ii|iii|iv)\s*$', '')) as k
  ) x;
$$;

create function private.driver_short_name(p_name text) returns text
language sql immutable set search_path = '' as $$
  select (regexp_split_to_array(regexp_replace(btrim(p_name), '\s+(jr\.?|sr\.?|ii|iii|iv)$', '', 'i'), '\s+'))[
    array_length(regexp_split_to_array(regexp_replace(btrim(p_name), '\s+(jr\.?|sr\.?|ii|iii|iv)$', '', 'i'), '\s+'), 1)];
$$;

-- Finds or creates the internal driver for one provider driver.
create function private.sync_driver(p_provider text, p_driver jsonb) returns uuid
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
  where d.id = v_id and (d.car_number, d.team) is distinct from (coalesce(v_car, d.car_number), coalesce(v_team, d.team));
  return v_id;
end;
$$;

-- Upserts one season's schedule.
-- p_races: [{"external_id", "name", "track", "kind", "race_date", "starts_at", "status", "metadata"}, ...]
create function public.sync_schedule(p_provider text, p_year integer, p_races jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_season uuid;
  v_item jsonb;
  v_ext text;
  v_kind text;
  v_date date;
  v_start timestamptz;
  v_status text;
  v_race public.races;
  v_seen uuid[] := '{}'::uuid[];
  v_created integer := 0;
  v_updated integer := 0;
  v_points integer;
begin
  if p_races is null or jsonb_typeof(p_races) <> 'array' or jsonb_array_length(p_races) = 0 then
    raise exception 'The schedule is empty' using errcode = '22023';
  end if;

  insert into public.seasons (year, name) values (p_year, p_year::text) on conflict (year) do nothing;
  select s.id into v_season from public.seasons s where s.year = p_year for no key update;

  -- Leave imported history alone.
  if exists (select 1 from public.race_results rr join public.races r on r.id = rr.race_id
             where r.season_id = v_season and rr.source = 'import')
     and not exists (select 1 from public.race_provider_ids m join public.races r on r.id = m.race_id where r.season_id = v_season) then
    return jsonb_build_object('season_id', v_season, 'skipped', true, 'created', 0, 'updated', 0);
  end if;

  for v_item in
    select e from jsonb_array_elements(p_races) e order by (e ->> 'race_date')::date, (e ->> 'starts_at')::timestamptz nulls last
  loop
    v_ext := nullif(btrim(v_item ->> 'external_id'), '');
    v_kind := coalesce(v_item ->> 'kind', 'points');
    v_date := (v_item ->> 'race_date')::date;
    v_start := (v_item ->> 'starts_at')::timestamptz;
    v_status := coalesce(v_item ->> 'status', 'scheduled');
    if v_ext is null or v_date is null then
      raise exception 'A race needs an external_id and race_date' using errcode = '22023';
    end if;

    select r.* into v_race from public.race_provider_ids m join public.races r on r.id = m.race_id
    where m.provider = p_provider and m.external_id = v_ext;

    if not found then
      -- Reuse a race another provider or an admin created for the same weekend,
      -- or one whose provider ID changed with a reschedule.
      select r.* into v_race from public.races r
      where r.season_id = v_season and r.kind = v_kind and abs(r.race_date - v_date) <= 3
        and r.id <> all(v_seen)
        and not exists (
          select 1 from public.race_provider_ids m
          where m.provider = p_provider and m.race_id = r.id
            and m.external_id in (select e ->> 'external_id' from jsonb_array_elements(p_races) e))
      order by abs(r.race_date - v_date), r.sequence limit 1;
      if found then
        delete from public.race_provider_ids m where m.provider = p_provider and m.race_id = v_race.id;
      end if;

      if v_race.id is null then
        insert into public.races (season_id, name, track, sequence, kind, race_date, starts_at, status)
        values (v_season, private.clean_name(left(v_item ->> 'name', 120), 120), nullif(v_item ->> 'track', ''),
          coalesce((select max(r.sequence) from public.races r where r.season_id = v_season), 0) + 1,
          v_kind, v_date, v_start, v_status)
        returning * into v_race;
        v_created := v_created + 1;
      end if;
      insert into public.race_provider_ids (provider, external_id, race_id, metadata)
      values (p_provider, v_ext, v_race.id, coalesce(v_item -> 'metadata', '{}'::jsonb));
    else
      update public.race_provider_ids m set metadata = m.metadata || coalesce(v_item -> 'metadata', '{}'::jsonb)
      where m.provider = p_provider and m.external_id = v_ext;
    end if;

    v_seen := v_seen || v_race.id;
    continue when v_race.schedule_locked or v_race.season_id <> v_season;

    -- Keep a known start time when this provider has none for the same day.
    if v_start is null and v_race.race_date = v_date then
      v_start := v_race.starts_at;
    end if;
    if v_race.results_finalized_at is not null then
      v_status := 'completed';
    elsif v_status = 'completed' then
      v_status := 'in_progress';
    elsif v_status = 'scheduled' and v_start is not null and v_race.starts_at is not null
          and v_start > v_race.starts_at + interval '6 hours' then
      v_status := 'postponed';
    elsif v_status = 'scheduled' and v_race.status = 'postponed' and v_start is not distinct from v_race.starts_at then
      v_status := 'postponed';
    end if;

    update public.races r set
      name = case when exists (select 1 from public.race_provider_ids m where m.race_id = r.id and m.provider <> p_provider)
        then r.name else private.clean_name(left(v_item ->> 'name', 120), 120) end,
      track = coalesce(nullif(v_item ->> 'track', ''), r.track),
      kind = v_kind, race_date = v_date, starts_at = v_start, status = v_status
    where r.id = v_race.id
      and (r.name, r.track, r.kind, r.race_date, r.starts_at, r.status) is distinct from (
        case when exists (select 1 from public.race_provider_ids m where m.race_id = r.id and m.provider <> p_provider)
          then r.name else private.clean_name(left(v_item ->> 'name', 120), 120) end,
        coalesce(nullif(v_item ->> 'track', ''), r.track), v_kind, v_date, v_start, v_status);
    if found then
      v_updated := v_updated + 1;
    end if;
  end loop;

  -- Renumber the season by date unless an admin has arranged it by hand.
  if not exists (select 1 from public.races r where r.season_id = v_season and r.schedule_locked) then
    update public.races r set sequence = o.n
    from (select x.id, row_number() over (order by x.race_date, x.starts_at nulls last, x.sequence)::integer as n
          from public.races x where x.season_id = v_season) o
    where r.id = o.id and r.sequence <> o.n;
  end if;

  select count(*) into v_points from public.races r where r.season_id = v_season and r.kind = 'points' and r.status <> 'cancelled';
  update public.races r set round_number = o.n,
    is_playoff = o.n is not null and o.n > case when v_points >= 20 then v_points - 10 else 26 end
  from (
    select x.id, case when x.kind = 'points' and x.status <> 'cancelled'
      then (count(*) filter (where x.kind = 'points' and x.status <> 'cancelled') over (order by x.sequence))::integer end as n
    from public.races x where x.season_id = v_season
  ) o
  where r.id = o.id and not r.schedule_locked
    and (r.round_number, r.is_playoff) is distinct from (o.n, o.n is not null and o.n > case when v_points >= 20 then v_points - 10 else 26 end);

  perform public.sync_league_races(v_season);
  return jsonb_build_object('season_id', v_season, 'skipped', false, 'created', v_created, 'updated', v_updated);
end;
$$;

-- Refreshes the default roster and each upcoming race's entries.
-- p_drivers: [{"external_id", "full_name", "car_number", "team"}, ...]
create function public.sync_roster(p_provider text, p_year integer, p_drivers jsonb) returns jsonb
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

  update public.drivers d set is_active = true where d.id = any(v_roster) and not d.is_active;
  -- Only retire drivers the provider manages, and only from a full roster.
  if array_length(v_roster, 1) >= 30 then
    update public.drivers d set is_active = false
    where d.is_active and d.id <> all(v_roster)
      and exists (select 1 from public.driver_provider_ids m where m.driver_id = d.id);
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

-- Races whose results should be fetched.
-- 'pending': started and not final. 'recheck': finalized in the last three days, to catch corrections.
create function public.races_awaiting_results(p_mode text default 'pending')
returns table (race_id uuid, name text, kind text, race_date date, starts_at timestamptz, year integer, provider_ids jsonb)
language sql stable security definer set search_path = '' as $$
  select r.id, r.name, r.kind, r.race_date, r.starts_at, s.year,
    coalesce((select jsonb_object_agg(m.provider, jsonb_build_object('external_id', m.external_id, 'metadata', m.metadata))
              from public.race_provider_ids m where m.race_id = r.id), '{}'::jsonb)
  from public.races r join public.seasons s on s.id = r.season_id
  where not r.results_locked and r.status <> 'cancelled'
    and exists (select 1 from public.race_provider_ids m where m.race_id = r.id)
    and case p_mode
      when 'recheck' then r.results_finalized_at > private.game_now() - interval '3 days'
      else r.results_finalized_at is null
        and coalesce(r.starts_at, (r.race_date + time '12:00') at time zone 'America/New_York')
            between private.game_now() - interval '4 days' and private.game_now()
        and (r.kind = 'points' or exists (
          select 1 from public.league_races lr join public.league_seasons ls on ls.id = lr.league_season_id
          where lr.race_id = r.id and lr.is_enabled and ls.status = 'active'))
    end
  order by r.race_date, r.sequence;
$$;

-- Records a provider's final results and scores every league.
-- p_results: [{"external_id", "full_name", "car_number", "team", "finish_position", "did_race", "status"}, ...]
create function public.sync_results(p_race_id uuid, p_provider text, p_external_id text, p_results jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_race public.races;
  v_item jsonb;
  v_rows jsonb := '[]'::jsonb;
  v_driver uuid;
  v_seen uuid[] := '{}'::uuid[];
  v_out jsonb;
begin
  select * into v_race from public.races r where r.id = p_race_id;
  if not found then
    raise exception 'Race not found' using errcode = 'P0002';
  end if;
  if v_race.results_locked then
    return jsonb_build_object('race_id', p_race_id, 'skipped', true, 'scored', 0, 'errors', '[]'::jsonb);
  end if;
  if p_results is null or jsonb_typeof(p_results) <> 'array' or jsonb_array_length(p_results) = 0 then
    raise exception 'Provide at least one result' using errcode = '22023';
  end if;

  if p_external_id is not null then
    insert into public.race_provider_ids (provider, external_id, race_id) values (p_provider, p_external_id, p_race_id)
    on conflict do nothing;
  end if;

  for v_item in select e from jsonb_array_elements(p_results) e loop
    v_driver := private.sync_driver(p_provider, v_item);
    continue when v_driver = any(v_seen);
    v_seen := v_seen || v_driver;
    v_rows := v_rows || jsonb_build_object(
      'driver_id', v_driver,
      'finish_position', (v_item ->> 'finish_position')::integer,
      'did_race', coalesce((v_item ->> 'did_race')::boolean, true),
      'status', v_item ->> 'status',
      'car_number', v_item ->> 'car_number');
  end loop;

  v_out := public.record_race_results(p_race_id, v_rows, 'provider');
  -- Remember which provider supplied the results so later checks use the same one.
  update public.race_provider_ids m set metadata = m.metadata || jsonb_build_object('results', m.provider = p_provider)
  where m.race_id = p_race_id;
  return v_out;
end;
$$;

-- Applies a start time or status seen while checking for results.
create function public.sync_race_status(p_race_id uuid, p_starts_at timestamptz, p_status text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_race public.races;
  v_status text := p_status;
begin
  select * into v_race from public.races r where r.id = p_race_id for no key update;
  if not found or v_race.schedule_locked or v_race.results_finalized_at is not null then
    return;
  end if;
  if v_status = 'completed' then
    v_status := 'in_progress';
  elsif v_status = 'scheduled' and p_starts_at > v_race.starts_at + interval '6 hours' then
    v_status := 'postponed';
  elsif v_status = 'scheduled' and v_race.status = 'postponed' then
    v_status := 'postponed';
  end if;
  update public.races r set
    starts_at = coalesce(p_starts_at, r.starts_at),
    race_date = coalesce((p_starts_at at time zone 'America/New_York')::date, r.race_date),
    status = coalesce(v_status, r.status)
  where r.id = p_race_id
    and (r.starts_at, r.status) is distinct from (coalesce(p_starts_at, r.starts_at), coalesce(v_status, r.status));
end;
$$;
