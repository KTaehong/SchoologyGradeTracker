import { describe, expect, it, jest } from '@jest/globals';

import { PWNED_RANGE_URL, timesLeaked } from '../pwned-password';

// SHA-1("password") = 5BAA61E4C9B93F3F0682250B6CF8331B7EE68FD8
jest.mock('expo-crypto', () => ({
  CryptoDigestAlgorithm: { SHA1: 'SHA-1' },
  digestStringAsync: async () => '5baa61e4c9b93f3f0682250b6cf8331b7ee68fd8',
}));

const answer = (body: string, ok = true) =>
  jest.fn(async (_url: string, _init?: object) => ({ ok, text: async () => body }) as unknown as Response);

describe('timesLeaked', () => {
  it('sends only the first 5 hex digits of the hash, with padding', async () => {
    const fetchFn = answer('');
    await timesLeaked('hunter2-secret', fetchFn as unknown as typeof fetch);
    expect(fetchFn).toHaveBeenCalledWith(`${PWNED_RANGE_URL}5BAA6`, expect.objectContaining({ headers: { 'Add-Padding': 'true' } }));
    expect(JSON.stringify(fetchFn.mock.calls)).not.toContain('hunter2');
  });

  it('finds the rest of the hash in the answer', async () => {
    const body = '0018A45C4D1DEF81644B54AB7F969B88D65:1\r\n1E4C9B93F3F0682250B6CF8331B7EE68FD8:9545824\r\n011053FD0102E94D6AE2F8B83D76FAF94F6:0';
    expect(await timesLeaked('password', answer(body) as unknown as typeof fetch)).toBe(9545824);
  });

  it('is 0 for a password that is not in the list (padding lines have count 0)', async () => {
    expect(await timesLeaked('password', answer('0018A45C4D1DEF81644B54AB7F969B88D65:3') as unknown as typeof fetch)).toBe(0);
  });

  it('is unknown (null) when the service cannot be reached or refuses', async () => {
    const offline = jest.fn(async () => {
      throw new TypeError('Network request failed');
    });
    expect(await timesLeaked('password', offline as unknown as typeof fetch)).toBeNull();
    expect(await timesLeaked('password', answer('', false) as unknown as typeof fetch)).toBeNull();
  });
});
