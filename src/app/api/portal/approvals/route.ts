import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import logger from '@/lib/logger';
import { getPortalMember } from '@/lib/portalMembers';
import { syncZernioCaptionAfterResponse, updateCalendarPost, type PostActor } from '@/lib/postHistory';
import { getRequestAppUrl } from '@/lib/requestAppUrl';
import { recordFeedbackComment } from '@/lib/postComments';
import { mentionsToPlainText } from '@/lib/mentions';
import { approvalKindFromStatus, notifyApprovalWatchersAfterResponse } from '@/lib/approvalWatchers';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_SUPABASE_SERVICE_ROLE!
);

// Get posts awaiting approval for a client via portal token
export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const token = searchParams.get('token');

    logger.debug('Portal approvals request', { tokenPreview: token?.substring(0, 8) + '...' });

    if (!token) {
      return NextResponse.json(
        { success: false, error: 'Portal token is required' },
        { status: 400 }
      );
    }

    // Validate portal token and get client info
    const { data: client, error: clientError } = await supabase
      .from('clients')
      .select('id, name')
      .eq('portal_token', token)
      .single();

    if (clientError || !client) {
      return NextResponse.json(
        { success: false, error: 'Invalid portal token' },
        { status: 401 }
      );
    }

    // Get all projects for this client
    const { data: projects, error: projectsError } = await supabase
      .from('projects')
      .select('id, name')
      .eq('client_id', client.id);

    if (projectsError) {
      logger.error('❌ Error fetching projects:', projectsError);
      return NextResponse.json(
        { success: false, error: 'Failed to fetch projects' },
        { status: 500 }
      );
    }

    if (!projects || projects.length === 0) {
      return NextResponse.json({
        success: true,
        client: { id: client.id, name: client.name },
        projects: [],
        weeks: [],
      });
    }

    const projectIds = projects.map(p => p.id);

    // Get posts from both scheduled tables for all client projects
    const [scheduledPosts, plannerScheduledPosts] = await Promise.all([
      supabase
        .from('scheduled_posts')
        .select(`
          id,
          caption,
          image_url,
          scheduled_time,
          approval_status,
          needs_attention,
          client_feedback,
          created_at,
          project_id
        `)
        .in('project_id', projectIds)
        .order('scheduled_time', { ascending: true }),

      supabase
        .from('calendar_scheduled_posts')
        .select(`
          id,
          caption,
          image_url,
          scheduled_date,
          scheduled_time,
          approval_status,
          needs_attention,
          client_feedback,
          created_at,
          project_id
        `)
        .in('project_id', projectIds)
        .order('scheduled_date', { ascending: true }),
    ]);

    if (scheduledPosts.error) {
      logger.error('❌ Error fetching scheduled posts:', scheduledPosts.error);
    }

    if (plannerScheduledPosts.error) {
      logger.error('❌ Error fetching planner scheduled posts:', plannerScheduledPosts.error);
    }

    // Combine and format posts
    const allPosts = [
      ...(scheduledPosts.data || []).map(post => ({
        ...post,
        post_type: 'scheduled' as const
      })),
      ...(plannerScheduledPosts.data || []).map(post => ({
        ...post,
        post_type: 'planner_scheduled' as const
      })),
    ];

    // Group posts by week
    const weeks = groupPostsByWeek(allPosts);

    return NextResponse.json({
      success: true,
      client: { id: client.id, name: client.name },
      projects: projects,
      weeks: weeks,
    });

  } catch (error) {
    logger.error('❌ Portal approvals error:', error);
    return NextResponse.json(
      { success: false, error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// Submit approval decisions
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const {
      token,
      post_id,
      post_type,
      approval_status,
      client_comments,
      edited_caption
    } = body;

    logger.debug('Portal approval submission', {
      tokenPreview: token?.substring(0, 8) + '...',
      postIdPreview: post_id?.substring(0, 8) + '...',
      postType: post_type,
      approvalStatus: approval_status,
      hasComments: !!client_comments,
      hasEditedCaption: !!edited_caption,
    });

    if (!token) {
      return NextResponse.json(
        { success: false, error: 'Portal token is required' },
        { status: 400 }
      );
    }

    // Validate portal token
    const { data: client, error: clientError } = await supabase
      .from('clients')
      .select('id, name')
      .eq('portal_token', token)
      .single();

    if (clientError || !client) {
      return NextResponse.json(
        { success: false, error: 'Invalid portal token' },
        { status: 401 }
      );
    }

    // Validate approval_status ('pending' = clear the status from the post modal)
    const validStatuses = ['approved', 'rejected', 'needs_attention', 'pending'];
    if (!validStatuses.includes(approval_status)) {
      return NextResponse.json(
        { success: false, error: `Invalid approval status: ${approval_status}` },
        { status: 400 }
      );
    }

    if (!post_id || !post_type || !approval_status) {
      return NextResponse.json(
        { success: false, error: 'Missing required fields' },
        { status: 400 }
      );
    }

    // Calendar posts must belong to this portal's client.
    if (post_type === 'planner_scheduled') {
      const { data: ownedPost } = await supabase
        .from('calendar_scheduled_posts')
        .select('id, caption')
        .eq('id', post_id)
        .eq('client_id', client.id)
        .maybeSingle();
      if (!ownedPost) {
        return NextResponse.json(
          { success: false, error: 'Post not found' },
          { status: 404 }
        );
      }
      // An edit made to a caption that changed since this page loaded it would overwrite
      // the newer copy unseen
      if (
        edited_caption &&
        edited_caption.trim() !== '' &&
        typeof body.expected_caption === 'string' &&
        (ownedPost.caption ?? '').trim() !== body.expected_caption.trim()
      ) {
        return NextResponse.json(
          {
            success: false,
            code: 'caption_changed',
            error: 'This caption was updated after you opened it. The latest version is now showing — please check it and make your edit again.',
            currentCaption: ownedPost.caption ?? '',
          },
          { status: 409 }
        );
      }
    }

    const member = await getPortalMember(request, client.id).catch(() => null);
    const isCalendarPost = post_type === 'planner_scheduled';
    const actor: PostActor = { type: 'portal', name: member?.name ?? client.name ?? null, source: 'portal_approvals' };
    let captionEdited = false;

    // Update post caption if client edited it
    if (edited_caption && edited_caption.trim() !== '') {
      const tableName = post_type === 'planner_scheduled' ? 'calendar_scheduled_posts' : 'scheduled_posts';
      const captionUpdate = { caption: edited_caption, updated_at: new Date().toISOString() };

      const { error: captionUpdateError } = isCalendarPost
        ? await updateCalendarPost(supabase, post_id, captionUpdate, actor)
        : await supabase.from(tableName).update(captionUpdate).eq('id', post_id);
      captionEdited = !captionUpdateError;

      if (captionUpdateError) {
        logger.error('❌ Error updating caption:', captionUpdateError);
        return NextResponse.json(
          { success: false, error: 'Failed to update caption' },
          { status: 500 }
        );
      }
    }

    // Update the post status
    const tableName = post_type === 'planner_scheduled' ? 'calendar_scheduled_posts' : 'scheduled_posts';

    // Fetch current values so we can write a before/after history entry
    const { data: currentPost } = await supabase
      .from(tableName)
      .select('approval_status, client_feedback')
      .eq('id', post_id)
      .single();

    // The post keeps a plain-text copy; the comment thread keeps @mentions (below)
    const plainFeedback = typeof client_comments === 'string' ? mentionsToPlainText(client_comments) : client_comments;

    const statusUpdate: any = {
      approval_status,
      updated_at: new Date().toISOString(),
    };

    if (approval_status === 'needs_attention') {
      statusUpdate.needs_attention = true;
      statusUpdate.client_feedback = plainFeedback;
    } else if (approval_status === 'pending') {
      statusUpdate.needs_attention = false;
      statusUpdate.client_feedback = null;
    } else {
      statusUpdate.needs_attention = false;
      statusUpdate.client_feedback = plainFeedback || null;
    }

    const { error: statusUpdateError } = isCalendarPost
      ? await updateCalendarPost(supabase, post_id, statusUpdate, actor)
      : await supabase.from(tableName).update(statusUpdate).eq('id', post_id);

    if (statusUpdateError) {
      logger.error('❌ Error updating post status:', statusUpdateError);
      return NextResponse.json(
        { success: false, error: 'Failed to update post status' },
        { status: 500 }
      );
    }

    // Write history row (don't fail the request if this errors). Awaited so the
    // approval-update email can recognise the "Improve" comment that follows it.
    const { error: historyError } = await supabase
      .from('post_approval_history')
      .insert({
        post_id,
        changed_by: 'portal_client',
        previous_approval_status: currentPost?.approval_status ?? null,
        new_approval_status: approval_status,
        previous_client_feedback: currentPost?.client_feedback ?? null,
        new_client_feedback: statusUpdate.client_feedback ?? null,
        metadata: { token_prefix: token?.substring(0, 8), post_type },
      });
    if (historyError) logger.warn('Failed to write approval history', historyError);

    const kind = approvalKindFromStatus(approval_status);
    const feedback = typeof client_comments === 'string' ? client_comments.trim() : '';
    // A caption already handed to Zernio must be updated there too
    if (captionEdited && isCalendarPost) syncZernioCaptionAfterResponse(post_id, actor);

    // Written feedback also goes on the post's comment thread (client_feedback above is a
    // single value that later status changes overwrite or clear).
    if (feedback) {
      const commentId = await recordFeedbackComment({
        clientId: client.id,
        postId: post_id,
        postType: post_type === 'planner_scheduled' ? 'calendar_scheduled' : 'scheduled',
        content: feedback,
        authorName: member?.name ?? client.name ?? 'Client',
        authorType: 'portal_party',
        memberId: member?.id ?? null,
        partyId: member?.party_id ?? null,
        notifyAppUrl: getRequestAppUrl(request),
      });
      if (!commentId) {
        return NextResponse.json(
          { success: false, error: 'Your decision was saved, but the comment could not be. Please try sending it again.' },
          { status: 500 }
        );
      }
    }

    // Email the calendar's "Notify by email" list (after the response)
    const statusChanged = currentPost?.approval_status !== approval_status;
    const feedbackChanged = !!feedback && mentionsToPlainText(feedback) !== (currentPost?.client_feedback ?? '').trim();
    if (kind && (statusChanged || feedbackChanged)) {
      notifyApprovalWatchersAfterResponse({
        clientId: client.id,
        postId: post_id,
        postType: post_type === 'planner_scheduled' ? 'calendar_scheduled' : 'scheduled',
        kind,
        actor: { name: member?.name, email: member?.email, memberId: member?.id },
        message: feedback || null,
        appUrl: getRequestAppUrl(request),
      });
    }

    return NextResponse.json({
      success: true,
      message: 'Approval submitted successfully',
    });

  } catch (error) {
    logger.error('❌ Portal approval submission error:', error);
    return NextResponse.json(
      { success: false, error: 'Internal server error' },
      { status: 500 }
    );
  }
}

// Helper function to group posts by week
function groupPostsByWeek(posts: any[]): any[] {
  const weeksMap = new Map<string, any[]>();

  // Get current week start (Sunday)
  const now = new Date();
  const currentWeekStart = new Date(now);
  currentWeekStart.setDate(now.getDate() - now.getDay()); // Start of current week (Sunday)
  currentWeekStart.setHours(0, 0, 0, 0); // Reset time to start of day

  logger.debug('Current week start', { weekStart: currentWeekStart.toISOString().split('T')[0] });

  posts.forEach(post => {
    // Handle different column names: scheduled_posts uses 'scheduled_time', calendar_scheduled_posts uses 'scheduled_date'
    const scheduledDate = post.scheduled_date || post.scheduled_time;
    const date = new Date(scheduledDate);
    const weekStart = new Date(date);
    weekStart.setDate(date.getDate() - date.getDay()); // Start of week (Sunday)
    weekStart.setHours(0, 0, 0, 0); // Reset time to start of day

    // Skip posts from weeks older than current week
    if (weekStart < currentWeekStart) {
      logger.debug('Skipping expired post', {
        weekStart: weekStart.toISOString().split('T')[0],
        postId: post.id?.substring(0, 8) + '...'
      });
      return;
    }

    const weekKey = weekStart.toISOString().split('T')[0];

    if (!weeksMap.has(weekKey)) {
      weeksMap.set(weekKey, []);
    }

    // Normalize the post data to use 'scheduled_date' for consistency
    const normalizedPost = {
      ...post,
      scheduled_date: scheduledDate,
    };

    weeksMap.get(weekKey)!.push(normalizedPost);
  });

  // Convert to array and sort by week start date
  const weeks = Array.from(weeksMap.entries())
    .map(([weekKey, posts]) => {
      const weekStart = new Date(weekKey);
      const weekEnd = new Date(weekStart);
      weekEnd.setDate(weekStart.getDate() + 6);

      return {
        weekStart,
        weekLabel: `W/C ${weekStart.getDate()} ${weekStart.toLocaleDateString('en-GB', { month: 'short' })}`,
        posts: posts.sort((a, b) => new Date(a.scheduled_date).getTime() - new Date(b.scheduled_date).getTime())
      };
    })
    .sort((a, b) => a.weekStart.getTime() - b.weekStart.getTime());

  logger.debug('Weeks filtered', { totalWeeks: weeks.length });
  return weeks;
}