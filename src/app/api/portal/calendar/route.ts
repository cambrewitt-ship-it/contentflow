import { NextRequest, NextResponse } from 'next/server';
import { syncZernioCaptionAfterResponse, updateCalendarPost, type PostActor } from '@/lib/postHistory';
import { createClient } from '@supabase/supabase-js';
import { z } from 'zod';
import logger from '@/lib/logger';
import { resolvePortalToken } from '@/lib/portalAuth';
import { normalizeTimeOfDay, syncLateSchedule } from '@/lib/lateReschedule';
import { getPortalMember } from '@/lib/portalMembers';
import { getRequestAppUrl } from '@/lib/requestAppUrl';
import { notifyApprovalWatchersAfterResponse } from '@/lib/approvalWatchers';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_SUPABASE_SERVICE_ROLE!
);

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const token = searchParams.get('token');

    if (!token) {
      return NextResponse.json(
        { error: 'Token is required' },
        { status: 400 }
      );
    }

    const resolved = await resolvePortalToken(token);
    if (!resolved) {
      return NextResponse.json(
        { error: 'Invalid portal token' },
        { status: 401 }
      );
    }

    const { clientId, party } = resolved;

    const startDate = searchParams.get('startDate');
    const endDate = searchParams.get('endDate');

    // Build posts query with optional date range (a function: each page needs a fresh builder)
    const buildPostsQuery = () => {
    let postsQuery = supabase
      .from('calendar_scheduled_posts')
      .select(`
        id,
        caption,
        image_url,
        media_urls,
        post_notes,
        scheduled_date,
        scheduled_time,
        late_status,
        platforms_scheduled,
        target_platforms,
        approval_status,
        needs_attention,
        client_feedback,
        created_at,
        updated_at
      `)
      .eq('client_id', clientId)
      .not('scheduled_date', 'is', null)
      .order('scheduled_date', { ascending: true })
      .order('scheduled_time', { ascending: true })
      .order('id', { ascending: true });

    if (startDate) postsQuery = postsQuery.gte('scheduled_date', startDate);
    if (endDate) postsQuery = postsQuery.lte('scheduled_date', endDate);
    return postsQuery;
    };
    // Supabase returns at most 1000 rows per request: read every page so no post is silently left out
    const PAGE_SIZE = 1000;
    const fetchAllPosts = async () => {
      const rows: any[] = [];
      for (let from = 0; ; from += PAGE_SIZE) {
        const { data, error } = await buildPostsQuery().range(from, from + PAGE_SIZE - 1);
        if (error) return { data: null, error };
        rows.push(...(data ?? []));
        if (!data || data.length < PAGE_SIZE) break;
      }
      return { data: rows, error: null };
    };

    // Build events query with same date range
    let eventsQuery = supabase
      .from('calendar_events')
      .select('*')
      .eq('client_id', clientId)
      .order('date', { ascending: true });

    if (startDate) eventsQuery = eventsQuery.gte('date', startDate);
    if (endDate) eventsQuery = eventsQuery.lte('date', endDate);

    // Fetch client, posts and events in parallel
    const [
      { data: client, error: clientError },
      { data: scheduledPosts, error: scheduledError },
      { data: calendarEvents },
    ] = await Promise.all([
      supabase.from('clients').select('id, name, timezone, logo_url').eq('id', clientId).single(),
      fetchAllPosts(),
      eventsQuery,
    ]);

    if (clientError || !client) {
      return NextResponse.json(
        { error: 'Client not found' },
        { status: 401 }
      );
    }

    if (scheduledError) {
      logger.error('Error fetching scheduled posts:', scheduledError);
      return NextResponse.json(
        { error: 'Failed to fetch scheduled posts' },
        { status: 500 }
      );
    }

    const posts = scheduledPosts ?? [];
    const postIds = posts.map((p: any) => p.id);

    // Batch-fetch approval steps and tags in parallel
    let stepsByPostId: Record<string, any[]> = {};
    let tagsByPostId: Record<string, any[]> = {};
    let approvalByPostId: Record<string, any> = {};

    if (postIds.length > 0) {
      const [stepsResult, tagsResult, approvalsResult] = await Promise.allSettled([
        supabase
          .from('post_approval_steps')
          .select(`
            id,
            post_id,
            step_order,
            label,
            status,
            actioned_by,
            actioned_at,
            party:party_id (
              id,
              name,
              role,
              color
            )
          `)
          .in('post_id', postIds)
          .eq('post_type', 'calendar_scheduled')
          .order('step_order', { ascending: true }),
        supabase
          .from('post_tags')
          .select('post_id, tags(id, name, color)')
          .in('post_id', postIds),
        supabase
          .from('post_approvals')
          .select('post_id, approval_status, client_comments, approved_at, updated_at')
          .in('post_id', postIds)
          .eq('post_type', 'planner_scheduled')
          .order('updated_at', { ascending: false }),
      ]);

      if (stepsResult.status === 'fulfilled' && !stepsResult.value.error) {
        for (const step of stepsResult.value.data ?? []) {
          if (!stepsByPostId[step.post_id]) stepsByPostId[step.post_id] = [];
          stepsByPostId[step.post_id].push(step);
        }
      } else if (stepsResult.status === 'rejected') {
        logger.debug('post_approval_steps table not available yet, skipping steps fetch');
      }

      if (tagsResult.status === 'fulfilled' && !tagsResult.value.error) {
        for (const pt of tagsResult.value.data ?? []) {
          if (!tagsByPostId[pt.post_id]) tagsByPostId[pt.post_id] = [];
          const tag = (pt as any).tags;
          if (tag) tagsByPostId[pt.post_id].push({ id: tag.id, name: tag.name, color: tag.color });
        }
      } else if (tagsResult.status === 'rejected') {
        logger.debug('post_tags table not available yet, skipping tags fetch');
      }

      if (approvalsResult.status === 'fulfilled' && !approvalsResult.value.error) {
        // Keep only the most recent approval per post (already ordered desc)
        for (const row of approvalsResult.value.data ?? []) {
          if (!approvalByPostId[row.post_id]) approvalByPostId[row.post_id] = row;
        }
      }
    }

    const postsByDate = posts.reduce((acc: Record<string, any[]>, post: any) => {
      const date = post.scheduled_date;
      if (!acc[date]) acc[date] = [];
      acc[date].push({
        ...post,
        approval_steps: stepsByPostId[post.id] ?? [],
        tags: tagsByPostId[post.id] ?? [],
        one_time_approval: approvalByPostId[post.id] ?? null,
      });
      return acc;
    }, {} as Record<string, any[]>);

    const eventsByDate = (calendarEvents ?? []).reduce((acc: Record<string, any[]>, evt: any) => {
      if (!acc[evt.date]) acc[evt.date] = [];
      acc[evt.date].push(evt);
      return acc;
    }, {} as Record<string, any[]>);

    return NextResponse.json({
      client: { id: client.id, name: client.name, logo_url: client.logo_url ?? null },
      party: party ?? null,
      posts: postsByDate,
      events: eventsByDate,
      totalPosts: posts.length,
      timezone: client.timezone || 'Pacific/Auckland',
    });

  } catch (error) {
    logger.error('Portal calendar error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

const mediaUrlsSchema = z
  .array(z.string().url().startsWith('https://'))
  .max(20)
  .nullish();

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { token, caption, image_url, post_notes, scheduled_date, scheduled_time } = body;
    const mediaUrlsResult = mediaUrlsSchema.safeParse(body.media_urls);
    if (!mediaUrlsResult.success) {
      return NextResponse.json({ error: 'media_urls must be a list of up to 20 https URLs' }, { status: 400 });
    }
    const mediaUrls = mediaUrlsResult.data && mediaUrlsResult.data.length > 1 ? mediaUrlsResult.data : null;

    if (!token) {
      return NextResponse.json({ error: 'Token is required' }, { status: 400 });
    }
    if (!scheduled_date || !scheduled_time) {
      return NextResponse.json(
        { error: 'scheduled_date and scheduled_time are required' },
        { status: 400 }
      );
    }

    const resolved = await resolvePortalToken(token);
    if (!resolved) {
      return NextResponse.json({ error: 'Invalid portal token' }, { status: 401 });
    }

    const { clientId } = resolved;
    const postId = crypto.randomUUID();
    const now = new Date().toISOString();

    const { error: insertError } = await supabase
      .from('calendar_scheduled_posts')
      .insert({
        id: postId,
        client_id: clientId,
        caption: caption ?? null,
        image_url: image_url ?? null,
        media_urls: mediaUrls,
        post_notes: post_notes ?? null,
        scheduled_date,
        scheduled_time,
        created_at: now,
      });

    if (insertError) {
      logger.error('Error creating portal scheduled post:', insertError);
      return NextResponse.json({ error: 'Failed to create post' }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      post: {
        id: postId,
        client_id: clientId,
        caption: caption ?? null,
        image_url: image_url ?? null,
        media_urls: mediaUrls,
        post_notes: post_notes ?? null,
        scheduled_date,
        scheduled_time,
        created_at: now,
      },
    });

  } catch (error) {
    logger.error('Portal calendar POST error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const body = await request.json();
    const { token, postId, scheduled_date, scheduled_time, caption } = body;

    if (!token || !postId) {
      return NextResponse.json(
        { error: 'token and postId are required' },
        { status: 400 }
      );
    }
    if (scheduled_date === undefined && scheduled_time === undefined && caption === undefined) {
      return NextResponse.json(
        { error: 'At least one of scheduled_date, scheduled_time or caption is required' },
        { status: 400 }
      );
    }
    const normalizedTime = scheduled_time === undefined ? undefined : normalizeTimeOfDay(scheduled_time);
    if (normalizedTime === null) {
      return NextResponse.json(
        { error: 'scheduled_time must be a time like 14:30' },
        { status: 400 }
      );
    }

    const resolved = await resolvePortalToken(token);
    if (!resolved) {
      return NextResponse.json(
        { error: 'Invalid portal token' },
        { status: 401 }
      );
    }

    const { clientId } = resolved;

    // Verify the post belongs to this client
    const { data: existing, error: fetchError } = await supabase
      .from('calendar_scheduled_posts')
      .select('id, scheduled_date, scheduled_time')
      .eq('id', postId)
      .eq('client_id', clientId)
      .single();

    if (fetchError || !existing) {
      return NextResponse.json(
        { error: 'Post not found' },
        { status: 404 }
      );
    }

    // Moving the day or time of a post already scheduled in LATE must move it there too
    const lateSync = await syncLateSchedule(supabase, postId, { scheduled_date, scheduled_time: normalizedTime });
    if (!lateSync.ok) {
      return NextResponse.json({ error: lateSync.error }, { status: lateSync.status });
    }

    const updates: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (scheduled_date !== undefined) updates.scheduled_date = scheduled_date;
    if (normalizedTime !== undefined) updates.scheduled_time = normalizedTime;
    if (caption !== undefined) updates.caption = caption;

    const editor = await getPortalMember(request, clientId).catch(() => null);
    const actor: PostActor = { type: 'portal', name: editor?.name ?? resolved.party?.name ?? null, source: 'portal_calendar' };
    const { error: updateError } = await updateCalendarPost(supabase, postId, updates, actor);
    if (!updateError && caption !== undefined) syncZernioCaptionAfterResponse(postId, actor);

    if (updateError) {
      logger.error('Error updating post date:', updateError);
      return NextResponse.json(
        { error: 'Failed to update post' },
        { status: 500 }
      );
    }

    // Moved to another day or time: email the calendar's "Notify by email" list
    const newDate = scheduled_date !== undefined ? scheduled_date : existing.scheduled_date;
    const newTime = normalizedTime !== undefined ? normalizedTime : existing.scheduled_time;
    const sameTime = (a: string | null, b: string | null) => (a ?? '').slice(0, 5) === (b ?? '').slice(0, 5);
    if (newDate !== existing.scheduled_date || !sameTime(newTime, existing.scheduled_time)) {
      const member = await getPortalMember(request, clientId).catch(() => null);
      notifyApprovalWatchersAfterResponse({
        clientId,
        postId,
        postType: 'calendar_scheduled',
        kind: 'date',
        actor: { name: member?.name ?? resolved.party?.name, email: member?.email, memberId: member?.id },
        move: {
          fromDate: existing.scheduled_date,
          fromTime: existing.scheduled_time,
          toDate: newDate,
          toTime: newTime,
        },
        appUrl: getRequestAppUrl(request),
      });
    }

    return NextResponse.json({ success: true });

  } catch (error) {
    logger.error('Portal calendar PATCH error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
