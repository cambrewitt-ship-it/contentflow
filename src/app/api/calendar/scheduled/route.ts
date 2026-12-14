import { NextResponse } from 'next/server';
import { z } from 'zod';
import logger from '@/lib/logger';
import { createSupabaseWithToken, createSupabaseAdmin } from '@/lib/supabaseServer';
import { uuidSchema } from '@/lib/validators';
import { markOnboardingStep } from '@/lib/onboardingHelpers';
import { TARGET_PLATFORM_IDS, normalizeTargetPlatforms } from '@/lib/targetPlatforms';
import { syncLateSchedule, zernioPostState } from '@/lib/lateReschedule';
import { actorStamp, agencyActor, isMissingSchema, syncZernioCaptionAfterResponse, updateCalendarPost } from '@/lib/postHistory';

const booleanStringSchema = z
  .union([z.literal('true'), z.literal('false')])
  .optional();

const getQuerySchema = z.object({
  clientId: uuidSchema,
  projectId: uuidSchema.nullish(),
  filterUntagged: booleanStringSchema,
  // Omitted = every post for the client. The calendar needs the full set: a capped list
  // (ordered by date) silently drops the furthest-out posts once a client has more than the cap.
  limit: z
    .string()
    .optional()
    .transform((value) => {
      if (value === undefined) return undefined;
      const parsed = Number.parseInt(value, 10);
      if (Number.isNaN(parsed)) {
        throw new Error('limit must be a number');
      }
      return parsed;
    })
    .refine((value) => value === undefined || (value >= 1 && value <= 200), {
      message: 'limit must be between 1 and 200',
    }),
  includeImageData: booleanStringSchema,
});

const scheduledPostSchema = z.object({
  scheduledPost: z.object({
    project_id: uuidSchema.nullish(),
    client_id: uuidSchema,
    caption: z.string().max(5000).optional(),
    image_url: z.string().url().nullable().optional(),
    media_urls: z.array(z.string().url()).max(20).nullable().optional(),
    target_platforms: z.array(z.enum(TARGET_PLATFORM_IDS)).max(TARGET_PLATFORM_IDS.length).optional(),
    post_notes: z.string().max(5000).nullable().optional(),
    scheduled_date: z.string().min(1, 'scheduled_date is required'),
    scheduled_time: z.string().min(1, 'scheduled_time is required'),
  }),
  unscheduledId: uuidSchema.optional(),
});

const patchSchema = z.object({
  postId: uuidSchema,
  updates: z
    .object({
      target_platforms: z.array(z.enum(TARGET_PLATFORM_IDS)).max(TARGET_PLATFORM_IDS.length).optional(),
    })
    .passthrough(),
});

const rescheduleSchema = z.object({
  postId: uuidSchema,
  scheduledDate: z.string().min(1, 'scheduledDate is required'),
  clientId: uuidSchema,
});

const deleteSchema = z.object({
  postId: uuidSchema,
});

function parseBooleanFlag(value: string | undefined | null): boolean {
  return value === 'true';
}

async function getAuthorizedContext(request: Request) {
  const authHeader = request.headers.get('authorization');

  if (!authHeader?.startsWith('Bearer ')) {
    return {
      error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    };
  }

  const token = authHeader.substring(7);
  const supabase = createSupabaseWithToken(token);
  const {
    data: { user },
    error: userError,
  } = await supabase.auth.getUser();

  if (userError || !user) {
    logger.warn('Unauthorized calendar access attempt', { reason: userError?.message });
    return {
      error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }),
    };
  }

  return { supabase, user };
}

async function verifyClientOwnership(
  supabase: ReturnType<typeof createSupabaseWithToken>,
  clientId: string,
  userId: string
) {
  const { data: client, error: clientError } = await supabase
    .from('clients')
    .select('id, user_id')
    .eq('id', clientId)
    .single();

  if (clientError) {
    logger.error('Client ownership verification failed', clientError);
    return false;
  }

  if (!client || client.user_id !== userId) {
    logger.warn('Forbidden calendar access attempt', { clientId, userId });
    return false;
  }

  return true;
}

