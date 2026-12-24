import { describe, expect, it, vi } from 'vitest';
import { ZernioV2Error, parseRetryAfter } from './api';
import {
  getRemoteMediaInfo,
  instagramTargetFor,
  prepareInstagramCopies,
  prepareInstagramVideo,
  preparationIdempotencyKey,
  type MediaItem,
  type MediaPreparationJob,
  type PreparationApi,
  type PreparationRecord,
  type PreparationStore,
} from './mediaPreparation';

const MB = 1024 * 1024;
const VIDEO = 'https://xyz.supabase.co/storage/v1/object/public/media/uploads/feijoa-reel.mp4';
const PREPARED = 'https://media.zernio.com/prepared/feijoa-reel-instagram.mp4';

function job(partial: Partial<MediaPreparationJob> & Pick<MediaPreparationJob, 'status'>): MediaPreparationJob {
  return { id: 'job_1', type: 'media_preparation', progress: { done: 0, total: 1 }, result: null, errors: [], ...partial };
}

const succeeded = (url = PREPARED, changed = true) =>
  job({ status: 'succeeded', progress: { done: 1, total: 1 }, result: { target: 'instagram', url, changed, mediaType: 'video', originalSize: 396 * MB, outputSize: 210 * MB } });

/** Zernio stand-in: `create` and `get` answer from the queues given, recording every call. */
function fakeApi(opts: { create?: Array<MediaPreparationJob | Error>; get?: Array<MediaPreparationJob | Error> }) {
  const creates = [...(opts.create ?? [])];
  const gets = [...(opts.get ?? [])];
  const api = {
    create: vi.fn<PreparationApi['create']>(async () => {
      const next = creates.shift();
      if (!next) throw new Error('unexpected create');
      if (next instanceof Error) throw next;
      return next;
    }),
    get: vi.fn<PreparationApi['get']>(async () => {
      const next = gets.shift();
      if (!next) throw new Error('unexpected get');
      if (next instanceof Error) throw next;
      return next;
    }),
  };
  return api;
}

function memoryStore(): PreparationStore & { rows: Map<string, PreparationRecord> } {
  const rows = new Map<string, PreparationRecord>();
  return {
    rows,
    get: async (url, target) => rows.get(`${target}|${url}`) ?? null,
    save: async (record) => {
      rows.set(`${record.target}|${record.source_url}`, { ...record });
    },
  };
}

/** A clock that only moves when the code sleeps, so polling runs instantly. */
function fakeClock(start = 1_000_000) {
  let t = start;
  return { now: () => t, sleep: async (ms: number) => void (t += ms), advance: (ms: number) => void (t += ms) };
}

const rateLimited = (retryAfter: number) =>
  new ZernioV2Error('Too many media preparations', 429, 'rate_limited', {}, retryAfter, true);

const fb = { platform: 'facebook', accountId: 'fb_1' };
const ig = { platform: 'instagram', accountId: 'ig_1' };
const igStory = { platform: 'instagram', accountId: 'ig_1', platformSpecificData: { contentType: 'story' } };
const reel: MediaItem[] = [{ type: 'video', url: VIDEO }];
const sizes = (map: Record<string, number>) => async (url: string) => ({ size: map[url] ?? null, contentType: 'video/mp4' });

