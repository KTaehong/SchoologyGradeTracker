/**
 * The encrypted gradebook (L10): the key, the one-time move of an old
 * unencrypted file, and a key that does not fit. expo-sqlite is replaced by a
 * small fake that keeps "mockFiles" in memory and refuses to read an encrypted file
 * without its key, like SQLCipher does. The real encryption needs a phone build.
 */
import { beforeEach, describe, expect, it, jest } from '@jest/globals';

type File = { key: string | null; tables: string[]; version?: number };
const mockFiles = new Map<string, File>();
const mockSecure = new Map<string, string>();
let mockCipher = true;
const mockExecuted: string[] = [];

function mockDb(name: string) {
  let keyed: string | null = null;
  const file = () => {
    if (!mockFiles.has(name) && name !== ':memory:') mockFiles.set(name, { key: null, tables: [] });
    return mockFiles.get(name) ?? { key: null, tables: [] };
  };
  const readable = () => {
    const f = file();
    if (f.key !== null && f.key !== keyed) throw new Error('file is not a database');
    return f;
  };
  let attached: { name: string; key: string } | null = null;
  return {
    execAsync: async (sql: string) => {
      mockExecuted.push(`${name}: ${sql.replace(/[0-9a-f]{64}/, 'KEY')}`);
      const key = /x'([0-9a-f]{64})'/.exec(sql)?.[1] ?? null;
      if (sql.startsWith('pragma key')) {
        keyed = key;
        if (file().tables.length === 0) file().key = key;
      } else if (sql.startsWith('attach')) {
        attached = { name: /\/([^/']+)'/.exec(sql)![1], key: key! };
        if (!mockFiles.has(attached.name)) mockFiles.set(attached.name, { key: attached.key, tables: [] });
      } else if (sql.startsWith('pragma encrypted.user_version')) {
        // Only while attached, as in SQLite: after detach there is no "encrypted".
        if (!attached) throw new Error('unknown database encrypted');
        mockFiles.get(attached.name)!.version = Number(/= (\d+)/.exec(sql)![1]);
      } else if (sql.includes('sqlcipher_export')) {
        // Copies the tables only, as if this SQLCipher did not copy the version.
        mockFiles.get(attached!.name)!.tables = [...readable().tables];
      } else if (sql.startsWith('detach')) {
        attached = null;
      }
    },
    getFirstAsync: async (sql: string) => {
      if (sql.includes('cipher_version')) return mockCipher ? { cipher_version: '4.6.1' } : null;
      if (sql === 'pragma user_version') return { user_version: readable().version ?? 0 };
      return { n: readable().tables.length };
    },
    closeAsync: async () => undefined,
  };
}

jest.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
jest.mock('expo-sqlite', () => ({
  defaultDatabaseDirectory: 'file:///data/SQLite',
  openDatabaseAsync: async (name: string) => mockDb(name),
  deleteDatabaseAsync: async (name: string) => {
    mockFiles.delete(name);
  },
}));
jest.mock('expo-secure-store', () => ({
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'after-first-unlock-this-device-only',
  getItemAsync: async (k: string) => mockSecure.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => {
    mockSecure.set(k, v);
  },
}));
jest.mock('expo-crypto', () => ({
  getRandomBytesAsync: async (n: number) => Uint8Array.from({ length: n }, (_, i) => (i * 37 + 11) % 256),
}));

// eslint-disable-next-line import/first
import { ENCRYPTED_FILE, KEY_NAME, PLAIN_FILE, databaseKey, hasSqlCipher, keyClause, openEncrypted } from '../open-database';

beforeEach(() => {
  mockFiles.clear();
  mockSecure.clear();
  mockExecuted.length = 0;
  mockCipher = true;
});

describe('the database key', () => {
  it('is made once, 256 random bits as hex, and kept in mockSecure storage', async () => {
    const key = await databaseKey();
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(mockSecure.get(KEY_NAME)).toBe(key);
    expect(await databaseKey()).toBe(key);
  });

  it('only ever puts 64 hex digits into the SQL', () => {
    expect(keyClause('a'.repeat(64))).toBe(`"x'${'a'.repeat(64)}'"`);
    expect(() => keyClause(`${'a'.repeat(63)}'`)).toThrow();
  });
});

describe('hasSqlCipher', () => {
  it('is true only when the build includes SQLCipher (not Expo Go)', async () => {
    expect(await hasSqlCipher()).toBe(true);
    mockCipher = false;
    expect(await hasSqlCipher()).toBe(false);
  });
});

describe('opening the encrypted gradebook', () => {
  it('starts an encrypted file on a new install and leaves no unencrypted one', async () => {
    await openEncrypted();
    expect(mockFiles.has(PLAIN_FILE)).toBe(false);
    expect(mockFiles.get(ENCRYPTED_FILE)?.key).toBe(mockSecure.get(KEY_NAME));
    expect(mockExecuted).toContain(`${ENCRYPTED_FILE}: pragma key = "x'KEY'"`);
  });

  it('moves an old unencrypted gradebook into the encrypted file, then deletes it', async () => {
    mockFiles.set(PLAIN_FILE, { key: null, tables: ['courses', 'assignments'], version: 2 });
    await openEncrypted();
    expect(mockFiles.has(PLAIN_FILE)).toBe(false);
    // The copy keeps the schema version, so the upgrade steps are not run again.
    expect(mockFiles.get(ENCRYPTED_FILE)).toEqual({
      key: mockSecure.get(KEY_NAME),
      tables: ['courses', 'assignments'],
      version: 2,
    });
  });

  it('sets the version before copying the tables, so a half-finished move never has tables without it', async () => {
    mockFiles.set(PLAIN_FILE, { key: null, tables: ['courses'], version: 2 });
    await openEncrypted();
    const steps = mockExecuted.filter((s) => s.startsWith(PLAIN_FILE));
    const pragma = steps.findIndex((s) => s.includes('pragma encrypted.user_version = 2'));
    const exported = steps.findIndex((s) => s.includes('sqlcipher_export'));
    expect(pragma).toBeGreaterThanOrEqual(0);
    expect(pragma).toBeLessThan(exported);
  });

  it('never overwrites a finished copy with the old file', async () => {
    const key = await databaseKey();
    mockFiles.set(PLAIN_FILE, { key: null, tables: ['courses'] });
    mockFiles.set(ENCRYPTED_FILE, { key, tables: ['courses', 'newer'] });
    await openEncrypted();
    expect(mockFiles.get(ENCRYPTED_FILE)?.tables).toEqual(['courses', 'newer']);
    expect(mockFiles.has(PLAIN_FILE)).toBe(false);
  });

  it('starts over when the key does not open the file (the cloud still has the grades)', async () => {
    await databaseKey();
    mockFiles.set(ENCRYPTED_FILE, { key: 'f'.repeat(64), tables: ['courses'] });
    await openEncrypted();
    expect(mockFiles.get(ENCRYPTED_FILE)).toEqual({ key: mockSecure.get(KEY_NAME), tables: [] });
  });
});
