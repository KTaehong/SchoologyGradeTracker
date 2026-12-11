# Data Model: Category Weight and Name Validation

No stored data changes. No table, column, migration or sync change.

## Existing entities used (read-only)

- **GradeCourse** (`mobile/src/engine/types.ts`): `gradingMode` is `weighted` or points-based.
- **GradePeriod**: has `categories`.
- **GradeCategory**: `id`, `name`, `weight` (number or null).

## Derived values (computed on screen, never stored)

| Value | Definition |
|-------|-----------|
| `others` | Categories of the same period, minus the category being edited |
| `weightTotal` | Typed weight (0 if empty) + the `weight` of each of `others` (null counts 0), in hundredths |
| `weightProblem` | Set when the course is weighted, the typed weight is a valid number, and `weightTotal` > 100 |
| `nameProblem` | Set when the trimmed, lowercased name equals that of any of `others` |

## Validation rules

- A weight total of 100 or less is valid, including below 100.
- An empty or invalid weight is left to `validateCategory`'s existing messages.
- Names are compared inside one period only.
