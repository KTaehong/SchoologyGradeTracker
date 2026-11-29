-- =============================================================================
-- Tests for 20261128001300_tombstone_unmatched_deletes.sql.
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
  ('88888888-0000-0000-0000-000000000001', 'unmatched@example.com', '{"username": "unmatched_u"}', '{"providers": ["email"]}'),
  ('98888888-0000-0000-0000-000000000002', 'other@example.com',     '{"username": "other_o"}',     '{"providers": ["email"]}');

set local role authenticated;
set local request.jwt.claims = '{"sub": "88888888-0000-0000-0000-000000000001", "role": "authenticated"}';

create temp table r (base bigint) on commit drop;
grant all on r to authenticated;
insert into r select (public.pull_changes(0) ->> 'revision')::bigint;

-- The phone created a class; that push is late. The phone then deleted the class:
-- the delete reaches the cloud first and matches nothing there.
select public.push_changes(jsonb_build_object('deleted', jsonb_build_array(jsonb_build_object(
  'table_name', 'courses', 'row_id', '99999999-0000-0000-0000-0000000000c1'))),
  (public.pull_changes(0) ->> 'revision')::bigint);
select pg_temp.expect('a delete that matched nothing leaves a tombstone',
  (select count(*)::int from public.sync_tombstones where row_id = '99999999-0000-0000-0000-0000000000c1'), 1);
select pg_temp.expect('other phones pull it as a delete',
  public.pull_changes((select base from r)) -> 'deleted',
  '[{"row_id": "99999999-0000-0000-0000-0000000000c1", "table_name": "courses"}]'::jsonb);

select pg_temp.expect('the late create is refused',
  public.push_changes('{"courses": [{"id": "99999999-0000-0000-0000-0000000000c1", "name": "Ghost", "grading_mode": "points"}]}'::jsonb,
                      (select base from r)) -> 'conflicts',
  '[{"row_id": "99999999-0000-0000-0000-0000000000c1", "table_name": "courses"}]'::jsonb);
select pg_temp.expect('so the class stays deleted',
  (select count(*)::int from public.courses where id = '99999999-0000-0000-0000-0000000000c1'), 0);

-- A normal delete still leaves exactly one tombstone (from the trigger).
select public.push_changes('{"courses": [{"id": "99999999-0000-0000-0000-0000000000c2", "name": "Real", "grading_mode": "points"}]}'::jsonb,
                           (public.pull_changes(0) ->> 'revision')::bigint);
select public.push_changes(jsonb_build_object('deleted', jsonb_build_array(jsonb_build_object(
  'table_name', 'courses', 'row_id', '99999999-0000-0000-0000-0000000000c2'))),
  (public.pull_changes(0) ->> 'revision')::bigint);
select pg_temp.expect('a real delete still has one tombstone',
  (select count(*)::int from public.sync_tombstones where row_id = '99999999-0000-0000-0000-0000000000c2'), 1);

-- Sending the same delete twice does not add a second one.
select public.push_changes(jsonb_build_object('deleted', jsonb_build_array(jsonb_build_object(
  'table_name', 'courses', 'row_id', '99999999-0000-0000-0000-0000000000c1'))));
select pg_temp.expect('no second tombstone for the same id',
  (select count(*)::int from public.sync_tombstones where row_id = '99999999-0000-0000-0000-0000000000c1'), 1);

-- Unknown table names are ignored.
select public.record_unmatched_deletes('[{"table_name": "profiles", "row_id": "99999999-0000-0000-0000-0000000000c3"}]'::jsonb);
select pg_temp.expect('only synced tables get tombstones',
  (select count(*)::int from public.sync_tombstones where row_id = '99999999-0000-0000-0000-0000000000c3'), 0);
reset role;

-- Another student's row: deleting its id from this account writes nothing for that student.
insert into public.courses (id, student_id, name) values
  ('99999999-0000-0000-0000-0000000000c4', '98888888-0000-0000-0000-000000000002', 'Not yours');
set local role authenticated;
set local request.jwt.claims = '{"sub": "88888888-0000-0000-0000-000000000001", "role": "authenticated"}';
select public.push_changes(jsonb_build_object('deleted', jsonb_build_array(jsonb_build_object(
  'table_name', 'courses', 'row_id', '99999999-0000-0000-0000-0000000000c4'))));
reset role;
select pg_temp.expect('the other student''s class is untouched',
  (select count(*)::int from public.courses where id = '99999999-0000-0000-0000-0000000000c4'), 1);
select pg_temp.expect('and gets no tombstone',
  (select count(*)::int from public.sync_tombstones
    where row_id = '99999999-0000-0000-0000-0000000000c4' and student_id = '98888888-0000-0000-0000-000000000002'), 0);
-- Since migration 15 the caller gets a tombstone of its own either way, so the
-- answer no longer shows whether someone else uses that id (N-F5).
select pg_temp.expect('the caller''s own tombstone does not depend on other students'' rows',
  (select count(*)::int from public.sync_tombstones
    where row_id = '99999999-0000-0000-0000-0000000000c4' and student_id = '88888888-0000-0000-0000-000000000001'), 1);

select pg_temp.expect('signed-out callers cannot write tombstones',
  has_function_privilege('anon', 'public.record_unmatched_deletes(jsonb)', 'execute'), false);

rollback;
