import { describe, expect, it, vi } from 'vitest';
import { postToSchedule } from './schedulePostClient';

const preparing = (retryAfterSeconds: number) =>
  new Response(JSON.stringify({ code: 'media_preparing', reason: 'processing', retryAfterSeconds, message: 'Compressing…' }), {
    status: 202,
    headers: { 'Content-Type': 'application/json' },
  });

describe('postToSchedule', () => {
  it('asks again with the same body while the Instagram copy is being compressed, then returns the result', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(preparing(10))
      .mockResolvedValueOnce(preparing(10))
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 200 }));
    const sleep = vi.fn(async () => {});
    const onWaiting = vi.fn();
    const body = { postId: 'p1', caption: 'Hi' };

    const res = await postToSchedule(body, 'token', { fetchImpl, sleep, onWaiting });

    expect(res.status).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
    expect(new Set(fetchImpl.mock.calls.map((c) => c[1].body))).toEqual(new Set([JSON.stringify(body)]));
    expect(sleep).toHaveBeenCalledWith(10_000);
    expect(onWaiting).toHaveBeenCalledWith(expect.objectContaining({ message: 'Compressing…' }));
  });

  it('gives up with a clear error after an hour', async () => {
    let t = 0;
    const fetchImpl = vi.fn(async () => preparing(120));
    const res = await postToSchedule({}, 'token', {
      fetchImpl,
      sleep: async (ms) => void (t += ms),
      now: () => t,
    });
    expect(res.status).toBe(504);
    expect((await res.json()).error).toMatch(/still being compressed/);
  });

  it('passes any other response straight through', async () => {
    const fetchImpl = vi.fn(async () => new Response('{"error":"nope"}', { status: 400 }));
    expect((await postToSchedule({}, 'token', { fetchImpl })).status).toBe(400);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
