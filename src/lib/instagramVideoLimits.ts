/**
 * Instagram's video size limits and when ContentFlow compresses a video before it publishes there.
 * Browser-safe (no Node imports): the upload warning and the server-side preparation step
 * (`src/lib/zernio/mediaPreparation.ts`) share these numbers so they never disagree.
 *
 * Meta's API caps a Reel (and a feed or carousel video) at 300MB and a Story video at 100MB. A file
 * over that fails at publish time, so Zernio's media preparation (`POST /v2/media/preparations`)
 * re-encodes it first. We prepare a little under the hard limit, because the hard limit is where
 * Instagram fails, not where it's safe.
 */

const MB = 1024 * 1024;

export type InstagramPreparationTarget = 'instagram' | 'instagram_story';

/** Meta's hard limits. */
export const INSTAGRAM_REEL_MAX_BYTES = 300 * MB;
export const INSTAGRAM_STORY_MAX_BYTES = 100 * MB;

/** Videos over these sizes are prepared (compressed) before publishing to Instagram. */
export const PREPARE_OVER_BYTES: Record<InstagramPreparationTarget, number> = {
  instagram: 280 * MB,
  instagram_story: 90 * MB,
};

/** Zernio prepares Instagram videos up to 1GB; a larger source fails with `payload_too_large`. */
export const PREPARATION_SOURCE_MAX_BYTES = 1024 * MB;

/** True when a video of this size has to be compressed before it can go to Instagram. */
export function needsInstagramPreparation(sizeBytes: number | null | undefined, target: InstagramPreparationTarget): boolean {
  return typeof sizeBytes === 'number' && Number.isFinite(sizeBytes) && sizeBytes > PREPARE_OVER_BYTES[target];
}

export function formatMegabytes(bytes: number): string {
  return `${Math.round(bytes / MB)}MB`;
}

type AttachedMedia = { size?: number | null; mediaType?: string | null; type?: string | null };

function isVideo(media: AttachedMedia): boolean {
  return media.mediaType === 'video' || (typeof media.type === 'string' && media.type.startsWith('video/'));
}

/**
 * The warning shown when a video attached to a post is too big to go to Instagram as it is.
 * Never blocks the upload: the Instagram copy is compressed when the post is scheduled, and other
 * platforms get the original. Returns null when there's nothing to say.
 */
export function instagramVideoSizeNotice(media: AttachedMedia[]): string | null {
  const sizes = media
    .filter((m) => isVideo(m) && needsInstagramPreparation(m.size, 'instagram'))
    .map((m) => m.size as number);
  if (sizes.length === 0) return null;
  const largest = Math.max(...sizes);
  if (largest > PREPARATION_SOURCE_MAX_BYTES) {
    return `This video is ${formatMegabytes(largest)}. Instagram can only take videos up to 1GB even after compression, so it won't post to Instagram. Export a smaller file for Instagram; other platforms can still use this one.`;
  }
  const subject = sizes.length > 1 ? `${sizes.length} of these videos are` : `This video is ${formatMegabytes(largest)}, which is`;
  // Compression starts a little under the hard limit, so "over" is only said when it's true
  const relation = largest > INSTAGRAM_REEL_MAX_BYTES ? 'over' : 'too close to';
  return `${subject} ${relation} Instagram's 300MB limit. We'll compress the Instagram copy before it publishes (this can add a few minutes when you schedule). Other platforms get the original file.`;
}
