import { afterEach, describe, expect, it, vi } from 'vitest';
import { rejectUnauthorizedCron } from './cronAuth';

const request = (auth?: string) =>
  new Request('https://app.example.com/api/cron/fill-gaps', auth ? { headers: { authorization: auth } } : {});

afterEach(() => vi.unstubAllEnvs());

describe('rejectUnauthorizedCron (cron routes are public, so this is their only guard)', () => {
  it('refuses to run in production when CRON_SECRET is not set', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('CRON_SECRET', '');
    expect(rejectUnauthorizedCron(request('Bearer anything'), 'test')?.status).toBe(503);
  });
  it('rejects a wrong or missing secret in production', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('CRON_SECRET', 's3cret');
    expect(rejectUnauthorizedCron(request('Bearer wrong'), 'test')?.status).toBe(401);
    expect(rejectUnauthorizedCron(request(), 'test')?.status).toBe(401);
  });
  it('lets the right secret through', () => {
    vi.stubEnv('NODE_ENV', 'production');
    vi.stubEnv('CRON_SECRET', 's3cret');
    expect(rejectUnauthorizedCron(request('Bearer s3cret'), 'test')).toBeNull();
  });
});
