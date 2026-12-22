import { describe, expect, it } from 'vitest';
import { requiresLoginSession } from './publicRoutes';

describe('requiresLoginSession', () => {
  it('never login-checks API routes: each checks access itself', () => {
    // Signed-out clients (approval links, portal, shared previews), Zernio's OAuth return and
    // webhooks, Stripe and GitHub Actions all call these without a login session.
    for (const path of [
      '/api/late/oauth-callback',
      '/api/late/facebook-callback',
      '/api/late/webhook',
      '/api/stripe/webhook',
      '/api/cron/fill-gaps',
      '/api/approval-sessions/posts-by-token',
      '/api/approval-sessions/submit-approval',
      '/api/portal/changes',
      '/api/preview-share',
      '/api/reports/abc123',
      '/api/clients/1', // still protected: the route itself returns 401 without a Bearer token
    ]) {
      expect(requiresLoginSession(path), path).toBe(false);
    }
  });

  it('keeps the OAuth result page and token pages open (connecting an account must never end on the login page)', () => {
    for (const path of ['/oauth/complete', '/report/abc123', '/portal/token123', '/approval/token123', '/social-preview/instagram', '/']) {
      expect(requiresLoginSession(path), path).toBe(false);
    }
  });

  it('requires a login for the agency app pages', () => {
    for (const path of ['/dashboard', '/dashboard/client/1/calendar', '/settings/profile', '/connect-platforms', '/auth/login-but-not-really']) {
      expect(requiresLoginSession(path), path).toBe(true);
    }
  });
});
