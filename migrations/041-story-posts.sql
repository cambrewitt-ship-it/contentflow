-- ============================================================
-- 041 — Stories in the calendar
--
-- A calendar post can be marked as a Story instead of a feed post. Scheduling
-- then sends it to Zernio with platformSpecificData.contentType = 'story'
-- (Instagram and Facebook Pages only). Stories show no caption, take one photo
-- or video (9:16 is best) and have no first comment.
--
-- Run by hand in Supabase. Until it's run, every post behaves as a feed post.
-- ============================================================

ALTER TABLE calendar_scheduled_posts
  ADD COLUMN IF NOT EXISTS post_format TEXT NOT NULL DEFAULT 'post';

DO $$ BEGIN
  ALTER TABLE calendar_scheduled_posts
    ADD CONSTRAINT calendar_scheduled_posts_post_format_check CHECK (post_format IN ('post', 'story'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
