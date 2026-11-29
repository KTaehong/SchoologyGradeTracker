import { Stack, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';

import { EmptyState } from '@/components/empty-state';
import { FormError, FormSheet } from '@/components/form-sheet';
import { KeepVisible } from '@/components/keyboard-scroll';
import { Loading } from '@/components/loading';
import { ThemedText } from '@/components/themed-text';
import { Button, TextField } from '@/components/ui';
import { useCourse, useGradebook } from '@/data/gradebook-store';
import { DEFAULT_EXAM_WEIGHT } from '@/engine/grade-engine';
import type { GradeCourse, GradePeriod } from '@/engine/types';
import { numberText, validatePeriod } from '@/lib/gradebook-form';
import { useSave } from '@/lib/use-save';

type Params = { courseId: string; periodId: string };

/** Rename a grading period or change its weight; for an exam, how much it counts (F06, F10). */
export default function PeriodFormScreen() {
  const { courseId, periodId } = useLocalSearchParams<Params>();
  const { state } = useGradebook();
  const course = useCourse(courseId);

  if (state.status === 'loading') {
    return <Loading />;
  }
  const period = course?.periods.find((p) => p.id === periodId);
  if (!course || !period) {
    return (
      <FormSheet>
        <EmptyState title="Not found" message="It may have been deleted on another device." />
      </FormSheet>
    );
  }
  return <PeriodForm course={course} period={period} />;
}

/** What the weight of this period means, in the student's words. */
function weightHelp(course: GradeCourse, period: GradePeriod): string {
  if (period.kind === 'semester_exam') {
    return `How much the exam counts in its semester grade. Empty means ${DEFAULT_EXAM_WEIGHT}%. Check the syllabus.`;
  }
  if (course.periods.some((p) => p.kind === 'semester_exam')) {
    return 'This class has semester exams, so its graded quarters count equally and this weight is not used.';
  }
  const others = course.periods.filter((p) => p.id !== period.id);
  if (others.some((p) => p.weight !== null)) {
    return 'Share of the course grade. Grading periods with no weight do not count while another one has a weight.';
  }
  return 'Share of the course grade. Leave it empty if you don’t know: periods with no weight count equally.';
}

function PeriodForm({ course, period }: { course: GradeCourse; period: GradePeriod }) {
  const isExam = period.kind === 'semester_exam';
  const [name, setName] = useState(period.name);
  const [weight, setWeight] = useState(numberText(period.weight));
  const { updatePeriod } = useGradebook();
  const { busy, error, setError, save } = useSave();

  const submit = () => {
    const result = validatePeriod({ name, weight, isExam });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    save(() => updatePeriod(period.id, result.value));
  };

  return (
    <FormSheet>
      <Stack.Screen options={{ title: isExam ? 'Edit exam' : 'Edit grading period' }} />
      <ThemedText themeColor="textSecondary">{course.name}</ThemedText>
      <TextField label="Name" value={name} onChangeText={setName} placeholder="Q1" />
      <TextField
        label={isExam ? 'Exam weight (% of the semester grade)' : 'Weight (% of the course grade)'}
        value={weight}
        onChangeText={setWeight}
        keyboardType="decimal-pad"
        placeholder={isExam ? String(DEFAULT_EXAM_WEIGHT) : '25'}
      />
      <ThemedText type="small" themeColor="textSecondary">
        {weightHelp(course, period)}
      </ThemedText>
      <KeepVisible>
        <FormError error={error} />
        <Button
          label={busy ? 'Saving…' : 'Save changes'}
          variant="primary"
          disabled={busy}
          onPress={submit}
        />
      </KeepVisible>
    </FormSheet>
  );
}