describe('prepareInstagramCopies', () => {
  it('sends a video under the limit unchanged, without calling Zernio', async () => {
    const api = fakeApi({});
    const clock = fakeClock();
    const out = await prepareInstagramCopies(
      { platforms: [ig, fb], mediaItems: reel, deadlineMs: clock.now() + 200_000 },
      { api, ...clock, mediaInfo: sizes({ [VIDEO]: 120 * MB }) }
    );
    expect(out.pending).toBeNull();
    expect(out.failed).toEqual([]);
    expect(out.platforms).toEqual([ig, fb]);
    expect(api.create).not.toHaveBeenCalled();
  });

  it('compresses a 396MB Reel for Instagram and publishes result.url there, original everywhere else', async () => {
    const api = fakeApi({ create: [job({ status: 'queued' })], get: [job({ status: 'running' }), succeeded()] });
    const clock = fakeClock();
    const out = await prepareInstagramCopies(
      { platforms: [ig, fb], mediaItems: reel, deadlineMs: clock.now() + 200_000 },
      { api, ...clock, mediaInfo: sizes({ [VIDEO]: 396 * MB }) }
    );
    expect(api.create).toHaveBeenCalledWith(VIDEO, 'instagram', preparationIdempotencyKey(VIDEO, 'instagram'));
    expect(out.pending).toBeNull();
    expect(out.platforms).toEqual([{ ...ig, customMedia: [{ type: 'video', url: PREPARED }] }, fb]);
    expect(out.prepared).toEqual([{ sourceUrl: VIDEO, target: 'instagram', url: PREPARED, changed: true }]);
  });

  it('prepares a Story over 90MB with target instagram_story (a 95MB Reel would go as is)', async () => {
    const api = fakeApi({ create: [succeeded()] });
    const clock = fakeClock();
    const mediaInfo = sizes({ [VIDEO]: 150 * MB });
    const story = await prepareInstagramCopies(
      { platforms: [igStory], mediaItems: reel, deadlineMs: clock.now() + 200_000 },
      { api, ...clock, mediaInfo }
    );
    expect(api.create).toHaveBeenCalledWith(VIDEO, 'instagram_story', preparationIdempotencyKey(VIDEO, 'instagram_story'));
    expect(story.platforms[0].customMedia).toEqual([{ type: 'video', url: PREPARED }]);

    const reelApi = fakeApi({});
    await prepareInstagramCopies(
      { platforms: [ig], mediaItems: reel, deadlineMs: clock.now() + 200_000 },
      { api: reelApi, ...clock, mediaInfo: sizes({ [VIDEO]: 95 * MB }) }
    );
    expect(reelApi.create).not.toHaveBeenCalled();
  });

  it('applies the rule per video in a carousel, keeping images and small videos', async () => {
    const big = 'https://xyz.supabase.co/storage/v1/object/public/media/uploads/big.mov';
    const small = 'https://xyz.supabase.co/storage/v1/object/public/media/uploads/small.mp4';
    const photo = 'https://media.zernio.com/photo.jpg';
    const items: MediaItem[] = [{ type: 'image', url: photo }, { type: 'video', url: big }, { type: 'video', url: small }];
    const api = fakeApi({ create: [succeeded(PREPARED)] });
    const clock = fakeClock();
    const out = await prepareInstagramCopies(
      { platforms: [ig, fb], mediaItems: items, deadlineMs: clock.now() + 200_000 },
      { api, ...clock, mediaInfo: sizes({ [big]: 310 * MB, [small]: 40 * MB }) }
    );
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(out.platforms[0].customMedia).toEqual([items[0], { type: 'video', url: PREPARED }, items[2]]);
    expect(out.platforms[1]).toEqual(fb);
  });

  it('keeps the original when Zernio says the file already complied (changed: false)', async () => {
    const api = fakeApi({ create: [succeeded(VIDEO, false)] });
    const clock = fakeClock();
    const out = await prepareInstagramCopies(
      { platforms: [ig], mediaItems: reel, deadlineMs: clock.now() + 200_000 },
      { api, ...clock, mediaInfo: sizes({ [VIDEO]: 290 * MB }) }
    );
    expect(out.platforms).toEqual([ig]);
  });

  it('fails only the Instagram account with the real reason when preparation fails', async () => {
    const api = fakeApi({
      create: [job({ status: 'queued' })],
      get: [job({ status: 'failed', errors: [{ code: 'invalid_field_value', message: 'Prepared video is 312 MB, over the 300 MB limit' }] })],
    });
    const clock = fakeClock();
    const out = await prepareInstagramCopies(
      { platforms: [ig, fb], mediaItems: reel, deadlineMs: clock.now() + 200_000 },
      { api, ...clock, mediaInfo: sizes({ [VIDEO]: 396 * MB }) }
    );
    expect(out.pending).toBeNull();
    expect(out.platforms).toEqual([fb]);
    expect(out.failed).toEqual([
      expect.objectContaining({ accountId: 'ig_1', platform: 'instagram', code: 'invalid_field_value' }),
    ]);
    expect(out.failed[0].error).toMatch(/still over Instagram's 300MB limit/);
  });

  it('refuses a source over 1GB without spending a preparation', async () => {
    const api = fakeApi({});
    const clock = fakeClock();
    const out = await prepareInstagramCopies(
      { platforms: [ig], mediaItems: reel, deadlineMs: clock.now() + 200_000 },
      { api, ...clock, mediaInfo: sizes({ [VIDEO]: 1100 * MB }) }
    );
    expect(api.create).not.toHaveBeenCalled();
    expect(out.platforms).toEqual([]);
    expect(out.failed[0]).toMatchObject({ code: 'payload_too_large' });
    expect(out.failed[0].error).toMatch(/video too large.*up to 1GB/i);
  });

  it('waits (sends nothing) while compression is still running, and says so', async () => {
    const api = fakeApi({ create: [job({ status: 'queued' })], get: Array(50).fill(job({ status: 'running' })) });
    const clock = fakeClock();
    const out = await prepareInstagramCopies(
      { platforms: [ig, fb], mediaItems: reel, deadlineMs: clock.now() + 30_000 },
      { api, ...clock, mediaInfo: sizes({ [VIDEO]: 396 * MB }) }
    );
    expect(out.pending).toMatchObject({ reason: 'processing' });
    expect(out.pending!.message).toMatch(/Compressing Instagram’s copy.*don’t close Content Manager/);
    expect(clock.now()).toBeLessThanOrEqual(1_000_000 + 30_000);
  });

  it('leaves non-Instagram posts alone even with a huge video', async () => {
    const mediaInfo = vi.fn();
    const out = await prepareInstagramCopies({ platforms: [fb], mediaItems: reel, deadlineMs: 0 }, { mediaInfo });
    expect(out.platforms).toEqual([fb]);
    expect(mediaInfo).not.toHaveBeenCalled();
  });
});

describe('prepareInstagramVideo', () => {
  const input = (clock: ReturnType<typeof fakeClock>, deadline = 200_000) => ({
    sourceUrl: VIDEO,
    target: 'instagram' as const,
    sizeBytes: 396 * MB,
    deadlineMs: clock.now() + deadline,
  });

  it('a retry resumes the same Zernio job; once done, the cached URL is reused with no new preparation', async () => {
    const store = memoryStore();
    const clock = fakeClock();
    const first = fakeApi({ create: [job({ id: 'job_7', status: 'queued' })], get: Array(20).fill(job({ id: 'job_7', status: 'running' })) });
    const pending = await prepareInstagramVideo(input(clock, 20_000), { api: first, store, ...clock });
    expect(pending.status).toBe('pending');
    expect(store.rows.get(`instagram|${VIDEO}`)).toMatchObject({ job_id: 'job_7', idempotency_key: preparationIdempotencyKey(VIDEO, 'instagram') });

    const second = fakeApi({ get: [succeeded()] });
    const ready = await prepareInstagramVideo(input(clock), { api: second, store, ...clock });
    expect(ready).toEqual({ status: 'ready', url: PREPARED, changed: true, fromCache: false });
    expect(second.create).not.toHaveBeenCalled();
    expect(second.get).toHaveBeenCalledWith('job_7');

    const third = fakeApi({});
    expect(await prepareInstagramVideo(input(clock), { api: third, store, ...clock })).toEqual({
      status: 'ready',
      url: PREPARED,
      changed: true,
      fromCache: true,
    });
    expect(third.create).not.toHaveBeenCalled();
    expect(third.get).not.toHaveBeenCalled();
  });

  it('sends the same idempotency key on every retry of the same file and target', async () => {
    const clock = fakeClock();
    const api = fakeApi({ create: [job({ status: 'queued' }), job({ status: 'queued' })], get: Array(20).fill(job({ status: 'running' })) });
    await prepareInstagramVideo(input(clock, 5_000), { api, ...clock });
    await prepareInstagramVideo(input(clock, 5_000), { api, ...clock });
    const keys = api.create.mock.calls.map((call) => call[2]);
    expect(keys[0]).toBe(keys[1]);
    expect(preparationIdempotencyKey(VIDEO, 'instagram')).not.toBe(preparationIdempotencyKey(VIDEO, 'instagram_story'));
    expect(preparationIdempotencyKey(VIDEO, 'instagram')).not.toBe(preparationIdempotencyKey(`${VIDEO}?v=2`, 'instagram'));
  });

  it('remembers a file that can never go, and does not retry it in a loop', async () => {
    const store = memoryStore();
    const clock = fakeClock();
    const api = fakeApi({ create: [job({ status: 'failed', errors: [{ code: 'invalid_field_value', message: 'still over the limit' }] })] });
    const failed = await prepareInstagramVideo(input(clock), { api, store, ...clock });
    expect(failed).toMatchObject({ status: 'failed', code: 'invalid_field_value' });

    const again = fakeApi({});
    expect(await prepareInstagramVideo(input(clock), { api: again, store, ...clock })).toMatchObject({ status: 'failed', code: 'invalid_field_value' });
    expect(again.create).not.toHaveBeenCalled();
  });

  it('tells the user to export in SDR when Zernio refuses an HDR video', async () => {
    const clock = fakeClock();
    const api = fakeApi({
      create: [job({ status: 'failed', errors: [{ code: 'invalid_field_value', message: 'HDR video over 300 MB cannot be re-encoded without losing HDR' }] })],
    });
    const out = await prepareInstagramVideo(input(clock), { api, ...clock });
    expect(out.status).toBe('failed');
    expect(out.status === 'failed' && out.message).toMatch(/export it in SDR/i);
  });

  it('surfaces payload_too_large from Zernio as the 1GB message', async () => {
    const clock = fakeClock();
    const api = fakeApi({ create: [new ZernioV2Error('File too large', 413, 'payload_too_large', {}, null, false)] });
    const out = await prepareInstagramVideo(input(clock), { api, ...clock });
    expect(out).toMatchObject({ status: 'failed', code: 'payload_too_large' });
    expect(out.status === 'failed' && out.message).toMatch(/up to 1GB/);
  });

  it('on 429 waits out Retry-After (queued, not failed), then retries with the same key', async () => {
    const store = memoryStore();
    const clock = fakeClock();
    const limited = fakeApi({ create: [rateLimited(600)] });
    const out = await prepareInstagramVideo(input(clock), { api: limited, store, ...clock });
    expect(out).toEqual({ status: 'pending', reason: 'rate_limited', retryAfterSeconds: 600 });

    // Asking again before Retry-After doesn't touch Zernio
    clock.advance(60_000);
    const early = fakeApi({});
    expect(await prepareInstagramVideo(input(clock), { api: early, store, ...clock })).toMatchObject({ status: 'pending', reason: 'rate_limited' });
    expect(early.create).not.toHaveBeenCalled();

    clock.advance(600_000);
    const later = fakeApi({ create: [succeeded()] });
    expect(await prepareInstagramVideo(input(clock), { api: later, store, ...clock })).toMatchObject({ status: 'ready', url: PREPARED });
    expect(later.create.mock.calls[0][2]).toBe(limited.create.mock.calls[0][2]);
  });

  it('waits a short Retry-After inside the request instead of handing back', async () => {
    const clock = fakeClock();
    const api = fakeApi({ create: [rateLimited(5), succeeded()] });
    expect(await prepareInstagramVideo(input(clock), { api, ...clock })).toMatchObject({ status: 'ready' });
    expect(api.create).toHaveBeenCalledTimes(2);
  });

  it('starts a fresh job (new key) after a Zernio-side failure, without caching it as final', async () => {
    const store = memoryStore();
    const clock = fakeClock();
    const api = fakeApi({
      create: [job({ status: 'failed', errors: [{ code: 'internal_error', message: 'encoder crashed' }] }), succeeded()],
    });
    expect(await prepareInstagramVideo(input(clock), { api, store, ...clock })).toMatchObject({ status: 'ready' });
    expect(api.create.mock.calls[1][2]).toBe(preparationIdempotencyKey(VIDEO, 'instagram', 1));
    expect(store.rows.get(`instagram|${VIDEO}`)).toMatchObject({ status: 'succeeded', attempt: 1 });
  });

  it("doesn't cache account problems (e.g. 402) against the file", async () => {
    const store = memoryStore();
    const clock = fakeClock();
    const api = fakeApi({ create: [new ZernioV2Error('Payment required', 402, 'payment_required', {}, null, false)] });
    expect(await prepareInstagramVideo(input(clock), { api, store, ...clock })).toMatchObject({ status: 'failed' });
    expect(store.rows.get(`instagram|${VIDEO}`)?.status).not.toBe('failed');
  });
});

describe('instagramTargetFor', () => {
  it('maps Instagram entries to a target and ignores other platforms', () => {
    expect(instagramTargetFor(ig)).toBe('instagram');
    expect(instagramTargetFor(igStory)).toBe('instagram_story');
    expect(instagramTargetFor({ platform: 'Instagram' })).toBe('instagram');
    expect(instagramTargetFor(fb)).toBeNull();
    expect(instagramTargetFor({ platform: 'tiktok' })).toBeNull();
  });
});

describe('getRemoteMediaInfo', () => {
  it('reads the size from HEAD', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 200, headers: { 'content-length': String(396 * MB), 'content-type': 'video/mp4' } }));
    expect(await getRemoteMediaInfo(VIDEO, fetchImpl as unknown as typeof fetch)).toEqual({ size: 396 * MB, contentType: 'video/mp4' });
  });

  it('falls back to a 1-byte range request when HEAD has no length', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 405 }))
      .mockResolvedValueOnce(new Response('x', { status: 206, headers: { 'content-range': `bytes 0-0/${396 * MB}`, 'content-type': 'video/mp4' } }));
    expect((await getRemoteMediaInfo(VIDEO, fetchImpl as unknown as typeof fetch)).size).toBe(396 * MB);
  });

  it('returns an unknown size rather than throwing', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('network down');
    });
    expect(await getRemoteMediaInfo(VIDEO, fetchImpl as unknown as typeof fetch)).toEqual({ size: null, contentType: null });
  });
});

describe('parseRetryAfter', () => {
  it('reads seconds and HTTP dates', () => {
    expect(parseRetryAfter('120')).toBe(120);
    expect(parseRetryAfter(new Date(Date.UTC(2026, 0, 1, 0, 2)).toUTCString(), Date.UTC(2026, 0, 1))).toBe(120);
    expect(parseRetryAfter(null)).toBeNull();
    expect(parseRetryAfter('soon')).toBeNull();
  });
});
