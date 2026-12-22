import { NextRequest, NextResponse } from 'next/server';
import logger from '@/lib/logger';

// In-memory rate limiting, run by the middleware on every /api/ request. Counts live in
// each server instance's memory, so they are per instance, not global.
interface RateLimitEntry {
  count: number;
  resetTime: number;
  /** The tier's window when the entry was made; a changed window starts a fresh count. */
  windowMs: number;
}

const rateLimitStore = new Map<string, RateLimitEntry>();

const FIFTEEN_MINUTES = 15 * 60 * 1000;
const ONE_HOUR = 60 * 60 * 1000;

// Limits per identifier (user id from the Bearer token, else portal token, else IP).
// Sized for real use, not just bursts: the portal polls /api/portal/changes every 10s
// (90 requests per 15 min while it's open), and pages with many videos request each one.
export const rateLimits = {
  ai: { requests: 100, windowMs: ONE_HOUR }, // AI generation (credits are the real cost control)
  authenticated: { requests: 1000, windowMs: FIFTEEN_MINUTES }, // signed-in dashboard app
  public: { requests: 10, windowMs: FIFTEEN_MINUTES }, // open forms anyone can spam (contact)
  portal: { requests: 600, windowMs: FIFTEEN_MINUTES }, // client portal, approval links, shared previews
  media: { requests: 2000, windowMs: FIFTEEN_MINUTES }, // video/file streaming, one request per player
  portalAuth: { requests: 120, windowMs: ONE_HOUR }, // portal token checks, shared reports
  auth: { requests: 20, windowMs: FIFTEEN_MINUTES }, // login/signup/password reset (brute force)
  webhook: { requests: 1000, windowMs: ONE_HOUR }, // Stripe/Zernio webhooks, crons
};

export type RateLimitTier = keyof typeof rateLimits;

// Route prefixes, matched whole path segment at a time ('/api/media' doesn't match
// '/api/media-gallery'), first match wins, so specific routes go before their parents.
// Any /api route not listed is 'authenticated': list a route here only if it needs a
// different tier (see docs/BUGS.md B-001 and B-034 for what happens otherwise).
const routePatterns: Array<[string, RateLimitTier]> = [
  ['/api/stripe/webhook', 'webhook'],
  ['/api/late/webhook', 'webhook'], // Zernio webhooks
  ['/api/cron', 'webhook'], // Scheduled jobs from GitHub Actions
  ['/api/ai', 'ai'],
  ['/api/ai-assist', 'ai'],
  ['/api/analyze-website-temp', 'ai'],
  ['/api/auth', 'auth'],
  ['/api/portal/validate', 'portalAuth'],
  ['/api/portal', 'portal'],
  ['/api/approval-sessions', 'portal'], // approval links (signed-out clients)
  ['/api/preview-share', 'portal'], // shared social previews (signed-out visitors)
  ['/api/reports', 'portalAuth'], // shared monthly reports (no login, read-only)
  ['/api/media', 'media'], // /api/media/playable: every video player in the portal, approval links and calendar
  ['/api/contact', 'public'],
];

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function getRateLimitTier(pathname: string): RateLimitTier {
  for (const [pattern, tier] of routePatterns) {
    if (matchesPrefix(pathname, pattern)) return tier;
  }
  return 'authenticated';
}


// Decode the `sub` (user id) claim out of a JWT payload without verifying its
// signature — fine here since this is only used to bucket rate-limit counters
// per-user; real auth verification still happens in the route handler.
function decodeJwtUserId(token: string): string | null {
  try {
    const payload = token.split('.')[1];
    if (!payload) return null;
    let base64 = payload.replace(/-/g, '+').replace(/_/g, '/');
    while (base64.length % 4 !== 0) base64 += '=';
    const data = JSON.parse(atob(base64));
    return typeof data?.sub === 'string' ? data.sub : null;
  } catch {
    return null;
  }
}

export function getClientIdentifier(request: NextRequest): string {
  // Try to get user ID from authorization header. Almost all API routes in
  // this app authenticate via a Bearer token (not cookies), so decoding the
  // token locally lets us bucket every tier per-user without a network call.
  const authHeader = request.headers.get('authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.substring(7);
    const userId = decodeJwtUserId(token);
    return userId ? `user_${userId}` : 'auth_user';
  }

  // For portal requests, try to get token from query params
  const url = new URL(request.url);
  const token = url.searchParams.get('token');
  if (token) {
    return `portal_${token}`;
  }

  // Fall back to IP address
  const forwarded = request.headers.get('x-forwarded-for');
  const ip = forwarded ? forwarded.split(',')[0] : 'unknown';
  return `ip_${ip}`;
}

