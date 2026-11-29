-- =============================================================================
-- The newest edit wins, not the last phone to sync (review finding L11), and a
-- live-migration check that needs no secret (review finding N1b).
--
-- 1. Every synced row gets edited_at: when it was last changed on a phone, by
--    that phone's clock. push_changes stores it and pull_changes returns it.
--    The phone compares it when a pulled row meets an unsent edit of the same
--    row (mobile/src/sync/changes.ts, applyRemoteChanges): the newer edit is
--    kept, the older one is dropped. Before this, the phone that synced last
--    won, even with an older edit.
--
--    Changes that come with no phone time get the server's time (trigger
--    stamp_edited_at): pushes from older app versions, and edits made in the
--    cloud itself (the grade API functions, record_actual_score, the sample
--    gradebook). A push that resends a row unchanged keeps its time. Rows saved
--    before this migration keep edited_at null; for them the old rule (the last
--    phone to sync wins) still applies.
--
-- 2. applied_migrations() lists the versions in the live migration history, so
--    supabase/check_live_migrations.mjs can run in GitHub Actions with the
--    public key that ships in the app (mobile/.env) instead of a personal
--    access token. It returns version numbers only. They are the file names in
--    supabase/migrations/ of this public repository, so nothing new is shown.
--    It is the one function signed-out callers may run (CLAUDE.md); it reads no
--    student data.
-- =============================================================================

alter table public.courses         add column if not exists edited_at timestamptz;
alter table public.grading_periods add column if not exists edited_at timestamptz;
alter table public.categories      add column if not exists edited_at timestamptz;
alter table public.assignments     add column if not exists edited_at timestamptz;
alter table public.upcoming_items  add column if not exists edited_at timestamptz;

create or replace function public.stamp_edited_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.edited_at is null then
    new.edited_at := now();
  elsif tg_op = 'UPDATE' then
    -- Data changed but the time did not: a change made in the cloud.
    if new.edited_at is not distinct from old.edited_at
       and (to_jsonb(new) - array['revision', 'updated_at', 'edited_at', 'forecast_updated_at'])
           is distinct from (to_jsonb(old) - array['revision', 'updated_at', 'edited_at', 'forecast_updated_at']) then
      new.edited_at := now();
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function public.stamp_edited_at() from public, anon, authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['courses', 'grading_periods', 'categories', 'assignments', 'upcoming_items'] loop
    execute format('drop trigger if exists %1$s_stamp_edited_at on public.%1$I', t);
    execute format('create trigger %1$s_stamp_edited_at before insert or update on public.%1$I
                      for each row execute function public.stamp_edited_at()', t);
  end loop;
end;
$$;

create or replace function public.pull_changes(p_since bigint default 0)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_student uuid := public.require_student();
  v_head    bigint;
begin
  -- Read the head first: every row at or below it has committed (revisions
  -- commit in order), so returning rows up to the head never skips one.
  select coalesce((select revision from public.sync_state where student_id = v_student), 0)
    into v_head;

  return jsonb_build_object(
    'revision', v_head,
    'courses', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id, 'name', name, 'teacher', teacher, 'grading_mode', grading_mode,
        'position', position, 'source', source, 'archived_at', archived_at, 'edited_at', edited_at,
        'updated_at', updated_at, 'revision', revision) order by revision)
      from public.courses
      where student_id = v_student and revision > p_since and revision <= v_head), '[]'::jsonb),
    'grading_periods', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id, 'course_id', course_id, 'name', name, 'kind', kind, 'semester', semester,
        'weight', weight, 'position', position, 'edited_at', edited_at, 'updated_at', updated_at,
        'revision', revision) order by revision)
      from public.grading_periods
      where student_id = v_student and revision > p_since and revision <= v_head), '[]'::jsonb),
    'categories', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id, 'period_id', period_id, 'name', name, 'weight', weight,
        'drop_lowest', drop_lowest, 'position', position, 'edited_at', edited_at, 'updated_at', updated_at,
        'revision', revision) order by revision)
      from public.categories
      where student_id = v_student and revision > p_since and revision <= v_head), '[]'::jsonb),
    'assignments', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id, 'category_id', category_id, 'title', title, 'due_date', due_date,
        'max_score', max_score, 'actual_score', actual_score, 'forecast_score', forecast_score,
        'excused', excused, 'extra_credit', extra_credit, 'is_placeholder', is_placeholder,
        'source', source, 'position', position, 'edited_at', edited_at, 'updated_at', updated_at,
        'revision', revision) order by revision)
      from public.assignments
      where student_id = v_student and revision > p_since and revision <= v_head), '[]'::jsonb),
    'upcoming_items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', id, 'course_id', course_id, 'external_uid', external_uid, 'title', title,
        'due_at', due_at, 'url', url, 'edited_at', edited_at, 'revision', revision) order by revision)
      from public.upcoming_items
      where student_id = v_student and revision > p_since and revision <= v_head), '[]'::jsonb),
    'deleted', coalesce((
      select jsonb_agg(jsonb_build_object('table_name', table_name, 'row_id', row_id) order by revision)
      from public.sync_tombstones
      where student_id = v_student and revision > p_since and revision <= v_head), '[]'::jsonb)
  );
