/**
 * Pure helpers for `/api/late/schedule-post` (sending a calendar post to Zernio, called
 * LATE in the code). Kept out of the route so they can be unit tested
 * (`src/lib/zernioSchedule.test.ts`).
 */
import { zonedLocalToUtcMs } from '@/lib/lateReschedule';

/** Posts due within this window (or already past) are scheduled this far from now instead. */
export const PAST_DUE_BUFFER_MS = 60 * 1000;

export type ScheduleAccount = { platform: string; _id: string; username?: string; displayName?: string };

/**
 * When to tell Zernio to publish. Zernio publishes a post whose time has passed inside the
 * request itself, which for an Instagram carousel takes over a minute and can outlive our
 * request, so past-due posts are scheduled a minute out (in UTC) and Zernio queues them.
 * Otherwise the client's local wall-clock time and timezone go through unchanged.
 * `timing` is spread into the Zernio request body as is.
 */
export function scheduleTiming(
  localDateTime: string,
  clientTimezone: string,
  nowMs: number = Date.now()
): { pastDue: boolean; timing: { scheduledFor: string; timezone: string } } {
  const scheduledUtcMs = zonedLocalToUtcMs(localDateTime, clientTimezone);
  const pastDue = !Number.isNaN(scheduledUtcMs) && scheduledUtcMs < nowMs + PAST_DUE_BUFFER_MS;
  return {
    pastDue,
    timing: pastDue
      ? { scheduledFor: new Date(nowMs + PAST_DUE_BUFFER_MS).toISOString(), timezone: 'UTC' }
      : { scheduledFor: localDateTime, timezone: clientTimezone }, // e.g. "2024-09-16T18:00:00"
  };
}

/**
 * True when the browser's copy of the caption (`expectedCaption`) no longer matches the saved
 * one, i.e. someone changed it after the calendar loaded it. A missing `expectedCaption`
 * (older callers) skips the check. Surrounding whitespace is ignored.
 */
export function captionChangedSinceLoad(savedCaption: string, expectedCaption: unknown): boolean {
  return typeof expectedCaption === 'string' && savedCaption.trim() !== expectedCaption.trim();
}

/** A readable reason from a Zernio error response, so the person scheduling sees why it failed. */
export function zernioErrorMessage(status: number, text: string): string {
  let parsed: Record<string, unknown> | null = null;
  try {
    parsed = JSON.parse(text) as Record<string, unknown>;
  } catch {
    // not JSON
  }
  const errorField = parsed?.error;
  const raw =
    (errorField && typeof errorField === 'object' ? (errorField as { message?: unknown }).message : errorField) ??
    parsed?.message ??
    text;
  const message = (typeof raw === 'string' ? raw : JSON.stringify(raw)).trim();
  const code = String(parsed?.code ?? (errorField as { code?: unknown } | undefined)?.code ?? '');
  if (status === 409 && /duplicate/i.test(`${code} ${message}`)) {
    return 'Zernio already has this exact post (same copy and media) for one of these accounts from the last 24 hours, so it refused a duplicate.';
  }
  if (status === 401) return 'The social scheduler rejected our API key. Please contact support.';
  if (status === 402) return 'The social scheduler account is out of credit or posts for this plan.';
  if (status === 403 && /disconnect/i.test(`${code} ${message}`)) {
    return 'One of the selected accounts is disconnected. Reconnect it in Social Accounts and try again.';
  }
  if (status === 429) return 'Too many posts sent at once. Wait a minute and try again.';
  return message ? message.slice(0, 500) : `The social scheduler returned an error (${status}).`;
}

export type PlatformOutcome = { platform: string; accountId?: string; failed: boolean; error?: string };

/**
 * Per-platform results from a created Zernio post. Platforms publish independently, so
 * one can fail (e.g. Instagram rejecting the media) while the others are scheduled.
 */
export function platformOutcomes(lateData: Record<string, unknown>): PlatformOutcome[] {
  const outcomes: PlatformOutcome[] = [];
  const post = lateData.post as { platforms?: unknown[] } | undefined;
  for (const entry of Array.isArray(post?.platforms) ? post!.platforms : []) {
    const e = entry as { platform?: string; accountId?: unknown; status?: string; errorMessage?: string; error?: string };
    if (!e?.platform) continue;
    const accountId =
      typeof e.accountId === 'string' ? e.accountId : (e.accountId as { _id?: string } | undefined)?._id;
    outcomes.push({
      platform: String(e.platform).toLowerCase(),
      accountId,
      failed: String(e.status ?? '').toLowerCase() === 'failed',
      error: e.errorMessage || e.error,
    });
  }
  // 207 responses also list results here
  const results = Array.isArray(lateData.platformResults) ? lateData.platformResults : [];
  for (const entry of results) {
    const r = entry as { platform?: string; status?: string; error?: string };
    if (!r?.platform || String(r.status ?? '').toLowerCase() !== 'failed') continue;
    const platform = String(r.platform).toLowerCase();
    const existing = outcomes.find((o) => o.platform === platform);
    if (existing) {
      existing.failed = true;
      existing.error = existing.error || r.error;
    } else {
      outcomes.push({ platform, failed: true, error: r.error });
    }
  }
  return outcomes;
}

export type FailedPlatform = { platform: string; accountId: string; name: string; error: string };

/**
 * Splits the accounts a post was sent to into those Zernio took and those it failed, by
 * account `_id` (a client can have two accounts on one platform). A failure that names no
 * account counts against every account on that platform.
 */
export function splitAccountsByOutcome(
  requestedAccounts: ScheduleAccount[],
  outcomes: PlatformOutcome[]
): { scheduledAccounts: ScheduleAccount[]; failedPlatforms: FailedPlatform[] } {
  const failedOutcomes = outcomes.filter((o) => o.failed);
  const failureFor = (account: ScheduleAccount) =>
    failedOutcomes.find(
      (o) =>
        o.platform === String(account.platform).toLowerCase() && (!o.accountId || o.accountId === account._id)
    );
  return {
    scheduledAccounts: requestedAccounts.filter((a) => !failureFor(a)),
    failedPlatforms: requestedAccounts
      .filter((a) => failureFor(a))
      .map((a) => ({
        platform: a.platform,
        accountId: a._id,
        name: a.displayName || a.username || a.platform,
        error: failureFor(a)?.error || 'Failed to publish',
      })),
  };
}
