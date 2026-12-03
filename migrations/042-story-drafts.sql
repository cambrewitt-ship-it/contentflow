-- ============================================================
-- 042 — Stories as unscheduled drafts
--
-- Content Suite can add a Story to the calendar without a date; it lands in
-- calendar_unscheduled_posts and keeps post_format when it's dragged onto a
-- day. Same values as calendar_scheduled_posts.post_format (migration 041).
--
-- Run by hand in Supabase, after 041.
-- ============================================================

ALTER TABLE calendar_unscheduled_posts
  ADD COLUMN IF NOT EXISTS post_format TEXT NOT NULL DEFAULT 'post';

DO $$ BEGIN
  ALTER TABLE calendar_unscheduled_posts
    ADD CONSTRAINT calendar_unscheduled_posts_post_format_check CHECK (post_format IN ('post', 'story'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;
