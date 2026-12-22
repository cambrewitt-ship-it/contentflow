import type { SupabaseClient } from '@supabase/supabase-js';
import logger from '@/lib/logger';

/**
 * UTC epoch ms for a wall-clock "YYYY-MM-DDTHH:mm:ss" in an IANA timezone, or NaN if
 * either can't be parsed.
 */
export function zonedLocalToUtcMs(localDateTime: string, timeZone: string): number {
  const asUtc = Date.parse(`${localDateTime}Z`);
  if (Number.isNaN(asUtc)) return NaN;
  const offsetAt = (ms: number) => {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', {
        timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit',
      }).formatToParts(ms).map((p) => [p.type, Number(p.value)])
    );
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - ms;
  };
  try {
    const guess = asUtc - offsetAt(asUtc);
    return asUtc - offsetAt(guess); // second pass settles DST boundaries
  } catch {
    return NaN; // unknown timezone
  }
}

/** "9:05", "09:05" or "09:05:00" → "09:05:00"; null if it isn't a valid time. */
export function normalizeTimeOfDay(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(value.trim());
  if (!match) return null;
  const [hours, minutes, seconds = '00'] = [Number(match[1]), match[2], match[3]];
  if (hours > 23 || Number(minutes) > 59 || Number(seconds) > 59) return null;
  return `${String(hours).padStart(2, '0')}:${minutes}:${seconds}`;
}

/**
 * Where a post stands in Zernio (LATE): 'scheduled' (still waiting to publish), 'missing'
 * (deleted or never existed), 'done' (published, failed, cancelled…) or 'unknown' (the
 * lookup itself failed). Used when Zernio refuses a delete or reschedule, to tell a post
 * that is still going to publish apart from one that no longer matters there.
 */
export async function zernioPostState(latePostId: string): Promise<'scheduled' | 'missing' | 'done' | 'unknown'> {
  try {
    const res = await fetch(`https://getlate.dev/api/v1/posts/${latePostId}`, {
      headers: { Authorization: `Bearer ${process.env.LATE_API_KEY}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (res.status === 404 || res.status === 410) return 'missing';
    if (!res.ok) return 'unknown';
    const body = (await res.json().catch(() => ({}))) as { post?: { status?: string }; status?: string };
    const status = String(body.post?.status ?? body.status ?? '').toLowerCase();
    if (!status) return 'unknown';
    if (status === 'scheduled' || status === 'pending' || status === 'queued') return 'scheduled';
    if (status === 'deleted') return 'missing';
    return 'done';
  } catch {
    return 'unknown';
  }
}

/**
 * Every Zernio (LATE) post made from one calendar post. A post scheduled to all its
 * platforms at once is one Zernio post; one sent to each platform separately is one per
 * send. `late_post_id` only holds the latest, so the rest come from `scheduled_posts`.
 */
export async function zernioPostIdsForPost(
  supabase: SupabaseClient,
  postId: string,
  latePostId?: string | null
): Promise<string[]> {
  const ids = new Set<string>();
  if (latePostId) ids.add(String(latePostId));
  const { data: rows, error } = await supabase
    .from('scheduled_posts')
    .select('late_post_id')
    .eq('post_id', postId);
  if (error) logger.warn('Could not read the Zernio posts made from this post', { postId, error: error.message });
  for (const row of (rows ?? []) as Array<{ late_post_id?: string | null }>) {
    if (row.late_post_id) ids.add(String(row.late_post_id));
  }
  return Array.from(ids);
}

export type ZernioDeleteResult = { ok: true } | { ok: false; status: number; error: string; details?: string };

/**
 * Delete Zernio posts before their calendar post goes. A post Zernio refuses to delete
 * because it no longer has it, or because it already published/failed, is fine to leave;
 * one that would still publish stops the delete.
 */
export async function deleteZernioPosts(latePostIds: string[]): Promise<ZernioDeleteResult> {
  if (latePostIds.length === 0) return { ok: true };
  if (!process.env.LATE_API_KEY) {
    logger.error('LATE_API_KEY not configured');
    return { ok: false, status: 500, error: 'LATE API key not configured' };
  }
  for (const latePostId of latePostIds) {
    try {
      const response = await fetch(`https://getlate.dev/api/v1/posts/${latePostId}`, {
        method: 'DELETE',
        headers: {
          Authorization: `Bearer ${process.env.LATE_API_KEY}`,
          'Content-Type': 'application/json',
        },
      });
      if (response.ok) continue;
      const details = await response.text().catch(() => '');
      const state = await zernioPostState(latePostId);
      if (state === 'scheduled' || state === 'unknown') {
        logger.error(`Failed to delete post ${latePostId} from LATE:`, details);
        return {
          ok: false,
          status: 502,
          error: 'Could not remove this post from the social scheduler, so it would still publish. Please try again.',
          details,
        };
      }
      logger.warn(`LATE delete refused for ${latePostId} (${state}); removing from the calendar only`);
    } catch (error) {
      logger.error(`Error deleting post ${latePostId} from LATE:`, error);
      return {
        ok: false,
        status: 500,
        error: 'Failed to delete from LATE',
        details: error instanceof Error ? error.message : 'Unknown error',
      };
    }
  }
  return { ok: true };
}

