import { describe, expect, it } from 'vitest';
import { normalizeTimeOfDay, zonedLocalToUtcMs } from './lateReschedule';

const iso = (ms: number) => new Date(ms).toISOString();

describe('zonedLocalToUtcMs', () => {
  it('converts New Zealand summer time (UTC+13)', () => {
    expect(iso(zonedLocalToUtcMs('2026-01-15T09:00:00', 'Pacific/Auckland'))).toBe('2026-01-14T20:00:00.000Z');
  });
  it('converts New Zealand winter time (UTC+12)', () => {
    expect(iso(zonedLocalToUtcMs('2026-07-15T09:00:00', 'Pacific/Auckland'))).toBe('2026-07-14T21:00:00.000Z');
  });
  it('uses the new offset later on the day daylight saving starts', () => {
    // NZ clocks go forward at 2am on 27 Sep 2026
    expect(iso(zonedLocalToUtcMs('2026-09-27T12:00:00', 'Pacific/Auckland'))).toBe('2026-09-26T23:00:00.000Z');
    // US clocks go forward at 2am on 8 Mar 2026
    expect(iso(zonedLocalToUtcMs('2026-03-08T12:00:00', 'America/New_York'))).toBe('2026-03-08T16:00:00.000Z');
  });
  it('returns NaN for an unknown timezone or a bad date', () => {
    expect(zonedLocalToUtcMs('2026-01-15T09:00:00', 'Not/AZone')).toBeNaN();
    expect(zonedLocalToUtcMs('not a date', 'Pacific/Auckland')).toBeNaN();
  });
});

describe('normalizeTimeOfDay', () => {
  it('accepts the shapes the calendar sends', () => {
    expect(normalizeTimeOfDay('9:05')).toBe('09:05:00');
    expect(normalizeTimeOfDay('09:05')).toBe('09:05:00');
    expect(normalizeTimeOfDay(' 23:59:59 ')).toBe('23:59:59');
  });
  it('rejects impossible or non-string times', () => {
    expect(normalizeTimeOfDay('24:00')).toBeNull();
    expect(normalizeTimeOfDay('12:60')).toBeNull();
    expect(normalizeTimeOfDay('noon')).toBeNull();
    expect(normalizeTimeOfDay(905)).toBeNull();
  });
});
