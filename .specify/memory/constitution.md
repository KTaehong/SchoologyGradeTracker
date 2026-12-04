# Schoology Grade Tracker Constitution

A student grades app: React Native + Expo (TypeScript) on the phone, a hosted
Supabase project (Postgres, Auth, Realtime) behind it. This constitution binds
every human and AI-agent change to the repository.

## Core Principles

### I. Offline-First, Layered Architecture
The phone is the source of truth for what the student sees. Code MUST keep
these layers separate: routes (`src/app`), screens and components
(`src/screens`, `src/components`), and the logic modules (`src/api`, `src/sync`,
`src/db`, `src/engine`, `src/import`, `src/lib`). Logic modules MUST NOT import
from screens, components or routes. The gradebook MUST work with no network;
changes reach Supabase only through the sync engine (`docs/sync.md`). Files in
`src/app/` become routes, so they MUST contain routes only (screen tests and
helpers live elsewhere). The SQLite database MUST be opened only through
`src/db/open-database.ts`. Generated folders (`ios/`, `android/`) MUST NOT be
edited; change `app.json` instead.
*Rationale:* students use the app on bad Wi-Fi; layering keeps sync, grading and
UI independently testable.

### II. One Set of Grade Rules, Kept in Two Places
Grade calculation exists on the phone (`mobile/src/engine/`) and on the server
(the grade functions defined in `supabase/migrations/`, e.g. the grade engine
and grade API migrations). Both MUST agree, and any change to one MUST be made
to the other in the same pull request; any new migration that defines or changes
a grade function counts as a server-side change. `npm run test:cloud`
compares them on random gradebooks and MUST pass. UI code MUST NOT contain its
own grade math.
*Rationale:* a grade that differs between phone and server destroys trust.

### III. Tested Before Merge (NON-NEGOTIABLE)
Every behavior change ships with a test in the same pull request:
- Logic: Jest unit tests in the `__tests__/` folder next to the code.
- Screens: React Native Testing Library (`render`, `fireEvent`, `renderHook`
  are async in v14, so tests MUST `await` them).
- Database: every new table or function gets its own SQL test in
  `supabase/tests/`. These run against every migration on real Postgres
  (`supabase/tests/run_local.sh`, and the `database` job in CI); the Jest sync
  tests (`npm run test:cloud`) run the migrations in PGlite.
- User-visible flows (screens, forms, sign-in, sync): also `npm run test:e2e`
  and `npm run test:monkey` (Playwright), per `.claude/skills/test-like-a-user`.
  These run locally, not in CI, so the PR description MUST state that they were
  run and their result.

A bug fix MUST start with a test that fails without the fix. `npm run typecheck`,
`npm run lint` and `npm test` MUST pass locally before committing and in CI.

### IV. Security and Privacy by Default (NON-NEGOTIABLE)
Student grades are sensitive data. Therefore:
- Only the Supabase URL and the **publishable** key may be committed
  (`mobile/.env`). The secret/service_role key, database passwords, test-account
  credentials and tokens MUST NEVER appear in the repository, logs or chat;
  credentials live in git-ignored `.env.local`.
- Every table MUST have row-level security. Signed-out callers (`anon`) MUST have
  no access to any table, view or function except `applied_migrations()`. Every
  migration that adds a function MUST revoke execute from `public, anon`;
  `supabase/tests/api_security_test.sql` MUST pass.
- The on-device gradebook MUST stay encrypted (SQLCipher, key in SecureStore) in
  native builds.
- Data collected MUST match `docs/privacy-policy.md`; a change that collects new
  data MUST update that policy first.

*Rationale:* the audience includes minors; a leak is not recoverable.

### V. Migrations Are Append-Only
Database changes are new files in `supabase/migrations/` named
`YYYYMMDDHHMMSS_name.sql`. An applied migration MUST NEVER be edited. A
migration MUST be applied to the live project (steps in
`docs/database/README.md`) before the app code that needs it is merged;
`node supabase/check_live_migrations.mjs` MUST report none missing. Applying to
the live project requires the project owner's explicit approval each time.

