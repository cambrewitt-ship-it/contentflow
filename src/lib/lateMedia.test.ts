import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_REHOST_BYTES, shouldPassByUrl, toLateMediaItem } from './lateMedia';

const MB = 1024 * 1024;
const STORAGE = 'https://xyz.supabase.co/storage/v1/object/public/media/uploads';

describe('shouldPassByUrl', () => {
  it('passes videos by URL, by extension or by Content-Type', () => {
    expect(shouldPassByUrl(`${STORAGE}/reel.MOV`, { size: null, contentType: null })).toBe(true);
    expect(shouldPassByUrl(`${STORAGE}/reel`, { size: 5 * MB, contentType: 'video/mp4' })).toBe(true);
  });

  it('never re-hosts anything too big to be one of our photos, whatever its type says', () => {
    expect(shouldPassByUrl(`${STORAGE}/upload`, { size: 396 * MB, contentType: 'application/octet-stream' })).toBe(true);
  });

  it('re-hosts small photos as before', () => {
    expect(shouldPassByUrl(`${STORAGE}/photo.jpg`, { size: 2 * MB, contentType: 'image/jpeg' })).toBe(false);
    expect(shouldPassByUrl(`${STORAGE}/photo.jpg`, { size: MAX_REHOST_BYTES, contentType: 'image/jpeg' })).toBe(false);
  });
});

describe('toLateMediaItem', () => {
  const original = process.env.NEXT_PUBLIC_SUPABASE_URL;
  beforeEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://xyz.supabase.co';
  });
  afterEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = original;
  });

  it('hands a 396MB file with no video extension to Zernio by URL, without downloading it', async () => {
    const url = `${STORAGE}/feijoa-reel`;
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method !== 'HEAD') throw new Error('should not download');
      return new Response(null, { status: 200, headers: { 'content-length': String(396 * MB), 'content-type': 'application/octet-stream' } });
    });
    expect(await toLateMediaItem(url, fetchImpl as unknown as typeof fetch)).toEqual({ type: 'video', url });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('passes a video URL straight through without any request', async () => {
    const url = `${STORAGE}/feijoa-reel.mp4`;
    const fetchImpl = vi.fn();
    expect(await toLateMediaItem(url, fetchImpl as unknown as typeof fetch)).toEqual({ type: 'video', url });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
