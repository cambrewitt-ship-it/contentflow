/**
 * Which paths the middleware (`src/middleware.ts`) sends to /auth/login when there is no
 * login session.
 *
 * - API routes (`/api/...`) are never login-checked by the middleware: each route checks
 *   access itself (Bearer token, share token, cron secret or webhook signature). That is
 *   what lets signed-out clients use approval links, the portal and shared previews, and
 *   lets Zernio's OAuth callbacks and webhooks in.
 * - Pages need a session unless they are listed below. Keep `/oauth/complete` here (see
 *   CLAUDE.md, "Social account connections"). Token pages (portal, approval, report) check
 *   their token through their API routes.
 *
 * `src/lib/publicRoutes.test.ts` pins the important cases.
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

// Page path prefixes anyone can open (token pages, shared reports, marketing)
export const PUBLIC_PAGE_PREFIXES = [
  '/report/', // Shared monthly client reports
  '/portal/',     // Client portal pages
  '/approval/',   // Approval pages with tokens
  '/blog/',       // Blog article pages
  '/social-preview/', // Platform-specific preview landing pages
];

export function isPublicPath(pathname: string): boolean {
  return PUBLIC_PAGES.includes(pathname) || PUBLIC_PAGE_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

/** True when the middleware must redirect a visitor without a login session to /auth/login. */
export function requiresLoginSession(pathname: string): boolean {
  if (pathname.startsWith('/api/')) return false;
  return !isPublicPath(pathname);
}
