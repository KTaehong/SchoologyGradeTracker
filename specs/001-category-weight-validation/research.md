# Research: Category Weight and Name Validation

No `NEEDS CLARIFICATION` items remained in the Technical Context. The decisions below record the design choices.

## 1. Where the check runs
- **Decision**: In `mobile/src/lib/gradebook-form.ts`, as pure functions fed with the other categories of the same period, which the screen already computes (`others`).
- **Rationale**: Matches `validateCategory` and `categoryWeightHint`; easy to unit test; works offline; keeps layers clean (Principle I).
- **Alternatives**: Check inside the store on save (too late for live messages); server check (the app is offline-first, and a rejected sync is a worse experience).

## 2. Server enforcement
- **Decision**: None. No migration.
- **Rationale**: `supabase/migrations/20260924000200_gradebook.sql` only has `weight >= 0`. Adding a constraint would break syncing of existing or imported data and would require a live migration and owner approval (Principle V). The spec puts it out of scope. Principle VI says keep it minimal.
- **Alternatives**: A unique index on (period, lower(name)): rejected, risk to existing rows.

## 3. Summing weights safely
- **Decision**: Add weights in hundredths (round each to 2 decimals, add as integers, compare with 10000) so 33.33 + 33.33 + 33.34 equals exactly 100.
- **Rationale**: The database stores `numeric(6,2)`. Floating-point addition could report 100.00000000000001 as over 100.
- **Alternatives**: Epsilon compare: works but is less obvious to test.

## 4. Name matching
- **Decision**: Trim, collapse inner whitespace, and compare lowercase. Use the same normalization on both sides.
- **Rationale**: Spec FR-005 ("tests", " Tests "). Locale-specific casing is not needed for class category names.

## 5. How the message and the block are shown
- **Decision**: A text line under the field with `accessibilityRole="alert"` and a "Problem:"-style lead-in plus the danger color. The Save button is disabled while a message shows, and the message says why.
- **Rationale**: Constitution requires screen-reader support and not conveying information by color alone. A disabled button with a visible reason is clearer than a tap that fails.
- **Alternatives**: Show the error only after tapping Save (rejected by the spec: it must appear while typing).

## 6. Existing bad data
- **Decision**: The weight total for the message uses the other categories' saved weights plus the typed weight, so a period already over 100% shows the message. Deleting is a separate path and is not blocked.
- **Rationale**: Spec Story 3, FR-012.

## 7. Messages
- Weight: `Together with the other categories, this makes {total}% ({over}% over 100). Lower this weight to {max} or less, or lower another category.`
- Name: `You already have a category called "{name}" in {period}. Use a different name, for example "{name} 2".`
