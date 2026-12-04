-- ============================================================
-- Migration 041: Keep every approval comment on the post's comment thread
-- Run by hand in Supabase. Safe to run multiple times.
--
-- Some approval paths (portal "Improve" when not signed in, portal mobile review,
-- portal bulk approve) only saved written feedback in calendar posts' client_feedback
-- and post_approvals.client_comments. Those are single values that the next status
-- change overwrites or clears, so the comment vanished from the calendar and portal
-- threads (post_comments). The app now saves all of it to post_comments; this
-- migration recovers what was saved only in the old places.
--
-- 1. post_comments.post_type also allows 'portal_upload' (comments on portal uploads,
--    including those left through approval links, were being rejected).
-- 2. Backfill post_comments from post_approval_history, post_approvals and the
--    posts' current client_feedback, skipping any text the post's thread already has.
-- ============================================================

-- 1. Allow comments on portal uploads
ALTER TABLE post_comments DROP CONSTRAINT IF EXISTS post_comments_post_type_check;
ALTER TABLE post_comments ADD CONSTRAINT post_comments_post_type_check
  CHECK (post_type IN ('scheduled', 'calendar_scheduled', 'portal_upload'));

CREATE INDEX IF NOT EXISTS idx_post_comments_post ON post_comments (post_id, post_type, created_at);


-- 2. Recover feedback that never reached the thread
-- Ids are compared as text: some older tables (e.g. scheduled_posts.client_id) store
-- them as text rather than uuid.
WITH feedback AS (
  -- Every feedback text ever written by the client side, with when it was written
  SELECT
    h.post_id::text AS post_id,
    CASE
      WHEN h.metadata->>'post_type' = 'scheduled' THEN 'scheduled'
      ELSE 'calendar_scheduled'
    END AS post_type,
    btrim(h.new_client_feedback) AS content,
    h.changed_at::timestamptz AS created_at
  FROM post_approval_history h
  WHERE h.changed_by IN ('portal_client', 'approval_link')
    AND h.new_client_feedback IS NOT NULL
    AND btrim(h.new_client_feedback) <> ''

  UNION ALL

  -- Latest comment per approval link
  SELECT
    pa.post_id::text AS post_id,
    CASE pa.post_type
      WHEN 'planner_scheduled' THEN 'calendar_scheduled'
      ELSE pa.post_type
    END AS post_type,
    btrim(pa.client_comments) AS content,
    COALESCE(pa.updated_at, pa.created_at)::timestamptz AS created_at
  FROM post_approvals pa
  WHERE pa.client_comments IS NOT NULL
    AND btrim(pa.client_comments) <> ''

  UNION ALL

  -- Feedback currently on calendar posts
  SELECT
    csp.id::text AS post_id,
    'calendar_scheduled' AS post_type,
    btrim(csp.client_feedback) AS content,
    COALESCE(csp.updated_at, csp.created_at)::timestamptz AS created_at
  FROM calendar_scheduled_posts csp
  WHERE csp.client_feedback IS NOT NULL
    AND btrim(csp.client_feedback) <> ''
),
firsts AS (
  -- One row per distinct text per post, dated when it was first written
  SELECT post_id, post_type, content, MIN(created_at) AS created_at
  FROM feedback
  GROUP BY post_id, post_type, content
),
owned AS (
  -- Only rows whose post still exists, with the client's name as the author
  SELECT f.*, c.name AS client_name
  FROM firsts f
  JOIN calendar_scheduled_posts csp ON f.post_type = 'calendar_scheduled' AND csp.id::text = f.post_id
  JOIN clients c ON c.id::text = csp.client_id::text
  UNION ALL
  SELECT f.*, c.name AS client_name
  FROM firsts f
  JOIN scheduled_posts sp ON f.post_type = 'scheduled' AND sp.id::text = f.post_id
  JOIN clients c ON c.id::text = sp.client_id::text
  UNION ALL
  SELECT f.*, c.name AS client_name
  FROM firsts f
  JOIN client_uploads cu ON f.post_type = 'portal_upload' AND cu.id::text = f.post_id
  JOIN clients c ON c.id::text = cu.client_id::text
)
INSERT INTO post_comments (post_id, post_type, author_name, author_type, content, created_at)
SELECT o.post_id::uuid, o.post_type, COALESCE(o.client_name, 'Client'), 'portal_party', o.content, o.created_at
FROM owned o
WHERE NOT EXISTS (
  SELECT 1 FROM post_comments pc
  WHERE pc.post_id::text = o.post_id
    AND pc.post_type = o.post_type
    AND (
      btrim(pc.content) = o.content
      -- the thread stores @mentions as @[Name](m:uuid); the old fields kept plain "@Name"
      OR btrim(regexp_replace(pc.content, '@\[([^]]+)\]\((m|u):[0-9a-fA-F-]{36}\)', '@\1', 'g')) = o.content
    )
);
