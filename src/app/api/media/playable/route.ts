import { NextRequest, NextResponse } from 'next/server';
import { getPlayableVideoUrl, isOwnStorageVideoUrl } from '@/lib/playableVideo';
import { viewMediaUrl } from '@/lib/mediaUrl';

// The first view of an HEVC video converts it (can take a minute on a long clip)
export const maxDuration = 300;
export const runtime = 'nodejs';

/**
 * GET /api/media/playable?src=<video url>
 *
 * Redirects to a copy of the video that every browser can play (see
 * src/lib/playableVideo.ts), on our own /media/ path (src/lib/mediaUrl.ts).
 * Public: portal and approval-link viewers aren't signed in, and only videos
 * in our own `media` bucket are handled.
 */
export async function GET(request: NextRequest) {
  const src = request.nextUrl.searchParams.get('src');
  if (!src || !isOwnStorageVideoUrl(src)) {
    return NextResponse.json({ error: 'Invalid video' }, { status: 400 });
  }

  const target = await getPlayableVideoUrl(src);
  // Send the browser to our own /media/ path, not supabase.co (some client networks block it)
  const res = NextResponse.redirect(new URL(viewMediaUrl(target), request.url), 302);
  // Uploaded files never change at a given URL, so the answer can be cached
  res.headers.set('Cache-Control', target === src ? 'public, max-age=3600, s-maxage=3600' : 'public, max-age=86400, s-maxage=604800');
  return res;
}
