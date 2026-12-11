/**
 * Checks the manual-entry forms (F06) — class, category, assignment — so the
 * student sees a clear message before anything is saved. The limits match the
 * Supabase tables, so a saved row always syncs.
 */
import type { AssignmentFields, CategoryFields, CourseFields, NewPeriod, PeriodFields } from '@/db/gradebook-repo';
import type { GradingMode } from '@/data/types';

import { DUE_DATE_ERROR, parseDueDate } from './due-date';
import { farOverMaxError, isFarOverMax, parseScore, type FormResult } from './forecast-form';

/** How the school year is split. Names follow Schoology, so semesters are inferred (Q1/Q2 → 1). */
export const PERIOD_PRESETS: { label: string; periods: NewPeriod[] }[] = [
  { label: 'Whole year', periods: [{ name: 'Year', kind: 'other' }] },
  {
    label: 'Quarters',
    periods: ['Q1', 'Q2', 'Q3', 'Q4'].map((name) => ({ name, kind: 'quarter' })),
  },
  {
    label: 'Quarters + exams',
    periods: [
      { name: 'Q1', kind: 'quarter' },
      { name: 'Q2', kind: 'quarter' },
      { name: 'Midterm', kind: 'semester_exam' },
      { name: 'Q3', kind: 'quarter' },
      { name: 'Q4', kind: 'quarter' },
      { name: 'Final', kind: 'semester_exam' },
    ],
  },
];

export type CourseForm = { name: string; teacher: string; gradingMode: GradingMode };

export function validateCourse(form: CourseForm): FormResult<CourseFields> {
  const name = form.name.trim();
  if (!name) {
    return { ok: false, error: 'Give the class a name, for example "AP Biology".' };
  }
  if (name.length > 200) {
    return { ok: false, error: 'The class name is too long (200 characters at most).' };
  }
  const teacher = form.teacher.trim();
  if (teacher.length > 200) {
    return { ok: false, error: "The teacher's name is too long (200 characters at most)." };
  }
  return { ok: true, value: { name, teacher: teacher || null, gradingMode: form.gradingMode } };
}

export type CategoryForm = { name: string; weight: string; dropLowest: string };

/** An empty weight is allowed: when no category has a weight, they all count equally. */
export function validateCategory(form: CategoryForm): FormResult<CategoryFields> {
  const name = form.name.trim();
  if (!name) {
    return { ok: false, error: 'Give the category a name, for example "Tests".' };
  }
  if (name.length > 100) {
    return { ok: false, error: 'The category name is too long (100 characters at most).' };
  }

  let weight: number | null = null;
  if (form.weight.trim()) {
    weight = parseScore(form.weight.replace('%', ''));
    if (weight === null || weight > 1000) {
      return { ok: false, error: 'Write the weight as a percent, for example 40, or leave it empty.' };
    }
  }

  let dropLowest = 0;
  if (form.dropLowest.trim()) {
    const parsed = parseScore(form.dropLowest);
    if (parsed === null || !Number.isInteger(parsed) || parsed > 100) {
      return { ok: false, error: 'Drop lowest must be a whole number, for example 0, 1 or 2.' };
    }
    dropLowest = parsed;
  }
  return { ok: true, value: { name, weight, dropLowest } };
}

export type PeriodForm = { name: string; weight: string; isExam: boolean };

/**
 * A grading period's name and weight. An exam's weight is its share of the
 * semester grade (empty = the default 20%), so it is at most 100.
 */
export function validatePeriod(form: PeriodForm): FormResult<PeriodFields> {
  const name = form.name.trim();
  if (!name) {
    return { ok: false, error: 'Give the grading period a name, for example "Q1".' };
  }
  if (name.length > 100) {
    return { ok: false, error: 'The name is too long (100 characters at most).' };
  }
  let weight: number | null = null;
  if (form.weight.trim()) {
    weight = parseScore(form.weight.replace('%', ''));
    if (weight === null || weight > (form.isExam ? 100 : 1000)) {
      return {
        ok: false,
        error: form.isExam
          ? 'Write the exam weight as a percent from 0 to 100, for example 20, or leave it empty.'
          : 'Write the weight as a percent, for example 25, or leave it empty.',
      };
    }
  }
  return { ok: true, value: { name, weight } };
}

/**
 * The note under a category's weight. A category with no weight does not count
 * while another category in the same period has one (grade-engine.ts,
 * effectiveWeights), so say so before the student saves.
 */
