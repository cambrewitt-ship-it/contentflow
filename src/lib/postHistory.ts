import { after } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import logger from '@/lib/logger';
import { createSupabaseAdmin } from '@/lib/supabaseServer';
import { withFacebookCaptions } from '@/lib/captionLibraryServer';
import { createNotification } from '@/lib/notifications';
import { diffWords, summarizeDiff } from '@/lib/textDiff';

/**
 * Post version history (migrations/042-post-version-history.sql).
 *
 * - Every write to calendar_scheduled_posts should carry an actor stamp
 *   (`updateCalendarPost` / `actorStamp`); the database trigger turns each change into a
 *   `post_versions` row with who/when/what, so paths that forget still get a row ("Unknown").
 * - What was handed to Zernio is recorded as `sent_caption` (+ a `sent` history row), so a
 *   post can always say "published with this copy".
 * - A caption change on a post Zernio still has scheduled is pushed to Zernio
 *   (`syncZernioCaptionAfterResponse`); when it can't be (already published), the agency is alerted.
 */

export type PostActorType = 'agency' | 'client' | 'approval_link' | 'portal' | 'system' | 'unknown';

export interface PostActor {
  type: PostActorType;
  name?: string | null;
  /** Where the change came from, e.g. 'calendar', 'approval_link', 'portal_approvals' */
  source?: string | null;
}

export type PostVersionEvent =
  | 'created'
  | 'edited'
  | 'sent'
  | 'zernio_updated'
  | 'zernio_update_failed'
  | 'send_blocked';

export interface PostVersion {
  id: string;
  post_id: string;
  event: PostVersionEvent;
  caption_version: number | null;
  caption: string | null;
  previous_caption: string | null;
  changed_fields: string[];
  snapshot: Record<string, unknown>;
  previous: Record<string, unknown>;
  actor_type: PostActorType;
  actor_name: string | null;
  source: string | null;
  note: string | null;
  created_at: string;
}

export const POST_HISTORY_SETUP_MESSAGE =
  'Post history needs a one-off database update: run migrations/042-post-version-history.sql in Supabase.';

type StampColumn = 'change_actor_name' | 'change_actor_type' | 'change_source' | 'change_stamped_at';

export function actorStamp(actor: PostActor): Record<StampColumn, string | null> {
  return {
    change_actor_name: actor.name?.trim() || null,
    change_actor_type: actor.type,
    change_source: actor.source ?? null,
    change_stamped_at: new Date().toISOString(),
  };
}

/** Postgres "undefined column/table" or PostgREST "column not in schema cache". */
export function isMissingSchema(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  return (
    error.code === '42703' ||
    error.code === '42P01' ||
    error.code === 'PGRST204' ||
    error.code === 'PGRST205' ||
    /column .* does not exist|could not find the .* column/i.test(error.message ?? '')
  );
}

/**
 * Update a calendar post with an actor stamp. If migration 042 hasn't been run the stamp
 * columns don't exist yet, so the update is retried without them rather than failing.
 */
export async function updateCalendarPost(
  supabase: SupabaseClient,
  postId: string,
  updates: Record<string, unknown>,
  actor: PostActor,
  filters: Record<string, string> = {}
): Promise<{ error: { code?: string; message?: string } | null }> {
  const run = (values: Record<string, unknown>) => {
    let query = supabase.from('calendar_scheduled_posts').update(values).eq('id', postId);
    for (const [column, value] of Object.entries(filters)) query = query.eq(column, value);
    return query;
  };
  const { error } = await run({ ...updates, ...actorStamp(actor) });
  if (error && isMissingSchema(error)) {
    const { error: retryError } = await run(updates);
    return { error: retryError };
  }
  return { error };
}

/** The agency user's display name: profile name, else the email's local part. */
export async function agencyActor(
  user: { id: string; email?: string | null; user_metadata?: Record<string, unknown> | null },
  source = 'calendar'
): Promise<PostActor> {
  const metaName = user.user_metadata?.full_name ?? user.user_metadata?.name;
  let name = typeof metaName === 'string' && metaName.trim() ? metaName.trim() : null;
  if (!name) {
    try {
      const { data } = await createSupabaseAdmin()
        .from('user_profiles')
        .select('full_name')
        .eq('id', user.id)
        .maybeSingle();
      name = (data?.full_name as string | undefined)?.trim() || null;
    } catch {
      // fall through to email
    }
  }
  return { type: 'agency', name: name || user.email?.split('@')[0] || 'Agency', source };
}

/** Add a non-trigger history row (sends, Zernio syncs, blocked sends). Never throws. */
export async function recordPostEvent(params: {
  postId: string;
  clientId: string;
  event: PostVersionEvent;
  actor: PostActor;
  caption?: string | null;
  captionVersion?: number | null;
  previousCaption?: string | null;
  note?: string | null;
  snapshot?: Record<string, unknown>;
}): Promise<void> {
  try {
    const { error } = await createSupabaseAdmin().from('post_versions').insert({
      post_id: params.postId,
      client_id: params.clientId,
      event: params.event,
      caption: params.caption ?? null,
      caption_version: params.captionVersion ?? null,
      previous_caption: params.previousCaption ?? null,
      note: params.note ?? null,
      snapshot: params.snapshot ?? {},
      actor_type: params.actor.type,
      actor_name: params.actor.name ?? null,
      source: params.actor.source ?? null,
    });
    if (error && !isMissingSchema(error)) logger.warn('Failed to record post event', error);
  } catch (error) {
    logger.warn('Failed to record post event', error);
  }
}

