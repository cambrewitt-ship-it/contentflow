import { describe, expect, it } from 'vitest';
import { buildOAuthReturnUrl, oauthCompleteUrl, safeReturnPath } from './returnPath';

const APP = 'https://app.example.com';

describe('safeReturnPath', () => {
  it('allows same-site paths', () => {
    expect(safeReturnPath('/dashboard/client/123?tab=posts')).toBe('/dashboard/client/123?tab=posts');
  });
  it('refuses anything that could send the user to another site', () => {
    for (const bad of ['https://evil.com', '//evil.com', '/\\evil.com', 'dashboard', '', null, undefined]) {
      expect(safeReturnPath(bad)).toBeNull();
    }
  });
});

describe('oauthCompleteUrl (every social OAuth callback ends here, never on the login page)', () => {
  it('wraps a dashboard destination in the public /oauth/complete page', () => {
    expect(oauthCompleteUrl(APP, `${APP}/dashboard/client/1?connected=instagram`)).toBe(
      `${APP}/oauth/complete?next=${encodeURIComponent('/dashboard/client/1?connected=instagram')}`
    );
  });
  it('falls back to /dashboard for another site or a broken URL', () => {
    expect(oauthCompleteUrl(APP, 'https://evil.com/steal')).toBe(`${APP}/oauth/complete?next=%2Fdashboard`);
    expect(oauthCompleteUrl(APP, 'http://[broken')).toBe(`${APP}/oauth/complete?next=%2Fdashboard`);
  });
});

describe('buildOAuthReturnUrl', () => {
  it('replaces a stale OAuth result with the new one', () => {
    const url = buildOAuthReturnUrl(APP, '/dashboard/client/1?error=old&tab=social', { connected: 'facebook' });
    expect(url).toBe(`${APP}/dashboard/client/1?tab=social&connected=facebook`);
  });
  it('refuses an unsafe return path', () => {
    expect(buildOAuthReturnUrl(APP, '//evil.com/x', { connected: 'facebook' })).toBeNull();
  });
});
