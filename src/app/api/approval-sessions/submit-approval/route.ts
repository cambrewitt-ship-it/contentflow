import { NextRequest, NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import logger from '@/lib/logger';
import { commentPostTypeFor, type ApprovalPostType } from '@/lib/approvalSessions';
import { getRequestAppUrl } from '@/lib/requestAppUrl';
import { recordFeedbackComment } from '@/lib/postComments';
import { approvalKindFromStatus, notifyApprovalWatchersAfterResponse } from '@/lib/approvalWatchers';
import { syncZernioCaptionAfterResponse, updateCalendarPost, type PostActor } from '@/lib/postHistory';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_SUPABASE_SERVICE_ROLE!,
  { auth: { autoRefreshToken: false, persistSession: false } }
);

// Public route - submit approval by share token (no auth required)
export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { 
      share_token,
      post_id, 
      post_type, 
      approval_status, 
      client_comments,
      edited_caption 
    } = body;

    logger.debug('POST /approval-sessions/submit-approval', {
      tokenPreview: share_token?.substring(0, 8) + '...',
      post_id,
      post_type,
      approval_status,
      has_comments: !!client_comments,
      has_edited_caption: !!edited_caption,
    });

    const validStatuses = ['approved', 'rejected', 'needs_attention'];
    if (!validStatuses.includes(approval_status)) {
      logger.error('❌ Invalid approval_status:', approval_status);
      return NextResponse.json(
        { error: `Invalid approval status: ${approval_status}` },
        { status: 400 }
      );
    }

    if (!share_token || !post_id || !post_type || !approval_status) {
      logger.error('❌ Missing required fields:', {
        has_share_token: !!share_token,
        has_post_id: !!post_id,
        has_post_type: !!post_type,
        has_approval_status: !!approval_status,
      });
      return NextResponse.json(
        { error: 'Missing required fields' },
        { status: 400 }
      );
    }

    // Get session by share token (include client name for comment author)
    const { data: session, error: sessionError } = await supabase
      .from('client_approval_sessions')
      .select('id, client_id, expires_at, clients(name)')
      .eq('share_token', share_token)
      .single();

    if (sessionError || !session) {
      logger.error('❌ Session not found:', sessionError);
      return NextResponse.json(
        { error: 'Invalid or expired approval link' },
        { status: 404 }
      );
    }

    // Check if session is expired
    if (new Date(session.expires_at) < new Date()) {
      return NextResponse.json(
        { error: 'This approval link has expired' },
        { status: 410 }
      );
    }

    // The session's post_approvals rows are the source of truth for which posts a link covers
    const { data: sessionApproval, error: membershipError } = await supabase
      .from('post_approvals')
      .select('id')
      .eq('session_id', session.id)
      .eq('post_id', post_id)
      .eq('post_type', post_type)
      .maybeSingle();

    if (membershipError) {
      logger.error('❌ Error checking session membership:', membershipError);
      return NextResponse.json({ error: 'Failed to verify approval link' }, { status: 500 });
    }
    if (!sessionApproval) {
      return NextResponse.json({ error: 'Post does not belong to this approval session' }, { status: 403 });
    }

    const isPost = post_type !== 'portal_upload';
    const isCalendarPost = post_type === 'planner_scheduled';
    const linkClientName = (session as any).clients?.name ?? null;
    const reviewerName = typeof body.reviewer_name === 'string' && body.reviewer_name.trim()
      ? body.reviewer_name.trim().slice(0, 120)
      : null;
    const actor: PostActor = {
      type: 'approval_link',
      name: reviewerName ? `${reviewerName}${linkClientName ? ` · ${linkClientName}` : ''}` : linkClientName,
      source: 'approval_link',
    };
    let captionEdited = false;
    let previousStatus: { approval_status: string | null; client_feedback: string | null } | null = null;

    // Look up the post in the right table
    if (post_type === 'portal_upload') {
      const { data: uploadRecord, error: uploadError } = await supabase
        .from('client_uploads')
        .select('id, client_id')
        .eq('id', post_id)
        .single();

      if (uploadError || !uploadRecord) {
        logger.error('❌ Upload not found:', uploadError);
        return NextResponse.json({ error: 'Post not found' }, { status: 404 });
      }

      if (uploadRecord.client_id !== session.client_id) {
        return NextResponse.json({ error: 'Post does not belong to this approval session' }, { status: 403 });
      }

      // Update notes if client edited caption
      if (edited_caption && edited_caption.trim() !== '') {
        await supabase
          .from('client_uploads')
          .update({ notes: edited_caption, updated_at: new Date().toISOString() })
          .eq('id', post_id);
      }
    } else {
      const tableName = post_type === 'planner_scheduled' ? 'calendar_scheduled_posts' : 'scheduled_posts';
      const { data: postRecord, error: postError } = await supabase
        .from(tableName)
        .select('*')
        .eq('id', post_id)
        .single();

      if (postError || !postRecord) {
        logger.error('❌ Post not found:', postError);
        return NextResponse.json({ error: 'Post not found' }, { status: 404 });
      }

      if (postRecord.client_id !== session.client_id) {
        return NextResponse.json({ error: 'Post does not belong to this approval session' }, { status: 403 });
      }

      // The client edited a caption that has changed since their page loaded it (e.g. the
      // agency updated it): don't overwrite the newer copy without them seeing it
      if (
        edited_caption &&
        edited_caption.trim() !== '' &&
        typeof body.expected_caption === 'string' &&
        (postRecord.caption ?? '').trim() !== body.expected_caption.trim()
      ) {
        return NextResponse.json(
          {
            error: 'This caption was updated after you opened this page. Please reload to see the latest version, then make your edit again.',
            code: 'caption_changed',
            currentCaption: postRecord.caption ?? '',
          },
          { status: 409 }
        );
      }

      previousStatus = {
        approval_status: postRecord.approval_status ?? null,
        client_feedback: postRecord.client_feedback ?? null,
      };

      // Update post caption if client edited it
      if (edited_caption && edited_caption.trim() !== '') {
        const captionUpdate = { caption: edited_caption, updated_at: new Date().toISOString() };
        const { error: captionUpdateError } = isCalendarPost
          ? await updateCalendarPost(supabase, post_id, captionUpdate, actor)
          : await supabase.from(tableName).update(captionUpdate).eq('id', post_id);
        captionEdited = !captionUpdateError;

        if (captionUpdateError) {
          logger.error('❌ Error updating caption:', captionUpdateError);
          return NextResponse.json({ error: 'Failed to update caption' }, { status: 500 });
        }
      }

      // Update the post status in the calendar table
      const statusUpdate: any = {
        approval_status,
        updated_at: new Date().toISOString(),
        needs_attention: approval_status === 'needs_attention',
        client_feedback: client_comments || null,
      };

      const { error: statusUpdateError } = isCalendarPost
        ? await updateCalendarPost(supabase, post_id, statusUpdate, actor)
        : await supabase.from(tableName).update(statusUpdate).eq('id', post_id);

      if (statusUpdateError) {
        logger.error('❌ Error updating post status:', statusUpdateError);
        return NextResponse.json({ error: 'Failed to update post status' }, { status: 500 });
      }
    }

    const { data: approval, error: approvalError } = await supabase
      .from('post_approvals')
      .update({
        approval_status,
        client_comments: client_comments || null,
        approved_at: approval_status === 'approved' ? new Date().toISOString() : null,
        updated_at: new Date().toISOString(),
      })
      .eq('id', sessionApproval.id)
      .select()
      .single();

    if (approvalError) {
      logger.error('❌ Error updating approval:', approvalError);
      return NextResponse.json(
        { error: 'Failed to update approval' },
        { status: 500 }
      );
    }

    // Same history trail as approvals made inside the portal
    if (isPost) {
      const { error: historyError } = await supabase
        .from('post_approval_history')
        .insert({
          post_id,
          changed_by: 'approval_link',
          previous_approval_status: previousStatus?.approval_status ?? null,
          new_approval_status: approval_status,
          previous_client_feedback: previousStatus?.client_feedback ?? null,
          new_client_feedback: client_comments || null,
          metadata: { session_id: session.id, post_type },
        });
      if (historyError) logger.warn('Failed to write approval history', historyError);
    }

    // Save the comment on the post's thread — the one place the calendar, the portal and
    // approval links all read — so it never disappears when the status is changed later.
    if (client_comments && typeof client_comments === 'string' && client_comments.trim()) {
      const clientName = (session as any).clients?.name ?? 'Client';
      const commentId = await recordFeedbackComment({
        clientId: session.client_id,
        postId: post_id,
        postType: commentPostTypeFor(post_type as ApprovalPostType),
        content: client_comments,
        authorName: clientName,
        authorType: 'portal_party',
      });
      if (!commentId) {
        return NextResponse.json(
          { error: 'Your decision was saved, but the comment could not be. Please try sending it again.' },
          { status: 500 }
        );
      }
    }

    // A caption already handed to Zernio must be updated there too
    if (captionEdited && isCalendarPost) syncZernioCaptionAfterResponse(post_id, actor);

    // Email the calendar's "Notify by email" list (after the response). The comment
    // above is included in this email, not sent separately.
    const kind = approvalKindFromStatus(approval_status);
    if (kind) {
      notifyApprovalWatchersAfterResponse({
        clientId: session.client_id,
        postId: post_id,
        postType: commentPostTypeFor(post_type as ApprovalPostType),
        kind,
        actor: { name: (session as any).clients?.name ? `${(session as any).clients.name} (approval link)` : 'Approval link' },
        message: typeof client_comments === 'string' ? client_comments : null,
        appUrl: getRequestAppUrl(request),
      });
    }

    return NextResponse.json({
      success: true,
      approval,
    });

  } catch (error) {
    logger.error('❌ Error in submit-approval API:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

