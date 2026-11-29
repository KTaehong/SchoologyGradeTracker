-- =============================================================================
-- Tests for 20261128001500_close_last_review_points.sql.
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

-- 1. R2: generated usernames use 22 hex digits of the id. These two ids share
--    their first 10 hex digits, which used to give both the same name, so the
--    second sign-up failed.
insert into auth.users (id, email, raw_user_meta_data, raw_app_meta_data) values
  ('5a5a5a5a-1111-2222-3333-444455556666', 'oauth1@example.com', '{"full_name": "Oa Uth"}', '{"providers": ["google"]}'),
  ('5a5a5a5a-11ff-2222-3333-777788889999', 'oauth2@example.com', '{"username": "Bad Name!"}', '{"providers": ["email"]}');
select pg_temp.expect('no username given: student_ + 22 hex digits',
  (select username from public.profiles where id = '5a5a5a5a-1111-2222-3333-444455556666'),
  'student_5a5a5a5a111122223333' || '44');
select pg_temp.expect('an invalid username falls back the same way, and does not clash',
  (select username from public.profiles where id = '5a5a5a5a-11ff-2222-3333-777788889999'),
  'student_5a5a5a5a11ff22223333' || '77');
select pg_temp.expect('a generated name fits the username rule',
  (select bool_and(username ~ '^[a-z0-9_.]{3,30}$') from public.profiles
    where id in ('5a5a5a5a-1111-2222-3333-444455556666', '5a5a5a5a-11ff-2222-3333-777788889999')), true);

-- 2. N-F5: an unmatched delete gives the caller a tombstone whether or not
--    another student uses that id, so the answer reveals nothing.
insert into public.courses (id, student_id, name) values
  ('5a5a5a5a-0000-0000-0000-0000000000c1', '5a5a5a5a-11ff-2222-3333-777788889999', 'Someone else''s');
set local role authenticated;
set local request.jwt.claims = '{"sub": "5a5a5a5a-1111-2222-3333-444455556666", "role": "authenticated"}';
select public.record_unmatched_deletes(
  '[{"table_name": "courses", "row_id": "5a5a5a5a-0000-0000-0000-0000000000c1"},
    {"table_name": "courses", "row_id": "5a5a5a5a-0000-0000-0000-0000000000c2"}]'::jsonb);
select pg_temp.expect('an id used by someone else and an unused id get the same answer',
  (select count(*)::int from public.sync_tombstones
    where row_id in ('5a5a5a5a-0000-0000-0000-0000000000c1', '5a5a5a5a-0000-0000-0000-0000000000c2')), 2);

-- The caller's own existing row still gets no tombstone.
select public.push_changes('{"courses": [{"id": "5a5a5a5a-0000-0000-0000-0000000000c3", "name": "Mine", "grading_mode": "points"}]}'::jsonb);
select public.record_unmatched_deletes('[{"table_name": "courses", "row_id": "5a5a5a5a-0000-0000-0000-0000000000c3"}]'::jsonb);
select pg_temp.expect('an own row that still exists gets no tombstone',
  (select count(*)::int from public.sync_tombstones where row_id = '5a5a5a5a-0000-0000-0000-0000000000c3'), 0);
reset role;

select pg_temp.expect('the other student''s class is untouched',
  (select count(*)::int from public.courses where id = '5a5a5a5a-0000-0000-0000-0000000000c1'), 1);
select pg_temp.expect('and the other student got no tombstone',
  (select count(*)::int from public.sync_tombstones
    where student_id = '5a5a5a5a-11ff-2222-3333-777788889999'), 0);

rollback;
