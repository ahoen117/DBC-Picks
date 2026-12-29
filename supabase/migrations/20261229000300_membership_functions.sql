-- Checked functions for accounts, leagues, membership, and invites.

create function private.require_user() returns uuid
language plpgsql stable set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    raise exception 'Sign in required' using errcode = '42501';
  end if;
  return v_uid;
end;
$$;

create function private.require_site_admin() returns uuid
language plpgsql stable set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
begin
  if not private.is_site_admin() then
    raise exception 'Site admin access required' using errcode = '42501';
  end if;
  return v_uid;
end;
$$;

-- Returns the caller's active membership in a league.
create function private.require_member(p_league_id uuid) returns public.members
language plpgsql stable set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  v_member public.members;
begin
  select * into v_member from public.members m
  where m.league_id = p_league_id and m.user_id = v_uid and m.status = 'active';
  if not found then
    raise exception 'League not found' using errcode = '42501';
  end if;
  return v_member;
end;
$$;

-- Locks the league row so membership changes in one league run one at a time.
create function private.require_commissioner(p_league_id uuid) returns public.members
language plpgsql set search_path = '' as $$
declare
  v_member public.members := private.require_member(p_league_id);
begin
  if v_member.role <> 'commissioner' then
    raise exception 'Commissioner access required' using errcode = '42501';
  end if;
  perform 1 from public.leagues l where l.id = p_league_id for update;
  v_member := private.require_member(p_league_id);
  if v_member.role <> 'commissioner' then
    raise exception 'Commissioner access required' using errcode = '42501';
  end if;
  return v_member;
end;
$$;

create function private.log_action(
  p_league_id uuid, p_action text, p_target_type text default null,
  p_target_id uuid default null, p_details jsonb default '{}'::jsonb
) returns void
language sql set search_path = '' as $$
  insert into public.audit_log (league_id, actor_user_id, action, target_type, target_id, details)
  values (p_league_id, auth.uid(), p_action, p_target_type, p_target_id, coalesce(p_details, '{}'::jsonb));
$$;

create function private.hash_token(p_token text) returns text
language sql immutable set search_path = '' as $$
  select encode(sha256(convert_to(p_token, 'UTF8')), 'hex');
$$;

create function private.clean_name(p_name text, p_max integer) returns text
language plpgsql immutable set search_path = '' as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
begin
  if v_name = '' or char_length(v_name) > p_max then
    raise exception 'Name must be 1 to % characters', p_max using errcode = '22023';
  end if;
  return v_name;
end;
$$;

create function private.ensure_other_commissioner(p_league_id uuid, p_member_id uuid) returns void
language plpgsql stable set search_path = '' as $$
begin
  if not exists (
    select 1 from public.members m
    where m.league_id = p_league_id and m.id <> p_member_id
      and m.role = 'commissioner' and m.status = 'active' and m.user_id is not null
  ) then
    raise exception 'A league needs at least one commissioner' using errcode = '22023';
  end if;
end;
$$;

-- Adds a member to every league season that has not finished.
create function private.enroll_member(p_member_id uuid, p_league_id uuid) returns void
language sql set search_path = '' as $$
  insert into public.league_season_members (league_season_id, league_id, member_id)
  select ls.id, ls.league_id, p_member_id
  from public.league_seasons ls
  where ls.league_id = p_league_id and ls.status <> 'completed'
  on conflict (league_season_id, member_id) do nothing;
$$;

-- ---------------------------------------------------------------------------
-- Accounts and site admin
-- ---------------------------------------------------------------------------

create function public.update_profile(p_display_name text default null, p_email_preferences jsonb default null)
returns public.profiles
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  v_profile public.profiles;
begin
  if p_email_preferences is not null and (
    jsonb_typeof(p_email_preferences) <> 'object'
    or exists (select 1 from jsonb_each(p_email_preferences) e where jsonb_typeof(e.value) <> 'boolean')
  ) then
    raise exception 'Email preferences must map names to true or false' using errcode = '22023';
  end if;

  update public.profiles p set
    display_name = case when p_display_name is null then p.display_name else private.clean_name(p_display_name, 60) end,
    email_preferences = coalesce(p_email_preferences, p.email_preferences)
  where p.id = v_uid
  returning * into v_profile;
  return v_profile;
end;
$$;

