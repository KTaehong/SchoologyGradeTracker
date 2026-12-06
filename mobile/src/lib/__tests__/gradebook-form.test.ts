import { describe, expect, it } from '@jest/globals';

import {
  categoryWeightHint,
  categoryNameProblem,
  categoryWeightProblem,
  numberText,
  validateAssignment,
  validateCategory,
  validateCourse,
  validatePeriod,
} from '../gradebook-form';

describe('validateCourse', () => {
  it('trims the fields and treats an empty teacher as none', () => {
    expect(validateCourse({ name: '  AP Biology ', teacher: '  ', gradingMode: 'weighted' })).toEqual({
      ok: true,
      value: { name: 'AP Biology', teacher: null, gradingMode: 'weighted' },
    });
  });

  it('needs a name of at most 200 characters', () => {
    expect(validateCourse({ name: ' ', teacher: '', gradingMode: 'points' }).ok).toBe(false);
    expect(validateCourse({ name: 'x'.repeat(201), teacher: '', gradingMode: 'points' }).ok).toBe(false);
  });
});

describe('validateCategory', () => {
  it('reads the weight and drop-lowest', () => {
    expect(validateCategory({ name: 'Tests', weight: '40%', dropLowest: '1' })).toEqual({
      ok: true,
      value: { name: 'Tests', weight: 40, dropLowest: 1 },
    });
  });

  it('allows an empty weight and drop-lowest', () => {
    expect(validateCategory({ name: 'Tests', weight: '', dropLowest: '' })).toEqual({
      ok: true,
      value: { name: 'Tests', weight: null, dropLowest: 0 },
    });
  });

  it.each([
    [{ name: '', weight: '40', dropLowest: '' }],
    [{ name: 'Tests', weight: 'forty', dropLowest: '' }],
    [{ name: 'Tests', weight: '40', dropLowest: '1.5' }],
    [{ name: 'Tests', weight: '40', dropLowest: '-1' }],
  ])('rejects %p', (form) => {
    expect(validateCategory(form).ok).toBe(false);
  });
});

describe('validateAssignment', () => {
  const form = {
    title: ' Lab 3 ',
    actualScore: '18',
    maxScore: '20',
    dueDate: '',
    excused: false,
    extraCredit: false,
  };

  it('builds the assignment', () => {
    expect(validateAssignment(form)).toEqual({
      ok: true,
      value: {
        title: 'Lab 3',
        actualScore: 18,
        maxScore: 20,
        dueDate: null,
        excused: false,
        extraCredit: false,
      },
    });
  });

  it('treats an empty score as not graded yet', () => {
    const result = validateAssignment({ ...form, actualScore: ' ', dueDate: '2026-10-20' });
    expect(result.ok && result.value).toMatchObject({ actualScore: null, dueDate: '2026-10-20' });
  });

  it('allows 0 points possible only for extra credit (as the server does)', () => {
    expect(validateAssignment({ ...form, maxScore: '0' }).ok).toBe(false);
    // The cloud stores two decimals: 0.001 would be 0 there.
    expect(validateAssignment({ ...form, maxScore: '0.001' }).ok).toBe(false);
    expect(validateAssignment({ ...form, maxScore: '0.01', actualScore: '' }).ok).toBe(true);
    expect(validateAssignment({ ...form, maxScore: '0', actualScore: '2', extraCredit: true }).ok).toBe(true);
  });

  it.each([
    [{ title: '' }],
    [{ maxScore: '' }],
    [{ actualScore: 'A' }],
    [{ dueDate: 'next week' }],
    [{ dueDate: '2026-02-30' }],
  ])('rejects %p', (change) => {
    expect(validateAssignment({ ...form, ...change }).ok).toBe(false);
  });
});

describe('numberText', () => {
  it('shows a number, or nothing', () => {
    expect(numberText(40)).toBe('40');
    expect(numberText(null)).toBe('');
    expect(numberText(undefined)).toBe('');
  });
});

describe('a mistyped assignment score', () => {
  const form = { title: 'Quiz', actualScore: '1000', maxScore: '10', dueDate: '', excused: false, extraCredit: false };

  it('refuses a score far above the points possible', () => {
    const result = validateAssignment(form);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toMatch(/far more than the 10 points/);
  });

  it('allows bonus points and extra credit', () => {
    expect(validateAssignment({ ...form, actualScore: '12' }).ok).toBe(true);
    expect(validateAssignment({ ...form, actualScore: '50', extraCredit: true }).ok).toBe(true);
  });
});

