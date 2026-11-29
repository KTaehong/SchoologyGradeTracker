# Offline storage and cloud sync

How the app keeps grades on the phone, works offline, and keeps several devices
in step. Feature IDs refer to [`mvp.md`](mvp.md) (F07 grade engine, F13 local
storage, F14 cloud sync).

## The short version

- **The phone is the source of truth for what the student sees.** The whole
  gradebook lives in SQLite on the phone, and the grade engine computes every
  grade on the phone. Signed in or not, online or not, the screens read the same
  local data.
- **The cloud is a copy that devices sync through.** When the student is signed
  in, each device sends the rows it changed and receives the rows other devices
  changed.
- **Change detection is a revision number, our version of an ETag.** An empty
  pull means "nothing changed", like HTTP `304 Not Modified`.
- **Other devices hear about a change through Supabase Realtime** while the app is
  open, and catch up on the next launch or foreground when it is not.

```
 Phone A                         Supabase                         Phone B
 SQLite ──push_changes──▶  rows + revision 42  ──Realtime "42"──▶  pull_changes(41)
 (dirty rows)              sync_state.revision                      ◀── rows 42
```

## The parts

| Part | File | What it does |
|---|---|---|
| Grade engine | [`mobile/src/engine/grade-engine.ts`](../mobile/src/engine/grade-engine.ts) | Same rules as the SQL engine; tests compare the two on random gradebooks. |
| Local database | [`mobile/src/db/`](../mobile/src/db/) | expo-sqlite, same tables as Supabase plus `dirty` / `deleted`. |
| Sync engine | [`mobile/src/sync/sync-engine.ts`](../mobile/src/sync/sync-engine.ts) | Pull, then push. Never two syncs at once. |
| Row mapping | [`mobile/src/sync/changes.ts`](../mobile/src/sync/changes.ts) | Collect changed rows; apply pulled rows. |
| Accounts | [`mobile/src/sync/account.ts`](../mobile/src/sync/account.ts) | First sign-in, switching accounts, sign-out. |
| Triggers | [`mobile/src/data/gradebook-store.tsx`](../mobile/src/data/gradebook-store.tsx) | When to sync (below). |
| Server | [`supabase/migrations/20261006000600_sync.sql`](../supabase/migrations/20261006000600_sync.sql) | Revisions, tombstones, `pull_changes`, `push_changes`. |

## SQLite on the phone

We use **expo-sqlite** (built into Expo, works in Expo Go). The tables mirror the
Supabase tables column for column, so a row moves between phone and cloud with
no translation. Two extra columns track sync:

- `dirty` — 0 when the row matches the cloud. Each local edit adds 1. After a
  push, the row is marked clean **only if `dirty` still has the value that was
  sent**, so an edit made during the push is not lost.
- `deleted` — a local delete is kept as a "tombstone" until the delete is pushed.

Signed out, rows stay dirty and nothing is sent. On the first sign-in they are
uploaded (except the untouched sample, which is dropped).

**Encryption.** In a native build (`npx expo run:ios`, EAS) the file is
`gradebook-secure.db`, encrypted with SQLCipher (`app.json`: expo-sqlite
`useSQLCipher`). The key is 256 random bits made on first launch and kept in the
Keychain / Keystore (`gradebook_db_key`, this device only). A gradebook from an
older, unencrypted version is copied into the encrypted file once and then
deleted. If the key no longer opens the file (files restored without the
Keychain), the phone starts an empty copy and pulls the grades from the cloud.
Expo Go and web have no SQLCipher and keep the unencrypted `gradebook.db`.
See `mobile/src/db/open-database.ts`.

## Refresh logic: when the app syncs

| When | Why |
|---|---|
| App launch (once signed in) | Catch up on anything from other devices. |
| App comes back to the foreground | Same, after time in the background. |
| Phone reconnects to the internet (NetInfo) | Send edits made offline right away. |
| Realtime says the revision moved | Another device pushed; pull now. |
| 1.5 s after an edit on this phone | Push it; a burst of edits goes in one push. |
| Pull to refresh (Home, Grades, Upcoming) and Settings → Sync now | The student asked. |

