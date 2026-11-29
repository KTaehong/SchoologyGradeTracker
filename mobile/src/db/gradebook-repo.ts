/**
 * Reads and writes the gradebook in the phone's database (F13).
 *
 * Every write here is a local change: it bumps the row's `dirty` counter so
 * the sync engine (src/sync/) knows to push it. Rows that come down from the
 * cloud are written by the sync engine instead, with `dirty = 0`.
 */
import type { NewForecast } from '@/engine/grade-types';
import type { UpcomingItem } from '@/data/types';
import type {
  GradeAssignment,
  GradeCategory,
  GradeCourse,
  GradePeriod,
  GradingMode,
  PeriodKind,
} from '@/engine/types';

import { first, type SqlDb } from './sql';
import { CHILDREN, SYNC_TABLES, type SyncTable } from './tables';

export type Source = 'manual' | 'screenshot' | 'report' | 'sample';

/** One calendar-feed item to save (see `saveFeedItems`). */
export type FeedItemInput = {
  externalUid: string;
  title: string;
  dueAt: string;
  url: string | null;
  courseId: string | null;
};

type CourseRow = {
  id: string;
  name: string;
  teacher: string | null;
  grading_mode: GradingMode;
  position: number;
  source: Source;
};
type PeriodRow = {
  id: string;
  course_id: string;
  name: string;
  kind: PeriodKind;
  semester: number | null;
  weight: number | null;
  position: number;
};
type CategoryRow = {
  id: string;
  period_id: string;
  name: string;
  weight: number | null;
  drop_lowest: number;
  position: number;
};
type AssignmentRow = {
  id: string;
  category_id: string;
  title: string;
  due_date: string | null;
  max_score: number;
  actual_score: number | null;
  forecast_score: number | null;
  excused: number;
  extra_credit: number;
  is_placeholder: number;
  position: number;
};
type UpcomingRow = {
  id: string;
  course_id: string | null;
  title: string;
  due_at: string;
  url: string | null;
};

function groupBy<T, K extends keyof T>(rows: T[], key: K): Map<T[K], T[]> {
  const groups = new Map<T[K], T[]>();
  for (const row of rows) {
    const list = groups.get(row[key]);
    if (list) list.push(row);
    else groups.set(row[key], [row]);
  }
  return groups;
}

/** Every course (not archived or deleted), nested for the grade engine, in display order. */
export async function readCourses(db: SqlDb): Promise<GradeCourse[]> {
  const courses = await db.all<CourseRow>(
    'select * from courses where deleted = 0 and archived_at is null order by position, name',
  );
  const periods = groupBy(
    await db.all<PeriodRow>('select * from grading_periods where deleted = 0 order by position, name'),
    'course_id',
  );
  const categories = groupBy(
    await db.all<CategoryRow>('select * from categories where deleted = 0 order by position, name'),
    'period_id',
  );
  const assignments = groupBy(
    await db.all<AssignmentRow>('select * from assignments where deleted = 0 order by position, title'),
    'category_id',
  );

  return courses.map((c) => ({
    id: c.id,
    name: c.name,
    teacher: c.teacher,
    gradingMode: c.grading_mode,
    position: c.position,
    periods: (periods.get(c.id) ?? []).map(
      (p): GradePeriod => ({
        id: p.id,
        name: p.name,
        kind: p.kind,
        semester: p.semester,
        weight: p.weight,
        position: p.position,
        categories: (categories.get(p.id) ?? []).map(
          (k): GradeCategory => ({
            id: k.id,
            name: k.name,
            weight: k.weight,
            dropLowest: k.drop_lowest,
            position: k.position,
            assignments: (assignments.get(k.id) ?? []).map(
              (a): GradeAssignment => ({
                id: a.id,
                title: a.title,
                dueDate: a.due_date,
                maxScore: a.max_score,
                actualScore: a.actual_score,
                forecastScore: a.forecast_score,
                excused: a.excused === 1,
                extraCredit: a.extra_credit === 1,
                isPlaceholder: a.is_placeholder === 1,
                position: a.position,
              }),
            ),
          }),
        ),
      }),
    ),
  }));
}

