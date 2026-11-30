/**
 * Browser-playable copies of uploaded videos (server only).
 *
 * iPhones record HEVC (H.265), often 10-bit, in .mov files. Safari and most Macs
 * play those, but Chrome/Edge/Firefox on most Windows PCs can't decode them: the
 * player shows the duration and a black frame. So for viewing (portal, approval
 * links, calendar) we serve an H.264 MP4 copy, made once with ffmpeg and stored in
 * the `media` bucket under `playable/`. Videos that are already H.264 8-bit are
 * served as they are. The original upload is never changed (it's what gets published).
 */
import { spawn } from 'child_process';
import { createHash, randomUUID } from 'crypto';
import { readFile, unlink } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { createClient } from '@supabase/supabase-js';
import ffmpegPath from 'ffmpeg-static';
import logger from '@/lib/logger';

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_SUPABASE_SERVICE_ROLE!
);

const BUCKET = 'media';
const PROBE_TIMEOUT_MS = 20_000;
const TRANSCODE_TIMEOUT_MS = 270_000; // under the route's maxDuration
/** Preview copies are capped at 720p on the short side — plenty to review a post. */
const MAX_SHORT_SIDE = 720;
const MIN_OUTPUT_BYTES = 10_000;

/** Only videos in our own public storage get converted (no arbitrary URLs). */
export function isOwnStorageVideoUrl(url: string): boolean {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!base) return false;
  try {
    const u = new URL(url);
    return u.origin === new URL(base).origin && u.pathname.startsWith(`/storage/v1/object/public/${BUCKET}/`);
  } catch {
    return false;
  }
}

function runFfmpeg(args: string[], timeoutMs: number): Promise<{ code: number | null; stderr: string }> {
  return new Promise(resolve => {
    if (!ffmpegPath) return resolve({ code: -1, stderr: 'ffmpeg not available' });
    const proc = spawn(ffmpegPath, args);
    let stderr = '';
    const timer = setTimeout(() => proc.kill('SIGKILL'), timeoutMs);
    proc.stderr.on('data', (c: Buffer) => {
      // Keep the head (stream info) and the tail (errors); avoid unbounded growth
      stderr = stderr.length > 20_000 ? stderr.slice(0, 10_000) + stderr.slice(-10_000) : stderr + c.toString();
    });
    proc.on('error', err => {
      clearTimeout(timer);
      resolve({ code: -1, stderr: err.message });
    });
    proc.on('close', code => {
      clearTimeout(timer);
      resolve({ code, stderr });
    });
  });
}

/** True when browsers everywhere can play the video as is (H.264, 8-bit 4:2:0). */
async function isWidelyPlayable(url: string): Promise<boolean | null> {
  // `ffmpeg -i` with no output exits non-zero but prints the stream info
  const { stderr } = await runFfmpeg(['-hide_banner', '-i', url], PROBE_TIMEOUT_MS);
  const video = stderr.split('\n').find(l => /Stream #\d+:\d+.*: Video:/.test(l));
  if (!video) return null; // couldn't read it
  return /Video: h264\b/.test(video) && /\byuv(j)?420p\b/.test(video);
}

async function transcode(url: string): Promise<Buffer | null> {
  const out = join(tmpdir(), `playable-${randomUUID()}.mp4`);
  try {
    const { code, stderr } = await runFfmpeg(
      [
        '-hide_banner',
        '-loglevel', 'error',
        '-xerror', // a read error must fail the run, not leave a truncated file
        '-y',
        '-i', url,
        '-map', '0:v:0',
        '-map', '0:a:0?',
        '-c:v', 'libx264',
        '-preset', 'veryfast',
        '-crf', '23',
        '-pix_fmt', 'yuv420p',
        // Shrink so the short side is at most 720px (never upscale); even dimensions for x264
        '-vf', `scale='if(lt(iw,ih),min(${MAX_SHORT_SIDE},iw),-2)':'if(lt(iw,ih),-2,min(${MAX_SHORT_SIDE},ih))'`,
        '-c:a', 'aac',
        '-b:a', '128k',
        '-movflags', '+faststart',
        out,
      ],
      TRANSCODE_TIMEOUT_MS
    );
    if (code !== 0) {
      logger.warn('Video transcode failed', { code, stderr: stderr.slice(-500) });
      return null;
    }
    const mp4 = await readFile(out);
    if (mp4.length < MIN_OUTPUT_BYTES) {
      logger.warn('Video transcode produced an empty file', { bytes: mp4.length });
      return null;
    }
    return mp4;
  } finally {
    await unlink(out).catch(() => {});
  }
}

// Same video requested twice while converting (e.g. thumbnail + player): share the work
const inFlight = new Map<string, Promise<string>>();

/**
 * A URL browsers can play for this video: the cached H.264 copy, the original when
 * it's already fine, or (if conversion fails) the original as a last resort.
 */
export function getPlayableVideoUrl(url: string): Promise<string> {
  if (!isOwnStorageVideoUrl(url)) return Promise.resolve(url);
  const pending = inFlight.get(url);
  if (pending) return pending;
  const job = resolvePlayable(url).finally(() => inFlight.delete(url));
  inFlight.set(url, job);
  return job;
}

async function resolvePlayable(url: string): Promise<string> {
  const path = `playable/${createHash('sha1').update(url).digest('hex')}.mp4`;
  const { data: { publicUrl } } = supabase.storage.from(BUCKET).getPublicUrl(path);

  try {
    const head = await fetch(publicUrl, { method: 'HEAD' });
    if (head.ok) return publicUrl;
  } catch {
    // fall through
  }

  try {
    const playable = await isWidelyPlayable(url);
    if (playable !== false) return url; // fine as is, or unreadable (nothing we can do)

    const mp4 = await transcode(url);
    if (!mp4) return url;
    const { error } = await supabase.storage.from(BUCKET).upload(path, mp4, { contentType: 'video/mp4', upsert: true });
    if (error) {
      logger.warn('Failed to store playable video', { message: error.message });
      return url;
    }
    return publicUrl;
  } catch (err) {
    logger.warn('Playable video failed', { message: err instanceof Error ? err.message : String(err) });
    return url;
  }
}
