-- =============================================================================
-- Tests for 20261128001400_newest_edit_wins.sql.
--
-- Runs in one transaction and rolls back, so it leaves no data behind. It works
-- in the Supabase SQL editor (paste and run) and locally via run_local.sh.
-- Any failed check stops the script with "FAILED: <what>".
-- =============================================================================
begin;

create function pg_temp.expect(label text, got anyelement, want anyelement)
returns void language plpgsql as $$
begin
  if got is distinct from want then
    raise exception 'FAILED: % — got %, expected %', label, got, want;
  end if;
  raise notice 'ok  %', label;
end;
$$;

insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values
  ('77777777-0000-0000-0000-000000000001', 'edited@example.com', '{"username": "edited_u"}', '{"providers": ["email"]}');

set local role authenticated;
set local request.jwt.claims = '{"sub": "77777777-0000-0000-0000-000000000001", "role": "authenticated"}';

-- 1. edited_at travels with every synced table.
select public.push_changes(jsonb_build_object(
  'courses', jsonb_build_array(jsonb_build_object(
    'id', '77777777-0000-0000-0000-0000000000c1', 'name', 'Biology', 'grading_mode', 'weighted',
    'edited_at', '2026-11-29T10:00:00.123Z')),
  'grading_periods', jsonb_build_array(jsonb_build_object(
    'id', '77777777-0000-0000-0000-0000000000a1', 'course_id', '77777777-0000-0000-0000-0000000000c1',
    'name', 'Q1', 'kind', 'quarter', 'edited_at', '2026-11-29T10:00:01Z')),
  'categories', jsonb_build_array(jsonb_build_object(
    'id', '77777777-0000-0000-0000-0000000000b1', 'period_id', '77777777-0000-0000-0000-0000000000a1',
    'name', 'Tests', 'weight', 50, 'edited_at', '2026-11-29T10:00:02Z')),
  'assignments', jsonb_build_array(jsonb_build_object(
    'id', '77777777-0000-0000-0000-0000000000d1', 'category_id', '77777777-0000-0000-0000-0000000000b1',
    'title', 'Quiz 1', 'max_score', 10, 'actual_score', 9, 'edited_at', '2026-11-29T10:00:03Z')),
  'upcoming_items', jsonb_build_array(jsonb_build_object(
    'id', '77777777-0000-0000-0000-0000000000e1', 'title', 'Lab report', 'due_at', '2026-12-01T12:00:00Z',
    'edited_at', '2026-11-29T10:00:04Z')),
  'deleted', '[]'::jsonb));

select pg_temp.expect('push stores the phone''s edit time',
  (select edited_at from public.courses where id = '77777777-0000-0000-0000-0000000000c1'),
  '2026-11-29T10:00:00.123Z'::timestamptz);

create temp table p (pulled jsonb) on commit drop;
grant all on p to authenticated;
insert into p select public.pull_changes(0);
select pg_temp.expect('pull returns it for classes',
  ((select pulled from p) -> 'courses' -> 0 ->> 'edited_at')::timestamptz, '2026-11-29T10:00:00.123Z'::timestamptz);
select pg_temp.expect('for grading periods',
  ((select pulled from p) -> 'grading_periods' -> 0 ->> 'edited_at')::timestamptz, '2026-11-29T10:00:01Z'::timestamptz);
select pg_temp.expect('for categories',
  ((select pulled from p) -> 'categories' -> 0 ->> 'edited_at')::timestamptz, '2026-11-29T10:00:02Z'::timestamptz);
select pg_temp.expect('for assignments',
  ((select pulled from p) -> 'assignments' -> 0 ->> 'edited_at')::timestamptz, '2026-11-29T10:00:03Z'::timestamptz);
select pg_temp.expect('for calendar items',
  ((select pulled from p) -> 'upcoming_items' -> 0 ->> 'edited_at')::timestamptz, '2026-11-29T10:00:04Z'::timestamptz);

-- 2. A later edit replaces the time; resending a row unchanged keeps it.
select public.push_changes(jsonb_build_object('assignments', jsonb_build_array(jsonb_build_object(
  'id', '77777777-0000-0000-0000-0000000000d1', 'category_id', '77777777-0000-0000-0000-0000000000b1',
  'title', 'Quiz 1', 'max_score', 10, 'actual_score', 10, 'edited_at', '2026-11-29T11:00:00Z')),
  'deleted', '[]'::jsonb), (public.pull_changes(0) ->> 'revision')::bigint);
