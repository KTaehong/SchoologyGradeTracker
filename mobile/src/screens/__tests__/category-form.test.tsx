/**
 * The add/edit category screen checks the whole grading period while the
 * student types: weights that add up to more than 100% block saving.
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';

import CategoryFormScreen from '@/app/category-form';
import type { GradeCategory, GradeCourse } from '@/engine/types';
import { ThemePreferenceProvider } from '@/theme/theme-preference';

const mockSaveCategory = jest.fn<(target: unknown, fields: unknown) => Promise<void>>();
const mockDeleteCategory = jest.fn<(id: string) => Promise<void>>();
let mockParams: { courseId: string; periodId?: string; categoryId?: string };
let mockCourse: GradeCourse;

jest.mock('expo-router', () => ({
  Stack: { Screen: () => null },
  router: { canGoBack: () => false, back: jest.fn() },
  useLocalSearchParams: () => mockParams,
}));
jest.mock('@/lib/dialogs', () => ({
  // Say "yes" to the confirmation straight away.
  confirmAction: (_title: string, _message: string, _label: string, action: () => void) => action(),
}));
jest.mock('@/data/gradebook-store', () => ({
  useGradebook: () => ({
    state: { status: 'ready' },
    saveCategory: mockSaveCategory,
    deleteCategory: mockDeleteCategory,
  }),
  useCourse: () => mockCourse,
}));

const category = (id: string, name: string, weight: number | null): GradeCategory => ({
  id,
  name,
  weight,
  dropLowest: 0,
  position: 0,
  assignments: [],
});

function course(gradingMode: 'weighted' | 'points', categories: GradeCategory[]): GradeCourse {
  return {
    id: 'c1',
    name: 'Biology',
    teacher: null,
    gradingMode,
    position: 0,
    periods: [{ id: 'q1', name: 'Q1', kind: 'quarter', semester: 1, weight: null, position: 0, categories }],
  };
}

async function open(params: typeof mockParams) {
  mockParams = params;
  await render(
    <ThemePreferenceProvider>
      <CategoryFormScreen />
    </ThemePreferenceProvider>,
  );
}

const saveButton = (label: string) => screen.getByRole('button', { name: label });

beforeEach(() => {
  jest.clearAllMocks();
  mockCourse = course('weighted', [category('a', 'Tests', 70)]);
});

describe('weights over 100%', () => {
  it('explains the total while typing and blocks saving, then lets go when it is fixed', async () => {
    await open({ courseId: 'c1', periodId: 'q1' });
    await fireEvent.changeText(screen.getByLabelText('Category name'), 'Homework');
    await fireEvent.changeText(screen.getByLabelText(/^Weight/), '40');

    expect(await screen.findByText(/this makes 110% \(10% over 100\)/)).toBeTruthy();
    expect(saveButton('Add category').props.accessibilityState.disabled).toBe(true);

    await fireEvent.changeText(screen.getByLabelText(/^Weight/), '30');
    expect(screen.queryByText(/over 100/)).toBeNull();
    expect(saveButton('Add category').props.accessibilityState.disabled).toBe(false);
  });

  it('allows a total below 100%', async () => {
    await open({ courseId: 'c1', periodId: 'q1' });
    await fireEvent.changeText(screen.getByLabelText(/^Weight/), '25');
    expect(screen.queryByText(/over 100/)).toBeNull();
  });

  it('does not count the saved weight of the category being edited', async () => {
    mockCourse = course('weighted', [category('a', 'Tests', 70), category('b', 'Quizzes', 30)]);
    await open({ courseId: 'c1', categoryId: 'a' });
    await fireEvent.changeText(screen.getByLabelText(/^Weight/), '70');
    expect(screen.queryByText(/over 100/)).toBeNull();
    await fireEvent.changeText(screen.getByLabelText(/^Weight/), '75');
    expect(screen.getByText(/this makes 105%/)).toBeTruthy();
  });

  it('does not check weights in a points-based class', async () => {
    mockCourse = course('points', [category('a', 'Tests', 70)]);
    await open({ courseId: 'c1', periodId: 'q1' });
    expect(screen.queryByLabelText(/^Weight/)).toBeNull();
    expect(saveButton('Add category').props.accessibilityState.disabled).toBe(false);
  });
});

describe('repeated names', () => {
  it('explains a repeated name while typing and blocks saving', async () => {
    await open({ courseId: 'c1', periodId: 'q1' });
    await fireEvent.changeText(screen.getByLabelText('Category name'), 'tests');
    expect(await screen.findByText(/Problem: You already have a category called "tests" in Q1/)).toBeTruthy();
    expect(saveButton('Add category').props.accessibilityState.disabled).toBe(true);

    await fireEvent.changeText(screen.getByLabelText('Category name'), 'Quizzes');
    expect(screen.queryByText(/already have a category/)).toBeNull();
    expect(saveButton('Add category').props.accessibilityState.disabled).toBe(false);
  });

  it('does not report the category being edited as a copy of itself', async () => {
    await open({ courseId: 'c1', categoryId: 'a' });
    expect(screen.queryByText(/already have a category/)).toBeNull();
    expect(saveButton('Save changes').props.accessibilityState.disabled).toBe(false);
  });

  it('also checks names in a points-based class', async () => {
    mockCourse = course('points', [category('a', 'Tests', null)]);
    await open({ courseId: 'c1', periodId: 'q1' });
    await fireEvent.changeText(screen.getByLabelText('Category name'), 'Tests');
    expect(await screen.findByText(/already have a category called "Tests"/)).toBeTruthy();
    expect(saveButton('Add category').props.accessibilityState.disabled).toBe(true);
  });
});

describe('problems that were already saved', () => {
  beforeEach(() => {
    // 70 + 50 = 120%, and two categories with one name.
    mockCourse = course('weighted', [category('a', 'Tests', 70), category('b', 'Tests', 50)]);
  });

  it('shows the over-100% message when a category is opened, and it can be fixed by lowering the weight', async () => {
    await open({ courseId: 'c1', categoryId: 'a' });
    expect(screen.getByText(/this makes 120% \(20% over 100\)/)).toBeTruthy();
    expect(screen.getByText(/already have a category called "Tests"/)).toBeTruthy();
    expect(saveButton('Save changes').props.accessibilityState.disabled).toBe(true);

    await fireEvent.changeText(screen.getByLabelText('Category name'), 'Quizzes');
    await fireEvent.changeText(screen.getByLabelText(/^Weight/), '50');
    expect(screen.queryByText(/Problem:/)).toBeNull();
    await fireEvent.press(saveButton('Save changes'));
    await waitFor(() => expect(mockSaveCategory).toHaveBeenCalledTimes(1));
  });

  it('never blocks deleting a category', async () => {
    mockDeleteCategory.mockResolvedValue(undefined);
    await open({ courseId: 'c1', categoryId: 'a' });
    expect(saveButton('Save changes').props.accessibilityState.disabled).toBe(true);
    expect(saveButton('Delete category').props.accessibilityState.disabled).toBe(false);
    await fireEvent.press(saveButton('Delete category'));
    await waitFor(() => expect(mockDeleteCategory).toHaveBeenCalledWith('a'));
  });
});