const SCHEDULED_PAGE_SIZE = 1000;

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);

  let parsedQuery;
  try {
    parsedQuery = getQuerySchema.parse({
      clientId: searchParams.get('clientId'),
      projectId: searchParams.get('projectId'),
      filterUntagged: searchParams.get('filterUntagged') ?? undefined,
      limit: searchParams.get('limit') ?? undefined,
      includeImageData: searchParams.get('includeImageData') ?? undefined,
    });
  } catch (validationError) {
    logger.warn('Invalid query parameters for scheduled calendar GET', validationError);
    return NextResponse.json(
      {
        error: 'Invalid query parameters',
        details:
          validationError instanceof Error ? validationError.message : 'Bad request',
      },
      { status: 400 }
    );
  }

  const { clientId, projectId, limit, filterUntagged, includeImageData } = parsedQuery;
  const shouldFilterUntagged = parseBooleanFlag(filterUntagged ?? undefined);
  const shouldIncludeImageData = parseBooleanFlag(includeImageData ?? undefined);

  const authContext = await getAuthorizedContext(request);
  if ('error' in authContext) {
    return authContext.error;
  }

  const { supabase, user } = authContext;

  const ownsClient = await verifyClientOwnership(supabase, clientId, user.id);
  if (!ownsClient) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  try {
    const startTime = Date.now();
    logger.debug('Fetching scheduled posts', { 
      clientId: clientId.substring(0, 8) + '...', 
      project: projectId || 'all', 
      untagged: shouldFilterUntagged, 
      limit, 
      includeImages: shouldIncludeImageData
    });

    // Use admin client to bypass slow RLS policy evaluation
    // Security: ownership already verified above via verifyClientOwnership()
    const adminSupabase = createSupabaseAdmin();

    // Optimized query - only select fields needed for approval board
    const baseFields = 'id, project_id, caption, scheduled_time, scheduled_date, approval_status, needs_attention, client_feedback, late_status, late_post_id, platforms_scheduled, created_at, updated_at, last_edited_at, edit_count, needs_reapproval, original_caption, target_platforms';
    // Version history fields (migrations/042); the query falls back without them until it's run
    const historyFields = 'caption_version, sent_caption, sent_caption_version, sent_at, sent_by_name, caption_changed_after_send, change_actor_name, change_actor_type, change_stamped_at';
    const buildQuery = (fields: string) => {
      let query = adminSupabase
        .from('calendar_scheduled_posts')
        .select(shouldIncludeImageData ? `${fields}, image_url, media_urls` : fields)
        .eq('client_id', clientId);

      // Apply project filter
      if (shouldFilterUntagged) {
        query = query.is('project_id', null);
      } else if (projectId) {
        query = query.eq('project_id', projectId);
      }
      // If neither filterUntagged nor projectId, return all posts for client

      // id as the tiebreaker keeps the order stable, so paging never skips or repeats a row
      return query
        .order('scheduled_date', { ascending: true })
        .order('scheduled_time', { ascending: true })
        .order('id', { ascending: true });
    };
    // Supabase returns at most 1000 rows per request, so read every page unless a limit was asked for
    const runQuery = async (fields: string) => {
      if (limit !== undefined) {
        const limited = await buildQuery(fields).limit(limit);
        return { data: limited.data as unknown as Record<string, unknown>[] | null, error: limited.error };
      }
      const rows: Record<string, unknown>[] = [];
      for (let from = 0; ; from += SCHEDULED_PAGE_SIZE) {
        const { data: page, error: pageError } = await buildQuery(fields).range(from, from + SCHEDULED_PAGE_SIZE - 1);
        if (pageError) return { data: null, error: pageError };
        rows.push(...((page ?? []) as unknown as Record<string, unknown>[]));
        if (!page || page.length < SCHEDULED_PAGE_SIZE) break;
      }
      return { data: rows, error: null };
    };

    let { data, error } = await runQuery(`${baseFields}, ${historyFields}`);
    if (error && isMissingSchema(error)) {
      ({ data, error } = await runQuery(baseFields));
    }

    const queryDuration = Date.now() - startTime;

    if (error) {
      logger.error('❌ Database error:', error);
      return NextResponse.json({
        error: 'Failed to fetch scheduled posts',
        details: error.message
      }, { status: 500 });
    }

    // Debug: Log approval status and captions of posts (only first few)
    if (data && data.length > 0) {
      data.slice(0, 3).forEach((post: Record<string, unknown>) => {
        logger.debug('Post preview', {
          postId: post.id?.substring(0, 8) + '...',
          status: post.approval_status || 'NO STATUS',
          captionLength: post.caption?.length || 0
        });
      });
    }

    // Fetch tags for all posts in one query (post_tags FK is to posts.id, not calendar_scheduled_posts.id)
    const postIds = (data || []).map((p: Record<string, unknown>) => p.id as string);
    const tagsByPostId: Record<string, Array<{ id: string; name: string; color: string }>> = {};

    if (postIds.length > 0) {
      const { data: postTagsData, error: tagsError } = await adminSupabase
        .from('post_tags')
        .select('post_id, tags(id, name, color)')
        .in('post_id', postIds);

      if (tagsError) {
        logger.error('⚠️ Error fetching post tags:', tagsError);
        // Non-fatal: posts will render without tags
      } else {
        for (const row of (postTagsData || []) as Array<{ post_id: string; tags: { id: string; name: string; color: string } }>) {
          if (!tagsByPostId[row.post_id]) tagsByPostId[row.post_id] = [];
          if (row.tags) tagsByPostId[row.post_id].push(row.tags);
        }
      }
    }

    // Attach tags to each post
    const posts = (data || []).map((post: Record<string, unknown>) => ({
      ...post,
      tags: tagsByPostId[post.id as string] ?? [],
    }));

    // Fetch client uploads (content from portal) - also using admin client
    const { data: uploadsData, error: uploadsError } = await adminSupabase
      .from('client_uploads')
      .select('id, client_id, project_id, file_name, file_type, file_size, file_url, status, notes, target_date, carousel_group_id, carousel_order, created_at, updated_at')
      .eq('client_id', clientId)
      .order('created_at', { ascending: false });

    if (uploadsError) {
      logger.error('⚠️ Error fetching client uploads:', uploadsError);
      // Don't fail the whole request, just log the error
    }

    // Fetch tags and approvals for uploads in parallel
    const uploadIds = (uploadsData || []).map((u: Record<string, unknown>) => u.id as string);
    const tagsByUploadId: Record<string, Array<{ id: string; name: string; color: string }>> = {};
    const approvalByUploadId: Record<string, { approval_status: string; client_comments: string | null }> = {};

    if (uploadIds.length > 0) {
      const [uploadTagsResult, uploadApprovalsResult] = await Promise.allSettled([
        adminSupabase
          .from('post_tags')
          .select('post_id, tags(id, name, color)')
          .in('post_id', uploadIds),
        adminSupabase
          .from('post_approvals')
          .select('post_id, approval_status, client_comments')
          .in('post_id', uploadIds)
          .eq('post_type', 'portal_upload')
          .order('updated_at', { ascending: false }),
      ]);

      if (uploadTagsResult.status === 'fulfilled' && !uploadTagsResult.value.error) {
        for (const row of (uploadTagsResult.value.data || []) as Array<{ post_id: string; tags: { id: string; name: string; color: string } }>) {
          if (!tagsByUploadId[row.post_id]) tagsByUploadId[row.post_id] = [];
          if (row.tags) tagsByUploadId[row.post_id].push(row.tags);
        }
      } else {
        logger.error('⚠️ Error fetching upload tags:', uploadTagsResult.status === 'fulfilled' ? uploadTagsResult.value.error : uploadTagsResult.reason);
      }

      if (uploadApprovalsResult.status === 'fulfilled' && !uploadApprovalsResult.value.error) {
        for (const row of (uploadApprovalsResult.value.data || []) as Array<{ post_id: string; approval_status: string; client_comments: string | null }>) {
          if (!approvalByUploadId[row.post_id]) approvalByUploadId[row.post_id] = row;
        }
      }
    }

    const uploads = (uploadsData || []).map((upload: Record<string, unknown>) => ({
      ...upload,
      tags: tagsByUploadId[upload.id as string] ?? [],
      one_time_approval: approvalByUploadId[upload.id as string] ?? null,
    }));

    return NextResponse.json({
      posts,
      uploads,
      performance: {
        queryDuration,
        optimized: queryDuration < 1000, // Consider optimized if under 1 second
        limit,
        includeImageData
      }
    });

  } catch (error) {
    logger.error('❌ Unexpected error:', error);
    return NextResponse.json({ 
      error: 'Failed to fetch scheduled posts', 
      details: error instanceof Error ? error.message : 'Unknown error'
    }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const authContext = await getAuthorizedContext(request);
    if ('error' in authContext) {
      return authContext.error;
    }

    const { supabase, user } = authContext;
    const rawBody = await request.json();
    const parseResult = scheduledPostSchema.safeParse(rawBody);

    if (!parseResult.success) {
      logger.warn('Invalid scheduled post payload', parseResult.error);
      return NextResponse.json(
        { error: 'Invalid request body', details: parseResult.error.flatten() },
        { status: 400 }
      );
    }

    const { scheduledPost, unscheduledId } = parseResult.data;

    logger.debug('Creating scheduled post', { 
      timestamp: new Date().toISOString(),
      clientId: scheduledPost.client_id.substring(0, 8) + '...',
      projectId: scheduledPost.project_id ?? 'none',
      hasUnscheduledId: Boolean(unscheduledId),
    });

    const ownsClient = await verifyClientOwnership(
      supabase,
      scheduledPost.client_id,
      user.id
    );

    if (!ownsClient) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    // Validate required fields
    if (!scheduledPost.scheduled_date || !scheduledPost.scheduled_time) {
      logger.error('❌ Missing required scheduling fields');
      return NextResponse.json(
        { error: 'Missing required scheduled date or time' },
        { status: 400 }
      );
    }
    
    // unscheduledId is optional - only needed when moving from unscheduled to scheduled
    const isMovingFromUnscheduled = !!unscheduledId;

    logger.debug('Moving from unscheduled', {
      unscheduledId
    });

    // Use admin client to bypass slow RLS policy evaluation
    // Security: ownership already verified above via verifyClientOwnership()
    const adminSupabase = createSupabaseAdmin();

    // Generate ID client-side for faster insert (no need to select back)
    const postId = crypto.randomUUID();
    const now = new Date().toISOString();
    const mediaUrls =
      scheduledPost.media_urls && scheduledPost.media_urls.length > 1 ? scheduledPost.media_urls : null;
    const targetPlatforms = normalizeTargetPlatforms(scheduledPost.target_platforms);

    const insertValues = {
        id: postId,
        project_id: scheduledPost.project_id ?? null,
        client_id: scheduledPost.client_id,
        caption: scheduledPost.caption ?? null,
        image_url: scheduledPost.image_url ?? null,
        media_urls: mediaUrls,
        target_platforms: targetPlatforms,
        post_notes: scheduledPost.post_notes ?? null,
        scheduled_date: scheduledPost.scheduled_date,
        scheduled_time: scheduledPost.scheduled_time,
        created_at: now,
      };
    const createdBy = await agencyActor(user, 'calendar');
    let { error: scheduleError } = await adminSupabase
      .from('calendar_scheduled_posts')
      .insert({ ...insertValues, ...actorStamp(createdBy) });
    if (scheduleError && isMissingSchema(scheduleError)) {
      ({ error: scheduleError } = await adminSupabase.from('calendar_scheduled_posts').insert(insertValues));
    }
    
    // Build the response object without needing to fetch from DB
    const scheduled = {
      id: postId,
      project_id: scheduledPost.project_id ?? null,
      client_id: scheduledPost.client_id,
      caption: scheduledPost.caption ?? null,
      image_url: scheduledPost.image_url ?? null,
      media_urls: mediaUrls,
      target_platforms: targetPlatforms,
      post_notes: scheduledPost.post_notes ?? null,
      scheduled_date: scheduledPost.scheduled_date,
      scheduled_time: scheduledPost.scheduled_time,
      created_at: now,
    };
    
    if (scheduleError) {
      logger.error('❌ Database insert error:', scheduleError);
      logger.error('  - Error code:', scheduleError.code);
      logger.error('  - Error message:', scheduleError.message);
      logger.error('  - Error details:', scheduleError.details);
      throw scheduleError;
    }

    logger.debug('Scheduled post created', {
      postId: scheduled.id
    });

    // Only delete from unscheduled if this was moved from unscheduled
    if (isMovingFromUnscheduled) {
      const { error: deleteError } = await adminSupabase
          .from('calendar_unscheduled_posts')
          .delete()
          .eq('id', unscheduledId);
        
        if (deleteError) {
          logger.error('❌ Delete error:', deleteError);
          logger.error('  - Error code:', deleteError.code);
          logger.error('  - Error message:', deleteError.message);
          throw deleteError;
        }
    } else {
      logger.debug('Skipping unscheduled delete - direct create operation');
    }
    
    logger.debug('Scheduled post created', { success: true });

    // Mark onboarding: creating a scheduled post covers both "Create a Post"
    // and "Add a Post to Calendar" (fire-and-forget)
    markOnboardingStep(supabase, user.id, 'checklist_create_post', 'checklist_add_to_calendar');

    return NextResponse.json({ success: true, post: scheduled });
    
  } catch (error) {
    logger.error('❌ POST /api/calendar/scheduled - CRITICAL ERROR:');
    logger.error('  - Error type:', typeof error);
    logger.error('  - Error message:', error instanceof Error ? error.message : String(error));
    logger.error('  - Error stack:', error instanceof Error ? error.stack : 'No stack trace available');
    logger.error('  - Full error object:', JSON.stringify(error, null, 2));
    
    return NextResponse.json({ 
      error: 'Failed to schedule post',
      details: error instanceof Error ? error.message : String(error),
      timestamp: new Date().toISOString()
    }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  try {
    const authContext = await getAuthorizedContext(request);
    if ('error' in authContext) {
      return authContext.error;
    }

    const { supabase, user } = authContext;
    const body = await request.json();
    const parsed = patchSchema.safeParse(body);

    if (!parsed.success) {
      logger.warn('Invalid PATCH payload for scheduled post', parsed.error);
      return NextResponse.json(
        { error: 'Invalid request body', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { postId, updates } = parsed.data;

    const { data: existingPost, error: fetchError } = await supabase
      .from('calendar_scheduled_posts')
      .select('id, client_id')
      .eq('id', postId)
      .single();

    if (fetchError) {
      logger.error('Failed to fetch scheduled post for patch', fetchError);
      return NextResponse.json({ error: 'Post not found' }, { status: 404 });
    }

    if (!existingPost) {
      return NextResponse.json({ error: 'Post not found' }, { status: 404 });
    }

    const ownsClient = await verifyClientOwnership(
      supabase,
      existingPost.client_id,
      user.id
    );

    if (!ownsClient) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    
    // Use admin client to bypass slow RLS policy evaluation
    // Security: ownership already verified above via verifyClientOwnership()
    const adminSupabase = createSupabaseAdmin();

    // Moving the day or time of a post already scheduled in LATE must move it there too
    const lateSync = await syncLateSchedule(adminSupabase, postId, {
      scheduled_date: typeof updates.scheduled_date === 'string' ? updates.scheduled_date : undefined,
      scheduled_time: typeof updates.scheduled_time === 'string' ? updates.scheduled_time : undefined,
    });
    if (!lateSync.ok) {
      return NextResponse.json({ error: lateSync.error }, { status: lateSync.status });
    }
    
    // Ensure image_url is preserved if not being updated
    const updateData = {
      ...updates,
      ...(updates.target_platforms !== undefined && { target_platforms: normalizeTargetPlatforms(updates.target_platforms) }),
      // If image_url is not in updates, don't overwrite it
      ...(updates.image_url === undefined && { image_url: undefined })
    };
    
    // Never let a caller overwrite the history/sent bookkeeping directly
    for (const key of ['caption_version', 'sent_caption', 'sent_caption_version', 'sent_at', 'sent_by_name', 'caption_changed_after_send', 'change_actor_name', 'change_actor_type', 'change_source', 'change_stamped_at']) {
      delete (updateData as Record<string, unknown>)[key];
    }

    const actor = await agencyActor(user, 'calendar');
    const { error } = await updateCalendarPost(adminSupabase, postId, updateData, actor);
    
    if (error) throw error;

    // A caption change on a post already handed to Zernio must reach Zernio too
    if (typeof updates.caption === 'string') {
      syncZernioCaptionAfterResponse(postId, actor);
    }
    
    return NextResponse.json({ success: true });
  } catch (error) {
    logger.error('PATCH error:', error);
    return NextResponse.json({ error: 'Failed to update' }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  try {
    const authContext = await getAuthorizedContext(request);
    if ('error' in authContext) {
      return authContext.error;
    }

    const { supabase, user } = authContext;
    const body = await request.json();
    const parsed = rescheduleSchema.safeParse(body);

    if (!parsed.success) {
      logger.warn('Invalid reschedule payload', parsed.error);
      return NextResponse.json(
        { error: 'Invalid request body', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { postId, scheduledDate, clientId } = parsed.data;

    const ownsClient = await verifyClientOwnership(supabase, clientId, user.id);

    if (!ownsClient) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    
    // Use admin client to bypass slow RLS policy evaluation
    // Security: ownership already verified above via verifyClientOwnership()
    const adminSupabase = createSupabaseAdmin();
    const now = new Date().toISOString();

    const lateSync = await syncLateSchedule(adminSupabase, postId, { scheduled_date: scheduledDate });
    if (!lateSync.ok) {
      return NextResponse.json({ error: lateSync.error }, { status: lateSync.status });
    }
    
    const { error } = await updateCalendarPost(
      adminSupabase,
      postId,
      { scheduled_date: scheduledDate, updated_at: now },
      await agencyActor(user, 'calendar'),
      { client_id: clientId }
    );
    
    if (error) {
      logger.error('Error updating post date:', error);
      throw error;
    }

    // Return success without needing to fetch data back
    return NextResponse.json({ 
      success: true, 
      post: { id: postId, scheduled_date: scheduledDate, updated_at: now } 
    });
    
  } catch (error) {
    logger.error('PUT error:', error);
    return NextResponse.json({ 
      error: 'Failed to update post date',
      details: error instanceof Error ? error.message : String(error)
    }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const authContext = await getAuthorizedContext(request);
    if ('error' in authContext) {
      return authContext.error;
    }

    const { supabase, user } = authContext;
    const body = await request.json();
    const parsed = deleteSchema.safeParse(body);

    if (!parsed.success) {
      logger.warn('Invalid delete payload for scheduled post', parsed.error);
      return NextResponse.json(
        { error: 'Invalid request body', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { postId } = parsed.data;

    const { data: post, error: fetchError } = await supabase
      .from('calendar_scheduled_posts')
      .select('id, client_id, late_post_id')
      .eq('id', postId)
      .single();

    if (fetchError) {
      logger.error('Failed to fetch scheduled post before delete', fetchError);
      return NextResponse.json({ error: 'Post not found' }, { status: 404 });
    }

    if (!post) {
      return NextResponse.json({ error: 'Post not found' }, { status: 404 });
    }

    const ownsClient = await verifyClientOwnership(supabase, post.client_id, user.id);
    if (!ownsClient) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    
    // Delete from LATE if applicable
    if (post.late_post_id) {
      logger.info(`🗑️ Deleting post ${postId} from LATE (late_post_id: ${post.late_post_id})`);
      
      if (!process.env.LATE_API_KEY) {
        logger.error('❌ LATE_API_KEY not configured');
        return NextResponse.json({ error: 'LATE API key not configured' }, { status: 500 });
      }

      try {
        const lateResponse = await fetch(`https://getlate.dev/api/v1/posts/${post.late_post_id}`, {
          method: 'DELETE',
          headers: {
            'Authorization': `Bearer ${process.env.LATE_API_KEY}`,
            'Content-Type': 'application/json'
          }
        });

        logger.info(`📡 LATE delete response status for ${post.late_post_id}:`, lateResponse.status);

        if (!lateResponse.ok) {
          const errorText = await lateResponse.text();
          // Zernio refuses deletes for posts it no longer has (e.g. deleted already) or
          // that already published/failed. Those are safe to remove from the calendar;
          // only a post that would still publish has to stay until Zernio lets it go.
          const state = await zernioPostState(post.late_post_id);
          if (state === 'scheduled' || state === 'unknown') {
            logger.error(`❌ Failed to delete from LATE (${post.late_post_id}):`, errorText);
            return NextResponse.json({
              error: 'Could not remove this post from the social scheduler, so it would still publish. Please try again.',
              details: errorText
            }, { status: 502 });
          }
          logger.warn(`LATE delete refused for ${post.late_post_id} (${state}); removing from the calendar only`);
        }
      } catch (lateError) {
        logger.error(`💥 Error deleting post from LATE (${post.late_post_id}):`, lateError);
        return NextResponse.json({ 
          error: 'Failed to delete from LATE',
          details: lateError instanceof Error ? lateError.message : 'Unknown error'
        }, { status: 500 });
      }
    } else {
      logger.info(`⚠️ No late_post_id found for post ${postId}, skipping LATE deletion`);
    }
    
    // Use admin client to bypass slow RLS policy evaluation
    // Security: ownership already verified above via verifyClientOwnership()
    const adminSupabase = createSupabaseAdmin();
    
    const { error } = await adminSupabase
      .from('calendar_scheduled_posts')
      .delete()
      .eq('id', postId);
    
    if (error) throw error;
    
    return NextResponse.json({ success: true });
  } catch (error) {
    logger.error('Error deleting scheduled post:', error);
    return NextResponse.json({ error: 'Failed to delete' }, { status: 500 });
  }
}
