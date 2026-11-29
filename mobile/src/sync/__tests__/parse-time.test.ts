import { describe, expect, it } from '@jest/globals';

import { parseTime } from '../changes';

describe('parseTime', () => {
  it('reads the forms Postgres sends the same as the forms this phone writes', () => {
    const want = Date.UTC(2026, 10, 28, 12, 0, 0, 123);
    for (const text of [
      '2026-11-28T12:00:00.123Z',
      '2026-11-28T12:00:00.123456+00:00',
      '2026-11-28 12:00:00.123456+00',
      '2026-11-28T13:00:00.123+01:00',
      '2026-11-28T07:00:00.1234-0500',
    ]) {
      expect(parseTime(text)).toBe(want);
    }
    expect(parseTime('2026-11-28T12:00:00Z')).toBe(Date.UTC(2026, 10, 28, 12));
    expect(parseTime('2026-11-28T12:00Z')).toBe(Date.UTC(2026, 10, 28, 12));
  });

  it('is NaN for anything that is not a time', () => {
    expect(parseTime('2026-11-28')).toBeNaN();
    expect(parseTime('soon')).toBeNaN();
  });
});
