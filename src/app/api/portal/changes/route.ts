import { NextRequest, NextResponse } from 'next/server';
import logger from '@/lib/logger';
import { resolvePortalToken } from '@/lib/portalAuth';
import { createSupabaseAdmin } from '@/lib/supabaseServer';
import { isMissingSchema } from '@/lib/postHistory';

// Live updates for the client portal: has any of this client's posts changed since `since`?
// The portal polls this and reloads its posts when something did.
export async function GET(request: NextRequest) {
  try {
    const token = request.nextUrl.searchParams.get('token') ?? '';
    const since = request.nextUrl.searchParams.get('since');
    const resolved = await resolvePortalToken(token);
    if (!resolved) return NextResponse.json({ error: 'Invalid portal token' }, { status: 401 });

    if (!since || Number.isNaN(Date.parse(since))) {
      return NextResponse.json({ changes: [], now: new Date(Date.now() - 30_000).toISOString() });
    }

    const { data, error } = await createSupabaseAdmin()
      .from('post_versions')
      .select('id, post_id, event, changed_fields, actor_type, actor_name, created_at')
      .eq('client_id', resolved.clientId)
      .eq('event', 'edited')
      .gt('created_at', since)
      .order('created_at', { ascending: true })
      .limit(100);

    if (error) {
      if (isMissingSchema(error)) return NextResponse.json({ changes: [], now: since, setupRequired: true });
      throw error;
    }

    const last = data?.[data.length - 1]?.created_at;
    return NextResponse.json({ changes: data ?? [], now: last ?? since });
  } catch (error) {
    logger.error('GET portal changes failed', error);
    return NextResponse.json({ error: 'Failed to load changes' }, { status: 500 });
  }
}
