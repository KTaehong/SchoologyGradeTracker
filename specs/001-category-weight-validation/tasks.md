---
description: "Task list for category weight and name validation"
---

# Tasks: Category Weight and Name Validation

**Input**: Design documents from `/specs/001-category-weight-validation/`

**Prerequisites**: plan.md, spec.md, research.md, data-model.md, contracts/category-form-messages.md

**Tests**: Required. Constitution Principle III: every behavior change ships with tests, and tests are written first and must fail before the code that fixes them.

**Paths**: all code paths are relative to the repo root; the app lives in `mobile/`.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can run in parallel (different files, no dependency)
- **[Story]**: US1, US2, US3 from spec.md

## Phase 1: Setup

- [x] T001 Rename the branch from `001-category-weight-validation` to `feat/category-weight-validation` (constitution: branch prefix), keeping `specs/001-category-weight-validation/` as is
- [x] T002 Run `npm ci`, then `npm run typecheck`, `npm run lint` and `npm test` in `mobile/` to confirm a clean baseline

## Phase 2: Foundational

- [x] T003 Add a shared normalizer for category names (trim, collapse spaces, lowercase) and a helper that sums weights in hundredths, in `mobile/src/lib/gradebook-form.ts` (research.md items 3 and 4). Both are used by US1 and US2, so they come first.

**Checkpoint**: helpers exist; stories can start.

## Phase 3: User Story 1 - Weights over 100% are caught (P1) 🎯 MVP

**Goal**: a total over 100% in a grading period shows a message while typing and blocks saving.

**Independent test**: period at 70%, type 40 as a new weight: message says 110% and 10 over, Save disabled; change to 30: message gone, saves.

### Tests first (must fail before the code)

- [x] T004 [P] [US1] Unit tests for `categoryWeightProblem` in `mobile/src/lib/__tests__/gradebook-form.test.ts`: over 100; exactly 100; below 100 allowed; 33.33+33.33+33.34 is not over; empty weight; non-number text returns null; null weights in others count 0; editing excludes the category's own saved weight (spec scenarios 1, 3, 4; FR-001 to FR-004, FR-008)
- [x] T005 [P] [US1] Screen test in `mobile/src/screens/__tests__/category-form.test.tsx` (awaiting `render` and `fireEvent`): message appears while typing, Save disabled, message disappears when the weight is lowered, no message for a points-based class (FR-002, FR-003, FR-010)

### Implementation

- [x] T006 [US1] Implement `categoryWeightProblem(weightText, others)` in `mobile/src/lib/gradebook-form.ts` with the message from research.md item 7
- [x] T007 [US1] In `mobile/src/app/category-form.tsx`, call it on each render for weighted classes, show the message under the weight field with `accessibilityRole="alert"` and a text lead-in, and disable Save while it shows (the route file stays routes-only)

**Checkpoint**: US1 works and is testable alone.

## Phase 4: User Story 2 - Duplicate names are caught (P2)

**Goal**: a category name that repeats inside a grading period shows a message while typing and blocks saving.

**Independent test**: period has "Tests"; type "tests" in a new category: message, Save disabled; type "Quizzes": saves.

### Tests first

- [x] T008 [P] [US2] Unit tests for `categoryNameProblem` in `mobile/src/lib/__tests__/gradebook-form.test.ts`: exact match, different case, extra spaces, own name when editing is fine, same name in another period is fine (others only contains the same period), empty name returns null (FR-005 to FR-009)
- [x] T009 [P] [US2] Extend `mobile/src/screens/__tests__/category-form.test.tsx`: name message shows while typing, Save disabled, works for a points-based class too (FR-010)

### Implementation

- [x] T010 [US2] Implement `categoryNameProblem(name, others, periodName)` in `mobile/src/lib/gradebook-form.ts`
- [x] T011 [US2] Show the name message under the name field in `mobile/src/app/category-form.tsx` with `accessibilityRole="alert"`, and disable Save while it shows

**Checkpoint**: US1 and US2 both work.

## Phase 5: User Story 3 - Existing problems stay fixable (P3)

**Goal**: a period already over 100% or with a repeated name shows the messages when a category is opened, and deleting is never blocked.

**Independent test**: with a saved period at 120%, open a category: message shows; lower the weight and save; delete still works.

- [x] T012 [P] [US3] Screen tests in `mobile/src/screens/__tests__/category-form.test.tsx`: opening a category in a period already at 120% shows the message; the Delete button is enabled and works while a message shows (FR-012)
- [x] T013 [US3] Confirm in `mobile/src/app/category-form.tsx` that Delete is not tied to the disabled state; fix if it is

## Phase 6: Polish and verification

- [x] T014 Extend the category steps in `mobile/e2e/gradebook.e2e.ts`: weights over 100% and a repeated name are explained and blocked, then fixed and saved
- [x] T015 [P] Update the category form edge cases in `docs/features.md` (constitution: user-facing change updates docs in the same PR)
- [x] T016 Run `npm run typecheck`, `npm run lint`, `npm test` (includes `test:cloud`), `npm run test:e2e`, `npm run test:monkey` in `mobile/`; record results for the PR description
- [ ] T017 Check with a screen reader label pass and large text on the new messages (accessibility rule), and have 2 people who did not build the app fix a flagged weight and name from the message alone (SC-004)
- [ ] T018 Open the PR from `feat/category-weight-validation` to `main` with what, why, how tested (including e2e and monkey results); do not merge, the owner decides

## Dependencies

- T001, T002 first. T003 blocks T004 to T013.
- US1 (T004 to T007) and US2 (T008 to T011) both edit `category-form.tsx` and the same test files, so do them one after the other (US1 first), not in parallel.
- T012 and T013 after US1 and US2. T014 to T018 last.
- Within a story: tests, see them fail, then implementation.
