import { describe, expect, it } from 'vitest';
import { instagramVideoSizeNotice, needsInstagramPreparation } from './instagramVideoLimits';

const MB = 1024 * 1024;

describe('needsInstagramPreparation', () => {
  it('prepares with a margin under the hard limits', () => {
    expect(needsInstagramPreparation(279 * MB, 'instagram')).toBe(false);
    expect(needsInstagramPreparation(285 * MB, 'instagram')).toBe(true);
    expect(needsInstagramPreparation(396 * MB, 'instagram')).toBe(true);
    expect(needsInstagramPreparation(89 * MB, 'instagram_story')).toBe(false);
    expect(needsInstagramPreparation(95 * MB, 'instagram_story')).toBe(true);
    expect(needsInstagramPreparation(null, 'instagram')).toBe(false);
  });
});

describe('instagramVideoSizeNotice', () => {
  it('says nothing for photos or small videos', () => {
    expect(instagramVideoSizeNotice([{ size: 500 * MB, mediaType: 'image' }, { size: 50 * MB, type: 'video/mp4' }])).toBeNull();
  });

  it('warns that the Instagram copy will be compressed, without blocking', () => {
    expect(instagramVideoSizeNotice([{ size: 396 * MB, type: 'video/mp4' }])).toMatch(
      /396MB.*over Instagram's 300MB limit.*compress the Instagram copy.*Other platforms get the original/
    );
  });

  it('says "too close to" between the compression threshold and the hard limit', () => {
    expect(instagramVideoSizeNotice([{ size: 290 * MB, type: 'video/mp4' }])).toMatch(/too close to Instagram's 300MB limit/);
  });

  it('warns that over 1GB cannot go to Instagram at all', () => {
    expect(instagramVideoSizeNotice([{ size: 1200 * MB, mediaType: 'video' }])).toMatch(/up to 1GB/);
  });
});
