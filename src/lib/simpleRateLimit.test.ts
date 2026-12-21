import { beforeEach, describe, expect, it } from 'vitest';
import { checkSimpleRateLimit, clearRateLimit, getRateLimitTier, rateLimits } from './simpleRateLimit';

beforeEach(() => clearRateLimit());

describe('getRateLimitTier', () => {
  it('gives signed-out client pages a generous tier', () => {
    expect(getRateLimitTier('/api/portal/changes')).toBe('portal');
    expect(getRateLimitTier('/api/approval-sessions/posts-by-token')).toBe('portal');
    expect(getRateLimitTier('/api/approval-sessions/submit-approval')).toBe('portal');
    expect(getRateLimitTier('/api/preview-share')).toBe('portal');
    expect(getRateLimitTier('/api/media/playable')).toBe('media');
  });

  it('matches whole path segments, so similar names don’t share a tier', () => {
    expect(getRateLimitTier('/api/media-gallery')).toBe('authenticated');
    expect(getRateLimitTier('/api/ai')).toBe('ai');
    expect(getRateLimitTier('/api/ai-assist/hook-writer')).toBe('ai');
    expect(getRateLimitTier('/api/portal/validate')).toBe('portalAuth');
    expect(getRateLimitTier('/api/stripe/webhook')).toBe('webhook');
    expect(getRateLimitTier('/api/late/webhook')).toBe('webhook');
  });

  it('puts any route not listed (e.g. a new folder) in the signed-in tier, not the strict public one', () => {
    for (const path of ['/api/upload-presigned-url', '/api/client-uploads', '/api/board-background', '/api/brand-new-feature']) {
      expect(getRateLimitTier(path), path).toBe('authenticated');
    }
    expect(getRateLimitTier('/api/contact')).toBe('public');
  });
});

describe('checkSimpleRateLimit', () => {
  const start = Date.parse('2026-12-22T00:00:00Z');

  it('lets a portal stay open and polling for an hour while the client works', () => {
    // poll every 10s for an hour, plus 200 actions (approve, comment, upload) spread over the hour
    let blocked = 0;
    for (let s = 0; s < 3600; s += 10) {
      if (!checkSimpleRateLimit('portal', 'portal_abc', start + s * 1000).success) blocked++;
    }
    for (let i = 0; i < 200; i++) {
      if (!checkSimpleRateLimit('portal', 'portal_abc', start + i * 18_000).success) blocked++;
    }
    expect(blocked).toBe(0);
  });

  it('actually enforces the limit, then resets after the window', () => {
    const { requests, windowMs } = rateLimits.public;
    for (let i = 0; i < requests; i++) {
      expect(checkSimpleRateLimit('public', 'ip_1', start + i).success).toBe(true);
    }
    const blocked = checkSimpleRateLimit('public', 'ip_1', start + requests);
    expect(blocked.success).toBe(false);
    expect(blocked.remaining).toBe(0);
    expect(checkSimpleRateLimit('public', 'ip_1', start + windowMs + 1).success).toBe(true);
  });

  it('counts each person separately', () => {
    for (let i = 0; i < rateLimits.public.requests; i++) checkSimpleRateLimit('public', 'ip_1', start);
    expect(checkSimpleRateLimit('public', 'ip_1', start).success).toBe(false);
    expect(checkSimpleRateLimit('public', 'ip_2', start).success).toBe(true);
  });
});