/** Most recent caption change on a post (who and when), for conflict messages. */
export async function latestCaptionChange(
  postId: string
): Promise<{ actor_name: string | null; actor_type: string; created_at: string; caption_version: number | null } | null> {
  const { data, error } = await createSupabaseAdmin()
    .from('post_versions')
    .select('actor_name, actor_type, created_at, caption_version, changed_fields, event')
    .eq('post_id', postId)
    .order('created_at', { ascending: false })
    .limit(30);
  if (error || !data) return null;
  const row = data.find(
    (r) => r.event === 'created' || (r.event === 'edited' && (r.changed_fields as string[] | null)?.includes('caption'))
  );
  return row
    ? {
        actor_name: row.actor_name as string | null,
        actor_type: row.actor_type as string,
        created_at: row.created_at as string,
        caption_version: row.caption_version as number | null,
      }
    : null;
}

export function actorLabel(actorType: string | null | undefined, actorName: string | null | undefined): string {
  const name = actorName?.trim();
  switch (actorType) {
    case 'approval_link':
      return name ? `${name} (approval link)` : 'The client (approval link)';
    case 'portal':
    case 'client':
      return name ? `${name} (client portal)` : 'The client (portal)';
    case 'agency':
      return name || 'Your team';
    case 'system':
      return name || 'ContentFlow';
    default:
      return name || 'Someone';
  }
}

// ---------------------------------------------------------------------------
// Keeping Zernio's copy in step with the calendar
// ---------------------------------------------------------------------------

const ZERNIO_BASE = 'https://getlate.dev/api/v1';

interface ZernioPlatformTarget {
  platform: string;
  accountId: string | { _id?: string } | null;
  customContent?: string | null;
  platformSpecificData?: Record<string, unknown> | null;
  scheduledFor?: string | null;
}

async function zernioFetch(path: string, init?: RequestInit) {
  return fetch(`${ZERNIO_BASE}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${process.env.LATE_API_KEY}`,
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    signal: AbortSignal.timeout(20_000),
  });
}

type SyncOutcome = 'updated' | 'already_published' | 'not_scheduled' | 'in_sync' | 'failed';

/** Update one Zernio post's text, keeping its platforms (Facebook gets its own caption). */
async function updateZernioPostText(
  admin: SupabaseClient,
  clientId: string,
  latePostId: string,
  caption: string
): Promise<SyncOutcome> {
  const getRes = await zernioFetch(`/posts/${latePostId}`);
  if (getRes.status === 404 || getRes.status === 410) return 'not_scheduled';
  if (!getRes.ok) return 'failed';
  const body = (await getRes.json().catch(() => ({}))) as {
    post?: { status?: string; content?: string; platforms?: ZernioPlatformTarget[] };
  };
  const post = body.post;
  const status = String(post?.status ?? '').toLowerCase();
  if (['published', 'partial', 'publishing'].includes(status)) return 'already_published';
  if (!['scheduled', 'draft', 'failed', 'cancelled', 'pending'].includes(status)) {
    return status === 'deleted' ? 'not_scheduled' : 'failed';
  }

  // Send every existing platform back (so replace-vs-merge doesn't matter), with the
  // Facebook caption rebuilt from the new text and any stale per-platform override dropped.
  const platforms = (post?.platforms ?? [])
    .map((p) => {
      const accountId = typeof p.accountId === 'string' ? p.accountId : p.accountId?._id;
      if (!accountId) return null;
      return {
        platform: p.platform,
        accountId,
        ...(p.platformSpecificData ? { platformSpecificData: p.platformSpecificData } : {}),
        ...(p.scheduledFor ? { scheduledFor: p.scheduledFor } : {}),
      };
    })
    .filter((p): p is NonNullable<typeof p> => p !== null);
  const withFb = platforms.length ? await withFacebookCaptions(admin, clientId, caption, platforms) : [];

  const putRes = await zernioFetch(`/posts/${latePostId}`, {
    method: 'PUT',
    body: JSON.stringify({ content: caption, ...(withFb.length ? { platforms: withFb } : {}) }),
  });
  if (!putRes.ok) {
    logger.error('Zernio caption update failed', {
      latePostId,
      status: putRes.status,
      details: (await putRes.text().catch(() => '')).slice(0, 500),
    });
    return 'failed';
  }
  return 'updated';
}

/**
 * Push a calendar post's current caption to every Zernio post made from it that hasn't
 * published yet. Records the result in the history; alerts the agency when the copy that
 * went out (or will go out) is older than the calendar's.
 */
