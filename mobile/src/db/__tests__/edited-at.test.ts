/**
 * edited_at (db/schema.ts, version 2): stamped on every local change, left
 * alone by the sync engine's own writes.
 */
import { describe, expect, it } from '@jest/globals';

import { createSampleGradebook } from '@/data/sample-gradebook';
import { FEED_UID_PREFIX } from '@/import/calendar-feed';
import { applyRemoteChanges, markPushed } from '@/sync/changes';
import { createTestDatabase } from '@/test-support/node-sqlite';

import { insertCourses, readCourses, saveFeedItems, setForecast, updateCourse } from '../gradebook-repo';
import { migrate } from '../schema';
import type { SqlDb } from '../sql';

function uuids() {
  let n = 0;
  return () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

async function editedAt(db: SqlDb, table: string, id: string): Promise<string | null> {
  const [row] = await db.all<{ edited_at: string | null }>(`select edited_at from ${table} where id = ?`, [id]);
  return row.edited_at;
}

async function sample(db: SqlDb) {
  await insertCourses(db, createSampleGradebook(uuids(), new Date(2026, 9, 6)).courses, 'manual');
  const course = (await readCourses(db))[0];
  return { course, assignment: course.periods[0].categories[0].assignments[0] };
}

describe('edited_at', () => {
  it('is set when a row is created on this phone', async () => {
    const db = await createTestDatabase();
    const before = Date.now();
    const { course, assignment } = await sample(db);
    for (const [table, id] of [
      ['courses', course.id],
      ['grading_periods', course.periods[0].id],
      ['categories', course.periods[0].categories[0].id],
      ['assignments', assignment.id],
    ]) {
      const at = await editedAt(db, table, id);
      expect(at).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
      expect(Date.parse(at!)).toBeGreaterThanOrEqual(before - 1);
    }
  });

  it('moves forward on every local edit', async () => {
    const db = await createTestDatabase();
    const { course, assignment } = await sample(db);
    const first = await editedAt(db, 'assignments', assignment.id);
    await tick();
    await setForecast(db, assignment.id, 7);
    const second = await editedAt(db, 'assignments', assignment.id);
    expect(Date.parse(second!)).toBeGreaterThan(Date.parse(first!));

    const courseFirst = await editedAt(db, 'courses', course.id);
    await tick();
    await updateCourse(db, course.id, { name: 'Renamed', teacher: course.teacher, gradingMode: course.gradingMode });
    expect(Date.parse((await editedAt(db, 'courses', course.id))!)).toBeGreaterThan(Date.parse(courseFirst!));
  });

  it('keeps the other device\'s time for a pulled row, and a pushed row keeps its time', async () => {
    const db = await createTestDatabase();
    const { assignment } = await sample(db);
    const mine = await editedAt(db, 'assignments', assignment.id);
    await markPushed(db, [{ table: 'assignments', id: assignment.id, dirty: 1 }]);
    expect(await editedAt(db, 'assignments', assignment.id)).toBe(mine);

    const [row] = await db.all<Record<string, unknown>>('select * from assignments where id = ?', [assignment.id]);
    await applyRemoteChanges(db, {
      deleted: [],
      assignments: [{ ...row, dirty: undefined, deleted: undefined, actual_score: 1, edited_at: '2030-01-01T00:00:00.000Z' }],
    });
    expect(await editedAt(db, 'assignments', assignment.id)).toBe('2030-01-01T00:00:00.000Z');
  });

  it('moves forward when a calendar refresh changes an item, and not when nothing changed', async () => {
    const db = await createTestDatabase();
    let n = 0;
    const newId = () => `00000000-0000-4000-9000-${String(++n).padStart(12, '0')}`;
    const item = (title: string) => ({
      externalUid: `${FEED_UID_PREFIX}a`,
      title,
      dueAt: '2026-12-01T12:00:00.000Z',
      url: null,
      courseId: null,
    });
    await saveFeedItems(db, newId, [item('Essay')], FEED_UID_PREFIX);
    const [{ id }] = await db.all<{ id: string }>('select id from upcoming_items');
    const first = await editedAt(db, 'upcoming_items', id);
    expect(first).not.toBeNull();

    await tick();
    await saveFeedItems(db, newId, [item('Essay')], FEED_UID_PREFIX);
    expect(await editedAt(db, 'upcoming_items', id)).toBe(first);

    await tick();
    await saveFeedItems(db, newId, [item('Essay, revised')], FEED_UID_PREFIX);
    expect(Date.parse((await editedAt(db, 'upcoming_items', id))!)).toBeGreaterThan(Date.parse(first!));
  });

  it('is not changed by marking a row unsent again without an edit', async () => {
    const db = await createTestDatabase();
    const { assignment } = await sample(db);
    const before = await editedAt(db, 'assignments', assignment.id);
    await tick();
    await db.run('update assignments set dirty = dirty + 1 where id = ?', [assignment.id]);
    expect(await editedAt(db, 'assignments', assignment.id)).toBe(before);
  });

  it('is added to a gradebook made by the first app version, with no time for old rows', async () => {
    const db = await createTestDatabase();
    // Back to version 1: drop what version 2 added.
    for (const t of ['courses', 'grading_periods', 'categories', 'assignments', 'upcoming_items']) {
      await db.exec(`drop trigger ${t}_edited_on_insert; drop trigger ${t}_edited_on_update;
        alter table ${t} drop column edited_at;`);
    }
    await db.exec('pragma user_version = 1');
    await db.run("insert into courses (id, name, dirty) values ('c1', 'Old class', 1)");

    await migrate(db);
    expect(await db.all('pragma user_version')).toEqual([{ user_version: 2 }]);
    expect(await editedAt(db, 'courses', 'c1')).toBeNull();
    await db.run("update courses set name = 'Edited', dirty = dirty + 1 where id = 'c1'");
    expect(await editedAt(db, 'courses', 'c1')).not.toBeNull();
  });
});
