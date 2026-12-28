import { describe, expect, it } from 'vitest';
import { syncOpenPost } from './openPostSync';

describe('syncOpenPost', () => {
  it('leaves the open post alone when a just-created post has no late_status (B-063)', () => {
    // What the calendar holds after POST /api/calendar/scheduled, and what the post window opens with
    const fresh = {};
    const open = { id: 'p1', late_status: null, late_post_id: null, platforms_scheduled: undefined };
    expect(syncOpenPost(open, fresh)).toBe(open);
  });

  it('settles after one update, so the effect that calls it cannot loop', () => {
    const fresh = { platforms_scheduled: ['instagram'] };
    const once = syncOpenPost({ id: 'p1', late_status: 'failed', platforms_scheduled: [] as string[] }, fresh);
    expect(once.late_status).toBeNull();
    expect(syncOpenPost(once, fresh)).toBe(once);
  });

  it('copies the new status after the post is scheduled', () => {
    const open = { id: 'p1', caption: 'Hi', late_status: null, late_post_id: null };
    const fresh = { late_status: 'scheduled', late_post_id: 'z1', platforms_scheduled: ['facebook'] };
    expect(syncOpenPost(open, fresh)).toEqual({ id: 'p1', caption: 'Hi', ...fresh });
  });
});