// Function to clear rate limit cache for specific identifier or tier
export function clearRateLimit(identifier?: string, tier?: RateLimitTier) {
  if (!identifier && !tier) {
    // Clear all
    rateLimitStore.clear();
    logger.info('🧹 Cleared all rate limit cache');
    return;
  }
  
  if (identifier && tier) {
    // Clear specific entry
    const key = `${tier}:${identifier}`;
    rateLimitStore.delete(key);
    logger.info(`🧹 Cleared rate limit cache for ${key}`);
  } else if (tier) {
    // Clear all entries for a tier
    for (const [key] of rateLimitStore.entries()) {
      if (key.startsWith(`${tier}:`)) {
        rateLimitStore.delete(key);
      }
    }
    logger.info(`🧹 Cleared rate limit cache for tier ${tier}`);
  } else if (identifier) {
    // Clear all entries for an identifier across all tiers
    for (const [key] of rateLimitStore.entries()) {
      if (key.endsWith(`:${identifier}`)) {
        rateLimitStore.delete(key);
      }
    }
    logger.info(`🧹 Cleared rate limit cache for identifier ${identifier}`);
  }
}

export function checkSimpleRateLimit(
  tier: RateLimitTier,
  identifier: string,
  now: number = Date.now()
): { success: boolean; limit: number; remaining: number; reset: Date } {
  const config = rateLimits[tier];
  const key = `${tier}:${identifier}`;

  // Drop expired entries so the map doesn't grow forever
  for (const [k, v] of rateLimitStore.entries()) {
    if (v.resetTime <= now) rateLimitStore.delete(k);
  }

  const entry = rateLimitStore.get(key);
  // No count yet, or the tier's window changed since it started (a deploy with new limits): start fresh
  if (!entry || entry.windowMs !== config.windowMs) {
    rateLimitStore.set(key, { count: 1, resetTime: now + config.windowMs, windowMs: config.windowMs });
    return {
      success: true,
      limit: config.requests,
      remaining: config.requests - 1,
      reset: new Date(now + config.windowMs),
    };
  }

  if (entry.count >= config.requests) {
    return { success: false, limit: config.requests, remaining: 0, reset: new Date(entry.resetTime) };
  }

  entry.count++;
  return {
    success: true,
    limit: config.requests,
    remaining: config.requests - entry.count,
    reset: new Date(entry.resetTime),
  };
}

export function createRateLimitResponse(limit: number, remaining: number, reset: Date): NextResponse {
  const retryAfter = Math.ceil((reset.getTime() - Date.now()) / 1000);
  
  return NextResponse.json(
    {
      error: 'Too Many Requests',
      message: 'Rate limit exceeded. Please try again later.',
      retryAfter: retryAfter,
      limit: limit,
      remaining: remaining,
    },
    {
      status: 429,
      headers: {
        'Retry-After': retryAfter.toString(),
        'X-RateLimit-Limit': limit.toString(),
        'X-RateLimit-Remaining': remaining.toString(),
        'X-RateLimit-Reset': reset.toISOString(),
      },
    }
  );
}

// Simple rate limiting middleware
export async function simpleRateLimitMiddleware(request: NextRequest): Promise<NextResponse | null> {
  const pathname = request.nextUrl.pathname;

  // Only apply to API routes
  if (!pathname.startsWith('/api/')) {

    return null;
  }

  try {
    const tier = getRateLimitTier(pathname);
    // Resolves to a per-user identifier from the Bearer token's JWT `sub`
    // claim when present, so every tier gets its own bucket per user.
    const identifier = getClientIdentifier(request);

    const result = checkSimpleRateLimit(tier, identifier);

    if (!result.success) {
      logger.warn(`🚫 Rate limit exceeded for ${tier} tier:`, {
        identifier,
        pathname,
        limit: result.limit,
        remaining: result.remaining,
      });
      
      return createRateLimitResponse(
        result.limit,
        result.remaining,
        result.reset
      );
    }
    
    // Create response with rate limit headers
    const response = NextResponse.next();
    response.headers.set('X-RateLimit-Limit', result.limit.toString());
    response.headers.set('X-RateLimit-Remaining', result.remaining.toString());
    response.headers.set('X-RateLimit-Reset', result.reset.toISOString());
    
    return response;
    
  } catch (error) {
    logger.error('Simple rate limiting middleware error:', error);
    return null;
  }
}
