-- =============================================================================
-- The last two points of the code review that were kept, now closed.
--
-- 1. R2: a generated username (OAuth sign-ups, or a taken / invalid name) used
--    only the first 10 hex digits of the user id (40 bits). It now uses 22
--    (88 bits), the most that fits the 30-character username rule
--    ('student_' + 22). Existing usernames do not change.
--
-- 2. N-F5: record_unmatched_deletes (migration 13) skipped an id when a row
--    with that id existed for ANY student, so a signed-in student could learn,
--    through the tombstone appearing or not, whether some row id is in use. It
--    now looks only at the caller's own rows. A tombstone for an id that belongs
--    to someone else is harmless: it is stored under the caller's student_id,
--    only the caller pulls it, and the caller cannot create a row with that id.
-- =============================================================================

create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  generated_username text := 'student_' || substr(replace(new.id::text, '-', ''), 1, 22);
  wanted_username text := lower(meta ->> 'username');
  v_full_name text := coalesce(nullif(left(btrim(meta ->> 'full_name'), 100), ''),
                               nullif(left(btrim(meta ->> 'name'), 100), ''),
                               'Student');
  v_phone text := coalesce(public.clean_phone(new.phone), public.clean_phone(meta ->> 'phone'));
begin
  if wanted_username is null
     or wanted_username !~ '^[a-z0-9_.]{3,30}$'
     or exists (select 1 from public.profiles p where p.username = wanted_username) then
    wanted_username := generated_username;
  end if;

  begin
    insert into public.profiles (id, full_name, username, email, phone)
    values (new.id, v_full_name, wanted_username, new.email, v_phone);
  exception when unique_violation then
    -- Another sign-up took the name between the check and the insert.
    if wanted_username = generated_username then
      raise;
    end if;
    insert into public.profiles (id, full_name, username, email, phone)
    values (new.id, v_full_name, generated_username, new.email, v_phone);
  end;

  insert into public.user_settings (student_id) values (new.id);
  return new;
end;
$$;

revoke execute on function public.handle_new_auth_user() from public, anon, authenticated;

create or replace function public.record_unmatched_deletes(p_deleted jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_student uuid := public.require_student();
  d record;
begin
  for d in
    select distinct x ->> 'table_name' as table_name, (x ->> 'row_id')::uuid as row_id
      from jsonb_array_elements(coalesce(p_deleted, '[]'::jsonb)) x
     where x ->> 'table_name' in ('courses', 'grading_periods', 'categories', 'assignments', 'upcoming_items')
  loop
    continue when exists (select 1 from public.sync_tombstones t
                           where t.student_id = v_student and t.table_name = d.table_name and t.row_id = d.row_id);
    -- Only the caller's own rows count (N-F5).
    continue when case d.table_name
      when 'courses'         then exists (select 1 from public.courses         where id = d.row_id and student_id = v_student)
      when 'grading_periods' then exists (select 1 from public.grading_periods where id = d.row_id and student_id = v_student)
      when 'categories'      then exists (select 1 from public.categories      where id = d.row_id and student_id = v_student)
      when 'assignments'     then exists (select 1 from public.assignments     where id = d.row_id and student_id = v_student)
      else                        exists (select 1 from public.upcoming_items  where id = d.row_id and student_id = v_student)
    end;
    insert into public.sync_tombstones (table_name, row_id, student_id, revision)
    values (d.table_name, d.row_id, v_student, public.next_sync_revision(v_student))
    on conflict (student_id, table_name, row_id) do nothing;
  end loop;
end;
$$;

revoke execute on function public.record_unmatched_deletes(jsonb) from public, anon;
grant execute on function public.record_unmatched_deletes(jsonb) to authenticated, service_role;
