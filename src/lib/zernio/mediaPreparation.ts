/**
 * Compresses the Instagram copy of an oversized video before it is scheduled through Zernio.
 *
 * Meta's API refuses a Reel (or feed/carousel video) over 300MB and a Story video over 100MB, at
 * publish time — so a 396MB video scheduled as-is fails hours later. Zernio's v2 media preparation
 * (`POST /v2/media/preparations`, polled via `GET /v2/jobs/{id}`) re-encodes a source up to 1GB to fit.
 * (Not v1 `/v1/media/prepare`: it refuses anything over 200MB with 413.)
 *
 * Only the Instagram copy changes: the route puts the prepared file in Instagram's `customMedia`,
 * and every other platform keeps the original file.
 *
 * Kept free of route/database code so it can be unit tested (`mediaPreparation.test.ts`): Zernio,
 * the cache and the clock are passed in. The Supabase cache lives in `mediaPreparationStore.ts`.
 */
import { createHash } from 'node:crypto';
import logger from '@/lib/logger';
import { ZernioV2Error, zernioV2 } from '@/lib/zernio/api';
import {
  INSTAGRAM_REEL_MAX_BYTES,
  INSTAGRAM_STORY_MAX_BYTES,
  PREPARATION_SOURCE_MAX_BYTES,
  formatMegabytes,
  needsInstagramPreparation,
  type InstagramPreparationTarget,
} from '@/lib/instagramVideoLimits';

// ── Zernio types and client ─────────────────────────────────────────────────

export interface MediaPreparationJob {
  id: string;
  type?: string;
  status: 'queued' | 'running' | 'succeeded' | 'failed';
  progress?: { done: number; total: number };
  result: {
    target?: string;
    url: string;
    changed: boolean;
    mediaType?: 'image' | 'video';
    originalSize?: number | null;
    outputSize?: number | null;
  } | null;
  errors: Array<{ code: string; message: string; details?: Record<string, unknown> }>;
}

export interface PreparationApi {
  create(url: string, target: InstagramPreparationTarget, idempotencyKey: string): Promise<MediaPreparationJob>;
  get(jobId: string): Promise<MediaPreparationJob>;
}

export const zernioPreparationApi: PreparationApi = {
  create: (url, target, idempotencyKey) =>
    zernioV2<MediaPreparationJob>('POST', '/media/preparations', {
      body: { url, target },
      headers: { 'Idempotency-Key': idempotencyKey },
    }),
  get: (jobId) => zernioV2<MediaPreparationJob>('GET', `/jobs/${encodeURIComponent(jobId)}`),
};

// ── Cache ───────────────────────────────────────────────────────────────────

/**
 * `retry_later`: waiting out a rate limit or a transient Zernio failure; `failed`: the file itself
 * can't go to Instagram (too big, HDR, still over the limit) — never retried for the same file.
 */
export type PreparationStatus = 'queued' | 'running' | 'succeeded' | 'failed' | 'retry_later';

export interface PreparationRecord {
  source_url: string;
  target: InstagramPreparationTarget;
  attempt: number;
  idempotency_key: string;
  job_id: string | null;
  status: PreparationStatus;
  prepared_url: string | null;
  changed: boolean | null;
  original_size: number | null;
  output_size: number | null;
  error_code: string | null;
  error_message: string | null;
  retry_after: string | null;
}

export interface PreparationStore {
  get(sourceUrl: string, target: InstagramPreparationTarget): Promise<PreparationRecord | null>;
  save(record: PreparationRecord): Promise<void>;
}

/** No cache (e.g. migration not run): the idempotency key still makes retries return the same job. */
export const noPreparationStore: PreparationStore = {
  get: async () => null,
  save: async () => {},
};

// ── Rules ───────────────────────────────────────────────────────────────────

/** A new key after a transient failure (a failed job is returned again for the same key). */
const MAX_ATTEMPTS = 3;
/** Within the request, waits up to this long for a Retry-After rather than handing back to the browser. */
const MAX_INLINE_WAIT_S = 20;
const POLL_DELAYS_MS = [2_000, 3_000, 5_000, 8_000, 10_000];
/** Job codes worth another try with a fresh job; anything else is about the file and is final. */
const TRANSIENT_JOB_CODES = new Set(['internal_error', 'temporarily_unavailable', 'job_abandoned']);

/**
 * Same file + target (+ attempt) always gives the same key, so a retry — another click, the browser
 * polling again, a second post using the same video — gets Zernio's existing job, not a new one.
 * The media record here is its URL: calendar posts store media as URLs, and a new upload is a new URL.
 */
