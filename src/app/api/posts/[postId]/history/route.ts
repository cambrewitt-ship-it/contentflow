import { NextRequest, NextResponse } from 'next/server';
import logger from '@/lib/logger';
import { requireAuth } from '@/lib/authHelpers';
import { createSupabaseAdmin } from '@/lib/supabaseServer';
import { isMissingSchema, POST_HISTORY_SETUP_MESSAGE } from '@/lib/postHistory';

// A calendar post's full change history: every caption/media/date/status change with who
// and when, every send to Zernio with the exact copy sent, and whether the copy Zernio has
// matches the calendar's (migrations/042-post-version-history.sql).
export async function GET(request: NextRequest, { params }: { params: Promise<{ postId: string }> }) {
  try {
    const { postId } = await params;
    const auth = await requireAuth(request);
    if (auth.error) return auth.error;
    const { user } = auth;

    const admin = createSupabaseAdmin();
    const { data: post } = await admin
      .from('calendar_scheduled_posts')
      .select('*')
      .eq('id', postId)
      .maybeSingle();
    if (!post) return NextResponse.json({ error: 'Post not found' }, { status: 404 });

    const { data: client } = await admin
      .from('clients')
      .select('id')
      .eq('id', post.client_id)
      .eq('user_id', user.id)
      .maybeSingle();
    if (!client) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

    const { data: versions, error } = await admin
      .from('post_versions')
      .select('*')
      .eq('post_id', postId)
      .order('created_at', { ascending: true })
      .limit(500);

    if (error) {
      if (isMissingSchema(error)) {
        return NextResponse.json({ versions: [], setupRequired: true, message: POST_HISTORY_SETUP_MESSAGE });
      }
      throw error;
    }

    return NextResponse.json({
      versions: versions ?? [],
      current: {
        caption: post.caption ?? '',
        caption_version: post.caption_version ?? null,
        sent_caption: post.sent_caption ?? null,
        sent_caption_version: post.sent_caption_version ?? null,
        sent_at: post.sent_at ?? null,
        sent_by_name: post.sent_by_name ?? null,
        caption_changed_after_send: post.caption_changed_after_send ?? false,
        late_status: post.late_status ?? null,
        scheduled_date: post.scheduled_date ?? null,
        scheduled_time: post.scheduled_time ?? null,
      },
    });
  } catch (error) {
    logger.error('GET post history failed', error);
    return NextResponse.json({ error: 'Failed to load post history' }, { status: 500 });
  }
}
