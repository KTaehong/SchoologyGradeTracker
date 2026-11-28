import * as Crypto from 'expo-crypto';

/**
 * Checks a new password against Have I Been Pwned's list of leaked passwords
 * (review finding N2). Supabase's own check is a paid-plan feature, so the app
 * does it before a sign-up or a password change.
 *
 * Only the first 5 hex digits of the password's SHA-1 hash leave the phone
 * ("k-anonymity"): the service answers with every leaked hash that starts with
 * them, and the phone looks for its own in that list. The password and its full
 * hash are never sent.
 */
export const PWNED_RANGE_URL = 'https://api.pwnedpasswords.com/range/';
const TIMEOUT_MS = 5_000;

/**
 * How many times the password appears in known leaks: 0 when never, or `null`
 * when the check could not be made (no connection). A failed check never stops
 * the student: the server still applies its own password rules.
 */
export async function timesLeaked(password: string, fetchFn: typeof fetch = fetch): Promise<number | null> {
  const hash = (await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA1, password)).toUpperCase();
  const prefix = hash.slice(0, 5);
  const suffix = hash.slice(5);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    // Add-Padding makes every answer about the same size, so the request does not reveal the prefix by size.
    const response = await fetchFn(`${PWNED_RANGE_URL}${prefix}`, {
      headers: { 'Add-Padding': 'true' },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    for (const line of (await response.text()).split('\n')) {
      const [rest, count] = line.trim().split(':');
      if (rest === suffix) return Number(count) || 0;
    }
    return 0;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export const LEAKED_PASSWORD_MESSAGE =
  'This password has appeared in a data leak, so others may try it. Choose a different one.';