export function preparationIdempotencyKey(sourceUrl: string, target: InstagramPreparationTarget, attempt = 0): string {
  const hash = createHash('sha256').update(`${target}\n${sourceUrl}\n${attempt}`).digest('hex').slice(0, 48);
  return `cf-media-prep-${target}-${hash}`;
}

/** Instagram target for a Zernio platform entry, or null for every other platform. */
export function instagramTargetFor(entry: { platform: string; platformSpecificData?: unknown }): InstagramPreparationTarget | null {
  if (String(entry.platform).toLowerCase() !== 'instagram') return null;
  const data = entry.platformSpecificData as { contentType?: unknown } | undefined;
  return data?.contentType === 'story' ? 'instagram_story' : 'instagram';
}

function limitText(target: InstagramPreparationTarget): string {
  return target === 'instagram_story'
    ? `Instagram's ${formatMegabytes(INSTAGRAM_STORY_MAX_BYTES)} limit for Story videos`
    : `Instagram's ${formatMegabytes(INSTAGRAM_REEL_MAX_BYTES)} limit for Reels and feed videos`;
}

/**
 * The message the person scheduling sees when preparation fails. Branches on Zernio's error code;
 * HDR has no code of its own, so it's recognised from the message.
 */
export function preparationFailureMessage(
  code: string | undefined,
  zernioMessage: string | undefined,
  target: InstagramPreparationTarget,
  stage: 'create' | 'job' = 'job'
): string {
  const detail = (zernioMessage ?? '').trim();
  if (/\bhdr\b/i.test(detail)) {
    return 'This is an HDR video over 300MB, and Instagram compression would lose the HDR, so it can’t be prepared. Export it in SDR (standard dynamic range) and upload it again.';
  }
  if (code === 'payload_too_large') {
    return 'Video too large: Instagram preparation takes videos up to 1GB. Export a smaller file for Instagram and upload it again.';
  }
  if (code === 'invalid_field_value' && stage === 'job') {
    return `Even after compressing, this video is still over ${limitText(target)}. Export a shorter or lower-resolution version and upload it again.`;
  }
  if (stage === 'create' && (code === 'invalid_field_value' || code === 'missing_required_field')) {
    return `Zernio couldn’t read this video to compress it for Instagram${detail ? ` (${detail})` : ''}. The file must be publicly reachable.`;
  }
  return `The video couldn’t be compressed for Instagram${detail ? `: ${detail}` : ''}.`;
}

// ── Preparing one file ──────────────────────────────────────────────────────

export type PreparationOutcome =
  | { status: 'ready'; url: string; changed: boolean; fromCache: boolean }
  | { status: 'pending'; reason: 'processing' | 'rate_limited'; retryAfterSeconds: number; progress?: { done: number; total: number } }
  | { status: 'failed'; code: string; message: string };