end;
$$;

revoke execute on function public.pull_changes(bigint) from public, anon;
grant execute on function public.pull_changes(bigint) to authenticated, service_role;

create or replace function public.push_changes(p_changes jsonb, p_base bigint default null)
returns jsonb
language plpgsql
set search_path = ''
as $$
declare
  v_student   uuid := public.require_student();
  v_skipped   jsonb;
  v_conflicts jsonb := '[]'::jsonb;
  v_blocked   uuid[] := '{}';
begin
  if jsonb_typeof(p_changes) is distinct from 'object' then
    raise exception 'p_changes must be an object' using errcode = '22023';
  end if;

  -- Rows that changed in the cloud after the phone's pull. An upsert also
  -- conflicts with a newer delete (tombstone); a delete only with a newer edit.
  if p_base is not null then
    select coalesce(jsonb_agg(jsonb_build_object('table_name', s.table_name, 'row_id', s.id)), '[]'::jsonb),
           coalesce(array_agg(s.id), '{}')
      into v_conflicts, v_blocked
    from (
      select w.table_name, w.id
      from (
        select 'courses' as table_name, r.id, false as is_delete
          from jsonb_to_recordset(coalesce(p_changes -> 'courses', '[]')) as r (id uuid)
        union all
        select 'grading_periods', r.id, false
          from jsonb_to_recordset(coalesce(p_changes -> 'grading_periods', '[]')) as r (id uuid)
        union all
        select 'categories', r.id, false
          from jsonb_to_recordset(coalesce(p_changes -> 'categories', '[]')) as r (id uuid)
        union all
        select 'assignments', r.id, false
          from jsonb_to_recordset(coalesce(p_changes -> 'assignments', '[]')) as r (id uuid)
        union all
        select 'upcoming_items', r.id, false
          from jsonb_to_recordset(coalesce(p_changes -> 'upcoming_items', '[]')) as r (id uuid)
        union all
        select d ->> 'table_name', (d ->> 'row_id')::uuid, true
          from jsonb_array_elements(coalesce(p_changes -> 'deleted', '[]')) d
      ) w
      where coalesce((
        select max(x.revision) from (
          select c.revision from public.courses c
           where w.table_name = 'courses' and c.id = w.id and c.student_id = v_student
          union all
          select g.revision from public.grading_periods g
           where w.table_name = 'grading_periods' and g.id = w.id and g.student_id = v_student
          union all
          select c.revision from public.categories c
           where w.table_name = 'categories' and c.id = w.id and c.student_id = v_student
          union all
          select a.revision from public.assignments a
           where w.table_name = 'assignments' and a.id = w.id and a.student_id = v_student
          union all
          select u.revision from public.upcoming_items u
           where w.table_name = 'upcoming_items' and u.id = w.id and u.student_id = v_student
          union all
          -- Deleting a class, period or category also deletes what is in it:
          -- refuse when anything inside changed after the pull.
          select g.revision from public.grading_periods g
           where w.is_delete and w.table_name = 'courses' and g.course_id = w.id and g.student_id = v_student
          union all
          select c.revision from public.categories c
            join public.grading_periods g on g.id = c.period_id
           where w.is_delete and w.table_name = 'courses' and g.course_id = w.id and c.student_id = v_student
          union all
          select a.revision from public.assignments a
            join public.categories c on c.id = a.category_id
            join public.grading_periods g on g.id = c.period_id
           where w.is_delete and w.table_name = 'courses' and g.course_id = w.id and a.student_id = v_student
          union all
          select c.revision from public.categories c
           where w.is_delete and w.table_name = 'grading_periods' and c.period_id = w.id and c.student_id = v_student
          union all
          select a.revision from public.assignments a
            join public.categories c on c.id = a.category_id
           where w.is_delete and w.table_name = 'grading_periods' and c.period_id = w.id and a.student_id = v_student
          union all
          select a.revision from public.assignments a
           where w.is_delete and w.table_name = 'categories' and a.category_id = w.id and a.student_id = v_student
          union all
          select t.revision from public.sync_tombstones t
           where not w.is_delete and t.student_id = v_student
             and t.table_name = w.table_name and t.row_id = w.id
        ) x
      ), 0) > p_base
    ) s;
  end if;

  insert into public.courses as t (id, student_id, name, teacher, grading_mode, position, source, archived_at, edited_at)
  select r.id, v_student, r.name, r.teacher, r.grading_mode, coalesce(r.position, 0),
         coalesce(r.source, 'manual'), r.archived_at, r.edited_at
  from jsonb_to_recordset(coalesce(p_changes -> 'courses', '[]')) as r (
    id uuid, name text, teacher text, grading_mode public.grading_mode, position integer,
    source public.data_source, archived_at timestamptz, edited_at timestamptz)
  where r.id <> all (v_blocked)
  on conflict (id) do update set
    name = excluded.name, teacher = excluded.teacher, grading_mode = excluded.grading_mode,
    position = excluded.position, source = excluded.source, archived_at = excluded.archived_at,
    edited_at = excluded.edited_at;

  insert into public.grading_periods as t (id, course_id, student_id, name, kind, semester, weight, position, edited_at)
  select r.id, r.course_id, v_student, r.name, r.kind, r.semester, r.weight, coalesce(r.position, 0), r.edited_at
  from jsonb_to_recordset(coalesce(p_changes -> 'grading_periods', '[]')) as r (
    id uuid, course_id uuid, name text, kind public.period_kind, semester smallint,
    weight numeric, position integer, edited_at timestamptz)
  where r.id <> all (v_blocked)
    and exists (select 1 from public.courses p where p.id = r.course_id and p.student_id = v_student)
  on conflict (id) do update set
    course_id = excluded.course_id, name = excluded.name, kind = excluded.kind,
    semester = excluded.semester, weight = excluded.weight, position = excluded.position,
    edited_at = excluded.edited_at;

  insert into public.categories as t (id, period_id, student_id, name, weight, drop_lowest, position, edited_at)
  select r.id, r.period_id, v_student, r.name, r.weight, coalesce(r.drop_lowest, 0), coalesce(r.position, 0),
         r.edited_at
  from jsonb_to_recordset(coalesce(p_changes -> 'categories', '[]')) as r (
    id uuid, period_id uuid, name text, weight numeric, drop_lowest smallint, position integer,
    edited_at timestamptz)
  where r.id <> all (v_blocked)
    and exists (select 1 from public.grading_periods p where p.id = r.period_id and p.student_id = v_student)
  on conflict (id) do update set
    period_id = excluded.period_id, name = excluded.name, weight = excluded.weight,
    drop_lowest = excluded.drop_lowest, position = excluded.position, edited_at = excluded.edited_at;

  insert into public.assignments as t (
    id, category_id, student_id, title, due_date, max_score, actual_score, forecast_score,
    excused, extra_credit, is_placeholder, source, position, edited_at)
  select r.id, r.category_id, v_student, r.title, r.due_date, r.max_score, r.actual_score,
         r.forecast_score, coalesce(r.excused, false), coalesce(r.extra_credit, false),
         coalesce(r.is_placeholder, false), coalesce(r.source, 'manual'), coalesce(r.position, 0), r.edited_at
  from jsonb_to_recordset(coalesce(p_changes -> 'assignments', '[]')) as r (
    id uuid, category_id uuid, title text, due_date date, max_score numeric, actual_score numeric,
    forecast_score numeric, excused boolean, extra_credit boolean, is_placeholder boolean,
    source public.data_source, position integer, edited_at timestamptz)
  where r.id <> all (v_blocked)
    and exists (select 1 from public.categories p where p.id = r.category_id and p.student_id = v_student)
  on conflict (id) do update set
    category_id = excluded.category_id, title = excluded.title, due_date = excluded.due_date,
    max_score = excluded.max_score, actual_score = excluded.actual_score,
    forecast_score = excluded.forecast_score, excused = excluded.excused,
    extra_credit = excluded.extra_credit, is_placeholder = excluded.is_placeholder,
    source = excluded.source, position = excluded.position, edited_at = excluded.edited_at;

  -- Two devices can each fetch the same calendar event under different ids.
  -- Keep the pushed one; deleting the other leaves a tombstone, so the device
  -- that made it drops its copy on its next pull.
  delete from public.upcoming_items u
   using jsonb_to_recordset(coalesce(p_changes -> 'upcoming_items', '[]')) as r (id uuid, external_uid text)
   where u.student_id = v_student
     and r.id <> all (v_blocked)
     and u.external_uid = coalesce(r.external_uid, r.id::text)
     and u.id <> r.id;

  insert into public.upcoming_items as t (id, student_id, course_id, external_uid, title, due_at, url, edited_at)
  select r.id, v_student,
         case when exists (select 1 from public.courses p where p.id = r.course_id and p.student_id = v_student)
              then r.course_id end,
         coalesce(r.external_uid, r.id::text), r.title, r.due_at, r.url, r.edited_at
  from jsonb_to_recordset(coalesce(p_changes -> 'upcoming_items', '[]')) as r (
    id uuid, course_id uuid, external_uid text, title text, due_at timestamptz, url text,
    edited_at timestamptz)
  where r.id <> all (v_blocked)
  on conflict (id) do update set
    course_id = excluded.course_id, external_uid = excluded.external_uid, title = excluded.title,
    due_at = excluded.due_at, url = excluded.url, edited_at = excluded.edited_at;

  -- What could not be saved as sent, because its parent is not in the cloud.
  select coalesce(jsonb_agg(jsonb_build_object('table_name', s.table_name, 'row_id', s.id)), '[]'::jsonb)
    into v_skipped
  from (
    select 'grading_periods' as table_name, r.id
    from jsonb_to_recordset(coalesce(p_changes -> 'grading_periods', '[]')) as r (id uuid, course_id uuid)
    where not exists (select 1 from public.courses p where p.id = r.course_id and p.student_id = v_student)
    union all
    select 'categories', r.id
    from jsonb_to_recordset(coalesce(p_changes -> 'categories', '[]')) as r (id uuid, period_id uuid)
    where not exists (select 1 from public.grading_periods p where p.id = r.period_id and p.student_id = v_student)
    union all
    select 'assignments', r.id
    from jsonb_to_recordset(coalesce(p_changes -> 'assignments', '[]')) as r (id uuid, category_id uuid)
    where not exists (select 1 from public.categories p where p.id = r.category_id and p.student_id = v_student)
    union all
    -- Saved, but without its class.
    select 'upcoming_items', r.id
    from jsonb_to_recordset(coalesce(p_changes -> 'upcoming_items', '[]')) as r (id uuid, course_id uuid)
    where r.course_id is not null
      and not exists (select 1 from public.courses p where p.id = r.course_id and p.student_id = v_student)
  ) s
  where s.id <> all (v_blocked);

  -- Deletes last: a parent's delete cascades to children pushed above.
  -- Row-level security limits each delete to the student's own rows.
  delete from public.assignments
   where id <> all (v_blocked)
     and id in (select (d ->> 'row_id')::uuid from jsonb_array_elements(coalesce(p_changes -> 'deleted', '[]')) d
                 where d ->> 'table_name' = 'assignments');
  delete from public.categories
   where id <> all (v_blocked)
     and id in (select (d ->> 'row_id')::uuid from jsonb_array_elements(coalesce(p_changes -> 'deleted', '[]')) d
                 where d ->> 'table_name' = 'categories');
  delete from public.grading_periods
   where id <> all (v_blocked)
     and id in (select (d ->> 'row_id')::uuid from jsonb_array_elements(coalesce(p_changes -> 'deleted', '[]')) d
                 where d ->> 'table_name' = 'grading_periods');
  delete from public.courses
   where id <> all (v_blocked)
     and id in (select (d ->> 'row_id')::uuid from jsonb_array_elements(coalesce(p_changes -> 'deleted', '[]')) d
                 where d ->> 'table_name' = 'courses');
  delete from public.upcoming_items
   where id <> all (v_blocked)
     and id in (select (d ->> 'row_id')::uuid from jsonb_array_elements(coalesce(p_changes -> 'deleted', '[]')) d
                 where d ->> 'table_name' = 'upcoming_items');

  -- A delete that matched nothing (the row never reached the cloud) still
  -- leaves a tombstone, so a late push that creates the row cannot bring it back.
  perform public.record_unmatched_deletes(
    (select coalesce(jsonb_agg(d), '[]'::jsonb)
       from jsonb_array_elements(coalesce(p_changes -> 'deleted', '[]')) d
      where (d ->> 'row_id')::uuid <> all (v_blocked)));

  return jsonb_build_object(
    'revision', coalesce((select revision from public.sync_state where student_id = v_student), 0),
    'skipped', v_skipped,
    'conflicts', v_conflicts);
end;
$$;

revoke execute on function public.push_changes(jsonb, bigint) from public, anon;
grant execute on function public.push_changes(jsonb, bigint) to authenticated, service_role;

create or replace function public.applied_migrations()
returns setof text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  -- plpgsql, so the body is checked when it runs: test databases have no
  -- supabase_migrations schema.
  return query select m.version::text from supabase_migrations.schema_migrations m order by m.version;
end;
$$;

revoke execute on function public.applied_migrations() from public;
grant execute on function public.applied_migrations() to anon, authenticated, service_role;
