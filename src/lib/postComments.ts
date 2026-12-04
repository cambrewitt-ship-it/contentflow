import logger from '@/lib/logger';
import { createSupabaseAdmin } from '@/lib/supabaseServer';
import { parseMentions } from '@/lib/mentions';
import { filterValidMentions, notifyCommentRecipients, type CommentPostType } from '@/lib/commentNotifications';

// post_comments is the one place a post's comments live. The calendar, the portal and
// approval links all read it, so any route that accepts written feedback (approval links,
// portal approve/improve, mobile review, bulk approvals) must also save it here — the
// posts' own client_feedback / post_approvals.client_comments are single values that get
// overwritten or cleared, so feedback kept only there goes missing.

/** If the same text landed on the same post this recently, it's the same comment (double submit). */
const DUPLICATE_WINDOW_MS = 3 * 60 * 1000;

export interface RecordFeedbackCommentParams {
  clientId: string;
  postId: string;
  postType: CommentPostType;
  content: string;
  authorName: string;
  authorType?: 'agency' | 'portal_party';
  memberId?: string | null;
  partyId?: string | null;
  userId?: string | null;
  /** Send @mention notifications (pass the request's app URL). */
  notifyAppUrl?: string;
}

/**
 * Saves approval feedback as a comment on the post's thread. Never throws; returns the
 * comment id (an existing one when this exact text was just saved), or null on failure.
 */
export async function recordFeedbackComment(params: RecordFeedbackCommentParams): Promise<string | null> {
  const content = params.content?.trim();
  if (!content) return null;

  try {
    const admin = createSupabaseAdmin();
    const since = new Date(Date.now() - DUPLICATE_WINDOW_MS).toISOString();
    const { data: recent } = await admin
      .from('post_comments')
      .select('id, content')
      .eq('post_id', params.postId)
      .eq('post_type', params.postType)
      .gte('created_at', since);
    const duplicate = (recent ?? []).find(c => (c.content as string)?.trim() === content);
    if (duplicate) return duplicate.id as string;

    const { data: comment, error } = await admin
      .from('post_comments')
      .insert({
        post_id: params.postId,
        post_type: params.postType,
        party_id: params.partyId ?? null,
        user_id: params.userId ?? null,
        member_id: params.memberId ?? null,
        parent_comment_id: null,
        author_name: params.authorName || 'Client',
        author_type: params.authorType ?? 'portal_party',
        content,
      })
      .select('id')
      .single();

    if (error || !comment) {
      logger.error('Failed to save approval feedback as a comment', {
        postId: params.postId,
        postType: params.postType,
        error,
      });
      return null;
    }

    if (params.notifyAppUrl) {
      try {
        const mentions = await filterValidMentions(params.clientId, parseMentions(content));
        if (mentions.length > 0) {
          await admin.from('comment_mentions').insert(
            mentions.map(m => ({
              comment_id: comment.id,
              member_id: m.kind === 'member' ? m.id : null,
              user_id: m.kind === 'user' ? m.id : null,
            }))
          );
        }
        await notifyCommentRecipients({
          clientId: params.clientId,
          postId: params.postId,
          postType: params.postType,
          commentId: comment.id,
          content,
          authorName: params.authorName,
          author: { memberId: params.memberId ?? null, userId: params.userId ?? null },
          mentions,
          parentComment: null,
          appUrl: params.notifyAppUrl,
        });
      } catch (notifyError) {
        logger.error('Error sending feedback comment notifications:', notifyError);
      }
    }

    return comment.id as string;
  } catch (err) {
    logger.error('recordFeedbackComment error:', err);
    return null;
  }
}
