/**
 * Paths the middleware lets through without a login session (`src/middleware.ts`).
 * Everything else redirects to /auth/login when there is no session.
 *
 * Keep social OAuth callbacks and `/oauth/complete` here (see CLAUDE.md, "Social account
 * connections"), and give every new public route its own check (token, secret or
 * signature). `src/lib/publicRoutes.test.ts` pins the important entries.
 */

// Exact page paths anyone can open
export const PUBLIC_PAGES = [
  '/',
  '/auth/login',
  '/auth/signup',
  '/auth/callback',
  '/auth/confirm', // Email links (password reset etc.) — the user isn't signed in yet
  '/auth/forgot-password',
  '/auth/reset-password',
  '/pricing',
  '/features',
  '/contact',
  '/terms',
  '/blog',
  '/social-preview',
  '/oauth/complete', // Social OAuth result page (forwards signed-in users on)
];

// API routes reachable without a login session; each checks its own token/secret/signature
export const PUBLIC_API_PREFIXES = [
  '/api/reports/', // Shared monthly client reports (share token, checked in the route)
  '/api/portal/', // Client portal (uses token auth)
  '/api/auth/',   // Auth endpoints
  '/api/stripe/webhook', // Stripe webhooks
  '/api/stripe/callback', // Stripe checkout callback (handles auth internally)
  '/api/late/oauth-callback', // Social OAuth return from LATE (handles auth internally)
  '/api/late/facebook-callback', // Facebook OAuth return from LATE
  '/api/late/webhook', // Zernio (LATE) webhooks (HMAC signature, checked in the route)
  '/api/cron/', // Scheduled jobs from GitHub Actions (CRON_SECRET, checked in each route)
  '/api/ingest/', // Agent ingest (bearer token, checked in the route)
  '/api/media/playable', // Browser-playable copies of uploaded videos (portal/approval viewers; own bucket only)
  '/api/approval-watchers/unsubscribe', // "Stop these emails" link in approval update emails (token checked in the route)
];

// Page path prefixes anyone can open (token pages, shared reports, marketing)
export const PUBLIC_PAGE_PREFIXES = [
  '/report/', // Shared monthly client reports
  '/portal/',     // Client portal pages
  '/approval/',   // Approval pages with tokens
  '/blog/',       // Blog article pages
  '/social-preview/', // Platform-specific preview landing pages
];

export function isPublicPath(pathname: string): boolean {
  return (
    PUBLIC_PAGES.includes(pathname) ||
    PUBLIC_API_PREFIXES.some((prefix) => pathname.startsWith(prefix)) ||
    PUBLIC_PAGE_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  );
}
