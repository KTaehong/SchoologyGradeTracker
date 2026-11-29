import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import * as SQLite from 'expo-sqlite';
import { Platform } from 'react-native';

import { migrate } from './schema';
import { createQueue, type SqlDb } from './sql';

/** The unencrypted file: web, Expo Go, and installs from before encryption. */
export const PLAIN_FILE = 'gradebook.db';
/** The SQLCipher file, used when the app's build has SQLCipher (app.json: useSQLCipher). */
export const ENCRYPTED_FILE = 'gradebook-secure.db';
/** Where the database key is kept: the Keychain (iOS) or the Keystore (Android). */
export const KEY_NAME = 'gradebook_db_key';

const HEX_KEY = /^[0-9a-f]{64}$/;

let opening: Promise<SqlDb> | null = null;

/**
 * The phone's gradebook database, opened and upgraded once per app run.
 *
 * On a phone build with SQLCipher the file is encrypted with a random 256-bit
 * key kept in secure storage, so the grades cannot be read from a copy of the
 * app's files (review finding L10). An older, unencrypted gradebook is copied
 * into the encrypted file once and then deleted, so no unsent change is lost.
 * Web and Expo Go have no SQLCipher and keep the unencrypted file.
 */
export function openGradebookDatabase(): Promise<SqlDb> {
  opening ??= (async () => {
    const native = (await hasSqlCipher()) ? await openEncrypted() : await SQLite.openDatabaseAsync(PLAIN_FILE);
    await native.execAsync('pragma journal_mode = wal');
    const db = wrapExpoDatabase(native);
    await migrate(db);
    return db;
  })();
  return opening;
}

/** Whether this build of expo-sqlite includes SQLCipher. */
export async function hasSqlCipher(): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  const probe = await SQLite.openDatabaseAsync(':memory:');
  try {
    const row = await probe.getFirstAsync<{ cipher_version?: string }>('pragma cipher_version');
    return Boolean(row?.cipher_version);
  } catch {
    return false;
  } finally {
    await probe.closeAsync();
  }
}

/** The database key as 64 hex digits, made on first use. */
export async function databaseKey(): Promise<string> {
  const saved = await SecureStore.getItemAsync(KEY_NAME);
  if (saved && HEX_KEY.test(saved)) return saved;
  const bytes = await Crypto.getRandomBytesAsync(32);
  const key = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  await SecureStore.setItemAsync(KEY_NAME, key, {
    keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
  });
  return key;
}

/**
 * SQLCipher's raw-key form. PRAGMA cannot take bound parameters, so the key is
 * checked to be exactly 64 hex digits before it goes into the SQL text.
 */
export function keyClause(key: string): string {
  if (!HEX_KEY.test(key)) throw new Error('Bad database key');
  return `"x'${key}'"`;
}

export async function openEncrypted(): Promise<SQLite.SQLiteDatabase> {
  const key = await databaseKey();
  await moveOldGradebook(key);
  let db = await SQLite.openDatabaseAsync(ENCRYPTED_FILE);
  await db.execAsync(`pragma key = ${keyClause(key)}`);
  try {
    await db.getFirstAsync('select count(*) from sqlite_master');
  } catch {
    // The key does not fit the file (for example, files restored from a backup
    // without the Keychain). The grades are in the cloud: start an empty copy.
    await db.closeAsync();
    await SQLite.deleteDatabaseAsync(ENCRYPTED_FILE);
    db = await SQLite.openDatabaseAsync(ENCRYPTED_FILE);
    await db.execAsync(`pragma key = ${keyClause(key)}`);
  }
  return db;
}

/** How many tables the encrypted file has, or `null` when the key does not open it. */
async function encryptedTableCount(key: string): Promise<number | null> {
  const db = await SQLite.openDatabaseAsync(ENCRYPTED_FILE);
  try {
    await db.execAsync(`pragma key = ${keyClause(key)}`);
    const row = await db.getFirstAsync<{ n: number }>("select count(*) as n from sqlite_master where type = 'table'");
    return row?.n ?? 0;
  } catch {
    return null;
  } finally {
    await db.closeAsync();
  }
}

/**
 * Copies an unencrypted gradebook from an older app version into the encrypted
 * file, then deletes it. If the copy fails, the old file stays and the next
 * launch tries again. sqlcipher_export is one statement, so a copy is either
 * complete or not there; an encrypted file that already has tables is a
 * finished copy (only deleting the old file failed), so it is never replaced.
 */
export async function moveOldGradebook(key: string): Promise<void> {
  const old = await SQLite.openDatabaseAsync(PLAIN_FILE);
  try {
    const row = await old.getFirstAsync<{ n: number }>(
      "select count(*) as n from sqlite_master where type = 'table'",
    );
    const copied = (row?.n ?? 0) === 0 ? 0 : await encryptedTableCount(key);
    if ((row?.n ?? 0) > 0 && !copied) {
      const target = `${SQLite.defaultDatabaseDirectory}/${ENCRYPTED_FILE}`.replace(/'/g, "''");
      if (copied === null) await SQLite.deleteDatabaseAsync(ENCRYPTED_FILE).catch(() => undefined);
      await old.execAsync(`attach database '${target}' as encrypted key ${keyClause(key)}`);
      // The schema version goes over too, so migrate() does not run version 1
      // (create table …) again on the copy. sqlcipher_export is expected to copy
      // it as well; setting it first, while the copy has no tables yet, means a
      // copy that has tables always has its version, even if the app is closed
      // halfway through.
      const version = await old.getFirstAsync<{ user_version: number }>('pragma user_version');
      await old.execAsync(`pragma encrypted.user_version = ${Math.trunc(Number(version?.user_version ?? 0))}`);
      await old.execAsync("select sqlcipher_export('encrypted')");
      await old.execAsync('detach database encrypted');
    }
  } finally {
    await old.closeAsync();
  }
  await SQLite.deleteDatabaseAsync(PLAIN_FILE);
}

export function wrapExpoDatabase(native: SQLite.SQLiteDatabase): SqlDb {
  const enqueue = createQueue();
  return {
    exec: (sql) => native.execAsync(sql),
    run: async (sql, params = []) => {
      await native.runAsync(sql, params);
    },
    all: (sql, params = []) => native.getAllAsync(sql, params),
    // withTransactionAsync does not stop other code from writing at the same
    // time, so transactions also wait their turn in a queue.
    transaction: (work) =>
      enqueue(async () => {
        let result!: Awaited<ReturnType<typeof work>>;
        await native.withTransactionAsync(async () => {
          result = await work();
        });
        return result;
      }),
  };
}
