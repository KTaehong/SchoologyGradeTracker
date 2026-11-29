-- =============================================================================
-- A resend with no edit time keeps the row's time (review round 6, N6-6).
--
-- stamp_edited_at (migration 14) gave every UPDATE that came with no edit time
-- the server's time, even when the row came back unchanged. A phone resends a
-- row unchanged when it sends a parent the cloud is missing, or keeps a whole
-- class that another device deleted. For rows saved before edited_at existed,
-- that resend has no time, so the row looked like the newest edit, and an
-- older, still unsent real edit of it on another phone lost.
--
-- Now an UPDATE with no time keeps the old time when no data column changed.
-- A real change with no time (an older app version, or an edit made in the
-- cloud itself) still gets the server's time.
-- =============================================================================

create or replace function public.stamp_edited_at()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_exists boolean;
begin
  if tg_op = 'INSERT' then
    if new.edited_at is null then
      -- push_changes is an upsert: this INSERT trigger runs before Postgres
      -- knows whether the row exists. For an existing row, leave the time
      -- empty here; the UPDATE below decides it.
      execute format('select exists (select 1 from %I.%I where id = $1)', tg_table_schema, tg_table_name)
        into v_exists using new.id;
      if not v_exists then
        new.edited_at := now();
      end if;
    end if;
    return new;
  end if;

  if (to_jsonb(new) - array['revision', 'updated_at', 'edited_at', 'forecast_updated_at'])
     is not distinct from (to_jsonb(old) - array['revision', 'updated_at', 'edited_at', 'forecast_updated_at']) then
    -- Nothing changed: a resend. With no time sent, the old time stays.
    new.edited_at := coalesce(new.edited_at, old.edited_at);
  elsif new.edited_at is null or new.edited_at is not distinct from old.edited_at then
    -- A change with no new phone time: an older app version, or an edit made
    -- in the cloud itself. It gets the server's time.
    new.edited_at := now();
  end if;
  return new;
end;
$$;

revoke execute on function public.stamp_edited_at() from public, anon, authenticated;