### VI. Simple, Boring, Minimal
Prefer the smallest change that meets the requirement. A new dependency, layer,
table or abstraction MUST be justified in the spec or PR description. Do not add
features, options or code for hypothetical needs. Remove dead code and unused
tables rather than leaving them.

## Code Quality and Conventions

- TypeScript `strict` MUST stay on; `any` and `@ts-ignore` need a one-line
  justification comment. Use the `@/` path alias for imports from `src/`.
- ESLint (`eslint-config-expo`) MUST be clean; formatting follows the existing
  files (2-space indent, single quotes, semicolons).
- Names: components and types `PascalCase`, functions and variables `camelCase`,
  files `kebab-case` (matching the existing tree), SQL objects `snake_case`.
- Comments explain *why*, not what. Public engine and sync functions get a short
  doc comment describing inputs, outputs and failure behavior.
- UI strings are plain, student-friendly English; errors tell the student what
  to do next.
- New UI MUST be usable with a screen reader and large text: interactive
  elements have accessibility labels and roles, and information is never
  conveyed by color alone.

## Dependencies

- Expo packages MUST be installed with `npx expo install` so versions match the
  current Expo SDK (58). Upgrading the SDK is its own pull request.
- `package-lock.json` MUST be committed; CI uses `npm ci`. `npm audit` is not run
  in CI, so it MUST be run in `mobile/` before each release and before any
  dependency change, and known vulnerabilities MUST be fixed or justified in the
  PR. Entries in the `overrides` block of `package.json` MUST stay pinned to
  locked versions and be removed when no longer needed.
- Prefer Expo/React Native first-party modules and the existing stack
  (`@supabase/supabase-js`, `expo-sqlite`) over new libraries. Packages that
  store or transmit student data MUST be reviewed against Principle IV.
- The app and its tooling MUST run on Node.js 22.13 or newer
  (`engines` in `mobile/package.json`; CI pins Node 22).

## Documentation

- `CLAUDE.md` is the runtime guide for AI agents and MUST stay in step with the
  rules here. `mobile/README.md` documents code layout; `docs/sync.md` and
  `docs/database/README.md` document sync and the database.
- A change that alters sync, the schema, security rules, setup steps or
  user-facing behavior MUST update the matching document in the same pull
  request.
- Each pull request description states what changed, why, and how it was tested.

## Version Control and Review

- `main` changes only through a pull request from a new branch (never commit to
  `main`, never push more commits onto a branch whose PR is already merged).
  Branch names use a prefix such as `feat/`, `fix/`, `chore/`, `docs/`.
- CI (`.github/workflows/checks.yml`: typecheck, lint, tests, database tests)
  MUST be green before merge; the `Checks` jobs SHOULD be set as required status
  checks on `main` in GitHub branch protection. Commits are small, with
  imperative-mood subjects.
- Every pull request needs review (human, or AI review followed by the owner's
  approval) against this constitution. The owner decides each merge; approval
  for one PR does not carry to another.
- Local-only files MUST NOT be committed: weekly-status PDFs, coverage output
  and `.env.local`; `.gitignore` enforces this.

## Governance

This constitution supersedes other practices. Amendments are made by pull
request that edits this file, explains the reason, and updates dependent docs
(`CLAUDE.md`, templates). Versioning is semantic: MAJOR for removing or
redefining a principle, MINOR for adding a principle or materially expanding
guidance, PATCH for wording fixes. Any plan or spec produced with Spec Kit MUST
include a check against these principles; violations MUST be fixed or recorded
with a justification before implementation. Reviewers verify compliance on every
pull request.

**Version**: 1.0.1 | **Ratified**: 2026-12-01 | **Last Amended**: 2026-12-03
