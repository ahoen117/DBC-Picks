-- Row-level security and read access.

create function private.is_site_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select p.is_site_admin from public.profiles p where p.id = (select auth.uid())), false);
$$;

-- Leagues the caller actively belongs to.
create function private.my_league_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select m.league_id from public.members m
  where m.user_id = (select auth.uid()) and m.status = 'active';
$$;

create function private.my_commissioner_league_ids() returns setof uuid
language sql stable security definer set search_path = '' as $$
  select m.league_id from public.members m
  where m.user_id = (select auth.uid()) and m.status = 'active' and m.role = 'commissioner';
$$;

grant execute on function private.is_site_admin(), private.my_league_ids(), private.my_commissioner_league_ids()
  to authenticated, service_role;

do $$
declare
  t text;
begin
  foreach t in array array[
    'profiles', 'seasons', 'races', 'drivers', 'race_entries', 'race_results',
    'race_provider_ids', 'driver_provider_ids',
    'leagues', 'members', 'invites', 'league_seasons', 'league_season_members', 'segments',
    'league_races', 'draft_turns', 'picks', 'scores', 'point_adjustments', 'audit_log',
    'job_runs', 'notifications'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
  end loop;

  foreach t in array array['seasons', 'races', 'drivers', 'race_entries', 'race_results'] loop
    execute format('grant select on table public.%I to authenticated', t);
    execute format('create policy "signed-in users read" on public.%I for select to authenticated using (true)', t);
  end loop;

  foreach t in array array[
    'members', 'league_seasons', 'league_season_members', 'segments',
    'league_races', 'draft_turns', 'picks', 'scores', 'point_adjustments', 'audit_log'
  ] loop
    execute format('grant select on table public.%I to authenticated', t);
    execute format(
      'create policy "league members read" on public.%I for select to authenticated using (league_id in (select private.my_league_ids()))',
      t
    );
  end loop;
end;
$$;

grant usage, select on all sequences in schema public to service_role;

grant select on public.profiles to authenticated;
create policy "own profile or site admin" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select private.is_site_admin()));

grant select on public.leagues to authenticated;
create policy "league members read" on public.leagues for select to authenticated
  using (id in (select private.my_league_ids()));

-- Commissioners see invites without the token hash.
grant select (id, league_id, role, claim_member_id, email, max_uses, use_count, expires_at, revoked_at, created_by, created_at)
  on public.invites to authenticated;
create policy "commissioners read" on public.invites for select to authenticated
  using (league_id in (select private.my_commissioner_league_ids()));

grant select on public.job_runs to authenticated;
create policy "site admins read" on public.job_runs for select to authenticated
  using ((select private.is_site_admin()));

-- Season standings: stored scores plus adjustments.
create view public.standings with (security_invoker = true) as
with totals as (
  select league_season_id, member_id, points, 0 as adjustment from public.scores
  union all
  select league_season_id, member_id, 0, points from public.point_adjustments
),
players as (
  select league_season_id, member_id, league_id from public.league_season_members
  union
  select league_season_id, member_id, league_id from public.scores
  union
  select league_season_id, member_id, league_id from public.point_adjustments
)
select
  p.league_id,
  p.league_season_id,
  p.member_id,
  m.display_name,
  coalesce(sum(t.points), 0)::integer as score_points,
  coalesce(sum(t.adjustment), 0)::integer as adjustment_points,
  coalesce(sum(t.points + t.adjustment), 0)::integer as total_points,
  rank() over (partition by p.league_season_id order by coalesce(sum(t.points + t.adjustment), 0) desc)::integer as rank
from players p
join public.members m on m.id = p.member_id
left join totals t on t.league_season_id = p.league_season_id and t.member_id = p.member_id
group by p.league_id, p.league_season_id, p.member_id, m.display_name;

revoke all on public.standings from anon, authenticated;
grant select on public.standings to authenticated, service_role;