export async function readUpcoming(db: SqlDb): Promise<UpcomingItem[]> {
  // An item of a deleted class shows as unfiled. Its link is kept until the
  // delete reaches the cloud, so the class can come back whole (edit beats delete).
  const rows = await db.all<UpcomingRow>(
    `select u.id, u.title, u.due_at, u.url,
            case when c.deleted = 0 then u.course_id end as course_id
       from upcoming_items u left join courses c on c.id = u.course_id
      where u.deleted = 0 order by u.due_at`,
  );
  return rows.map((r) => ({ id: r.id, title: r.title, courseId: r.course_id, dueAt: r.due_at, url: r.url }));
}

const bool = (value: boolean) => (value ? 1 : 0);

/** Adds whole courses (for example the sample, or an import). */
export async function insertCourses(db: SqlDb, courses: GradeCourse[], source: Source): Promise<void> {
  await db.transaction(() => insertCourseRows(db, courses, source));
}

/** The body of `insertCourses`, for use inside another transaction. */
async function insertCourseRows(db: SqlDb, courses: GradeCourse[], source: Source): Promise<void> {
  for (const c of courses) {
    await db.run(
      `insert into courses (id, name, teacher, grading_mode, position, source, dirty)
       values (?, ?, ?, ?, ?, ?, 1)`,
      [c.id, c.name, c.teacher, c.gradingMode, c.position, source],
    );
    for (const p of c.periods) {
      await insertPeriodRows(db, c.id, p, source);
    }
  }
}

async function insertPeriodRows(db: SqlDb, courseId: string, p: GradePeriod, source: Source): Promise<void> {
  await db.run(
    `insert into grading_periods (id, course_id, name, kind, semester, weight, position, dirty)
     values (?, ?, ?, ?, ?, ?, ?, 1)`,
    [p.id, courseId, p.name, p.kind, p.semester, p.weight, p.position],
  );
  for (const k of p.categories) {
    await insertCategoryRows(db, p.id, k, source);
  }
}

async function insertCategoryRows(db: SqlDb, periodId: string, k: GradeCategory, source: Source): Promise<void> {
  await db.run(
    `insert into categories (id, period_id, name, weight, drop_lowest, position, dirty)
     values (?, ?, ?, ?, ?, ?, 1)`,
    [k.id, periodId, k.name, k.weight, k.dropLowest, k.position],
  );
  for (const a of k.assignments) {
    await insertAssignmentRow(db, k.id, a, source);
  }
}

