// A calendar post is published either as a feed post or as a Story
// (calendar_scheduled_posts.post_format, migrations/041-story-posts.sql).
//
// Zernio publishes Stories on Instagram and Facebook Pages with
// platformSpecificData.contentType = 'story'. A Story shows no caption, takes
// one photo or video (1080×1920 / 9:16 is best) and has no first comment.

export const POST_FORMATS = ['post', 'story'] as const;
export type PostFormat = (typeof POST_FORMATS)[number];

/** Platforms (Zernio / target-platform ids) that can publish a Story. */
export const STORY_PLATFORMS = ['instagram', 'facebook'] as const;

export function normalizePostFormat(value: unknown): PostFormat {
  return value === 'story' ? 'story' : 'post';
}

/** True for a calendar post (any row/object with post_format) that's a Story. */
export function isStory(post: unknown): boolean {
  return normalizePostFormat((post as { post_format?: unknown } | null | undefined)?.post_format) === 'story';
}

export function platformSupportsStories(platform: string | null | undefined): boolean {
  return (STORY_PLATFORMS as readonly string[]).includes(String(platform ?? '').toLowerCase());
}

/** Supabase/Postgres "column does not exist" — migration 041 not run yet. */
export function isMissingPostFormatColumn(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  // 42703: unknown column in a select; PGRST204: unknown column in an insert/update
  return error.code === '42703' || (error.code === 'PGRST204' && /post_format/.test(error.message ?? ''));
}

export const POST_FORMAT_SETUP_ERROR = 'Stories need migrations/041-story-posts.sql to be run in Supabase';