A sync is always **pull, then push**. Asking for a sync while one runs queues
exactly one more.

## Connectivity detection

[`@react-native-community/netinfo`](https://github.com/react-native-netinfo/react-native-netinfo)
reports when the phone goes offline and back online
([`mobile/src/sync/connectivity.ts`](../mobile/src/sync/connectivity.ts)). We do
**not** skip syncs while "offline": NetInfo can be wrong (captive portals,
school Wi-Fi), so a sync just tries, and a network error marks the status
`offline` with the number of changes waiting. Edits are never blocked: they go
to SQLite first.

## Checking the backend for updates (the ETag question)

Supabase RPCs do not send HTTP `ETag` / `If-None-Match` headers, so we build the
same idea into the data:

- `sync_state.revision` is a counter per student. Every insert, update, or delete
  of one of their rows takes the next number and stamps it on the row
  (`revision` column) or on a tombstone (`sync_tombstones`).
- The phone stores the highest revision it has pulled (its **cursor**).
  `pull_changes(cursor)` returns only rows with a higher revision. Nothing
  changed → empty lists, the same answer as a `304`.
- The counter row is locked until the write commits, so revisions commit in
  order and a cursor can never skip a row.

This is better than one ETag for the whole gradebook: the reply contains only the
rows that changed, not the whole gradebook again.

## Telling other devices to refresh (the push-notification question)

**Built: Supabase Realtime.** Each signed-in device listens for its own
`sync_state` row changing
([`watchRemoteChanges`](../mobile/src/sync/supabase-sync.ts)). When any device
pushes, the others pull within a second or two — while the app is open. Row-level
security applies, so a device only hears about its own student's row. When the
app is closed, nothing is needed: it syncs on the next launch or foreground.

**Not built yet: real push notifications** (to wake a closed app). Reasons to wait:
- Expo Go on Android can no longer receive remote push; it needs a development
  build with Firebase Cloud Messaging (FCM) set up.
- It needs a server-side sender (a Supabase Edge Function or database webhook on
  `sync_state`) and storing each device's push token (the `user_devices` table
  already exists for this).
- A grade tracker gains little from waking up just to re-sync; the next launch
  does the same. Push becomes worth it for features like "new grade posted".

If we add it later: `expo-notifications` for the token → save it in
`user_devices` → an Edge Function on `sync_state` updates sends a silent/data
message to the student's *other* devices via the Expo Push API.

## Conflicts

**The newest edit wins, per row.** Every synced row carries `edited_at`: when
it was last changed on a phone, by that phone's clock (set by triggers in
`mobile/src/db/schema.ts`; stored and returned by `push_changes` /
`pull_changes`, migration `20261128001400_newest_edit_wins.sql`). A sync pulls
before it pushes. When a pulled row meets an edit of the same row that this
phone has not pushed yet, the two times are compared: if the other device's
edit is newer, the pulled row replaces this phone's edit; otherwise this
phone's edit is kept and pushed. So two phones editing the *same* assignment
offline end with the edit that was made last, whichever phone syncs last.
Different rows never meet, so edits of different assignments both survive.
The whole row wins, not single fields; field-by-field merging is not worth the
complexity for a one-student gradebook.

A change that arrives with no phone time gets the server's time (trigger
`stamp_edited_at`): a push from an older app version, or an edit made in the
cloud itself (the grade API functions, the sample gradebook). Resending a row
unchanged keeps its time, also when the resend carries no time (a row saved
before `edited_at` existed, sent again with a parent the cloud is missing or
with a class another device deleted; migration
`20261129001600_keep_time_on_unchanged_resend.sql`). Times are read with
`parseTime` in `sync/changes.ts`, which accepts the six decimals and short
offset Postgres sends, so the rule does not depend on the phone's JavaScript
engine.