export type LateRescheduleResult = { ok: true } | { ok: false; status: number; error: string };

/**
 * When a post's day or time changes, move it in LATE too if it is already scheduled
 * there; otherwise it would still publish at the old time. Call before saving the
 * change, and only save if this returns ok. Posts not scheduled in LATE are a no-op.
 */
export async function syncLateSchedule(
  supabase: SupabaseClient,
  postId: string,
  next: { scheduled_date?: string; scheduled_time?: string }
): Promise<LateRescheduleResult> {
  if (next.scheduled_date === undefined && next.scheduled_time === undefined) return { ok: true };

  const { data: post, error } = await supabase
    .from('calendar_scheduled_posts')
    .select('client_id, scheduled_date, scheduled_time, late_post_id, late_status')
    .eq('id', postId)
    .single();

  if (error || !post) {
    return { ok: false, status: 404, error: 'Post not found' };
  }
  if (!post.late_post_id || post.late_status !== 'scheduled') return { ok: true };

  const date = next.scheduled_date ?? post.scheduled_date;
  const time = next.scheduled_time ?? post.scheduled_time;
  if (!date || !time) return { ok: true };

  const { data: client } = await supabase
    .from('clients')
    .select('timezone')
    .eq('id', post.client_id)
    .single();
  const timezone = client?.timezone || 'Pacific/Auckland';

  // late_status never moves past 'scheduled', so a post whose time has passed has most
  // likely gone out already; leave LATE alone and just update our record as before.
  if (post.scheduled_date && post.scheduled_time) {
    const currentUtcMs = zonedLocalToUtcMs(
      `${post.scheduled_date}T${normalizeTimeOfDay(post.scheduled_time) ?? post.scheduled_time}`,
      timezone
    );
    if (!Number.isNaN(currentUtcMs) && currentUtcMs <= Date.now()) return { ok: true };
  }

  const localDateTime = `${date}T${normalizeTimeOfDay(time) ?? time}`;
  const utcMs = zonedLocalToUtcMs(localDateTime, timezone);
  if (!Number.isNaN(utcMs) && utcMs < Date.now()) {
    return { ok: false, status: 400, error: 'This post is already scheduled. Pick a time in the future.' };
  }

  // A post sent to each platform separately has a Zernio post per send: move them all
  const latePostIds = await zernioPostIdsForPost(supabase, postId, post.late_post_id);
  for (const latePostId of latePostIds) {
    const response = await fetch(`https://getlate.dev/api/v1/posts/${latePostId}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${process.env.LATE_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ scheduledFor: localDateTime, timezone }),
    });

    if (!response.ok) {
      const details = await response.text().catch(() => '');
      // Zernio refuses to move posts it no longer has, or that already published/failed.
      // Those won't publish at the old time, so the calendar can move freely.
      const state = await zernioPostState(latePostId);
      if (state === 'missing' || state === 'done') {
        logger.warn('Post no longer scheduled in LATE; moving it in the calendar only', { postId, latePostId, state });
        continue;
      }
      logger.error('Failed to reschedule post in LATE', { postId, latePostId, status: response.status, details });
      return { ok: false, status: 502, error: 'Could not move the scheduled post in the social scheduler. Please try again.' };
    }
  }

  return { ok: true };
}
