# Implementation Plan: Category Weight and Name Validation

**Branch**: `001-category-weight-validation` | **Date**: 2026-12-06 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/001-category-weight-validation/spec.md`

## Summary

The add/edit category screen lets a student save weights that total over 100% in a grading period and names that repeat within a period. We add two small pure functions to `mobile/src/lib/gradebook-form.ts`, one for the weight total and one for the name. The screen calls them on every keystroke, shows the message under the matching field, and blocks saving while a message shows. No schema, server, sync or grade-engine change is needed.

## Technical Context

**Language/Version**: TypeScript (strict), React Native with Expo SDK 58, Node 22.13+

**Primary Dependencies**: Existing only (`expo-router`, React Native). No new dependency.

**Storage**: None added. Reads the categories already held by `useGradebook()` (on-device SQLite). No migration.

**Testing**: Jest unit tests in `mobile/src/lib/__tests__/gradebook-form.test.ts`; React Native Testing Library for the screen; Playwright `npm run test:e2e` and `npm run test:monkey` (local, per `.claude/skills/test-like-a-user`). `npm run typecheck`, `npm run lint`, `npm test` must pass.

**Target Platform**: iOS and Android phones (and the web build used by Playwright)

**Project Type**: mobile-app (`mobile/`) with a Supabase backend (untouched here)

**Performance Goals**: message updates on each keystroke; a period has a handful of categories, so the check is trivial

**Constraints**: works offline; no change to grade calculation; plain student-friendly messages; screen-reader and large-text friendly; information not conveyed by color alone

**Scale/Scope**: 1 screen (`mobile/src/app/category-form.tsx`), 1 logic file, 1 test file, 1 e2e file, 1 doc page

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design.*
Constitution v1.0.1 (`.specify/memory/constitution.md`).

| Principle | Result | Notes |
|-----------|--------|-------|
| I. Offline-first, layered | PASS | Logic goes in `src/lib` (a logic module); the route `src/app/category-form.tsx` only renders and calls it. No route-folder helpers or tests. No network, no new DB access. |
| II. One set of grade rules, in two places | PASS (not triggered) | No grade function changes, so no server counterpart is needed. The sum is a form check, not grade math; it follows the existing `categoryWeightHint`, which already lives in the form logic. `test:cloud` still runs and must pass. |
| III. Tested before merge | PASS | Unit tests for both functions (written first), a screen test, and e2e plus monkey runs. PR description will state e2e/monkey results. No new table or function, so no SQL test. |
| IV. Security and privacy | PASS | No new data collected or sent, no secrets, no table or function added, so `docs/privacy-policy.md` is unchanged. |
| V. Migrations append-only | PASS (not triggered) | No migration. The server has no unique or sum constraint on categories, and we do not add one (see research.md). |
| VI. Simple, boring, minimal | PASS | Two small functions and a message block. No dependency, abstraction, table or option. Server enforcement is left out on purpose. |
| Code quality | PASS | `@/` imports, kebab-case files, strict TS, doc comments explain why. New messages have an `accessibilityRole="alert"` and a text prefix, not only color. |
| Documentation | PASS | `docs/features.md` (category form edge cases) updated in the same PR. `CLAUDE.md` and `mobile/README.md` need no change (no layout change). |
| Version control | PASS | Branch is `001-category-weight-validation`, which does not use the `feat/` style prefix. **Deviation, recorded:** Spec Kit names the branch from the spec folder. Rename to `feat/category-weight-validation` before opening the PR. The PR goes to `main`, never a direct commit. |

No unjustified violations, so Complexity Tracking is empty.

## Project Structure

### Documentation (this feature)

```text
specs/001-category-weight-validation/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/
│   └── category-form-messages.md
├── checklists/requirements.md
└── tasks.md             # created by /speckit-tasks
```

### Source Code (repository root)

```text
mobile/
├── src/
│   ├── app/category-form.tsx                  # render messages, block save (routes only)
│   ├── lib/gradebook-form.ts                  # new: categoryNameProblem, categoryWeightProblem
│   ├── lib/__tests__/gradebook-form.test.ts   # new unit tests
│   └── screens/__tests__/category-form.test.tsx  # new screen test (tests live outside src/app)
└── e2e/gradebook.e2e.ts                       # extend category steps
docs/features.md                               # category form edge cases
```

**Structure Decision**: Use the existing `mobile/` layout. Pure logic in `src/lib`, UI in the existing route. The screen test goes in `src/screens/__tests__` because `src/app/` may hold routes only (Principle I). If importing the route from there is awkward, the form body may move to a component in `src/screens/`; that is decided during implementation and only if needed.

## Complexity Tracking

None. (The branch-name deviation is recorded in the Constitution Check.)
