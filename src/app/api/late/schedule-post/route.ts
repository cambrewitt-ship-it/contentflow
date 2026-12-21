import { NextRequest, NextResponse } from 'next/server';
import logger from '@/lib/logger';
import { checkSocialMediaPostingPermission } from '@/lib/subscriptionMiddleware';
import { requireClientOwnership } from '@/lib/authHelpers';
import { markOnboardingStep } from '@/lib/onboardingHelpers';
import { toLateMediaItem, LateUploadError, isVideoMediaUrl } from '@/lib/lateMedia';
import { zonedLocalToUtcMs } from '@/lib/lateReschedule';
import { withFacebookCaptions } from '@/lib/captionLibraryServer';
import {
  actorLabel,
  agencyActor,
  isMissingSchema,
  latestCaptionChange,
  recordPostEvent,
  updateCalendarPost,
} from '@/lib/postHistory';

// Carousel posts re-host each extra photo on LATE before scheduling
export const maxDuration = 300;

const PAST_DUE_BUFFER_MS = 60 * 1000;

type ScheduleAccount = { platform: string; _id: string; username?: string; displayName?: string };

/** A readable reason from a Zernio error response, so the person scheduling sees why it failed. */
function zernioErrorMessage(status: number, text: string): string {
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

type PlatformOutcome = { platform: string; accountId?: string; failed: boolean; error?: string };

/**
 * Per-platform results from a created Zernio post. Platforms publish independently, so
 * one can fail (e.g. Instagram rejecting the media) while the others are scheduled.
 */
function platformOutcomes(lateData: Record<string, unknown>): PlatformOutcome[] {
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
// Platforms that reject posts without a photo or video
const MEDIA_REQUIRED_PLATFORMS = new Set(['instagram', 'tiktok', 'youtube', 'pinterest']);

export async function POST(request: NextRequest) {
  try {
    // Check subscription permissions for social media posting
    const permissionCheck = await checkSocialMediaPostingPermission(request);
    if (!permissionCheck.allowed) {
      return NextResponse.json(
        { error: permissionCheck.error },
        { status: 403 }
      );
    }

    const body = await request.json();

    logger.debug('Scheduling post request', { 
      bodyKeys: Object.keys(body) 
    });

    const { 
      postId, 
      caption, 
      lateMediaUrl, 
      mediaType,
      scheduledDateTime, 
      selectedAccounts,
      clientId,
      // The caption as the browser last loaded it from the database. When it no longer
      // matches, someone changed the post since: refuse rather than send stale copy.
      expectedCaption,
    } = body;

    // Check for required fields. lateMediaUrl is optional: text-only posts (e.g. copy + an
    // article link) have no media.
    if (
      !postId ||
      caption === undefined ||
      caption === null
    ) {
      logger.error('Missing required fields:', {
        postId,
        caption,
        captionType: typeof caption,
        lateMediaUrl: !!lateMediaUrl
      });
      logger.error('lateMediaUrl value:', lateMediaUrl);
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    if (!clientId) {
      return NextResponse.json(
        { error: 'Missing required fields', details: 'clientId is required' },
        { status: 400 }
      );
    }

    const auth = await requireClientOwnership(request, clientId);
    if (auth.error) return auth.error;
    const { supabase, user } = auth;

    // Validate caption content - reject empty captions
    if (!caption || caption.trim() === '') {
      logger.error('Empty caption rejected:', {
        caption,
        captionType: typeof caption,
        captionLength: caption?.length
      });
      return NextResponse.json(
        { error: 'Caption/content is required for social media posts' },
        { status: 400 }
      );
    }
    
    logger.debug('Selected accounts', {
      accountCount: Array.isArray(selectedAccounts) ? selectedAccounts.length : 0
    });

    if (!Array.isArray(selectedAccounts) || selectedAccounts.length === 0) {
      logger.error('No selected accounts provided');
      return NextResponse.json(
        { error: 'At least one social account must be selected' },
        { status: 400 }
      );
    }

    // One Zernio post goes to every selected account (Facebook + Instagram together, etc.).
    // Each account once: Zernio rejects the same account twice in one post.
    const requestedAccounts: ScheduleAccount[] = [];
    const seenAccountIds = new Set<string>();
    for (const account of selectedAccounts as ScheduleAccount[]) {
      if (!account?._id || !account.platform || seenAccountIds.has(account._id)) continue;
      seenAccountIds.add(account._id);
      requestedAccounts.push(account);
    }
    if (requestedAccounts.length === 0) {
      return NextResponse.json(
        { error: 'At least one social account must be selected' },
        { status: 400 }
      );
    }

    const { data: scheduledPost, error: scheduledPostError } = await supabase
      .from('calendar_scheduled_posts')
      .select('*')
      .eq('id', postId)
      .single();

    if (scheduledPostError && scheduledPostError.code !== 'PGRST116') {
      logger.error('Error verifying scheduled post ownership:', scheduledPostError);
      return NextResponse.json(
        { error: 'Failed to verify scheduled post ownership' },
        { status: 500 }
      );
    }

    if (!scheduledPost) {
      return NextResponse.json(
        { error: 'Scheduled post not found' },
        { status: 404 }
      );
    }

    if (scheduledPost.client_id !== clientId) {
      return NextResponse.json(
        { error: 'Forbidden' },
        { status: 403 }
      );
    }

    const actor = await agencyActor(user, 'calendar_schedule');
    const savedCaption: string = typeof scheduledPost.caption === 'string' ? scheduledPost.caption : '';

    // Never send copy the browser loaded before someone else changed it
    if (typeof expectedCaption === 'string' && savedCaption.trim() !== expectedCaption.trim()) {
      const change = await latestCaptionChange(postId);
      const changedBy = change ? actorLabel(change.actor_type, change.actor_name) : 'Someone';
      await recordPostEvent({
        postId,
        clientId,
        event: 'send_blocked',
        actor,
        caption: caption,
        previousCaption: savedCaption,
        captionVersion: (scheduledPost.caption_version as number | undefined) ?? null,
        note: `Not sent: the caption had been changed by ${changedBy} since the calendar loaded it.`,
      });
      return NextResponse.json(
        {
          error: `Not posted: ${changedBy} changed this caption${change ? ` at ${change.created_at}` : ''} after your calendar loaded it. Check the latest copy and post again.`,
          code: 'caption_changed',
          currentCaption: savedCaption,
          captionVersion: scheduledPost.caption_version ?? null,
          changedBy,
          changedAt: change?.created_at ?? null,
        },
        { status: 409 }
      );
    }

    if (!lateMediaUrl) {
      const mediaRequired = requestedAccounts.filter((account) =>
        MEDIA_REQUIRED_PLATFORMS.has(String(account.platform).toLowerCase())
      );
      if (mediaRequired.length > 0) {
        return NextResponse.json(
          {
            error: `${Array.from(new Set(mediaRequired.map((a) => a.platform))).join(', ')} posts need a photo or video. Add one, or post this text-only post to Facebook, LinkedIn or X instead.`,
          },
          { status: 400 }
        );
      }
    }

    const platforms = requestedAccounts.map((account) => ({
      platform: account.platform,
      accountId: account._id
    }));

    // Fetch client's timezone from database
    const { data: clientData, error: clientError } = await supabase
      .from('clients')
      .select('timezone')
      .eq('id', clientId)
      .single();

    if (clientError) {
      logger.error('Error fetching client timezone:', clientError);
    }

    // Use client's timezone or default to Pacific/Auckland
    const clientTimezone = clientData?.timezone || 'Pacific/Auckland';

    // Parse and format the scheduled date/time
    const [datePart, timePart] = scheduledDateTime.split('T');
    const localDateTime = `${datePart}T${timePart}`; // Use user's local time directly

    // Ensure we have valid content for LATE API
    const finalContent = caption.trim() || 'Posted via Content Manager';

    // media_urls[0] is the cover, which the client already uploaded as lateMediaUrl
    const extraMediaUrls: string[] = Array.isArray(scheduledPost.media_urls) ? scheduledPost.media_urls.slice(1) : [];
    let extraMediaItems: Array<{ type: 'image' | 'video'; url: string }>;
    try {
      extraMediaItems = await Promise.all(extraMediaUrls.map((url) => toLateMediaItem(url)));
    } catch (mediaError) {
      logger.error('Failed to prepare carousel media for LATE:', mediaError);
      return NextResponse.json(
        {
          error: 'Failed to upload carousel photos',
          details: mediaError instanceof LateUploadError ? mediaError.details : undefined,
        },
        { status: mediaError instanceof LateUploadError ? mediaError.status : 500 }
      );
    }

    // LATE publishes a post whose time has passed inside the request itself, which for an
    // Instagram carousel takes over a minute and can outlive our request. Schedule those a
    // minute out instead so LATE queues them and responds straight away.
    const scheduledUtcMs = zonedLocalToUtcMs(localDateTime, clientTimezone);
    const isPastDue = !Number.isNaN(scheduledUtcMs) && scheduledUtcMs < Date.now() + PAST_DUE_BUFFER_MS;
    const scheduleTiming = isPastDue
      ? { scheduledFor: new Date(Date.now() + PAST_DUE_BUFFER_MS).toISOString(), timezone: 'UTC' }
      : { scheduledFor: localDateTime, timezone: clientTimezone }; // e.g. "2024-09-16T18:00:00"

    // Log what we're sending to LATE
    // Facebook can't tag through the API, so saved @instagramhandles read as the
    // account's Facebook name there (customContent is Zernio's per-platform caption).
    const platformsWithFbCaptions = await withFacebookCaptions(supabase, clientId, finalContent, platforms);

    // "First comment" (usually the link): Zernio posts it on Facebook right after
    // publishing; on Instagram the Feed Checker posts it once the post is live.
    // Missing column (migration 036 not run) just means no first comment.
    const { data: firstCommentRow } = await supabase
      .from('calendar_scheduled_posts')
      .select('first_comment')
      .eq('id', postId)
      .maybeSingle();
    const firstComment = typeof firstCommentRow?.first_comment === 'string' ? firstCommentRow.first_comment.trim() : '';
    const platformsWithCaptions = firstComment
      ? platformsWithFbCaptions.map((p) =>
          String(p.platform).toLowerCase() === 'facebook' ? { ...p, platformSpecificData: { firstComment } } : p
        )
      : platformsWithFbCaptions;

    const requestBody = {
      content: finalContent,
      platforms: platformsWithCaptions,
      ...scheduleTiming,
      ...(lateMediaUrl
        ? {
            mediaItems: [
              {
                // Zernio rejects a type that contradicts the URL's extension
                type: mediaType === 'video' || isVideoMediaUrl(lateMediaUrl) ? 'video' : 'image',
                url: lateMediaUrl
              },
              ...extraMediaItems,
            ],
          }
        : {}),
    };

    logger.debug('LATE request body', {
      ...requestBody,
      platforms: requestBody.platforms
    });

    const lateResponse = await fetch('https://getlate.dev/api/v1/posts', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${process.env.LATE_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(requestBody)
    });

    if (!lateResponse.ok) {
      const errorText = await lateResponse.text();
      logger.error('LATE API error:', {
        status: lateResponse.status,
        body: errorText.slice(0, 2000),
        platforms: platforms.map((p) => p.platform),
      });
      // Show the reason (e.g. Instagram rejecting the media) instead of a bare "failed"
      return NextResponse.json(
        {
          error: `Not scheduled: ${zernioErrorMessage(lateResponse.status, errorText)}`,
          code: 'zernio_error',
          zernioStatus: lateResponse.status,
        },
        { status: lateResponse.status >= 500 ? 502 : 400 }
      );
    }
    
    const lateData = (await lateResponse.json().catch(() => ({}))) as Record<string, unknown>;
    const lateDataPost = lateData.post as { _id?: string } | undefined;
    const latePostId =
      lateDataPost?._id ||
      (lateData.id as string | undefined) ||
      (lateData.postId as string | undefined) ||
      (lateData.latePostId as string | undefined) ||
      null;

    logger.debug('LATE response data', {
      latePostId,
      status: lateResponse.status,
      lateData
    });

    // Platforms publish independently: keep the accounts that went through, report the rest
    const outcomes = platformOutcomes(lateData);
    const failedOutcomes = outcomes.filter((o) => o.failed);
    const accountFailed = (account: ScheduleAccount) =>
      failedOutcomes.some(
        (o) =>
          o.platform === String(account.platform).toLowerCase() &&
          (!o.accountId || o.accountId === account._id)
      );
    const scheduledAccounts = requestedAccounts.filter((a) => !accountFailed(a));
    const failedPlatforms = requestedAccounts
      .filter(accountFailed)
      .map((a) => ({
        platform: a.platform,
        accountId: a._id,
        name: a.displayName || a.username || a.platform,
        error:
          failedOutcomes.find(
            (o) => o.platform === String(a.platform).toLowerCase() && (!o.accountId || o.accountId === a._id)
          )?.error || 'Failed to publish',
      }));

    if (scheduledAccounts.length === 0) {
      logger.error('Zernio failed every platform of the post', { latePostId, failedPlatforms });
      return NextResponse.json(
        {
          error: `Not posted: ${failedPlatforms.map((f) => `${f.name} (${f.platform}): ${f.error}`).join('; ')}`,
          code: 'zernio_platforms_failed',
          failedPlatforms,
        },
        { status: 502 }
      );
    }
    if (failedPlatforms.length > 0) {
      logger.warn('Zernio failed some platforms of the post', { latePostId, failedPlatforms });
    }

    // Save late_post_id and platforms to calendar_scheduled_posts. A post may already be
    // scheduled to other platforms by an earlier send, so add to the platforms it's
    // already scheduled to rather than replacing them.
    const { data: existingPost } = await supabase
      .from('calendar_scheduled_posts')
      .select('platforms_scheduled')
      .eq('id', postId)
      .single();
    const platformsScheduled = Array.from(new Set([
      ...((existingPost?.platforms_scheduled as string[] | null) ?? []),
      ...scheduledAccounts.map((a) => a.platform),
    ].map((p: string) => p.toLowerCase())));

    const { error: updateError } = await supabase
      .from('calendar_scheduled_posts')
      .update({ 
        late_status: 'scheduled',
        late_post_id: latePostId,
        platforms_scheduled: platformsScheduled
      })
      .eq('id', postId);
    
    if (updateError) {
      logger.error('Database update error:', updateError);
    }

    // Record exactly what was handed to Zernio. If the calendar sent an edit that wasn't
    // saved yet, save it first so the calendar shows what actually went out.
    try {
      if (finalContent !== savedCaption.trim()) {
        const { error: captionError } = await updateCalendarPost(supabase, postId, { caption: finalContent }, actor);
        if (captionError) logger.error('Failed to save sent caption to the post:', captionError);
      }
      const { data: versionRow } = await supabase
        .from('calendar_scheduled_posts')
        .select('caption_version')
        .eq('id', postId)
        .maybeSingle();
      const sentVersion = (versionRow as { caption_version?: number } | null)?.caption_version ?? null;
      const { error: sentError } = await supabase
        .from('calendar_scheduled_posts')
        .update({
          sent_caption: finalContent,
          sent_caption_version: sentVersion,
          sent_at: new Date().toISOString(),
          sent_by_name: actor.name ?? null,
        })
        .eq('id', postId);
      if (sentError && !isMissingSchema(sentError)) logger.error('Failed to record sent caption:', sentError);
      await recordPostEvent({
        postId,
        clientId,
        event: 'sent',
        actor,
        caption: finalContent,
        captionVersion: sentVersion,
        note: `${isPastDue ? 'Posted now' : `Scheduled for ${localDateTime}`} to ${scheduledAccounts
          .map((a) => a.displayName || a.username || a.platform)
          .join(', ')}${failedPlatforms.length ? ` (failed: ${failedPlatforms.map((f) => `${f.name}: ${f.error}`).join('; ')})` : ''}`,
        snapshot: { late_post_id: latePostId, platforms: scheduledAccounts.map((a) => a.platform) },
      });
    } catch (historyError) {
      logger.error('Failed to record send in post history:', historyError);
    }
    
    // Get the post data from calendar_scheduled_posts to preserve image_url
    const { data: calendarPost, error: fetchError } = await supabase
      .from('calendar_scheduled_posts')
      .select('image_url')
      .eq('id', postId)
      .single();
    
    if (fetchError) {
      logger.error('Error fetching calendar post:', fetchError);
    }
    
    // Also save to scheduled_posts table with LATE post ID
    const { error: scheduleError } = await supabase
      .from('scheduled_posts')
      .insert({
        client_id: clientId,
        post_id: postId,
        scheduled_time: localDateTime,
        account_ids: scheduledAccounts.map((a) => a._id),
        status: 'scheduled',
        late_post_id: latePostId,
        image_url: calendarPost?.image_url || null // Preserve image_url from calendar post
      });
    
    if (scheduleError) {
      logger.error('Schedule save error:', scheduleError);
    }
    
    // Mark onboarding: post successfully published to social media (fire-and-forget)
    markOnboardingStep(supabase, user.id, 'checklist_publish_post');

    // At the END of the function, make sure to return:
    return NextResponse.json({
      success: true,
      latePostId: latePostId,
      late_post_id: latePostId,
      id: latePostId,
      platforms_scheduled: platformsScheduled,
      scheduledAccountIds: scheduledAccounts.map((a) => a._id),
      // Accounts Zernio couldn't take (the others are scheduled)
      failedPlatforms,
    });

  } catch (error) {
    logger.error('Error scheduling post:', error);
    return NextResponse.json({ error: 'Failed to schedule post' }, { status: 500 });
  }
}
