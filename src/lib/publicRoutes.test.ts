import { describe, expect, it } from 'vitest';
import { isPublicPath } from './publicRoutes';

describe('isPublicPath', () => {
  it('keeps the social OAuth return path public (connecting an account must never end on the login page)', () => {
    for (const path of ['/api/late/oauth-callback', '/api/late/facebook-callback', '/oauth/complete']) {
      expect(isPublicPath(path), path).toBe(true);
    }
  });

  it('keeps token-, secret- and signature-checked routes public', () => {
    for (const path of [
      '/api/cron/fill-gaps',
      '/api/late/webhook',
      '/api/stripe/webhook',
      '/api/reports/abc123',
      '/report/abc123',
      '/portal/token123',
      '/approval/token123',
      '/api/portal/approvals',
      '/api/approval-watchers/unsubscribe',
    ]) {
      expect(isPublicPath(path), path).toBe(true);
    }
  });

  it('requires a login for the agency app and its API', () => {
    for (const path of [
      '/dashboard',
      '/dashboard/client/1/calendar',
      '/api/late/schedule-post',
      '/api/late/connect-platform',
      '/api/clients/1',
      '/api/ai',
      '/auth/login-but-not-really',
    ]) {
      expect(isPublicPath(path), path).toBe(false);
    }
  });
});
