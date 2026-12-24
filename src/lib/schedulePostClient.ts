/**
 * Browser side of `POST /api/late/schedule-post`. Use this instead of calling the route with fetch.
 *
 * When a video's Instagram copy has to be compressed first and Zernio is still working on it (or
 * its preparation rate limit says wait), the route answers 202 `media_preparing` and sends nothing.
 * This waits as told and asks again with the same body, which gets Zernio's same job back (the
 * idempotency key comes from the file), so the post goes out once compression is done. Callers get
 * the final response, never the 202.
 */

export type MediaPreparingInfo = {
  reason: 'processing' | 'rate_limited';
  retryAfterSeconds: number;
  message: string;
};

/** Gives up after this long and returns an error response (the compressed copy is kept for next time). */
const MAX_WAIT_MS = 60 * 60 * 1000;
const MIN_DELAY_MS = 5_000;
const MAX_DELAY_MS = 120_000;

export async function postToSchedule(
  body: unknown,
  accessToken: string | null | undefined,
  opts: {
    onWaiting?: (info: MediaPreparingInfo) => void;
    fetchImpl?: typeof fetch;
    sleep?: (ms: number) => Promise<void>;
    now?: () => number;
  } = {}
): Promise<Response> {
  const doFetch = opts.fetchImpl ?? fetch;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = opts.now ?? Date.now;
  const startedAt = now();

  for (;;) {
    const response = await doFetch('/api/late/schedule-post', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
      },
      body: JSON.stringify(body),
    });
    if (response.status !== 202) return response;

    const info = (await response.clone().json().catch(() => null)) as (MediaPreparingInfo & { code?: string }) | null;
    if (info?.code !== 'media_preparing') return response;
    opts.onWaiting?.(info);

    const delay = Math.min(MAX_DELAY_MS, Math.max(MIN_DELAY_MS, (info.retryAfterSeconds || 10) * 1000));
    if (now() + delay - startedAt > MAX_WAIT_MS) {
      return new Response(
        JSON.stringify({
          error:
            'Not posted yet: the Instagram copy of this video is still being compressed. Schedule it again in a few minutes; the compressed copy will be reused.',
          code: 'media_preparing_timeout',
        }),
        { status: 504, headers: { 'Content-Type': 'application/json' } }
      );
    }
    await sleep(delay);
  }
}