export function categoryWeightHint(
  periodName: string,
  weightText: string,
  others: { weight: number | null }[],
): string {
  const weighted = others.filter((c) => c.weight !== null);
  const total = weighted.reduce((sum, c) => sum + (c.weight ?? 0), 0);
  const hasWeight = weightText.trim().length > 0;
  if (weighted.length > 0 && !hasWeight) {
    return `The other categories in ${periodName} have weights (${formatTotal(total)}%). Without a weight, this one will not count.`;
  }
  const unweighted = others.length - weighted.length;
  if (hasWeight && unweighted > 0) {
    return `${unweighted} other ${unweighted === 1 ? 'category has' : 'categories have'} no weight, so it will not count. Give each category its weight.`;
  }
  if (weighted.length > 0) {
    return `The other categories in ${periodName} add up to ${formatTotal(total)}%.`;
  }
  return 'Leave it empty if you don’t know: categories with no weight count equally.';
}

const formatTotal = (n: number) => String(Number(n.toFixed(2)));

/** "  Home   Work " and "home work" are the same name to the student. */
const sameNameKey = (name: string) => name.trim().replace(/\s+/g, ' ').toLowerCase();

/**
 * The message under a category's name when another category of the same
 * grading period already has it, or null. `others` are that period's other
 * categories, without the one being edited, so a category is never a copy of
 * itself. The same name in another period is fine.
 */
export function categoryNameProblem(name: string, others: { name: string }[], periodName: string): string | null {
  const key = sameNameKey(name);
  if (!key || !others.some((c) => sameNameKey(c.name) === key)) {
    return null;
  }
  const typed = name.trim();
  return `You already have a category called "${typed}" in ${periodName}. Use a different name, for example "${typed} 2".`;
}

/** Weights are stored with two decimals, so add them as whole hundredths: 33.33 + 33.33 + 33.34 is exactly 100. */
const hundredths = (percent: number) => Math.round(percent * 100);

/**
 * The message under a category's weight when the weights of its grading period
 * would add up to more than 100%, or null. An empty weight, text that is not a
 * number (validateCategory explains that) and a total of 100% or less are fine.
 * `others` are the period's other categories, without the one being edited, so
 * its own saved weight is never counted twice.
 */
export function categoryWeightProblem(weightText: string, others: { weight: number | null }[]): string | null {
  const typed = weightText.trim() ? parseScore(weightText.replace('%', '')) : null;
  if (typed === null) {
    return null;
  }
  const othersTotal = others.reduce((sum, c) => sum + hundredths(c.weight ?? 0), 0);
  const total = othersTotal + hundredths(typed);
  if (total <= 10000) {
    return null;
  }
  const lead = `Together with the other categories, this makes ${formatTotal(total / 100)}% (${formatTotal((total - 10000) / 100)}% over 100).`;
  if (othersTotal > 10000) {
    return `${lead} Lower another category: the others already add up to ${formatTotal(othersTotal / 100)}%.`;
  }
  return `${lead} Lower this weight to ${formatTotal((10000 - othersTotal) / 100)} or less, or lower another category.`;
}

export type AssignmentForm = {
  title: string;
  /** Empty = not graded yet. */
  actualScore: string;
  maxScore: string;
  /** Optional, as typed: `11/23`, `Nov 23`, `2026-11-23`… (see parseDueDate). */
  dueDate: string;
  excused: boolean;
  extraCredit: boolean;
};

export function validateAssignment(form: AssignmentForm): FormResult<AssignmentFields> {
  const title = form.title.trim();
  if (!title) {
    return { ok: false, error: 'Give the assignment a name, for example "Lab 3".' };
  }
  if (title.length > 300) {
    return { ok: false, error: 'The assignment name is too long (300 characters at most).' };
  }
  const maxScore = parseScore(form.maxScore);
  // The cloud keeps two decimals, so less than 0.01 would be stored as 0 there.
  if (maxScore === null || (maxScore < 0.01 && !form.extraCredit)) {
    return { ok: false, error: 'Points possible must be a number of at least 0.01.' };
  }
  let actualScore: number | null = null;
  if (form.actualScore.trim()) {
    actualScore = parseScore(form.actualScore);
    if (actualScore === null) {
      return { ok: false, error: 'Enter the points you got, for example 18 or 18.5 — or leave it empty.' };
    }
  }
  if (maxScore > 999999 || (actualScore ?? 0) > 999999) {
    return { ok: false, error: 'That score is too large.' };
  }
  if (actualScore !== null && !form.extraCredit && isFarOverMax(actualScore, maxScore)) {
    return { ok: false, error: farOverMaxError(maxScore) };
  }
  const dueDate = parseDueDate(form.dueDate);
  if (dueDate === null) {
    return { ok: false, error: DUE_DATE_ERROR };
  }
  return {
    ok: true,
    value: {
      title,
      actualScore,
      maxScore,
      dueDate: dueDate || null,
      excused: form.excused,
      extraCredit: form.extraCredit,
    },
  };
}

/** Starting form text for a number that may be missing. */
export const numberText = (value: number | null | undefined) =>
  value === null || value === undefined ? '' : String(value);
