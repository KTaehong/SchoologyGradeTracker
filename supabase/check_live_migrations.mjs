#!/usr/bin/env node
// Checks that every file in supabase/migrations/ is applied to the live project.
//
//   node supabase/check_live_migrations.mjs
//
// It asks the live project for its migration history through the public RPC
// applied_migrations() (migration 20261128001400_newest_edit_wins.sql), with
// the same public URL and key that ship in the app (mobile/.env), so it needs
// no secret. It compares the versions with the file names (the number before
// the first "_") and fails when a file is missing on live, so a merged
// migration that nobody applied is noticed the same day. Live entries with no
// file are reported but do not fail the check.
//
// EXPO_PUBLIC_SUPABASE_URL / EXPO_PUBLIC_SUPABASE_ANON_KEY in the environment
// override mobile/.env (to check another project). Failures set the exit code
// instead of calling process.exit, which can crash Node on Windows while a
// fetch connection is still closing.
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));
const dir = join(root, 'migrations');
const files = readdirSync(dir)
  .filter((f) => f.endsWith('.sql'))
  .sort()
  .map((f) => ({ version: f.split('_')[0], file: f }));

/** The pure comparison (tested in supabase/tests/check_live_migrations.test.mjs). */
export function compare(fileList, liveVersions) {
  const live = new Set(liveVersions);
  const known = new Set(fileList.map((f) => f.version));
  return {
    missing: fileList.filter((f) => !live.has(f.version)),
    extra: [...live].filter((v) => !known.has(v)).sort(),
  };
}

/** `KEY=value` lines of a .env file (comments and blank lines skipped). */
export function parseEnv(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

/** The live project's URL and public key: the environment first, then mobile/.env. */
function backend() {
  let url = process.env.EXPO_PUBLIC_SUPABASE_URL;
  let key = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) {
    let env = {};
    try {
      env = parseEnv(readFileSync(join(root, '..', 'mobile', '.env'), 'utf8'));
    } catch {
      // No mobile/.env: reported below.
    }
    url ??= env.EXPO_PUBLIC_SUPABASE_URL;
    key ??= env.EXPO_PUBLIC_SUPABASE_ANON_KEY;
  }
  return url && key ? { url: url.replace(/\/+$/, ''), key } : null;
}

async function main() {
  const live = backend();
  if (!live) {
    console.error('No Supabase URL or public key: set them in mobile/.env.');
    process.exitCode = 1;
    return;
  }
  const { url, key } = live;
  const response = await fetch(`${url}/rest/v1/rpc/applied_migrations`, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: '{}',
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    console.error(`The live project answered ${response.status}: ${(await response.text()).slice(0, 300)}`);
    process.exitCode = 1;
    return;
  }
  const history = await response.json();
  if (!Array.isArray(history)) {
    console.error(`Unexpected answer from the live project: ${JSON.stringify(history).slice(0, 200)}`);
    process.exitCode = 1;
    return;
  }
  const { missing, extra } = compare(files, history.map(String));
  for (const v of extra) console.log(`::warning::Live has migration ${v}, which has no file in supabase/migrations/.`);
  if (missing.length > 0) {
    for (const f of missing) console.error(`::error::Not applied to the live project: ${f.file}`);
    console.error('Apply them (see docs/database/README.md, "Applying a migration"), then run this again.');
    process.exitCode = 1;
    return;
  }
  console.log(`All ${files.length} migrations are applied to the live project.`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main();
}