create function public.admin_list_users()
returns table (id uuid, email text, display_name text, is_site_admin boolean, can_create_leagues boolean, created_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_site_admin();
  return query
    select p.id, u.email::text, p.display_name, p.is_site_admin, p.can_create_leagues, p.created_at
    from public.profiles p join auth.users u on u.id = p.id
    order by p.created_at desc;
end;
$$;

create function public.admin_set_can_create_leagues(p_user_id uuid, p_allowed boolean)
returns public.profiles
language plpgsql security definer set search_path = '' as $$
declare
  v_profile public.profiles;
begin
  perform private.require_site_admin();
  update public.profiles p set can_create_leagues = coalesce(p_allowed, false)
  where p.id = p_user_id
  returning * into v_profile;
  if not found then
    raise exception 'User not found' using errcode = 'P0002';
  end if;
  return v_profile;
end;
$$;

-- Overview for the site admin. League game data stays private to members.
create function public.admin_list_leagues()
returns table (id uuid, name text, created_by uuid, created_at timestamptz, member_count bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_site_admin();
  return query
    select l.id, l.name, l.created_by, l.created_at,
      (select count(*) from public.members m where m.league_id = l.id and m.status = 'active')
    from public.leagues l
    order by l.created_at desc;
end;
$$;

-- ---------------------------------------------------------------------------
-- Leagues and seasons
-- ---------------------------------------------------------------------------

-- Creates a league season with default segments and races.
create function private.create_league_season(p_league_id uuid, p_season_id uuid) returns public.league_seasons
language plpgsql set search_path = '' as $$
declare
  v_ls public.league_seasons;
  v_regular uuid;
  v_playoffs uuid;
  v_playoff_start public.races;
begin
  if not exists (select 1 from public.seasons s where s.id = p_season_id) then
    raise exception 'Season not found' using errcode = 'P0002';
  end if;
  if exists (select 1 from public.league_seasons ls where ls.league_id = p_league_id and ls.season_id = p_season_id) then
    raise exception 'This league already has that season' using errcode = '23505';
  end if;

  insert into public.league_seasons (league_id, season_id) values (p_league_id, p_season_id)
  returning * into v_ls;

  insert into public.segments (league_id, league_season_id, name, position)
  values (p_league_id, v_ls.id, 'Regular season', 1)
  returning id into v_regular;

  select * into v_playoff_start from public.races r
  where r.season_id = p_season_id and r.is_playoff
  order by r.sequence limit 1;

  if found then
    insert into public.segments (league_id, league_season_id, name, position, start_race_id)
    values (p_league_id, v_ls.id, 'Playoffs', 2, v_playoff_start.id)
    returning id into v_playoffs;
  end if;

  insert into public.league_races (league_id, league_season_id, season_id, race_id, segment_id, is_enabled)
  select p_league_id, v_ls.id, p_season_id, r.id,
    case when v_playoffs is not null and r.sequence >= v_playoff_start.sequence then v_playoffs else v_regular end,
    r.kind = 'points'
  from public.races r
  where r.season_id = p_season_id;

  insert into public.league_season_members (league_season_id, league_id, member_id)
  select v_ls.id, p_league_id, m.id
  from public.members m
  where m.league_id = p_league_id and m.status = 'active';

  return v_ls;
end;
$$;

create function public.create_league(p_name text, p_season_id uuid default null, p_display_name text default null)
returns public.leagues
language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  v_profile public.profiles;
  v_league public.leagues;
begin
  select * into v_profile from public.profiles p where p.id = v_uid;
  if not found or not (v_profile.can_create_leagues or v_profile.is_site_admin) then
    raise exception 'You need approval to create a league' using errcode = '42501';
  end if;

  insert into public.leagues (name, created_by) values (private.clean_name(p_name, 80), v_uid)
  returning * into v_league;

  insert into public.members (league_id, user_id, display_name, role)
  values (v_league.id, v_uid, private.clean_name(coalesce(p_display_name, v_profile.display_name), 60), 'commissioner');

  if p_season_id is not null then
    perform private.create_league_season(v_league.id, p_season_id);
  end if;

  perform private.log_action(v_league.id, 'league.created', 'league', v_league.id, jsonb_build_object('name', v_league.name));
  return v_league;
end;
$$;

create function public.create_league_season(p_league_id uuid, p_season_id uuid)
returns public.league_seasons
language plpgsql security definer set search_path = '' as $$
declare
  v_ls public.league_seasons;
begin
  perform private.require_commissioner(p_league_id);
  v_ls := private.create_league_season(p_league_id, p_season_id);
  perform private.log_action(p_league_id, 'league_season.created', 'league_season', v_ls.id,
    jsonb_build_object('season_id', p_season_id));
  return v_ls;
end;
$$;

create function public.rename_league(p_league_id uuid, p_name text)
returns public.leagues
language plpgsql security definer set search_path = '' as $$
declare
  v_old text;
  v_league public.leagues;
begin
  perform private.require_commissioner(p_league_id);
  select l.name into v_old from public.leagues l where l.id = p_league_id;
  update public.leagues l set name = private.clean_name(p_name, 80) where l.id = p_league_id
  returning * into v_league;
  perform private.log_action(p_league_id, 'league.renamed', 'league', p_league_id,
    jsonb_build_object('from', v_old, 'to', v_league.name));
  return v_league;
end;
$$;

-- ---------------------------------------------------------------------------
-- Members
-- ---------------------------------------------------------------------------

-- Adds a player who has no account yet. They can claim the spot with an invite.
create function public.add_placeholder_member(p_league_id uuid, p_display_name text)
returns public.members
language plpgsql security definer set search_path = '' as $$
declare
  v_member public.members;
begin
  perform private.require_commissioner(p_league_id);
  insert into public.members (league_id, display_name)
  values (p_league_id, private.clean_name(p_display_name, 60))
  returning * into v_member;
  perform private.enroll_member(v_member.id, p_league_id);
  perform private.log_action(p_league_id, 'member.added', 'member', v_member.id,
    jsonb_build_object('display_name', v_member.display_name));
  return v_member;
end;
$$;

create function public.rename_member(p_member_id uuid, p_display_name text)
returns public.members
language plpgsql security definer set search_path = '' as $$
declare
  v_target public.members;
  v_caller public.members;
  v_old text;
begin
  select * into v_target from public.members m where m.id = p_member_id;
  v_caller := private.require_member(v_target.league_id);
  if v_caller.id <> v_target.id and v_caller.role <> 'commissioner' then
    raise exception 'Commissioner access required' using errcode = '42501';
  end if;
  v_old := v_target.display_name;
  update public.members m set display_name = private.clean_name(p_display_name, 60) where m.id = p_member_id
  returning * into v_target;
  perform private.log_action(v_target.league_id, 'member.renamed', 'member', v_target.id,
    jsonb_build_object('from', v_old, 'to', v_target.display_name));
  return v_target;
end;
$$;

create function public.set_member_role(p_member_id uuid, p_role text)
returns public.members
language plpgsql security definer set search_path = '' as $$
declare
  v_target public.members;
  v_old text;
begin
  if p_role is null or p_role not in ('commissioner', 'member') then
    raise exception 'Unknown role' using errcode = '22023';
  end if;
  select * into v_target from public.members m where m.id = p_member_id;
  perform private.require_commissioner(v_target.league_id);
  select * into v_target from public.members m where m.id = p_member_id for update;
  if v_target.status <> 'active' or v_target.user_id is null then
    raise exception 'Only active members with an account can change roles' using errcode = '22023';
  end if;
  v_old := v_target.role;
  if v_old = 'commissioner' and p_role = 'member' then
    perform private.ensure_other_commissioner(v_target.league_id, v_target.id);
  end if;
  update public.members m set role = p_role where m.id = p_member_id returning * into v_target;
  perform private.log_action(v_target.league_id, 'member.role_changed', 'member', v_target.id,
    jsonb_build_object('from', v_old, 'to', p_role));
  return v_target;
end;
$$;

-- A commissioner removes a member, or a member leaves.
create function public.remove_member(p_member_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_target public.members;
  v_caller public.members;
begin
  select * into v_target from public.members m where m.id = p_member_id;
  v_caller := private.require_member(v_target.league_id);
  perform 1 from public.leagues l where l.id = v_target.league_id for update;
  v_caller := private.require_member(v_target.league_id);
  select * into v_target from public.members m where m.id = p_member_id for update;

  if v_caller.id <> v_target.id and v_caller.role <> 'commissioner' then
    raise exception 'Commissioner access required' using errcode = '42501';
  end if;
  if v_target.status = 'removed' then
    return;
  end if;
  if v_target.role = 'commissioner' then
    perform private.ensure_other_commissioner(v_target.league_id, v_target.id);
  end if;

  update public.members m set status = 'removed', role = 'member', removed_at = now() where m.id = p_member_id;
  update public.invites i set revoked_at = now()
  where i.claim_member_id = p_member_id and i.revoked_at is null;

  perform private.log_action(v_target.league_id,
    case when v_caller.id = v_target.id then 'member.left' else 'member.removed' end,
    'member', v_target.id, jsonb_build_object('display_name', v_target.display_name));
end;
$$;

-- ---------------------------------------------------------------------------
-- Invites
-- ---------------------------------------------------------------------------

-- The raw token is returned once and only its hash is stored.
create function public.create_invite(
  p_league_id uuid,
  p_role text default 'member',
  p_max_uses integer default 1,
  p_expires_in_hours integer default 168,
  p_email text default null,
  p_claim_member_id uuid default null
) returns table (invite_id uuid, token text, expires_at timestamptz)
language plpgsql security definer set search_path = '' as $$
declare
  v_token text := encode(extensions.gen_random_bytes(24), 'hex');
  v_email text := nullif(lower(btrim(coalesce(p_email, ''))), '');
  v_invite public.invites;
begin
  perform private.require_commissioner(p_league_id);

  if p_role is null or p_role not in ('commissioner', 'member') then
    raise exception 'Unknown role' using errcode = '22023';
  end if;
  if p_max_uses is null or p_max_uses not between 1 and 100 then
    raise exception 'Uses must be between 1 and 100' using errcode = '22023';
  end if;
  if p_role = 'commissioner' and p_max_uses <> 1 then
    raise exception 'A commissioner invite can be used once' using errcode = '22023';
  end if;
  if p_expires_in_hours is null or p_expires_in_hours not between 1 and 720 then
    raise exception 'Expiry must be between 1 and 720 hours' using errcode = '22023';
  end if;
  if p_claim_member_id is not null then
    if p_max_uses <> 1 then
      raise exception 'An invite for a specific player can be used once' using errcode = '22023';
    end if;
    if not exists (
      select 1 from public.members m
      where m.id = p_claim_member_id and m.league_id = p_league_id and m.user_id is null and m.status = 'active'
    ) then
      raise exception 'That player cannot be claimed' using errcode = '22023';
    end if;
  end if;

  insert into public.invites (league_id, token_hash, role, claim_member_id, email, max_uses, expires_at, created_by)
  values (p_league_id, private.hash_token(v_token), p_role, p_claim_member_id, v_email, p_max_uses,
    now() + make_interval(hours => p_expires_in_hours), auth.uid())
  returning * into v_invite;

  perform private.log_action(p_league_id, 'invite.created', 'invite', v_invite.id,
    jsonb_build_object('role', p_role, 'max_uses', p_max_uses, 'claim_member_id', p_claim_member_id));

  return query select v_invite.id, v_token, v_invite.expires_at;
end;
$$;

create function public.revoke_invite(p_invite_id uuid)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_league_id uuid;
begin
  select i.league_id into v_league_id from public.invites i where i.id = p_invite_id;
  perform private.require_commissioner(v_league_id);
  update public.invites i set revoked_at = coalesce(i.revoked_at, now()) where i.id = p_invite_id;
  perform private.log_action(v_league_id, 'invite.revoked', 'invite', p_invite_id);
end;
$$;

create function private.find_valid_invite(p_token text) returns public.invites
language plpgsql stable set search_path = '' as $$
declare
  v_invite public.invites;
begin
  select * into v_invite from public.invites i where i.token_hash = private.hash_token(coalesce(p_token, ''));
  if not found or v_invite.revoked_at is not null or v_invite.expires_at <= now()
     or v_invite.use_count >= v_invite.max_uses then
    raise exception 'This invite is invalid or has expired' using errcode = 'P0002';
  end if;
  return v_invite;
end;
$$;

-- Lets a signed-in invitee see which league they are joining.
create function public.get_invite(p_token text)
returns table (league_id uuid, league_name text, role text, claim_display_name text, already_member boolean)
language plpgsql stable security definer set search_path = '' as $$
declare
  v_uid uuid := private.require_user();
  v_invite public.invites := private.find_valid_invite(p_token);
begin
  return query
    select l.id, l.name, v_invite.role,
      (select m.display_name from public.members m where m.id = v_invite.claim_member_id),
      exists (select 1 from public.members m where m.league_id = l.id and m.user_id = v_uid and m.status = 'active')
    from public.leagues l where l.id = v_invite.league_id;
end;
$$;

create function public.accept_invite(p_token text, p_display_name text default null)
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

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

do $$
declare
  f regprocedure;
begin
  for f in
    select p.oid::regprocedure from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in (
        'update_profile', 'admin_list_users', 'admin_set_can_create_leagues', 'admin_list_leagues',
        'create_league', 'create_league_season', 'rename_league',
        'add_placeholder_member', 'rename_member', 'set_member_role', 'remove_member',
        'create_invite', 'revoke_invite', 'get_invite', 'accept_invite'
      )
  loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated, service_role', f);
  end loop;
end;
$$;
