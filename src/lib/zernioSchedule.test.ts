import { describe, expect, it } from 'vitest';
import {
  captionChangedSinceLoad,
  platformOutcomes,
  scheduleTiming,
  splitAccountsByOutcome,
  zernioErrorMessage,
  type ScheduleAccount,
} from './zernioSchedule';

describe('scheduleTiming', () => {
  // 2026-06-01T00:00:00Z is 12:00 noon on 1 June in Auckland (NZST, UTC+12)
  const now = Date.parse('2026-06-01T00:00:00Z');

  it('sends a future post at the client’s local time and timezone', () => {
    expect(scheduleTiming('2026-06-01T12:05:00', 'Pacific/Auckland', now)).toEqual({
      pastDue: false,
      timing: { scheduledFor: '2026-06-01T12:05:00', timezone: 'Pacific/Auckland' },
    });
  });

  it('moves a past-due post to one minute from now, in UTC', () => {
    expect(scheduleTiming('2026-06-01T11:00:00', 'Pacific/Auckland', now)).toEqual({
      pastDue: true,
      timing: { scheduledFor: '2026-06-01T00:01:00.000Z', timezone: 'UTC' },
    });
  });

  it('treats a post due within the next minute as past-due', () => {
    expect(scheduleTiming('2026-06-01T12:00:30', 'Pacific/Auckland', now).pastDue).toBe(true);
  });

  it('passes the time through unchanged when the timezone is unknown', () => {
    expect(scheduleTiming('2026-06-01T11:00:00', 'Not/AZone', now)).toEqual({
      pastDue: false,
      timing: { scheduledFor: '2026-06-01T11:00:00', timezone: 'Not/AZone' },
    });
  });
});

describe('captionChangedSinceLoad', () => {
  it('blocks sending when the saved caption differs from the one the browser loaded', () => {
    expect(captionChangedSinceLoad('New copy', 'Old copy')).toBe(true);
  });
  it('ignores surrounding whitespace', () => {
    expect(captionChangedSinceLoad('Same copy\n', '  Same copy')).toBe(false);
  });
  it('skips the check when the caller sent no expected caption', () => {
    expect(captionChangedSinceLoad('Anything', undefined)).toBe(false);
  });
});

describe('platformOutcomes', () => {
  it('reads per-account results from the created post', () => {
    const outcomes = platformOutcomes({
      post: {
        platforms: [
          { platform: 'Facebook', accountId: 'fb1', status: 'scheduled' },
          { platform: 'instagram', accountId: { _id: 'ig1' }, status: 'failed', errorMessage: 'Media too large' },
        ],
      },
    });
    expect(outcomes).toEqual([
      { platform: 'facebook', accountId: 'fb1', failed: false, error: undefined },
      { platform: 'instagram', accountId: 'ig1', failed: true, error: 'Media too large' },
    ]);
  });

  it('also reads failures from a 207 platformResults list', () => {
    const outcomes = platformOutcomes({
      post: { platforms: [{ platform: 'instagram', accountId: 'ig1', status: 'pending' }] },
      platformResults: [
        { platform: 'instagram', status: 'failed', error: 'Aspect ratio' },
        { platform: 'tiktok', status: 'failed', error: 'Video required' },
        { platform: 'facebook', status: 'success' },
      ],
    });
    expect(outcomes).toEqual([
      { platform: 'instagram', accountId: 'ig1', failed: true, error: 'Aspect ratio' },
      { platform: 'tiktok', failed: true, error: 'Video required' },
    ]);
  });

  it('copes with an empty or unexpected response', () => {
    expect(platformOutcomes({})).toEqual([]);
    expect(platformOutcomes({ post: { platforms: 'nope' } })).toEqual([]);
  });
});

describe('splitAccountsByOutcome (one Zernio post, several accounts)', () => {
  const accounts: ScheduleAccount[] = [
    { platform: 'facebook', _id: 'fb1', displayName: 'Harbour Coffee' },
    { platform: 'facebook', _id: 'fb2', displayName: 'Harbour Kids' },
    { platform: 'instagram', _id: 'ig1', username: 'harbourcoffee' },
  ];

  it('keeps the accounts that went through and reports the one that failed, by account id', () => {
    const { scheduledAccounts, failedPlatforms } = splitAccountsByOutcome(accounts, [
      { platform: 'facebook', accountId: 'fb1', failed: false },
      { platform: 'facebook', accountId: 'fb2', failed: true, error: 'Page token expired' },
      { platform: 'instagram', accountId: 'ig1', failed: false },
    ]);
    expect(scheduledAccounts.map((a) => a._id)).toEqual(['fb1', 'ig1']);
    expect(failedPlatforms).toEqual([
      { platform: 'facebook', accountId: 'fb2', name: 'Harbour Kids', error: 'Page token expired' },
    ]);
  });

  it('counts a failure without an account id against every account on that platform', () => {
    const { scheduledAccounts, failedPlatforms } = splitAccountsByOutcome(accounts, [
      { platform: 'facebook', failed: true },
    ]);
    expect(scheduledAccounts.map((a) => a._id)).toEqual(['ig1']);
    expect(failedPlatforms.map((f) => [f.accountId, f.error])).toEqual([
      ['fb1', 'Failed to publish'],
      ['fb2', 'Failed to publish'],
    ]);
  });

  it('schedules everything when nothing failed', () => {
    const { scheduledAccounts, failedPlatforms } = splitAccountsByOutcome(accounts, []);
    expect(scheduledAccounts).toHaveLength(3);
    expect(failedPlatforms).toEqual([]);
  });
});

describe('zernioErrorMessage', () => {
  it('explains a duplicate post', () => {
    expect(zernioErrorMessage(409, JSON.stringify({ error: 'Duplicate content detected' }))).toMatch(/duplicate/);
  });
  it('explains a disconnected account', () => {
    expect(zernioErrorMessage(403, JSON.stringify({ code: 'ACCOUNT_DISCONNECTED', message: 'x' }))).toMatch(
      /Reconnect it/
    );
  });
  it('uses the nested error message when there is one', () => {
    expect(zernioErrorMessage(400, JSON.stringify({ error: { message: 'Caption too long' } }))).toBe('Caption too long');
  });
  it('falls back to the raw text, then to the status', () => {
    expect(zernioErrorMessage(500, 'Bad gateway')).toBe('Bad gateway');
    expect(zernioErrorMessage(500, '')).toBe('The social scheduler returned an error (500).');
  });
});
