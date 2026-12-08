-- ============================================================
-- Migration 042: Post version history, "sent with this copy" and change alerts
-- Run by hand in Supabase. Safe to run multiple times.
--
-- Why: a client edited a caption on an approval link and approved it; the calendar
-- tab that was already open still held the old caption in memory and scheduled that
-- to Zernio. Reloading showed the new caption, and nothing recorded what was sent.
--
-- 1. calendar_scheduled_posts gets:
--    - an "actor stamp" (change_actor_name/type, change_source, change_stamped_at)
--      that the app sets on every write, so the history knows who made a change;
--    - caption_version, bumped on every caption change;
--    - sent_caption / sent_caption_version / sent_at / sent_by_name: the exact copy
--      handed to Zernio, and caption_changed_after_send when the caption no longer
--      matches it.
-- 2. post_versions: one row per change (caption, media, date/time, status,
--    platforms), per send to Zernio, and per blocked send. A database trigger writes
--    the change rows, so every code path is covered, including ones that don't stamp
--    an actor (those show as "Unknown").
-- 3. Alerts (agency_notifications):
--    - post_edited: the client side (portal, approval link) changed a caption;
--    - post_published_stale: a caption changed after the post had already gone out
--      with an older copy.
-- ============================================================

-- 1. Columns on calendar posts
ALTER TABLE calendar_scheduled_posts ADD COLUMN IF NOT EXISTS change_actor_name TEXT;
ALTER TABLE calendar_scheduled_posts ADD COLUMN IF NOT EXISTS change_actor_type TEXT;
ALTER TABLE calendar_scheduled_posts ADD COLUMN IF NOT EXISTS change_source TEXT;
ALTER TABLE calendar_scheduled_posts ADD COLUMN IF NOT EXISTS change_stamped_at TIMESTAMPTZ;
ALTER TABLE calendar_scheduled_posts ADD COLUMN IF NOT EXISTS caption_version INTEGER NOT NULL DEFAULT 1;
ALTER TABLE calendar_scheduled_posts ADD COLUMN IF NOT EXISTS sent_caption TEXT;
ALTER TABLE calendar_scheduled_posts ADD COLUMN IF NOT EXISTS sent_caption_version INTEGER;
ALTER TABLE calendar_scheduled_posts ADD COLUMN IF NOT EXISTS sent_at TIMESTAMPTZ;
ALTER TABLE calendar_scheduled_posts ADD COLUMN IF NOT EXISTS sent_by_name TEXT;
ALTER TABLE calendar_scheduled_posts ADD COLUMN IF NOT EXISTS caption_changed_after_send BOOLEAN NOT NULL DEFAULT FALSE;

-- 2. History table
CREATE TABLE IF NOT EXISTS post_versions (
  id               UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id          UUID        NOT NULL,
  client_id        UUID        NOT NULL,
  -- created | edited | sent | zernio_updated | zernio_update_failed | send_blocked
  event            TEXT        NOT NULL,
  caption_version  INTEGER,
  caption          TEXT,
  previous_caption TEXT,
  changed_fields   TEXT[]      NOT NULL DEFAULT '{}',
  -- Values of the other tracked fields after / before the change
  snapshot         JSONB       NOT NULL DEFAULT '{}'::jsonb,
  previous         JSONB       NOT NULL DEFAULT '{}'::jsonb,
  -- agency | client | approval_link | portal | system | unknown
  actor_type       TEXT        NOT NULL DEFAULT 'unknown',
  actor_name       TEXT,
  source           TEXT,
  note             TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);

CREATE INDEX IF NOT EXISTS idx_post_versions_post ON post_versions (post_id, created_at);
CREATE INDEX IF NOT EXISTS idx_post_versions_client_created ON post_versions (client_id, created_at);

ALTER TABLE post_versions ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'post_versions' AND policyname = 'Users can read post versions for their clients') THEN
    CREATE POLICY "Users can read post versions for their clients" ON post_versions
      FOR SELECT USING (client_id IN (SELECT id FROM clients WHERE user_id = auth.uid()));
  END IF;
END $$;