async function insertAssignmentRow(db: SqlDb, categoryId: string, a: GradeAssignment, source: Source): Promise<void> {
  await db.run(
    `insert into assignments (id, category_id, title, due_date, max_score, actual_score,
       forecast_score, excused, extra_credit, is_placeholder, source, position, dirty)
     values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    [
      a.id,
      categoryId,
      a.title,
      a.dueDate,
      a.maxScore,
      a.actualScore,
      a.forecastScore,
      bool(a.excused),
      bool(a.extraCredit),
      bool(a.isPlaceholder),
      source,
      a.position,
    ],
  );
}

/** Names compared the way a student reads them: case and spacing do not matter. */
const nameKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/** Removes and returns the first row in `rows` with the same name, if any. */
function takeByName<T extends { name: string }>(rows: T[], name: string): T | undefined {
  const i = rows.findIndex((r) => nameKey(r.name) === nameKey(name));
  return i >= 0 ? rows.splice(i, 1)[0] : undefined;
}

/**
 * Adds classes read from a saved report (F05). A class listed in `replaceIds`
 * with the same name as an imported class is updated in place (see
 * replaceCourse), so importing a newer copy of the report updates the class
 * instead of duplicating it, also on a second phone that has unsent edits in
 * it. A listed class that no imported class names is deleted. New classes go
 * after the ones already here.
 */
export async function importCourses(db: SqlDb, courses: GradeCourse[], replaceIds: string[]): Promise<void> {
  await db.transaction(async () => {
    // Two imported classes can share a name, and so the same old class: the first updates it.
    const toReplace: { id: string; name: string }[] = [];
    for (const id of new Set(replaceIds)) {
      await requireRow(db, 'courses', id, 'class');
      const row = await first<{ name: string }>(db, 'select name from courses where id = ?', [id]);
      toReplace.push({ id, name: row?.name ?? '' });
    }
    const added: GradeCourse[] = [];
    for (const c of courses) {
      const old = takeByName(toReplace, c.name);
      if (old) {
        await replaceCourse(db, old.id, c);
      } else {
        added.push(c);
      }
    }
    for (const old of toReplace) {
      await deleteRow(db, 'courses', old.id);
    }
    const last = await first<{ n: number | null }>(db, 'select max(position) as n from courses where deleted = 0');
    const offset = last?.n ?? 0;
    await insertCourseRows(
      db,
      added.map((c, i) => ({ ...c, position: offset + i + 1 })),
      'report',
    );
  });
}

/**
 * Updates the class `courseId` to match an imported copy, keeping the ids of
 * the periods, categories and assignments it already has (matched by name), so
 * a sync updates those rows instead of deleting and re-adding them. Kept as
 * they are: forecasts, the class's teacher and place in the list, drop-lowest,
 * weights the report does not show, and forecast-only work (not in Schoology
 * yet) in a category the report still has. Everything else that is not in the
 * report is deleted.
 */
async function replaceCourse(db: SqlDb, courseId: string, c: GradeCourse): Promise<void> {
  // Only rows that really change are touched: an untouched row keeps its edit
  // time, so an unsent edit of it on another phone is not beaten by this import.
  await db.run(
    `update courses set name = ?, grading_mode = ?, dirty = dirty + 1
     where id = ? and not (name is ? and grading_mode is ?)`,
    [c.name, c.gradingMode, courseId, c.name, c.gradingMode],
  );
  const oldPeriods = await db.all<{ id: string; name: string }>(
    'select id, name from grading_periods where course_id = ? and deleted = 0',
    [courseId],
  );
  for (const p of c.periods) {
    const period = takeByName(oldPeriods, p.name);
    if (!period) {
      await insertPeriodRows(db, courseId, p, 'report');
      continue;
    }
    await db.run(
      `update grading_periods set name = ?, kind = ?, weight = coalesce(?, weight), position = ?, dirty = dirty + 1
       where id = ? and not (name is ? and kind is ? and weight is coalesce(?, weight) and position is ?)`,
      [p.name, p.kind, p.weight, p.position, period.id, p.name, p.kind, p.weight, p.position],
    );
    const oldCategories = await db.all<{ id: string; name: string }>(
      'select id, name from categories where period_id = ? and deleted = 0',
      [period.id],
    );
    for (const k of p.categories) {
      const category = takeByName(oldCategories, k.name);
      if (!category) {
        await insertCategoryRows(db, period.id, k, 'report');
        continue;
      }
      await db.run(
        `update categories set name = ?, weight = coalesce(?, weight), position = ?, dirty = dirty + 1
         where id = ? and not (name is ? and weight is coalesce(?, weight) and position is ?)`,
        [k.name, k.weight, k.position, category.id, k.name, k.weight, k.position],
      );
      const oldAssignments = (
        await db.all<{ id: string; title: string; is_placeholder: number }>(
          'select id, title, is_placeholder from assignments where category_id = ? and deleted = 0',
          [category.id],
        )
      ).map((a) => ({ ...a, name: a.title }));
      for (const a of k.assignments) {
        const assignment = takeByName(oldAssignments, a.title);
        if (!assignment) {
          await insertAssignmentRow(db, category.id, a, 'report');
          continue;
        }
        const values = [
          a.title,
          a.dueDate,
          a.maxScore,
          a.actualScore,
          bool(a.excused),
          bool(a.extraCredit),
          a.position,
        ];
        await db.run(
          `update assignments set title = ?, due_date = ?, max_score = ?, actual_score = ?, excused = ?,
             extra_credit = ?, is_placeholder = 0, position = ?, dirty = dirty + 1
           where id = ? and not (title is ? and due_date is ? and max_score is ? and actual_score is ?
             and excused is ? and extra_credit is ? and is_placeholder = 0 and position is ?)`,
          [...values, assignment.id, ...values],
        );
      }
      for (const gone of oldAssignments.filter((x) => x.is_placeholder === 0)) {
        await deleteRow(db, 'assignments', gone.id);
      }
    }
    for (const gone of oldCategories) {
      await deleteRow(db, 'categories', gone.id);
    }
  }
  for (const gone of oldPeriods) {
    await deleteRow(db, 'grading_periods', gone.id);
  }
}

type FeedRow = {
  id: string;
  external_uid: string;
  course_id: string | null;
  title: string;
  due_at: string;
  url: string | null;
  deleted: number;
};

export type FeedSaveResult = { added: number; updated: number; removed: number };

/**
 * Makes the calendar-feed items on this phone match a fresh fetch (F11):
 * new items are added, changed ones updated in place (same row id, so other
 * devices see an edit, not a new item), and items no longer in the feed are
 * deleted. Rows are matched on `external_uid`; other upcoming items (like the
 * sample's) are left alone. A class picked earlier is kept when the new fetch
 * could not place the item.
 *
 * `inTransaction` runs first, in the same transaction; if it throws, nothing is saved.
 */
export async function saveFeedItems(
  db: SqlDb,
  newId: () => string,
  items: FeedItemInput[],
  uidPrefix: string,
  inTransaction?: () => Promise<void>,
): Promise<FeedSaveResult> {
  return db.transaction(async () => {
    await inTransaction?.();
    const rows = await db.all<FeedRow>(
      'select id, external_uid, course_id, title, due_at, url, deleted from upcoming_items where external_uid like ?',
      [`${uidPrefix}%`],
    );
    // Prefer a live row; two devices may each have made one for the same item.
    const byUid = new Map<string, FeedRow>();
    const extras: FeedRow[] = [];
    for (const row of rows) {
      const seen = byUid.get(row.external_uid);
      if (!seen || (seen.deleted && !row.deleted)) {
        byUid.set(row.external_uid, row);
      } else if (!row.deleted) {
        extras.push(row);
      }
    }

    const result: FeedSaveResult = { added: 0, updated: 0, removed: 0 };
    const keep = new Set<string>();
    for (const item of items) {
      keep.add(item.externalUid);
      const row = byUid.get(item.externalUid);
      const courseId = item.courseId ?? row?.course_id ?? null;
      if (!row) {
        await db.run(
          `insert into upcoming_items (id, course_id, external_uid, title, due_at, url, dirty)
           values (?, ?, ?, ?, ?, ?, 1)`,
          [newId(), courseId, item.externalUid, item.title, item.dueAt, item.url],
        );
        result.added++;
        continue;
      }
      const same =
        !row.deleted &&
        row.title === item.title &&
        row.due_at === item.dueAt &&
        row.url === item.url &&
        row.course_id === courseId;
      if (!same) {
        await db.run(
          `update upcoming_items set course_id = ?, title = ?, due_at = ?, url = ?, deleted = 0, dirty = dirty + 1
           where id = ?`,
          [courseId, item.title, item.dueAt, item.url, row.id],
        );
        if (row.deleted) result.added++;
        else result.updated++;
      }
    }
    for (const row of byUid.values()) {
      if (!row.deleted && !keep.has(row.external_uid)) {
        await deleteRow(db, 'upcoming_items', row.id);
        result.removed++;
      }
    }
    for (const row of extras) {
      await deleteRow(db, 'upcoming_items', row.id);
    }
    return result;
  });
}

/** Deletes every calendar-feed item (when the student disconnects the feed). */
export async function removeFeedItems(db: SqlDb, uidPrefix: string): Promise<void> {
  await db.transaction(async () => {
    const rows = await db.all<{ id: string }>(
      'select id from upcoming_items where deleted = 0 and external_uid like ?',
      [`${uidPrefix}%`],
    );
    for (const row of rows) {
      await deleteRow(db, 'upcoming_items', row.id);
    }
  });
}

export async function insertUpcoming(
  db: SqlDb,
  items: (Omit<UpcomingItem, 'url'> & { url?: string | null; externalUid?: string })[],
): Promise<void> {
  await db.transaction(async () => {
    for (const item of items) {
      await db.run(
        `insert into upcoming_items (id, course_id, external_uid, title, due_at, url, dirty)
         values (?, ?, ?, ?, ?, ?, 1)`,
        [item.id, item.courseId, item.externalUid ?? item.id, item.title, item.dueAt, item.url ?? null],
      );
    }
  });
}

/**
 * Deletes every course and upcoming item. With `keepTombstones` (signed in),
 * the rows stay marked deleted until the deletes are pushed to the cloud.
 */
export async function eraseGradebook(db: SqlDb, keepTombstones: boolean): Promise<void> {
  await db.transaction(async () => {
    for (const table of SYNC_TABLES) {
      if (keepTombstones) {
        await db.run(`update ${table} set deleted = 1, dirty = dirty + 1 where deleted = 0`);
      } else {
        await db.run(`delete from ${table}`);
      }
    }
  });
}

/** Deletes everything on this phone with no tombstones (sign-out, switching accounts). */
export async function wipeLocalData(db: SqlDb): Promise<void> {
  await db.transaction(() => wipeRows(db));
}

/** The same, as part of a transaction the caller already started. */
export async function wipeRows(db: SqlDb): Promise<void> {
  for (const table of SYNC_TABLES) {
    await db.run(`delete from ${table}`);
  }
  await db.run(`delete from meta where key in ('account_id', 'sync_cursor', 'last_synced_at', 'calendar_refreshed_at')`);
}

/** Marks a row deleted (to push), and deletes its children here (the server cascades). */
async function deleteRow(db: SqlDb, table: SyncTable, id: string): Promise<void> {
  await db.run(`update ${table} set deleted = 1, dirty = dirty + 1 where id = ?`, [id]);
  for (const child of CHILDREN[table] ?? []) {
    const rows = await db.all<{ id: string }>(`select id from ${child.table} where ${child.column} = ?`, [id]);
    for (const row of rows) {
      await deleteRow(db, child.table, row.id);
    }
  }
}

export class NotFoundError extends Error {}

async function requireAssignment(db: SqlDb, id: string) {
  const row = await first<AssignmentRow>(db, 'select * from assignments where id = ? and deleted = 0', [id]);
  if (!row) {
    throw new NotFoundError('That assignment is no longer in your gradebook.');
  }
  return row;
}

/** Sets or changes the forecast on an assignment (F08). */
export async function setForecast(db: SqlDb, assignmentId: string, score: number): Promise<void> {
  await db.transaction(async () => {
    await requireAssignment(db, assignmentId);
    await db.run('update assignments set forecast_score = ?, dirty = dirty + 1 where id = ?', [
      score,
      assignmentId,
    ]);
  });
}

/** Forecasts work that is not in Schoology yet, as a placeholder assignment. */
export async function addForecast(db: SqlDb, id: string, forecast: NewForecast): Promise<void> {
  await db.transaction(async () => {
    const category = await first<{ id: string }>(
      db,
      'select id from categories where id = ? and deleted = 0',
      [forecast.categoryId],
    );
    if (!category) {
      throw new NotFoundError('That category is no longer in your gradebook.');
    }
    const next = await first<{ position: number }>(
      db,
      'select coalesce(max(position), 0) + 1 as position from assignments where category_id = ?',
      [forecast.categoryId],
    );
    await db.run(
      `insert into assignments (id, category_id, title, due_date, max_score, forecast_score,
         is_placeholder, source, position, dirty)
       values (?, ?, ?, ?, ?, ?, 1, 'manual', ?, 1)`,
      [
        id,
        forecast.categoryId,
        forecast.title,
        forecast.dueDate ?? null,
        forecast.maxScore,
        forecast.forecastScore,
        next?.position ?? 1,
      ],
    );
  });
}

/** Deletes a forecast-only item, or clears the forecast on a real assignment. */
export async function removeForecast(db: SqlDb, assignmentId: string): Promise<void> {
  await db.transaction(async () => {
    const row = await requireAssignment(db, assignmentId);
    if (row.is_placeholder === 1) {
      await deleteRow(db, 'assignments', assignmentId);
    } else {
      await db.run('update assignments set forecast_score = null, dirty = dirty + 1 where id = ?', [
        assignmentId,
      ]);
    }
  });
}

// -----------------------------------------------------------------------------
// Manual entry (F06): classes, categories and assignments typed in by hand
// -----------------------------------------------------------------------------

export type CourseFields = { name: string; teacher: string | null; gradingMode: GradingMode };
export type NewPeriod = { name: string; kind: PeriodKind };
export type CategoryFields = { name: string; weight: number | null; dropLowest: number };
/** A grading period's name and weight (for an exam: its share of the semester grade). */
export type PeriodFields = { name: string; weight: number | null };
export type AssignmentFields = {
  title: string;
  dueDate: string | null;
  maxScore: number;
  /** `null` = not graded yet. */
  actualScore: number | null;
  excused: boolean;
  extraCredit: boolean;
};

async function nextPosition(db: SqlDb, table: SyncTable, parentColumn?: string, parentId?: string) {
  const where = parentColumn ? `where ${parentColumn} = ?` : '';
  const row = await first<{ position: number }>(
    db,
    `select coalesce(max(position), 0) + 1 as position from ${table} ${where}`,
    parentId ? [parentId] : [],
  );
  return row?.position ?? 1;
}

async function requireRow(db: SqlDb, table: SyncTable, id: string, what: string) {
  const row = await first<{ id: string }>(db, `select id from ${table} where id = ? and deleted = 0`, [id]);
  if (!row) {
    throw new NotFoundError(`That ${what} is no longer in your gradebook.`);
  }
}

/** Adds an empty class with its grading periods. `newId` makes each row's id. */
export async function addCourse(
  db: SqlDb,
  newId: () => string,
  fields: CourseFields,
  periods: NewPeriod[],
): Promise<string> {
  const courseId = newId();
  await db.transaction(async () => {
    await db.run(
      `insert into courses (id, name, teacher, grading_mode, position, source, dirty)
       values (?, ?, ?, ?, ?, 'manual', 1)`,
      [courseId, fields.name, fields.teacher, fields.gradingMode, await nextPosition(db, 'courses')],
    );
    for (const [index, p] of periods.entries()) {
      await db.run(
        `insert into grading_periods (id, course_id, name, kind, position, dirty)
         values (?, ?, ?, ?, ?, 1)`,
        [newId(), courseId, p.name, p.kind, index + 1],
      );
    }
  });
  return courseId;
}

export async function updateCourse(db: SqlDb, courseId: string, fields: CourseFields): Promise<void> {
  await db.transaction(async () => {
    await requireRow(db, 'courses', courseId, 'class');
    await db.run(
      'update courses set name = ?, teacher = ?, grading_mode = ?, dirty = dirty + 1 where id = ?',
      [fields.name, fields.teacher, fields.gradingMode, courseId],
    );
  });
}

/**
 * Deletes a class and everything in it. Its upcoming items stay and show as
 * unfiled. Their link is cleared when the delete reaches the cloud (the cloud's
 * foreign key does the same), so a class that comes back because another
 * device edited it keeps its items (see sync/changes.ts).
 */
export async function deleteCourse(db: SqlDb, courseId: string): Promise<void> {
  await db.transaction(async () => {
    await requireRow(db, 'courses', courseId, 'class');
    await deleteRow(db, 'courses', courseId);
  });
}

export async function addCategory(
  db: SqlDb,
  id: string,
  periodId: string,
  fields: CategoryFields,
): Promise<void> {
  await db.transaction(async () => {
    await requireRow(db, 'grading_periods', periodId, 'grading period');
    await db.run(
      `insert into categories (id, period_id, name, weight, drop_lowest, position, dirty)
       values (?, ?, ?, ?, ?, ?, 1)`,
      [
        id,
        periodId,
        fields.name,
        fields.weight,
        fields.dropLowest,
        await nextPosition(db, 'categories', 'period_id', periodId),
      ],
    );
  });
}

export async function updateCategory(db: SqlDb, id: string, fields: CategoryFields): Promise<void> {
  await db.transaction(async () => {
    await requireRow(db, 'categories', id, 'category');
    await db.run(
      'update categories set name = ?, weight = ?, drop_lowest = ?, dirty = dirty + 1 where id = ?',
      [fields.name, fields.weight, fields.dropLowest, id],
    );
  });
}

/** Renames a grading period or changes its weight (F06, F10). */
export async function updatePeriod(db: SqlDb, id: string, fields: PeriodFields): Promise<void> {
  await db.transaction(async () => {
    await requireRow(db, 'grading_periods', id, 'grading period');
    await db.run('update grading_periods set name = ?, weight = ?, dirty = dirty + 1 where id = ?', [
      fields.name,
      fields.weight,
      id,
    ]);
  });
}

/** Deletes a category and its assignments. */
export async function deleteCategory(db: SqlDb, id: string): Promise<void> {
  await db.transaction(async () => {
    await requireRow(db, 'categories', id, 'category');
    await deleteRow(db, 'categories', id);
  });
}

export async function addAssignment(
  db: SqlDb,
  id: string,
  categoryId: string,
  fields: AssignmentFields,
): Promise<void> {
  await db.transaction(async () => {
    await requireRow(db, 'categories', categoryId, 'category');
    await db.run(
      `insert into assignments (id, category_id, title, due_date, max_score, actual_score,
         excused, extra_credit, source, position, dirty)
       values (?, ?, ?, ?, ?, ?, ?, ?, 'manual', ?, 1)`,
      [
        id,
        categoryId,
        fields.title,
        fields.dueDate,
        fields.maxScore,
        fields.actualScore,
        bool(fields.excused),
        bool(fields.extraCredit),
        await nextPosition(db, 'assignments', 'category_id', categoryId),
      ],
    );
  });
}

/**
 * Changes an assignment. Giving a forecast-only item a real score turns it
 * into a regular assignment (the server allows no score on a placeholder).
 */
export async function updateAssignment(db: SqlDb, id: string, fields: AssignmentFields): Promise<void> {
  await db.transaction(async () => {
    const row = await requireAssignment(db, id);
    const isPlaceholder = row.is_placeholder === 1 && fields.actualScore === null;
    await db.run(
      `update assignments set title = ?, due_date = ?, max_score = ?, actual_score = ?,
         excused = ?, extra_credit = ?, is_placeholder = ?, dirty = dirty + 1
       where id = ?`,
      [
        fields.title,
        fields.dueDate,
        fields.maxScore,
        fields.actualScore,
        bool(fields.excused),
        bool(fields.extraCredit),
        bool(isPlaceholder),
        id,
      ],
    );
  });
}

export async function deleteAssignment(db: SqlDb, id: string): Promise<void> {
  await db.transaction(async () => {
    await requireAssignment(db, id);
    await deleteRow(db, 'assignments', id);
  });
}

/** One assignment read off a screenshot, going into `categoryId` (F04). */
export type ScreenshotRow = {
  categoryId: string;
  title: string;
  dueDate: string | null;
  maxScore: number;
  /** `null` = not graded yet. */
  actualScore: number | null;
  excused: boolean;
};

export type ScreenshotSaveResult = { added: number; updated: number };

const sameTitle = (title: string) => title.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * Saves rows read off a screenshot (F04). A row whose category already has an
 * assignment with the same name updates that assignment's score (so scanning
 * the same page again does not add copies); the rest are added. Forecasts are
 * kept; a real score replaces a forecast-only placeholder. A score already
 * saved is kept when the new row has none: the reader may have missed it. Two
 * rows with the same name stay two assignments.
 */
export async function saveScreenshotRows(
  db: SqlDb,
  newId: () => string,
  rows: ScreenshotRow[],
): Promise<ScreenshotSaveResult> {
  return db.transaction(async () => {
    const result: ScreenshotSaveResult = { added: 0, updated: 0 };
    const saved = new Set<string>();
    for (const row of rows) {
      await requireRow(db, 'categories', row.categoryId, 'category');
      const existing = (
        await db.all<{ id: string; title: string; is_placeholder: number }>(
          'select id, title, is_placeholder from assignments where category_id = ? and deleted = 0',
          [row.categoryId],
        )
      ).find((a) => !saved.has(a.id) && sameTitle(a.title) === sameTitle(row.title));
      if (existing) {
        const placeholder = existing.is_placeholder === 1 && row.actualScore === null;
        await db.run(
          `update assignments set max_score = ?, actual_score = coalesce(?, actual_score), excused = ?, is_placeholder = ?,
             due_date = coalesce(?, due_date), dirty = dirty + 1
           where id = ?`,
          [row.maxScore, row.actualScore, bool(row.excused), bool(placeholder), row.dueDate, existing.id],
        );
        saved.add(existing.id);
        result.updated++;
      } else {
        const id = newId();
        saved.add(id);
        await db.run(
          `insert into assignments (id, category_id, title, due_date, max_score, actual_score,
             excused, source, position, dirty)
           values (?, ?, ?, ?, ?, ?, ?, 'screenshot', ?, 1)`,
          [
            id,
            row.categoryId,
            row.title,
            row.dueDate,
            row.maxScore,
            row.actualScore,
            bool(row.excused),
            await nextPosition(db, 'assignments', 'category_id', row.categoryId),
          ],
        );
        result.added++;
      }
    }
    return result;
  });
}

/** Rows changed on this phone and not yet in the cloud. */
export async function countPendingChanges(db: SqlDb): Promise<number> {
  let total = 0;
  for (const table of SYNC_TABLES) {
    const row = await first<{ n: number }>(db, `select count(*) as n from ${table} where dirty > 0`);
    total += row?.n ?? 0;
  }
  return total;
}

/** Whether there is anything besides the sample gradebook (worth uploading on sign-in). */
export async function hasOwnCourses(db: SqlDb): Promise<boolean> {
  const row = await first<{ n: number }>(
    db,
    "select count(*) as n from courses where deleted = 0 and source <> 'sample'",
  );
  return (row?.n ?? 0) > 0;
}

export async function getMeta(db: SqlDb, key: string): Promise<string | null> {
  const row = await first<{ value: string | null }>(db, 'select value from meta where key = ?', [key]);
  return row?.value ?? null;
}

export async function setMeta(db: SqlDb, key: string, value: string | null): Promise<void> {
  if (value === null) {
    await db.run('delete from meta where key = ?', [key]);
  } else {
    await db.run('insert into meta (key, value) values (?, ?) on conflict (key) do update set value = excluded.value', [
      key,
      value,
    ]);
  }
}