export interface PreparationDeps {
  api?: PreparationApi;
  store?: PreparationStore;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Prepares one video for Instagram, waiting until `deadlineMs` at most. Returns `pending` (with
 * when to ask again) if the job is still running or Zernio's rate limit says wait: the caller tries
 * again later and gets the same job back, or the cached result once it's done.
 */
export async function prepareInstagramVideo(
  input: { sourceUrl: string; target: InstagramPreparationTarget; deadlineMs: number; sizeBytes?: number | null },
  deps: PreparationDeps = {}
): Promise<PreparationOutcome> {
  const api = deps.api ?? zernioPreparationApi;
  const store = deps.store ?? noPreparationStore;
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? defaultSleep;
  const { sourceUrl, target, deadlineMs } = input;

  const cached = await store.get(sourceUrl, target).catch(() => null);
  if (cached?.status === 'succeeded' && cached.prepared_url) {
    return { status: 'ready', url: cached.prepared_url, changed: !!cached.changed, fromCache: true };
  }
  if (cached?.status === 'failed') {
    return {
      status: 'failed',
      code: cached.error_code ?? 'preparation_failed',
      message: cached.error_message ?? preparationFailureMessage(cached.error_code ?? undefined, undefined, target),
    };
  }
  if (cached?.status === 'retry_later' && cached.retry_after) {
    const waitS = Math.ceil((Date.parse(cached.retry_after) - now()) / 1000);
    if (waitS > 0) {
      return { status: 'pending', reason: cached.error_code === 'rate_limited' ? 'rate_limited' : 'processing', retryAfterSeconds: waitS };
    }
  }

  let attempt = cached?.attempt ?? 0;
  let jobId: string | null = cached && (cached.status === 'queued' || cached.status === 'running') ? cached.job_id : null;
  let job: MediaPreparationJob | null = null;

  const base = (): PreparationRecord => ({
    source_url: sourceUrl,
    target,
    attempt,
    idempotency_key: preparationIdempotencyKey(sourceUrl, target, attempt),
    job_id: jobId,
    status: 'queued',
    prepared_url: null,
    changed: null,
    original_size: input.sizeBytes ?? null,
    output_size: null,
    error_code: null,
    error_message: null,
    retry_after: null,
  });
  const save = (patch: Partial<PreparationRecord>) =>
    store.save({ ...base(), ...patch }).catch((error) => logger.warn('Could not cache media preparation', { error: String(error) }));
  const fail = async (code: string, message: string, cache: boolean): Promise<PreparationOutcome> => {
    if (cache) await save({ status: 'failed', error_code: code, error_message: message });
    logger.warn('Instagram media preparation failed', { target, code, message, sourceUrl: sourceUrl.slice(0, 120) });
    return { status: 'failed', code, message };
  };
  const later = async (reason: 'processing' | 'rate_limited', waitS: number, code: string | null): Promise<PreparationOutcome> => {
    await save({ status: 'retry_later', job_id: null, error_code: code, retry_after: new Date(now() + waitS * 1000).toISOString() });
    return { status: 'pending', reason, retryAfterSeconds: waitS };
  };

  // Bounded: each pass either returns, or moves on to a new attempt / an inline wait
  for (let pass = 0; pass < 12; pass++) {
    if (!jobId) {
      try {
        job = await api.create(sourceUrl, target, preparationIdempotencyKey(sourceUrl, target, attempt));
        jobId = job.id;
        if (job.status === 'queued' || job.status === 'running') await save({ status: job.status });
      } catch (error) {
        if (!(error instanceof ZernioV2Error)) {
          // Network error or timeout: nothing is known to be wrong with the file
          logger.warn('Media preparation request did not complete', { error: String(error) });
          return { status: 'pending', reason: 'processing', retryAfterSeconds: 15 };
        }
        const rateLimited = error.status === 429 || error.code === 'rate_limited';
        // 409 idempotency_conflict: the first request with this key is still being processed
        if (rateLimited || error.status === 409 || error.status >= 500) {
          const waitS = error.retryAfterSeconds ?? (rateLimited ? 60 : 10);
          if (waitS <= MAX_INLINE_WAIT_S && now() + waitS * 1000 + 5_000 < deadlineMs) {
            await sleep(waitS * 1000);
            continue;
          }
          return later(rateLimited ? 'rate_limited' : 'processing', waitS, rateLimited ? 'rate_limited' : error.code ?? null);
        }
        if (error.code === 'idempotency_key_reused' && attempt < MAX_ATTEMPTS) {
          attempt += 1;
          continue;
        }
        const fileProblem = error.status === 400 || error.status === 413;
        const code = error.status === 413 ? 'payload_too_large' : error.code ?? `http_${error.status}`;
        // Account-level problems (401/402/403) aren't about this file: don't cache them
        return fail(code, preparationFailureMessage(code, error.message, target, 'create'), fileProblem);
      }
    }

    // Poll until it finishes or we run out of time
    for (let i = 0; ; i++) {
      if (!job) {
        try {
          job = await api.get(jobId as string);
        } catch (error) {
          if (error instanceof ZernioV2Error && error.status === 404) {
            // Jobs are kept ~72h: an old one is gone, so start again
            attempt += 1;
            jobId = null;
            break;
          }
          if (error instanceof ZernioV2Error && error.status === 429) {
            return later('rate_limited', error.retryAfterSeconds ?? 30, 'rate_limited');
          }
          logger.warn('Could not read media preparation job', { jobId, error: String(error) });
          await save({ status: 'running' });
          return { status: 'pending', reason: 'processing', retryAfterSeconds: 15 };
        }
      }
      if (job.status === 'succeeded') {
        const url = job.result?.url || (job.result?.changed === false ? sourceUrl : '');
        if (!url) return fail('missing_result', preparationFailureMessage(undefined, 'Zernio returned no prepared file', target), false);
        const changed = job.result?.changed !== false;
        await save({
          status: 'succeeded',
          prepared_url: url,
          changed,
          original_size: job.result?.originalSize ?? input.sizeBytes ?? null,
          output_size: job.result?.outputSize ?? null,
        });
        logger.info('Instagram media prepared', {
          target,
          changed,
          originalSize: job.result?.originalSize ?? null,
          outputSize: job.result?.outputSize ?? null,
        });
        return { status: 'ready', url, changed, fromCache: false };
      }
      if (job.status === 'failed') {
        const first = job.errors?.[0];
        const code = first?.code ?? 'preparation_failed';
        const transient = TRANSIENT_JOB_CODES.has(code);
        if (transient && attempt + 1 < MAX_ATTEMPTS) {
          attempt += 1;
          jobId = null;
          job = null;
          break; // a failed job comes back for the same key, so a new key
        }
        // A problem with the file is final (no retry loop); a Zernio-side one isn't cached
        return fail(code, preparationFailureMessage(code, first?.message, target, 'job'), !transient);
      }

      const delay = POLL_DELAYS_MS[Math.min(i, POLL_DELAYS_MS.length - 1)];
      if (now() + delay >= deadlineMs) {
        await save({ status: job.status === 'running' ? 'running' : 'queued' });
        return { status: 'pending', reason: 'processing', retryAfterSeconds: 10, progress: job.progress };
      }
      await sleep(delay);
      job = null;
    }

    if (attempt >= MAX_ATTEMPTS) {
      return fail('preparation_failed', preparationFailureMessage(undefined, 'Zernio kept failing to compress it; try again later', target), false);
    }
  }
  return { status: 'pending', reason: 'processing', retryAfterSeconds: 15 };
}

// ── Preparing a whole post's Instagram copy ─────────────────────────────────

export type MediaItem = { type: 'image' | 'video'; url: string };
export type RemoteMediaInfo = { size: number | null; contentType: string | null };

/**
 * Size and type of a hosted file without downloading it: HEAD, then a 1-byte range GET for hosts
 * that don't answer HEAD with a length.
 */
export async function getRemoteMediaInfo(url: string, fetchImpl: typeof fetch = fetch): Promise<RemoteMediaInfo> {
  try {
    const head = await fetchImpl(url, { method: 'HEAD', signal: AbortSignal.timeout(10_000), cache: 'no-store' });
    const length = Number(head.headers.get('content-length'));
    if (head.ok && Number.isFinite(length) && length > 0) {
      return { size: length, contentType: head.headers.get('content-type') };
    }
    const ranged = await fetchImpl(url, {
      method: 'GET',
      headers: { Range: 'bytes=0-0' },
      signal: AbortSignal.timeout(10_000),
      cache: 'no-store',
    });
    const total = Number(ranged.headers.get('content-range')?.split('/')[1]);
    await ranged.body?.cancel().catch(() => {});
    return { size: Number.isFinite(total) && total > 0 ? total : null, contentType: ranged.headers.get('content-type') };
  } catch (error) {
    logger.warn('Could not read media size', { url: url.slice(0, 120), error: String(error) });
    return { size: null, contentType: null };
  }
}

export type InstagramFailure = { accountId: string; platform: string; error: string; code: string };

export interface InstagramPreparationResult<P> {
  /** Platform entries to send: Instagram ones carry `customMedia` when their copy was compressed. */
  platforms: P[];
  /** Instagram accounts that can't take this media (the real reason in `error`). */
  failed: InstagramFailure[];
  /** Set when compression is still running or rate limited: send nothing yet, ask again after this. */
  pending: { reason: 'processing' | 'rate_limited'; retryAfterSeconds: number; message: string } | null;
  /** What was compressed, for logs and post history. */
  prepared: Array<{ sourceUrl: string; target: InstagramPreparationTarget; url: string; changed: boolean }>;
}

export function pendingMessage(reason: 'processing' | 'rate_limited', retryAfterSeconds: number): string {
  if (reason === 'rate_limited') {
    const minutes = Math.max(1, Math.ceil(retryAfterSeconds / 60));
    return `The video is over Instagram's size limit and Zernio's compression queue is full right now. Your post will be sent automatically in about ${minutes} minute${minutes === 1 ? '' : 's'} — keep this page open.`;
  }
  return 'Compressing the Instagram copy of your video (it’s over Instagram’s size limit). This can take a few minutes — keep this page open.';
}

/**
 * Before a post goes to Zernio: for each Instagram account, compresses any video over Instagram's
 * limit and points that account's `customMedia` at the compressed files. Other platforms, and
 * videos under the limit, are left as they are.
 */
export async function prepareInstagramCopies<P extends { platform: string; accountId: string; platformSpecificData?: unknown }>(
  input: { platforms: P[]; mediaItems: MediaItem[]; deadlineMs: number },
  deps: PreparationDeps & { mediaInfo?: (url: string) => Promise<RemoteMediaInfo> } = {}
): Promise<InstagramPreparationResult<P & { customMedia?: MediaItem[] }>> {
  const { platforms, mediaItems, deadlineMs } = input;
  const result: InstagramPreparationResult<P & { customMedia?: MediaItem[] }> = {
    platforms: [...platforms],
    failed: [],
    pending: null,
    prepared: [],
  };
  const targets = new Set(platforms.map(instagramTargetFor).filter((t): t is InstagramPreparationTarget => !!t));
  const videos = mediaItems.filter((m) => m.type === 'video');
  if (targets.size === 0 || videos.length === 0) return result;

  const mediaInfo = deps.mediaInfo ?? ((url: string) => getRemoteMediaInfo(url));
  const sizes = new Map<string, number | null>();
  await Promise.all(
    Array.from(new Set(videos.map((v) => v.url))).map(async (url) => sizes.set(url, (await mediaInfo(url)).size))
  );

  // Per target: the replacement URL for each source, or why it can't go
  const replacements = new Map<InstagramPreparationTarget, Map<string, string>>();
  const targetFailure = new Map<InstagramPreparationTarget, { code: string; message: string }>();
  // (`as`: assigned inside the loop below, so TypeScript mustn't narrow it to null)
  let pending = null as { reason: 'processing' | 'rate_limited'; retryAfterSeconds: number } | null;

  for (const target of targets) {
    const map = new Map<string, string>();
    replacements.set(target, map);
    const toPrepare = Array.from(new Set(videos.map((v) => v.url))).filter((url) => {
      const size = sizes.get(url);
      if (size == null) logger.warn('Video size unknown; sending it to Instagram as it is', { url: url.slice(0, 120) });
      return needsInstagramPreparation(size, target);
    });
    const outcomes = await Promise.all(
      toPrepare.map(async (sourceUrl): Promise<[string, PreparationOutcome]> => {
        const sizeBytes = sizes.get(sourceUrl) ?? null;
        if (sizeBytes != null && sizeBytes > PREPARATION_SOURCE_MAX_BYTES) {
          // Zernio would refuse it with payload_too_large: don't spend a preparation on it
          return [sourceUrl, { status: 'failed', code: 'payload_too_large', message: preparationFailureMessage('payload_too_large', undefined, target) }];
        }
        return [sourceUrl, await prepareInstagramVideo({ sourceUrl, target, deadlineMs, sizeBytes }, deps)];
      })
    );
    for (const [sourceUrl, outcome] of outcomes) {
      if (outcome.status === 'failed') {
        if (!targetFailure.has(target)) targetFailure.set(target, { code: outcome.code, message: outcome.message });
      } else if (outcome.status === 'pending') {
        pending = {
          reason: pending?.reason === 'rate_limited' || outcome.reason === 'rate_limited' ? 'rate_limited' : 'processing',
          retryAfterSeconds: Math.max(pending?.retryAfterSeconds ?? 0, outcome.retryAfterSeconds),
        };
      } else {
        if (outcome.changed) map.set(sourceUrl, outcome.url);
        result.prepared.push({ sourceUrl, target, url: outcome.url, changed: outcome.changed });
      }
    }
  }

  // A target that failed is dropped either way, so only wait for targets that can still go
  const waitingTargets = Array.from(targets).filter((t) => !targetFailure.has(t));
  if (pending && waitingTargets.length > 0) {
    result.pending = { ...pending, message: pendingMessage(pending.reason, pending.retryAfterSeconds) };
    return result;
  }

  result.platforms = [];
  for (const entry of platforms) {
    const target = instagramTargetFor(entry);
    if (!target) {
      result.platforms.push(entry);
      continue;
    }
    const failure = targetFailure.get(target);
    if (failure) {
      result.failed.push({ accountId: entry.accountId, platform: entry.platform, error: failure.message, code: failure.code });
      continue;
    }
    const map = replacements.get(target);
    if (!map || map.size === 0) {
      result.platforms.push(entry);
      continue;
    }
    result.platforms.push({ ...entry, customMedia: mediaItems.map((m) => (map.has(m.url) ? { ...m, url: map.get(m.url)! } : m)) });
  }
  return result;
}
