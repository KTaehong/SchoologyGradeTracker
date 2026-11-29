# Database design — Schoology Grade Tracker

The cloud database behind **cloud sync (F14)**. It stores each student's
account and gradebook, computes grades with the same rules as the app, and keeps
every student's data private to them.

- **Host:** [Supabase](https://supabase.com) — managed PostgreSQL you can query
  with SQL, with built-in sign-in (email, phone, Google, Apple, Microsoft).
- **SQL:** [`supabase/migrations/`](../../supabase/migrations/) (run in order).
- **Tests:** [`supabase/tests/gradebook_test.sql`](../../supabase/tests/gradebook_test.sql)
  and [`grade_api_test.sql`](../../supabase/tests/grade_api_test.sql).
- **Sample data:** [`supabase/seed.sql`](../../supabase/seed.sql).
- **Class demo queries:** [`demo.sql`](demo.sql).

Feature IDs (F01–F14) refer to [`../mvp.md`](../mvp.md).

---

## 1. Features the database supports

| # | Feature | App feature | Where it lives |
|---|---|---|---|
| 1 | **Student account**: name, email, phone, username | F14 | `profiles` |
| 2 | **Sign-in methods**: email + password, phone code, Google, Apple, Microsoft | F14 | Supabase Auth + `login_methods` |
| 3 | **Face ID / fingerprint unlock** per device | F14 | `user_devices` |
| 4 | **Many students**, each seeing only their own data | all | `student_id` on every row + row-level security |
| 5 | **Gradebook**: course → grading period → category → assignment | F02, F03, F13 | `courses`, `grading_periods`, `categories`, `assignments` |
| 6 | **Grade calculation**: weighted and points courses, excused, ungraded, extra credit, drop-lowest, letter scale | F07 | columns on the tables above + `course_grades` view |
| 7 | **Forecast grades**: enter the score you expect | F08 | `assignments.forecast_score` |
| 8 | **Forecasts for work not posted yet** | F08 | `assignments.is_placeholder` |
| 9 | **Replace a forecast with the actual grade** | F08 | `assignments.actual_score` + `record_actual_score()` |
| 10 | **Current vs. projected grade** | F02, F08 | `course_grades` view |
| 11 | **Forecast accuracy**: how close were my forecasts? | extra | `forecast_accuracy` view |
| 12 | **Score history**: every grade and forecast change | extra | `score_history` |
| 13 | **What do I need on the final?** | F09 | `required_score()` + `grade_targets` |
| 14 | **Semester grades** (Q1 + Q2 + midterm, Q3 + Q4 + final) | F10 | `grading_periods.kind` / `semester` + `semester_grade_summary` view |
| 15 | **Letter-grade scales** (default US +/-, custom per student) | F07 | `grading_scales`, `grading_scale_bands` |
| 16 | **Import history** (screenshot, saved report, manual, sample) | F04, F05, F06 | `imports`, `assignments.source` |
| 17 | **Upcoming assignments** from the iCal feed | F11 | `upcoming_items` |
| 18 | **Settings**: theme, default exam weight | F01, F10, F12 | `user_settings` |
| 19 | **Sync bookkeeping**: which device pushed last | F14 | `sync_state`, `user_devices.last_synced_at` |
| 20 | **Sample gradebook** to explore the app | F01 | `load_sample_gradebook()` |
| 21 | **Grade engine API**: grades snapshot and manual forecasts over HTTP | F02, F03, F08, F14 | `get_grades()`, `add_forecast()`, `set_forecast()`, `remove_forecast()` |

---

## 2. Entity-relationship diagram

```mermaid
erDiagram
    AUTH_USERS ||--|| PROFILES : "has"
    PROFILES ||--o{ LOGIN_METHODS : "signs in with"
    PROFILES ||--o{ USER_DEVICES : "uses"
    PROFILES ||--|| USER_SETTINGS : "has"
    PROFILES ||--o| SYNC_STATE : "has"
    PROFILES ||--o{ COURSES : "takes"
    PROFILES ||--o{ IMPORTS : "runs"
    PROFILES ||--o{ GRADING_SCALES : "defines"
    PROFILES ||--o{ UPCOMING_ITEMS : "has due"
    GRADING_SCALES ||--o{ GRADING_SCALE_BANDS : "has"
    GRADING_SCALES |o--o{ COURSES : "grades"
    COURSES ||--o{ GRADING_PERIODS : "has"
    COURSES ||--o| GRADE_TARGETS : "has"
    COURSES |o--o{ UPCOMING_ITEMS : "owns"
    GRADING_PERIODS ||--o{ CATEGORIES : "has"
    CATEGORIES ||--o{ ASSIGNMENTS : "has"
    IMPORTS |o--o{ ASSIGNMENTS : "created"
    ASSIGNMENTS ||--o{ SCORE_HISTORY : "logs"
    ASSIGNMENTS |o--o{ GRADE_TARGETS : "solved for"
    USER_DEVICES |o--o{ SYNC_STATE : "pushed last"

    PROFILES {
        uuid id PK "= auth.users.id"
        text full_name
        text username UK
        text email
        text phone
        text school_name
        smallint graduation_year
    }
    LOGIN_METHODS {
        uuid student_id PK
        enum provider PK "email, phone, google, apple, azure"
        timestamptz linked_at
    }
    USER_DEVICES {
        uuid id PK
        uuid student_id FK
        text installation_id
        text device_name
        enum platform "ios, android, web"
        enum biometric_kind "face_id, touch_id, ..."
        boolean biometric_unlock_enabled
        timestamptz last_synced_at
    }
    USER_SETTINGS {
        uuid student_id PK
        enum theme "system, light, dark"
        numeric default_exam_weight "20"
        timestamptz onboarding_completed_at
    }
    SYNC_STATE {
        uuid student_id PK
        bigint revision
        timestamptz last_pushed_at
        uuid last_pushed_device_id FK
    }
    GRADING_SCALES {
        uuid id PK
        uuid student_id FK "NULL = built-in"
        text name
    }
    GRADING_SCALE_BANDS {
        uuid scale_id PK
        text letter PK
        numeric min_percent
    }
    COURSES {
        uuid id PK
        uuid student_id FK
        text name
        text teacher
        enum grading_mode "weighted, points"
        uuid grading_scale_id FK
        text school_year
        enum source
        timestamptz archived_at
    }
    GRADING_PERIODS {
        uuid id PK
        uuid course_id FK
        uuid student_id FK
        text name "Q1, Midterm Exam"
        enum kind "quarter, semester_exam, other"
        smallint semester "1 or 2"
        numeric weight
    }
    CATEGORIES {
        uuid id PK
        uuid period_id FK
        uuid student_id FK
        text name
        numeric weight
        smallint drop_lowest
    }
    ASSIGNMENTS {
        uuid id PK
        uuid category_id FK
        uuid student_id FK
        text title
        date due_date
        numeric max_score
        numeric actual_score "real grade"
        numeric forecast_score "expected grade"
        boolean excused
        boolean extra_credit
        boolean is_placeholder
        enum source
        uuid import_id FK
    }
    SCORE_HISTORY {
        bigint id PK
        uuid assignment_id FK
        enum kind "actual, forecast"
        numeric old_score
        numeric new_score
        timestamptz changed_at
    }
    GRADE_TARGETS {
        uuid id PK
        uuid course_id FK
        numeric target_percent
        uuid solve_for_assignment_id FK
    }
    IMPORTS {
        uuid id PK
        uuid student_id FK
        enum source "manual, screenshot, report, sample"
        text file_name
        int rows_imported
    }
    UPCOMING_ITEMS {
        uuid id PK
        uuid student_id FK
        uuid course_id FK "NULL = Unfiled"
        text external_uid
        text title
        timestamptz due_at
        text url
    }
```

`created_at` / `updated_at` columns are left out of the diagram.

---

## 3. Key design decisions

### Accounts and sign-in
- **Supabase Auth owns sign-in.** Passwords, OAuth tokens, and phone codes live
  in Supabase's `auth.users` table, never in our tables. When someone signs up,
  a trigger creates their `profiles`, `user_settings`, and `login_methods` rows.
- **Sign-in methods:** email + password (or magic link), phone one-time code,
  **Google**, **Apple** (required by the App Store when other social logins are
  offered), and **Microsoft** (many schools use Office 365). A student can link
  several; `login_methods` lists them.
- **Face ID / fingerprint is not a sign-in method.** The phone checks the face or
  finger, then unlocks the Supabase session already saved in the Keychain /
  Keystore. The database only stores which devices have it turned on
  (`user_devices.biometric_unlock_enabled`).
- **Email and phone** come from Supabase Auth and are copied into `profiles`.
  Students change them through Supabase Auth, which verifies the new address,
  so they cannot edit those columns directly.

### Many students, kept apart
- Every table has a `student_id`, and **row-level security (RLS)** allows a
  signed-in student to read and write only rows where `student_id` is their own
  id. This holds for the app, the API, and the views.
- Child tables use **composite foreign keys** such as
  `(period_id, student_id) → grading_periods (id, student_id)`. So even a
  correctly labeled row cannot hang off another student's course.

### Forecasts and actual grades
Each assignment has **two score columns**:

| Column | Meaning |
|---|---|
| `actual_score` | The real grade from Schoology (import or manual entry). `NULL` = not graded yet. |
| `forecast_score` | The grade the student expects. `NULL` = no forecast. |

- **Current grade** uses `actual_score` only, which matches Schoology.
- **Projected grade** uses `actual_score`, or `forecast_score` when there is no
  actual score yet.
- **Replacing a forecast with the actual grade** means setting `actual_score`
  (`record_actual_score()` does this). The actual grade then wins everywhere,
  and the forecast is **kept**, so `forecast_accuracy` can compare them.
  `score_history` logs every change.
- **Work that is not in Schoology yet** (next unit's test, the midterm) is a
  placeholder assignment: `is_placeholder = true` with only a forecast. When the
  real grade arrives, the placeholder becomes a normal assignment.
- The app's **What-If (F08)** stays on the phone, as the spec says. What-If
  changes are temporary and never touch the database. Forecasts are the saved
  version.

### Grade calculation
The app computes grades on the phone (F07), so it works offline. The database
repeats the same rules in SQL functions so grades can be queried and checked:

- **Category** = earned ÷ possible over its graded items. Excused and ungraded
  items are left out. Extra credit adds earned points only. `drop_lowest` drops
  the lowest-percent items, but always keeps at least one.
- **Period**: in a weighted course, the weighted average of the categories that
  have grades, with weights re-normalized over those categories only. In a
  points course, all points pooled.
- **Semester (F10)** = the semester's graded quarters averaged (each counts
  equally), blended with the exam by its weight (default 20%). A missing exam
  drops out.
- **Course** = the weighted average of graded periods. For courses with
  semester exams, it is the average of the semester grades instead.
- **Letter** from `grading_scale_bands`, using the default US +/- scale unless
  the course names another.
- When no row at a level has a weight, all rows at that level count equally.

`required_score(assignment, target%)` answers F09 by searching for the lowest
score that reaches the target. It reports `already_secured` or `not_possible`
when appropriate.

### Privacy
- **The iCal feed URL is not stored in the database.** It contains a
  password-equivalent token, so it stays in the phone's secure storage (F11).
  Only the fetched agenda items are synced.
- **No Schoology credentials are stored anywhere.** Grades arrive through
  screenshots, saved reports, or manual entry (F04–F06).

---

## 4. Table reference

| Table | One row per… | Notes |
|---|---|---|
| `profiles` | student | `username` is unique, lowercase, 3–30 chars; `phone` is E.164 (`+12065550123`). |
| `login_methods` | linked sign-in method | Kept in step with `auth.users` by a trigger; read-only for students. |
| `user_devices` | installed app | `biometric_unlock_enabled` needs a `biometric_kind`. |
| `user_settings` | student | Theme, default exam weight, onboarding done. |
| `sync_state` | student | `revision` goes up by one on every push; devices behind it pull. |
| `grading_scales` | letter scale | `student_id NULL` = built-in (US +/-). |
| `grading_scale_bands` | letter in a scale | `A- ≥ 90`, `B+ ≥ 87`, … |
| `courses` | class | `grading_mode` is `weighted` or `points`. |
| `grading_periods` | quarter or exam | `kind = semester_exam` for midterms/finals; `semester` is 1 or 2. |
| `categories` | section in a period | `weight` in percent; `drop_lowest`. |
| `assignments` | assignment | `actual_score`, `forecast_score`, `excused`, `extra_credit`, `is_placeholder`. |
| `score_history` | score change | Written by a trigger; read-only for students. |
| `grade_targets` | course with a target | Target percent and the item to solve for. |
| `imports` | committed import | Source, file name, row count. |
| `upcoming_items` | due item from the feed | `course_id NULL` = "Unfiled". |

The five synced tables (`courses` … `upcoming_items`) also have `revision` (the
sync counter) and `edited_at` (when a phone last changed the row; the newer edit
wins, see `docs/sync.md`).

**Views** (all respect RLS): `course_grades`, `period_grade_summary`,
`category_grade_summary`, `semester_grade_summary`, `forecast_accuracy`.

**Functions:** `course_percent`, `period_grades`, `category_grades`,
`semester_grades`, `letter_for`, `required_score`, `record_actual_score`,
`load_sample_gradebook`.

**API functions** (signed-in students only, see section 6): `get_grades`,
`add_forecast`, `set_forecast`, `remove_forecast`, plus the helpers
`course_grade_snapshot` and `require_student`.

---

## 5. Hosting on Supabase

### Why Supabase
| Need | Supabase |
|---|---|
| Relational database you can query with SQL | PostgreSQL, with a SQL editor in the dashboard |
| Student sign-in with OAuth | Supabase Auth: email, phone, Google, Apple, Microsoft |
| Many students, private data | Postgres row-level security, checked on every request |
| Works with the app | `@supabase/supabase-js` works in React Native / Expo |
| Cost | Free tier, enough for a class project (at the time of writing: 500 MB database, 50,000 monthly active users) |

Alternatives: **Neon** and **Railway** host Postgres too, but have no built-in
sign-in, so a separate auth service would be needed. **Firebase** has sign-in
but is not a relational SQL database.

### Set up the database (one time)
1. In the [Supabase dashboard](https://supabase.com/dashboard), open your
   project (or create one: pick a region near you and save the database
   password).
2. Open **SQL Editor → New query**. Paste and **Run** each file in
   [`supabase/migrations/`](../../supabase/migrations/), **in filename order**:
   1. `20260924000100_accounts.sql`
   2. `20260924000200_gradebook.sql`
   3. `20260924000300_grade_engine.sql`
   4. `20260924000400_sample_gradebook.sql`
   5. `20260929000500_grade_api.sql`
   6. `20261006000600_sync.sql` (cloud sync — see [`../sync.md`](../sync.md))
3. Check it: paste and run
   [`supabase/tests/gradebook_test.sql`](../../supabase/tests/gradebook_test.sql),
   then [`grade_api_test.sql`](../../supabase/tests/grade_api_test.sql), then
   [`sync_test.sql`](../../supabase/tests/sync_test.sql).
   Each creates two test students, checks the grade math, forecasts, and
   privacy rules, then **rolls back**, so nothing is left behind. If it ends
   with **Success**, every check passed; a failed check stops with an error
   that starts with `FAILED:`.
4. Open **Table Editor**: you should see the tables above.

*With the Supabase CLI instead:* `supabase link --project-ref <ref>` then
`supabase db push` runs the migrations in order.

### Turn on sign-in methods
**Authentication → Sign In / Providers:**
- **Email** — on by default.
- **Phone** — needs an SMS provider (for example Twilio).
- **Google**, **Apple**, **Azure (Microsoft)** — each needs a client ID and
  secret from that company's developer console (steps below).

Both Google and Microsoft send the student back to Supabase first, at the
**callback URL** shown on each provider's page in Supabase:
`https://<project-ref>.supabase.co/auth/v1/callback`.

**Google** (any Gmail or Google Workspace account):
1. [Google Cloud Console](https://console.cloud.google.com/) → create a project
   (for example "Grade Tracker").
2. **APIs & Services → OAuth consent screen**: user type **External**; app
   name, support email; scopes `openid`, `email`, `profile`. While the app is in
   **Testing**, add your own Gmail under **Test users** (only test users can sign in).
3. **APIs & Services → Credentials → Create credentials → OAuth client ID**:
   type **Web application**; under **Authorized redirect URIs** add the Supabase
   callback URL.
4. Copy the **Client ID** and **Client secret** into Supabase → **Authentication →
   Sign In / Providers → Google**, and turn it on.

**Microsoft** (personal Outlook/Hotmail accounts and school/work accounts):
1. [Azure portal](https://portal.azure.com/) → **Microsoft Entra ID → App
   registrations → New registration**.
2. Supported account types: **Accounts in any organizational directory and
   personal Microsoft accounts**. Redirect URI: platform **Web**, the Supabase
   callback URL.
3. **Certificates & secrets → New client secret**. Copy the secret's **Value**
   right away (it is shown once). Note when it expires.
4. In Supabase → **Azure**: Client ID = the **Application (client) ID**, Secret =
   the value from step 3. Leave **Azure Tenant URL** empty so any account works.
   The app asks for the `email` scope.
5. School accounts: many school Microsoft 365 tenants block apps their IT has not
   approved, and show "Need admin approval". That is a school setting, not a bug;
   personal Microsoft accounts and Google still work.

**Apple:** needs a paid Apple Developer account (Services ID + key). Deferred;
the app shows the Apple button on iPhone only.

The app opens these sign-ins in an in-app browser and must be allowed back in.
Under **Authentication → URL Configuration → Redirect URLs**, add:
- `gradetracker://auth/callback` (installed builds), and
- `exp://**` (while testing in Expo Go).

Each "Continue with …" button shows an error until its provider is turned on.

### Load the sample data
In **SQL Editor**, paste and **Run** [`supabase/seed.sql`](../../supabase/seed.sql).
It adds three demo students:

| Username | What they show |
|---|---|
| `ana_park` | 5 AP courses with forecasts. Calc: current 90.00 (A-), projected 89.00 (B+). |
| `ben_ortiz` | The same courses. Some forecasts are replaced by actual grades. Calc: 91.20 (A-). |
| `chris_lee` | One class built by hand, points grading. Chemistry: 80.77 (B-). |

Running the seed a second time does nothing. The demo students have no
password until `demo_accounts.sql` (below) is run, which gives them one.

The SQL editor runs as an admin and **bypasses RLS**, so it shows every
student's rows. The app, signed in as one student, sees only that student's rows.

### Demo accounts that can sign in
[`supabase/demo_accounts.sql`](../../supabase/demo_accounts.sql) adds three
more students who **can** sign in to the app, each with different courses:

| Username | Student | Courses |
|---|---|---|
| `maya_torres` | Maya Torres | AP Biology, AP Statistics, Honors English 11, AP World History (all A / A-) |
| `jordan_brooks` | Jordan Brooks | Algebra 2 (C-), Chemistry, US History, Spanish 2, Physical Education |
| `sam_nguyen` | Sam Nguyen | AP Computer Science A, AP Macroeconomics, Honors Physics, Studio Art |

In **SQL Editor**, paste the file, change the password on the line marked
`SET THE PASSWORD HERE`, and **Run**. All three accounts use that password.
Change it only in the SQL Editor; do not commit it. Running the file again
keeps the gradebooks and sets the password again.

The same run gives that password to the three seed students above, who sign
in with their email (`ana.park@example.com`, `ben.ortiz@example.com`,
`chris.lee@example.com`).

In the app, type the username and that password on the sign-in screen.
Supabase signs people in by email, so each demo account's email is
`<username>@demo.example.com`; the app adds that ending when a username (no
`@`) is typed. Usernames work for these demo accounts only: an account made in
the app signs in with its email.

### Demo in class
[`demo.sql`](demo.sql) has the queries, in three parts:
1. **Inspect the schema:** tables with row counts, columns, constraints,
   indexes, RLS policies, views, and functions.
2. **Query the data:** accounts, grades, course detail, semester grades,
   forecast accuracy, the score needed on the midterm, and upcoming items.
3. **Live change:** replace Ana's midterm forecast with an actual grade, and
   see her grade change. Query 3.4 resets it for the next demo.

**How to connect:**
- **Supabase SQL Editor** (browser, nothing to install). Sign in at
  [supabase.com/dashboard](https://supabase.com/dashboard), open the
  project, open **SQL Editor**, paste `demo.sql`, select one query, and
  press **Ctrl+Enter** (Cmd+Enter on a Mac).
- **Any SQL client** (psql, DBeaver, TablePlus, DataGrip). In the dashboard,
  click **Connect** and copy the **Session pooler** connection string. It
  works on IPv4 networks such as school Wi-Fi. For example:
  ```bash
  psql "postgresql://postgres.<project-ref>:<password>@aws-0-<region>.pooler.supabase.com:5432/postgres"
  ```
  Do not commit or show the password.

**Before class:**
- Free Supabase projects **pause after 7 days without activity**. Open the
  dashboard the day before class. If the project is paused, click
  **Restore project** and wait a few minutes.
- Run query 3.4 once, so that the live change starts from the forecast.
- Make sure the school network allows supabase.com, or use a phone hotspot.

### Connecting the app (T3.4)
The app needs the **Project URL** and the **anon public key** from
**Project Settings → API**. They are in [`mobile/.env`](../../mobile/.env),
which is committed so a fresh clone is connected. The anon key is safe in the
app because RLS protects the data. Never put the **service_role** key or the
database password in the app or in this repository.

### Applying a migration

Every new file in `supabase/migrations/` must also be applied to the live
project, **before** an app version that needs it is merged or built:

1. Run it against the live database inside `begin; … rollback;` with its test
   file from `supabase/tests/`, and check that every check prints `ok`.
2. Apply it (SQL editor, or the Supabase MCP `apply_migration`).
3. Make the live history use the file's version (the number before the first
   `_`), so `supabase db push` and the check below agree:
   `update supabase_migrations.schema_migrations set version = '<file version>'
   where name = '<name without version>';` (or `supabase migration repair`).
4. Run `api_security_test.sql` on live (it rolls back).

`node supabase/check_live_migrations.mjs` lists any file that is not applied
live. It reads the live history through the public RPC `applied_migrations()`
(migration 14), with the URL and public key in `mobile/.env`, so it needs no
secret. GitHub runs it on pull requests and pushes to `main` that change a
migration, and once a day (`.github/workflows/live-migrations.yml`).

### Running the tests locally (optional)
With PostgreSQL 15+ installed: `supabase/tests/run_local.sh`. It creates a
scratch database, adds a small stand-in for Supabase's `auth` schema, applies
the migrations, runs the test files, loads the seed twice, and runs `demo.sql`.

---

## 6. Grade engine API

Supabase publishes every function in `public` as an HTTP endpoint,
`POST {Project URL}/rest/v1/rpc/<name>`, with the arguments as a JSON body.
The app calls them through [`mobile/src/api/rpc.ts`](../../mobile/src/api/rpc.ts).
**No screen uses the grade API below:** the app computes grades on the phone. It
is kept for checking, and the tests call it through
`mobile/src/test-support/grades-api.ts`.

### Authentication
None of the endpoints take a user id or a token as an argument. The caller is
whoever the `Authorization: Bearer <access token>` header names:

1. The student signs in with Supabase Auth (`signInWithEmail` in
   `mobile/src/api/auth.ts`; Google and Apple use the same client).
2. supabase-js saves the session in the phone's secure storage (Keychain /
   Keystore, split into chunks because a session is larger than one secure
   value), refreshes the access token before it expires, and adds the header
   to **every** request on its own.
3. In SQL, `auth.uid()` reads the student id from that token. The functions run
   as the caller (SECURITY INVOKER), so row-level security limits them to the
   student's own rows.

So a new endpoint only needs `perform public.require_student();` at the top, a
`revoke execute … from public, anon`, and `call('<function>', { args })` in the
app. Nothing handles tokens by hand. `anon` has no access to any table, view or
function (`20261123000900_lock_down_api.sql`).

### Endpoints

| Function | Arguments | Returns |
|---|---|---|
| `get_grades` | `p_course_id` (optional) | `{ computed_at, courses: [course] }`. Every active course, or just the one asked for. |
| `add_forecast` | `p_category_id`, `p_title`, `p_max_score`, `p_forecast_score`, `p_due_date` (optional) | `{ assignment, course }`. Adds a placeholder assignment: a forecast for work not in Schoology yet. |
| `set_forecast` | `p_assignment_id`, `p_forecast_score` | `{ assignment, course }`. Sets or changes the forecast on any assignment. |
| `remove_forecast` | `p_assignment_id` | `{ assignment, course }`. Deletes a placeholder (`assignment` is `null`), or clears the forecast on a real assignment. |

Each `course` in a reply has the same shape, so the app can redraw right after
a forecast change without a second request:

```json
{
  "course_id": "…", "name": "AP Calculus BC", "teacher": "Ms. Rivera", "grading_mode": "weighted",
  "current":   { "percent": 90.00, "letter": "A-" },
  "projected": { "percent": 89.00, "letter": "B+" },
  "periods": [
    { "period_id": "…", "name": "Q1", "kind": "quarter", "semester": 1, "weight": null,
      "current_percent": 90.00, "projected_percent": 90.00,
      "categories": [
        { "category_id": "…", "name": "Tests", "weight": 50, "drop_lowest": 0,
          "current_percent": 90.00, "projected_percent": 90.00 } ] } ],
  "semesters": [
    { "semester": 1, "label": "Midterm", "exam_weight": 20,
      "current_percent": 90.00, "projected_percent": 89.00 } ],
  "ungraded": [
    { "assignment_id": "…", "period_id": "…", "category_id": "…", "title": "Quiz 2.2",
      "due_date": "2026-09-27", "max_score": 10, "forecast_score": 9, "is_placeholder": false } ]
}
```

`null` percents mean nothing is graded yet. `ungraded` lists the work with no
actual grade yet (excused work left out), with its forecast or `null`: the
items the student can forecast. Forecast changes are logged in `score_history`
like any other score change.

### Errors

| SQLSTATE | HTTP | `ApiError.kind` in the app | When |
|---|---|---|---|
| `28000` | 403 | `not_signed_in` | No signed-in student. |
| `P0002` | 404 | `not_found` | The course, category, or assignment does not exist or belongs to someone else. |
| `22023` | 400 | `invalid_input` | Blank title, points possible ≤ 0, negative forecast. |

### Try it without the app
```bash
curl "$SUPABASE_URL/rest/v1/rpc/get_grades" \
  -H "apikey: $SUPABASE_ANON_KEY" \
  -H "Authorization: Bearer $ACCESS_TOKEN" \
  -H "Content-Type: application/json" -d '{}'
```
`ACCESS_TOKEN` is the `access_token` from a signed-in session. In the SQL
editor, act as a student first:
`set local role authenticated; set local request.jwt.claims = '{"sub": "<student uuid>"}';`
(inside `begin; … rollback;`).
