import { NextRequest, NextResponse } from 'next/server';
import logger from '@/lib/logger';
import { requireClientOwnership } from '@/lib/authHelpers';
import { createSupabaseAdmin } from '@/lib/supabaseServer';
import { isMissingSchema } from '@/lib/postHistory';

// Live updates for the agency calendar: post changes recorded since `since` (ISO time).
// The calendar polls this every few seconds and refreshes the posts that changed, so an
// edit or approval made anywhere shows up without reloading the page.
export async function GET(request: NextRequest) {
  try {
    const clientId = request.nextUrl.searchParams.get('clientId') ?? '';
    const since = request.nextUrl.searchParams.get('since');
    if (!clientId) return NextResponse.json({ error: 'clientId is required' }, { status: 400 });

    const auth = await requireClientOwnership(request, clientId);
    if (auth.error) return auth.error;

    // Start a little in the past: the database clock may trail this server's (callers dedupe by id)
    const now = new Date(Date.now() - 30_000).toISOString();
    // First call just returns the server's clock to start from
    if (!since || Number.isNaN(Date.parse(since))) return NextResponse.json({ changes: [], now });

    const { data, error } = await createSupabaseAdmin()
      .from('post_versions')
      .select('id, post_id, event, changed_fields, caption_version, actor_type, actor_name, note, created_at')
      .eq('client_id', clientId)
      .gt('created_at', since)
      .order('created_at', { ascending: true })
      .limit(100);

    if (error) {
      if (isMissingSchema(error)) return NextResponse.json({ changes: [], now, setupRequired: true });
      throw error;
    }

    // Advance by what was returned (not the clock) so nothing written meanwhile is skipped
    const last = data?.[data.length - 1]?.created_at;
    return NextResponse.json({ changes: data ?? [], now: last ?? since });
  } catch (error) {
    logger.error('GET calendar changes failed', error);
    return NextResponse.json({ error: 'Failed to load changes' }, { status: 500 });
  }
}