describe('validatePeriod', () => {
  it('reads the name and weight; an empty weight is none', () => {
    expect(validatePeriod({ name: ' Final ', weight: '25%', isExam: true })).toEqual({
      ok: true,
      value: { name: 'Final', weight: 25 },
    });
    expect(validatePeriod({ name: 'Q1', weight: '', isExam: false })).toEqual({
      ok: true,
      value: { name: 'Q1', weight: null },
    });
  });

  it('needs a name, and an exam weight of at most 100', () => {
    expect(validatePeriod({ name: ' ', weight: '', isExam: false }).ok).toBe(false);
    expect(validatePeriod({ name: 'Final', weight: '120', isExam: true }).ok).toBe(false);
    expect(validatePeriod({ name: 'Q1', weight: '120', isExam: false }).ok).toBe(true);
    expect(validatePeriod({ name: 'Q1', weight: 'abc', isExam: false }).ok).toBe(false);
  });
});

describe('categoryWeightHint', () => {
  it('warns that a category with no weight will not count while others have one', () => {
    expect(categoryWeightHint('Q1', '', [{ weight: 60 }, { weight: 30 }])).toBe(
      'The other categories in Q1 have weights (90%). Without a weight, this one will not count.',
    );
  });

  it('warns that categories with no weight stop counting once one has a weight', () => {
    expect(categoryWeightHint('Q1', '40', [{ weight: null }, { weight: null }])).toMatch(
      /^2 other categories have no weight, so it will not count/,
    );
    expect(categoryWeightHint('Q1', '40', [{ weight: 60 }, { weight: null }])).toMatch(/^1 other category has no weight/);
  });

  it('otherwise shows the total, or that empty weights count equally', () => {
    expect(categoryWeightHint('Q1', '40', [{ weight: 60 }])).toBe('The other categories in Q1 add up to 60%.');
    expect(categoryWeightHint('Q1', '', [{ weight: null }])).toMatch(/count equally/);
    expect(categoryWeightHint('Q1', '', [])).toMatch(/count equally/);
  });
});

describe('categoryWeightProblem', () => {
  it('says how far over 100% the period would be, and what to change', () => {
    expect(categoryWeightProblem('40', [{ weight: 70 }])).toBe(
      'Together with the other categories, this makes 110% (10% over 100). Lower this weight to 30 or less, or lower another category.',
    );
  });

  it('allows a total of exactly 100% or less', () => {
    expect(categoryWeightProblem('30', [{ weight: 70 }])).toBeNull();
    expect(categoryWeightProblem('25', [{ weight: 70 }])).toBeNull();
  });

  it('is not fooled by decimals that add up to 100', () => {
    expect(categoryWeightProblem('33.34', [{ weight: 33.33 }, { weight: 33.33 }])).toBeNull();
    expect(categoryWeightProblem('0.1', [{ weight: 99.9 }, { weight: 0 }])).toBeNull();
    expect(categoryWeightProblem('33.35', [{ weight: 33.33 }, { weight: 33.33 }])).toMatch(/100\.01%/);
  });

  it('counts an empty weight and categories without a weight as 0', () => {
    expect(categoryWeightProblem('', [{ weight: 70 }])).toBeNull();
    expect(categoryWeightProblem('30', [{ weight: 70 }, { weight: null }])).toBeNull();
  });

  it('leaves text that is not a number to the existing message', () => {
    expect(categoryWeightProblem('forty', [{ weight: 90 }])).toBeNull();
  });

  it('accepts a percent sign, like the form does', () => {
    expect(categoryWeightProblem('40%', [{ weight: 70 }])).toMatch(/makes 110%/);
  });

  it('asks to lower another category when the others are already over 100%', () => {
    expect(categoryWeightProblem('5', [{ weight: 120 }])).toBe(
      'Together with the other categories, this makes 125% (25% over 100). Lower another category: the others already add up to 120%.',
    );
  });
});

describe('categoryNameProblem', () => {
  const others = [{ name: 'Tests' }, { name: 'Homework' }];

  it('says the name is taken and suggests another', () => {
    expect(categoryNameProblem('Tests', others, 'Q1')).toBe(
      'You already have a category called "Tests" in Q1. Use a different name, for example "Tests 2".',
    );
  });

  it('ignores capitals and extra spaces', () => {
    expect(categoryNameProblem('  tests ', others, 'Q1')).toMatch(/already have a category called "tests"/);
    expect(categoryNameProblem('HOME   WORK', [{ name: 'home work' }], 'Q1')).not.toBeNull();
  });

  it('allows a new name, an empty name and a name in another period', () => {
    expect(categoryNameProblem('Quizzes', others, 'Q1')).toBeNull();
    expect(categoryNameProblem('   ', others, 'Q1')).toBeNull();
    // `others` only holds the period being edited, so Tests in Q2 is fine.
    expect(categoryNameProblem('Tests', [], 'Q2')).toBeNull();
  });
});
