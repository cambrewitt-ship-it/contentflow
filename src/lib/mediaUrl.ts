/**
 * Media in our Supabase `media` bucket, served from our own domain.
 *
 * Uploaded files live at https://<project>.supabase.co/storage/v1/object/public/media/...
 * Some corporate networks block supabase.co (or video from it), so clients behind
 * them saw the portal but not the reels. next.config.ts rewrites /media/* to the
 * bucket on Vercel, so browsers only ever talk to content-manager.io.
 *
 * Use viewMediaUrl() for what the browser shows or fetches (img/video src, poster,
 * downloads). Keep the stored URL everywhere else: saving to the database,
 * sending to APIs, and publishing (Zernio fetches the original URL).
 *
 * Browser- and server-safe.
 */

export const MEDIA_PROXY_PREFIX = '/media/';
const BUCKET_PATH = '/storage/v1/object/public/media/';

function bucketPrefix(): string | null {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!base) return null;
  return `${base.replace(/\/$/, '')}${BUCKET_PATH}`;
}

/** The same-origin /media/... URL for a file in our bucket; any other URL unchanged. */
export function viewMediaUrl(url: string): string;
export function viewMediaUrl(url: string | null | undefined): string | undefined;
export function viewMediaUrl(url: string | null | undefined): string | undefined {
  if (!url) return url ?? undefined;
  const prefix = bucketPrefix();
  if (!prefix || !url.startsWith(prefix)) return url;
  return `${MEDIA_PROXY_PREFIX}${url.slice(prefix.length)}`;
}