export async function syncZernioCaption(postId: string, actor: PostActor): Promise<SyncOutcome> {
  const admin = createSupabaseAdmin();
  const { data: post, error } = await admin
    .from('calendar_scheduled_posts')
    .select('*')
    .eq('id', postId)
    .maybeSingle();
  if (error || !post) return 'failed';

  const caption: string = (post.caption as string | null)?.trim() ?? '';
  const sentCaption = (post.sent_caption as string | null | undefined) ?? null;
  if (!caption) return 'in_sync';

  // Every Zernio post made from this calendar post (one per account it was scheduled to)
  const latePostIds = new Set<string>();
  if (post.late_post_id) latePostIds.add(String(post.late_post_id));
  const { data: rows } = await admin
    .from('scheduled_posts')
    .select('late_post_id, status')
    .eq('post_id', postId);
  for (const row of rows ?? []) if (row.late_post_id) latePostIds.add(String(row.late_post_id));
  if (latePostIds.size === 0) return 'not_scheduled';
  if (sentCaption !== null && sentCaption === caption) return 'in_sync';

  const outcomes: SyncOutcome[] = [];
  for (const latePostId of latePostIds) {
    try {
      outcomes.push(await updateZernioPostText(admin, String(post.client_id), latePostId, caption));
    } catch (err) {
      logger.error('Zernio caption sync error', { postId, latePostId, err });
      outcomes.push('failed');
    }
  }

  const updated = outcomes.includes('updated');
  const published = outcomes.includes('already_published');
  const failed = outcomes.includes('failed');
  const clientId = String(post.client_id);
  const version = (post.caption_version as number | undefined) ?? null;

  if (updated) {
    // Zernio now has this copy: it's what will go out (for the accounts still scheduled)
    const { error: sentError } = await admin
      .from('calendar_scheduled_posts')
      .update({ sent_caption: caption, sent_caption_version: version, sent_at: new Date().toISOString() })
      .eq('id', postId);
    if (sentError && !isMissingSchema(sentError)) logger.warn('Failed to record synced caption', sentError);
    await recordPostEvent({
      postId,
      clientId,
      event: 'zernio_updated',
      actor: { type: 'system', name: 'ContentFlow', source: actor.source },
      caption,
      captionVersion: version,
      previousCaption: sentCaption,
      note: published
        ? 'Updated in Zernio for accounts not yet published; some accounts had already published the older copy.'
        : 'Scheduled post in Zernio updated to this copy.',
    });
  }

  if (published || (failed && !updated)) {
    const note = published
      ? 'Already published with an older copy — the live post was not changed.'
      : 'Could not update the scheduled post in Zernio — it still has the older copy.';
    await recordPostEvent({
      postId,
      clientId,
      event: 'zernio_update_failed',
      actor: { type: 'system', name: 'ContentFlow', source: actor.source },
      caption,
      captionVersion: version,
      previousCaption: sentCaption,
      note,
    });
    // The database trigger already alerts when a caption changes after the post's time has
    // passed; alert here for the cases it can't see (failed update before the post time).
    if (!published) await alertStaleCopy(admin, post, actor, caption, sentCaption, note);
  }

  return updated ? 'updated' : published ? 'already_published' : failed ? 'failed' : 'not_scheduled';
}

async function alertStaleCopy(
  admin: SupabaseClient,
  post: Record<string, unknown>,
  actor: PostActor,
  caption: string,
  sentCaption: string | null,
  note: string
) {
  const { data: client } = await admin
    .from('clients')
    .select('user_id, name')
    .eq('id', String(post.client_id))
    .maybeSingle();
  if (!client?.user_id) return;
  const changes = sentCaption ? summarizeDiff(diffWords(sentCaption, caption)) : 'caption changed';
  await createNotification({
    userId: client.user_id as string,
    clientId: String(post.client_id),
    type: 'post_published_stale',
    title: 'Scheduled post has an older caption',
    body: `${actorLabel(actor.type, actor.name)} changed the caption of a post for ${client.name ?? 'a client'} (${changes}). ${note}`,
    link: `/dashboard/client/${post.client_id}/calendar?post=${post.id}`,
    metadata: { post_id: post.id },
  });
}

/** Run the Zernio sync after the response (never delays or fails the edit itself). */
export function syncZernioCaptionAfterResponse(postId: string, actor: PostActor): void {
  const task = () =>
    syncZernioCaption(postId, actor).catch((err) => logger.error('Zernio caption sync failed', { postId, err }));
  try {
    after(task);
  } catch {
    void task();
  }
}

/** Update a post in either post table; calendar posts get the actor stamp. */
export async function updatePostRow(
  supabase: SupabaseClient,
  table: string,
  postId: string,
  updates: Record<string, unknown>,
  actor: PostActor
): Promise<{ error: { code?: string; message?: string } | null }> {
  if (table === 'calendar_scheduled_posts') return updateCalendarPost(supabase, postId, updates, actor);
  const { error } = await supabase.from(table).update(updates).eq('id', postId);
  return { error };
}