**A class keeps its upcoming items when it comes back.** Deleting a class
leaves its calendar items linked to it until the delete reaches the cloud (they
show as unfiled meanwhile). If another device edited the class and it comes
back (an edit beats a delete), its items are still filed under it, on both
phones. The check "is this pulled row my own push coming
back?" (an edit beats a delete, below) compares the data columns only, so a
time the server added does not count as someone else's edit.

Limits: the times come from the phones' clocks, so a phone whose clock is far
off can win (or lose) wrongly. A row edited on this phone before the update
that added `edited_at`, or a cloud row saved before migration 14, has no time
(null); for those the old rule holds and the phone that syncs last wins.

**A late request never overwrites a newer edit.** Each push carries the
revision of the pull just before it (`push_changes(p_changes, p_base)`). A row
that changed in the cloud after that pull is not saved but listed in the reply's
`conflicts`; the phone keeps it unsent, pulls the newer version, and pushes
again, so the order above still holds. A delete of a class, period or category
is also refused when anything inside it changed after the pull (migration
`20261126001200_conflicts_cover_children.sql`), so "an edit beats a delete"
holds for late deletes too. A pushed delete that matches nothing in the cloud
(the row's own create is still on its way) leaves a tombstone anyway
(migration `20261128001300_tombstone_unmatched_deletes.sql`), so that late
create is refused instead of bringing the row back. This matters for a push that timed out
(the app stops waiting after 60 seconds and cancels the request) but reached the
server anyway: its pull is old, so it cannot replace what was saved since.
Older app versions send no `p_base` and keep plain last-sync-wins
(migration `20261126001100_sync_conflicts_and_cleanup.sql`).

Other cases:
- **An edit beats a delete.** When another device deleted a class (or a period or
  category) and this phone has unsent edits anywhere in it, the whole class is
  kept and pushed back, on every device. The other order too: when this phone
  deleted a class and another device's edit inside it reaches the cloud first,
  the pull undoes this phone's unsent delete (the whole class) and takes the
  edit. A pulled row with the same values as this phone's copy is the phone's
  own earlier push coming back, so that delete stands. (If both devices changed
  the same row, the other device's edit wins for that row.)
- A row whose parent is not in the cloud is skipped by `push_changes` (never an
  error that blocks every later push) and listed in its `skipped` reply. The
  phone keeps it unsent and sends it again together with its parents, or drops
  it when the parent is gone there too.
- Two devices adding the same calendar event under different ids → the server
  keeps one and tombstones the other.

## Accounts

| Situation | What happens |
|---|---|
| First sign-in on a phone with its own courses | They are uploaded and merged with the account. |
| First sign-in, phone has only the sample | The sample is dropped, the account's grades come down. |
| Signing in as a different account | The phone's copy is cleared first. If it has changes that never reached the cloud, the app asks; "Cancel" keeps them and signs the new account out. |
| A request is still running when the account changes | Its result is dropped: every read and write checks, in the same transaction, that the gradebook is still that account's. |
| Opening the app | The saved session is used, also offline with an expired access token (it is refreshed later). |
| Sign out | One last sync, then the phone's copy is removed (the cloud keeps it). If changes could not be sent, the app asks before losing them. Offline, the session is removed from the phone. |
| The server ends the session | Nothing is deleted; signing back in continues where it left off. |

## Testing

- `mobile/src/sync/__tests__/sync-engine.test.ts` runs the real SQL against Node's
  built-in SQLite and a fake server with the same rules: two phones converging,
  offline edits, deletes, conflicts, accounts.
- `real-server.test.ts` syncs phones through the real migrations in PGlite, and
  `sql-real-server.test.ts` runs the SQL test files there too.
- `supabase/tests/sync_test.sql` checks the server: first pull, empty pull at the
  head, one change → one row, tombstones and cascades, pushes, orphans,
  duplicates, and that one student cannot read or overwrite another's rows.

## Known limits


- Web: expo-sqlite runs on WebAssembly and needs a cross-origin-isolated page;
  `metro.config.js` sets this up for the dev server. Static web export is off
  (`web.output: "single"`).
- A pull returns all changes in one reply (no paging). Fine for one student's
  gradebook (a few hundred rows).