select pg_temp.expect('an update stores the new time',
  (select edited_at from public.assignments where id = '77777777-0000-0000-0000-0000000000d1'),
  '2026-11-29T11:00:00Z'::timestamptz);

-- Resending the same row unchanged (a phone marking it unsent again) keeps the time.
select public.push_changes(jsonb_build_object('assignments', jsonb_build_array(jsonb_build_object(
  'id', '77777777-0000-0000-0000-0000000000d1', 'category_id', '77777777-0000-0000-0000-0000000000b1',
  'title', 'Quiz 1', 'max_score', 10, 'actual_score', 10, 'edited_at', '2026-11-29T11:00:00Z')),
  'deleted', '[]'::jsonb));
select pg_temp.expect('an unchanged resend keeps the phone''s time',
  (select edited_at from public.assignments where id = '77777777-0000-0000-0000-0000000000d1'),
  '2026-11-29T11:00:00Z'::timestamptz);

-- 3. Changes with no phone time get the server's time (stamp_edited_at).
select public.push_changes(jsonb_build_object('assignments', jsonb_build_array(jsonb_build_object(
  'id', '77777777-0000-0000-0000-0000000000d1', 'category_id', '77777777-0000-0000-0000-0000000000b1',
  'title', 'Quiz 1', 'max_score', 10, 'actual_score', 8)), 'deleted', '[]'::jsonb));
select pg_temp.expect('an older app sends no time: the server''s time is stored',
  (select edited_at from public.assignments where id = '77777777-0000-0000-0000-0000000000d1'), now());
select pg_temp.expect('and its edit is saved',
  (select actual_score from public.assignments where id = '77777777-0000-0000-0000-0000000000d1'), 8::numeric);

select public.push_changes(jsonb_build_object('courses', jsonb_build_array(jsonb_build_object(
  'id', '77777777-0000-0000-0000-0000000000c2', 'name', 'Chemistry', 'grading_mode', 'points')),
  'deleted', '[]'::jsonb));
select pg_temp.expect('a new row with no time gets the server''s time',
  (select edited_at from public.courses where id = '77777777-0000-0000-0000-0000000000c2'), now());

select public.push_changes(jsonb_build_object('assignments', jsonb_build_array(jsonb_build_object(
  'id', '77777777-0000-0000-0000-0000000000d1', 'category_id', '77777777-0000-0000-0000-0000000000b1',
  'title', 'Quiz 1', 'max_score', 10, 'actual_score', 9, 'edited_at', '2020-01-01T00:00:00Z')),
  'deleted', '[]'::jsonb));
update public.assignments set forecast_score = 7 where id = '77777777-0000-0000-0000-0000000000d1';
select pg_temp.expect('an edit made in the cloud (not by a push) gets the server''s time',
  (select edited_at from public.assignments where id = '77777777-0000-0000-0000-0000000000d1'), now());
reset role;

select pg_temp.expect('students cannot call the trigger function',
  has_function_privilege('authenticated', 'public.stamp_edited_at()', 'execute'), false);

-- 4. applied_migrations(): the only function signed-out callers may run.
create schema if not exists supabase_migrations;
create table if not exists supabase_migrations.schema_migrations (version text primary key, name text);
insert into supabase_migrations.schema_migrations (version, name)
select '20261128001400', 'newest_edit_wins'
 where not exists (select 1 from supabase_migrations.schema_migrations where version = '20261128001400');

select pg_temp.expect('signed-out callers may list the applied migrations',
  has_function_privilege('anon', 'public.applied_migrations()', 'execute'), true);
select pg_temp.expect('it runs as its owner with an empty search_path',
  (select prosecdef and proconfig = array['search_path=""'] from pg_proc
    where oid = 'public.applied_migrations()'::regprocedure), true);
create temp table m on commit drop as select count(*)::int as n from supabase_migrations.schema_migrations;
grant select on m to anon;
set local role anon;
select pg_temp.expect('as anon it returns every version in the history',
  (select count(*)::int from public.applied_migrations()), (select n from m));
select pg_temp.expect('including this migration',
  (select count(*)::int from public.applied_migrations() v where v = '20261128001400'), 1);
reset role;

rollback;