-- 3. Notification types
ALTER TABLE agency_notifications DROP CONSTRAINT IF EXISTS agency_notifications_type_check;
ALTER TABLE agency_notifications ADD CONSTRAINT agency_notifications_type_check CHECK (type IN (
  'autopilot_plan_ready',
  'autopilot_published',
  'autopilot_failed',
  'ad_copy_ready',
  'drive_sync_new_creative',
  'drive_sync_failed',
  'analytics_insights',
  'monthly_report_ready',
  'feed_check_issues',
  'comments_need_attention',
  'post_edited',
  'post_published_stale'
));

-- 4. Trigger: record every change and raise alerts
CREATE OR REPLACE FUNCTION record_calendar_post_version() RETURNS TRIGGER AS $$
DECLARE
  changed      TEXT[] := '{}';
  snap         JSONB;
  prev         JSONB := '{}'::jsonb;
  actor_type   TEXT;
  actor_name   TEXT;
  src          TEXT;
  owner_id     UUID;
  client_tz    TEXT;
  client_name  TEXT;
  went_out     BOOLEAN := FALSE;
  preview      TEXT;
BEGIN
  BEGIN
    snap := jsonb_build_object(
      'image_url', NEW.image_url,
      'media_urls', to_jsonb(NEW.media_urls),
      'scheduled_date', NEW.scheduled_date::text,
      'scheduled_time', NEW.scheduled_time::text,
      'approval_status', NEW.approval_status,
      'target_platforms', to_jsonb(NEW.target_platforms)
    );

    IF TG_OP = 'INSERT' THEN
      INSERT INTO post_versions (post_id, client_id, event, caption_version, caption, snapshot,
                                 actor_type, actor_name, source)
      VALUES (NEW.id, NEW.client_id::text::uuid, 'created', COALESCE(NEW.caption_version, 1), NEW.caption, snap,
              COALESCE(NEW.change_actor_type, 'unknown'), NEW.change_actor_name, NEW.change_source);
      RETURN NEW;
    END IF;

    IF NEW.caption IS DISTINCT FROM OLD.caption THEN changed := array_append(changed, 'caption'); END IF;
    IF NEW.image_url IS DISTINCT FROM OLD.image_url OR NEW.media_urls IS DISTINCT FROM OLD.media_urls THEN
      changed := array_append(changed, 'media');
      prev := prev || jsonb_build_object('image_url', OLD.image_url, 'media_urls', to_jsonb(OLD.media_urls));
    END IF;
    IF NEW.scheduled_date IS DISTINCT FROM OLD.scheduled_date OR NEW.scheduled_time IS DISTINCT FROM OLD.scheduled_time THEN
      changed := array_append(changed, 'schedule');
      prev := prev || jsonb_build_object('scheduled_date', OLD.scheduled_date::text, 'scheduled_time', OLD.scheduled_time::text);
    END IF;
    IF NEW.approval_status IS DISTINCT FROM OLD.approval_status THEN
      changed := array_append(changed, 'approval_status');
      prev := prev || jsonb_build_object('approval_status', OLD.approval_status);
    END IF;
    IF NEW.target_platforms IS DISTINCT FROM OLD.target_platforms THEN
      changed := array_append(changed, 'platforms');
      prev := prev || jsonb_build_object('target_platforms', to_jsonb(OLD.target_platforms));
    END IF;

    -- The sent copy no longer matching the caption (also re-evaluated when the app records a send)
    IF NEW.sent_caption IS NOT NULL THEN
      NEW.caption_changed_after_send := NEW.caption IS DISTINCT FROM NEW.sent_caption;
    END IF;

    IF array_length(changed, 1) IS NULL THEN
      RETURN NEW;
    END IF;

    -- Who: only trust the stamp if this write set it; otherwise it's an older path
    IF NEW.change_stamped_at IS DISTINCT FROM OLD.change_stamped_at THEN
      actor_type := COALESCE(NEW.change_actor_type, 'unknown');
      actor_name := NEW.change_actor_name;
      src := NEW.change_source;
    ELSE
      actor_type := 'unknown';
      actor_name := NULL;
      src := NULL;
    END IF;

    IF 'caption' = ANY(changed) THEN
      NEW.caption_version := COALESCE(OLD.caption_version, 1) + 1;
    END IF;

    INSERT INTO post_versions (post_id, client_id, event, caption_version, caption, previous_caption,
                               changed_fields, snapshot, previous, actor_type, actor_name, source)
    VALUES (NEW.id, NEW.client_id::text::uuid, 'edited', NEW.caption_version, NEW.caption,
            CASE WHEN 'caption' = ANY(changed) THEN OLD.caption ELSE NULL END,
            changed, snap, prev, actor_type, actor_name, src);

    IF 'caption' = ANY(changed) THEN
      SELECT user_id, COALESCE(timezone, 'Pacific/Auckland'), name
        INTO owner_id, client_tz, client_name
        FROM clients WHERE id::text = NEW.client_id::text;
      preview := left(regexp_replace(COALESCE(NEW.caption, ''), '\s+', ' ', 'g'), 80);

      -- Has the copy Zernio has already gone out? (sent, and its time has passed)
      IF NEW.sent_at IS NOT NULL AND NEW.caption_changed_after_send
         AND NEW.scheduled_date IS NOT NULL AND NEW.scheduled_time IS NOT NULL THEN
        BEGIN
          went_out := ((NEW.scheduled_date::text || ' ' || NEW.scheduled_time::text)::timestamp
                       AT TIME ZONE client_tz) <= now();
        EXCEPTION WHEN OTHERS THEN
          went_out := FALSE;
        END;
      END IF;

      IF owner_id IS NOT NULL AND went_out THEN
        INSERT INTO agency_notifications (user_id, client_id, type, title, body, link, metadata)
        VALUES (owner_id, NEW.client_id::text::uuid, 'post_published_stale',
                'Caption edited after the post went out',
                COALESCE(actor_name, 'Someone') || ' changed the caption of a post for ' || COALESCE(client_name, 'a client') ||
                  ', but it was published with version ' || COALESCE(NEW.sent_caption_version::text, '?') ||
                  '. The live post still has the old copy.',
                '/dashboard/client/' || NEW.client_id::text || '/calendar?post=' || NEW.id::text,
                jsonb_build_object('post_id', NEW.id, 'caption_version', NEW.caption_version,
                                   'sent_caption_version', NEW.sent_caption_version));
      ELSIF owner_id IS NOT NULL AND actor_type IN ('client', 'approval_link', 'portal') THEN
        INSERT INTO agency_notifications (user_id, client_id, type, title, body, link, metadata)
        VALUES (owner_id, NEW.client_id::text::uuid, 'post_edited',
                COALESCE(actor_name, 'The client') || ' edited a caption',
'Post for ' || COALESCE(client_name, 'a client') || ', now version ' || NEW.caption_version || ': "' || preview || '…"',
                '/dashboard/client/' || NEW.client_id::text || '/calendar?post=' || NEW.id::text,
                jsonb_build_object('post_id', NEW.id, 'caption_version', NEW.caption_version));
      END IF;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    -- History must never block saving a post
    RAISE WARNING 'record_calendar_post_version failed for %: %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS calendar_post_versions_trg ON calendar_scheduled_posts;
CREATE TRIGGER calendar_post_versions_trg
  BEFORE INSERT OR UPDATE ON calendar_scheduled_posts
  FOR EACH ROW EXECUTE FUNCTION record_calendar_post_version();

-- 5. Starting point for existing posts: one "created" row holding today's copy
INSERT INTO post_versions (post_id, client_id, event, caption_version, caption, snapshot, actor_type, note, created_at)
SELECT p.id, p.client_id::text::uuid, 'created', 1, p.caption,
       jsonb_build_object('image_url', p.image_url, 'scheduled_date', p.scheduled_date::text,
                          'scheduled_time', p.scheduled_time::text, 'approval_status', p.approval_status),
       'unknown', 'History starts here (copy as of migration 042)', COALESCE(p.created_at, now())
FROM calendar_scheduled_posts p
WHERE NOT EXISTS (SELECT 1 FROM post_versions v WHERE v.post_id = p.id);
