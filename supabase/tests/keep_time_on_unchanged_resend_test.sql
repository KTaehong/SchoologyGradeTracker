-- =============================================================================
-- Tests for 20261129001600_keep_time_on_unchanged_resend.sql.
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
  ('88888888-0000-0000-0000-000000000001', 'resend@example.com', '{"username": "resend_u"}', '{"providers": ["email"]}');

set local role authenticated;
set local request.jwt.claims = '{"sub": "88888888-0000-0000-0000-000000000001", "role": "authenticated"}';

select public.push_changes(jsonb_build_object(
  'courses', jsonb_build_array(jsonb_build_object(
    'id', '88888888-0000-0000-0000-0000000000c1', 'name', 'Biology', 'grading_mode', 'points',
    'edited_at', '2026-11-29T10:00:00Z')),
  'deleted', '[]'::jsonb));

-- 1. A resend with no time and no change keeps the stored time.
select public.push_changes(jsonb_build_object(
  'courses', jsonb_build_array(jsonb_build_object(
    'id', '88888888-0000-0000-0000-0000000000c1', 'name', 'Biology', 'grading_mode', 'points')),
  'deleted', '[]'::jsonb));
select pg_temp.expect('an unchanged resend with no time keeps the time',
  (select edited_at from public.courses where id = '88888888-0000-0000-0000-0000000000c1'),
  '2026-11-29T10:00:00Z'::timestamptz);

-- A row with no time at all (saved before migration 14) stays without one.
reset role;
alter table public.courses disable trigger courses_stamp_edited_at;
update public.courses set edited_at = null where id = '88888888-0000-0000-0000-0000000000c1';
alter table public.courses enable trigger courses_stamp_edited_at;
set local role authenticated;
select public.push_changes(jsonb_build_object(
  'courses', jsonb_build_array(jsonb_build_object(
    'id', '88888888-0000-0000-0000-0000000000c1', 'name', 'Biology', 'grading_mode', 'points')),
  'deleted', '[]'::jsonb));
select pg_temp.expect('an old row resent unchanged does not look like a new edit',
  (select edited_at from public.courses where id = '88888888-0000-0000-0000-0000000000c1'), null::timestamptz);

-- 2. A real change with no time still gets the server's time.
select public.push_changes(jsonb_build_object(
  'courses', jsonb_build_array(jsonb_build_object(
    'id', '88888888-0000-0000-0000-0000000000c1', 'name', 'Biology H', 'grading_mode', 'points')),
  'deleted', '[]'::jsonb));
select pg_temp.expect('a change with no time gets the server''s time',
  (select edited_at from public.courses where id = '88888888-0000-0000-0000-0000000000c1'), now());

-- 3. A new row with no time gets the server's time; a phone time is kept.
select public.push_changes(jsonb_build_object(
  'courses', jsonb_build_array(
    jsonb_build_object('id', '88888888-0000-0000-0000-0000000000c2', 'name', 'Chemistry', 'grading_mode', 'points'),
    jsonb_build_object('id', '88888888-0000-0000-0000-0000000000c3', 'name', 'Physics', 'grading_mode', 'points',
                       'edited_at', '2026-11-29T09:00:00Z')),
  'deleted', '[]'::jsonb));
select pg_temp.expect('a new row with no time gets the server''s time',
  (select edited_at from public.courses where id = '88888888-0000-0000-0000-0000000000c2'), now());
select pg_temp.expect('a new row keeps the phone''s time',
  (select edited_at from public.courses where id = '88888888-0000-0000-0000-0000000000c3'),
  '2026-11-29T09:00:00Z'::timestamptz);

-- 4. An edit made in the cloud with the old time unchanged still gets the server's time.
update public.courses set teacher = 'Ms. Lee' where id = '88888888-0000-0000-0000-0000000000c3';
select pg_temp.expect('an edit made in the cloud gets the server''s time',
  (select edited_at from public.courses where id = '88888888-0000-0000-0000-0000000000c3'), now());
reset role;

select pg_temp.expect('students cannot call the trigger function',
  has_function_privilege('authenticated', 'public.stamp_edited_at()', 'execute'), false);

rollback;
