Last reviewed: 2026-12-21. Keep this current: any change that adds/changes a table, column, trigger, storage bucket or data flow updates this file in the same change.

# ContentFlow data map

What data the app keeps, where it comes from, and where it goes. `CLAUDE.md` (repo root) explains the
features in detail; this file is the map of tables and flows underneath them. Where the two overlap,
this file points to `CLAUDE.md` rather than repeating it.

## How to read this

- **Start with "Main data flows"** to see how a post, an account connection or a comment moves through the
  app, then look up the tables involved in "Tables". Every row names the main files that write and read it,
  so you know what else to check before changing a column.
- **The code is the source of truth**, then `migrations/*.sql`. Tables made before migration 001 come from
  loose SQL in `docs/archive/sql/`, which is often out of date. Anything marked **(unverified)** could not be
  confirmed from code; check the live database (Supabase dashboard → Table editor) before relying on it.
- **Naming:** the social posting provider Zernio used to be called LATE (getlate.dev). The code still says
  LATE (`late_profile_id`, `late_post_id`, `src/app/api/late/*`, `LATE_API_KEY`). Same service.

---

## 1. Main data flows

### 1.1 Life of a post

A post lives in one of two calendar tables, gets approved, is sent to Zernio, publishes, and its results come
back through analytics. Every change to a dated calendar post is recorded by a database trigger.

```mermaid
flowchart LR
  CS[Content Suite / Create Post] --> U[calendar_unscheduled_posts]
  CS --> S[calendar_scheduled_posts]
  AG[Content Agent / autopilot] --> AP[autopilot_plans + autopilot_candidates]
  AP --> U
  AP --> S
  ING[/api/ingest/scheduled-posts/] --> S
  PU[Portal upload] --> CU[client_uploads]
  U -- dragged onto a date --> S
  S --> APR[approval: portal, approval link, pipeline]
  APR --> PC[post_comments / post_approval_history / post_approvals]
  S -- /api/late/schedule-post --> Z[(Zernio)]
  Z --> SP[scheduled_posts: one row per send]
  Z -- published --> AN[client_analytics snapshot]
  S -. trigger .-> PV[post_versions]
```

1. **Created.** Where a post starts decides which table it lands in:
   - Content Suite / Create Post (`src/app/dashboard/client/[clientId]/content-suite/page.tsx`,
     `src/components/CreatePostModal.tsx`): with a date → `POST /api/calendar/scheduled` →
     `calendar_scheduled_posts`; without a date → `POST /api/calendar/unscheduled` or
     `POST /api/projects/add-post` → `calendar_unscheduled_posts`.
   - Content Agent (`src/lib/autopilot-engine.ts`, `/api/autopilot/generate-plan`, daily gap-fill in
     `src/lib/autopilot-gapfill.ts`): writes `autopilot_plans` and one `autopilot_candidates` row per idea.
     After the swipe review, `/api/autopilot/plans/[planId]/confirm` inserts kept candidates into
     `calendar_scheduled_posts` (`source = 'autopilot'`, `autopilot_plan_id`) or `calendar_unscheduled_posts`.
     Saved drafts go to the calendar via `/api/autopilot/drafts/[candidateId]/to-calendar`.
     Liked/disliked candidates feed `content_preferences`; caption feedback becomes `client_caption_rules`.
   - Portal (client side): `POST /api/portal/upload` → `client_uploads` (files in the `portal-uploads` bucket).
     Uploads with a `target_date` show on the agency calendar (`GET /api/calendar/scheduled` merges them in).
   - Machine ingest: `/api/ingest/scheduled-posts` (+ `/api/ingest/media`), auth in `src/lib/ingestAuth.ts`,
     inserts straight into `calendar_scheduled_posts`. Duplicate pushes are caught by an `[ingest:<external_id>]`
     marker inside `post_notes` (there is no `external_id` column). `scripts/oneonethree-autopost/publish.ts`
     also inserts into `calendar_scheduled_posts` directly with the service role.
   - Legacy: the `posts` table (Content Suite edit sessions via `/api/posts-by-id/*`). `/api/posts/create`
     writes `posts` **and** a copy into `calendar_unscheduled_posts`, but no caller was found in `src/` (unverified
     whether anything external still uses it).
2. **Calendar.** Dropping an unscheduled post on a date calls `POST /api/calendar/scheduled` with
   `unscheduledId`: it **inserts a new row with a new id** in `calendar_scheduled_posts` and deletes the
   unscheduled row. Anything keyed by the old id (tags, comments) does not follow (unverified whether the UI
   copies them). Moves/edits go through `PATCH`/`PUT /api/calendar/scheduled`, which call `syncLateSchedule`
   (`src/lib/lateReschedule.ts`) when the post is already at Zernio, and `updateCalendarPost` to stamp who changed it.
3. **Approval.** Covered in 1.2 below. The result ends up in `calendar_scheduled_posts.approval_status` /
   `client_feedback`, plus history rows.
4. **Sent to Zernio.** `POST /api/late/schedule-post` (`src/app/api/late/schedule-post/route.ts`):
   - re-reads the post and refuses with 409 `caption_changed` if the saved caption ≠ `expectedCaption`;
   - uploads media to Zernio if needed (`src/lib/lateMedia.ts`, `/api/late/upload-media`);
   - **Instagram video over the size limit** (Reel/feed/carousel video over 280MB, Story over 90MB; Meta's hard
     limits are 300MB/100MB): `prepareInstagramCopies` (`src/lib/zernio/mediaPreparation.ts`) reads each video's size
     with a HEAD request, asks Zernio v2 to compress it (`POST https://api.zernio.com/v2/media/preparations`, target
     `instagram`/`instagram_story`, `Idempotency-Key` from the file URL + target), polls `GET /v2/jobs/{id}`, and puts
     the compressed `result.url` in that Instagram account's `customMedia`. Other platforms get the original file.
     Results are cached in `zernio_media_preparations` (044). If it isn't done within ~25s, or Zernio's limit of 60
     preparations/hour says wait, the route answers **202 `media_preparing`** without sending anything, and the
     browser (`postToSchedule`, `src/lib/schedulePostClient.ts`) asks again with the same body until it's done.
     Meanwhile `BackgroundSendsBanner` (dashboard layout) shows it on every page, so the post window can be closed;
     closing or reloading Content Manager stops it (the browser asks first).
     A file that can't go (over 1GB, HDR over 300MB, still over the limit after compressing) drops only the Instagram
     account, reported in `failedPlatforms`; when Instagram was the only account, the route answers 422
     `instagram_media_failed`, sets `late_status = 'failed'` (unless an earlier send scheduled the post) and writes
     a `send_blocked` history row with the reason;
   - sends **one** Zernio post with all chosen accounts in `platforms[]` (Facebook captions rebuilt by
     `withFacebookCaptions`, `src/lib/captionLibraryServer.ts`);
   - updates `calendar_scheduled_posts`: `late_post_id`, `late_status = 'scheduled'`, `platforms_scheduled`
     (merged with earlier sends), then `sent_caption`, `sent_caption_version`, `sent_at`, `sent_by_name`;
   - writes a `sent` row to `post_versions` (`recordPostEvent`, `src/lib/postHistory.ts`);
   - inserts a `scheduled_posts` row (`post_id`, `late_post_id`, `account_ids`, `scheduled_time`). This is the
     list of every Zernio post made from one calendar post; `zernioPostIdsForPost` reads it to move/delete them all.
   - Content Agent posts take the same path: the agent's confirm step puts them on the calendar as drafts
     (`/api/autopilot/plans/[planId]/confirm`), and they're sent with Schedule. (Its old "publish now" route,
     which skipped these records, was deleted on 2026-12-21.) The legacy `/api/publishViaLate` has no caller (B-004).
5. **Published.** Zernio publishes on its own schedule; the app does not get a "published" callback for posts.
   `zernioPostState` (`src/lib/lateReschedule.ts`) asks Zernio when it needs to know.
6. **Results come back.** `src/lib/analytics/store.ts` pulls Zernio analytics into `client_analytics`
   (see 1.3). The calendar post modal shows results by `late_post_id` (`PostResults`).
7. **Edits after sending.** A caption change on a post Zernio already has → `syncZernioCaptionAfterResponse`
   (`src/lib/postHistory.ts`) re-sends the caption to every Zernio post listed in `scheduled_posts` and writes
   `zernio_updated` / `zernio_update_failed` rows to `post_versions`. If the post already went out, the
   trigger sets `caption_changed_after_send` and raises a `post_published_stale` notification.
8. **Deleted.** `DELETE /api/calendar/scheduled` deletes every Zernio post (`deleteZernioPosts`) then the
   calendar row. `scheduled_posts` rows for it are not deleted by the code (unverified whether a foreign key
   cascades); `post_versions` rows stay as history.
9. **Version history.** The trigger `calendar_post_versions_trg` → `record_calendar_post_version()`
   (migration 042) writes `post_versions` on every insert and on every change to caption, media, date/time,
   approval status or platforms. "Who" comes from the actor stamp columns that `updateCalendarPost` /
   `updatePostRow` / `actorStamp` set; writes without a stamp show as "Unknown". `calendar_unscheduled_posts`
   has **no** history trigger.

### 1.2 Approvals, portal and comments on posts

| Path | Who | Entry point | Writes |
|---|---|---|---|
| Portal | Client / partner agencies with a portal link | `/api/portal/approvals`, `/api/portal/calendar`, `/api/portal/approve-step` | `calendar_scheduled_posts` (status, feedback, caption, date), `post_approval_history`, `post_comments`, `post_approval_steps` |
| Approval link | Anyone with a one-off link | `/api/approval-sessions` (create), `/api/approval-sessions/submit-approval` | `client_approval_sessions` (link), `post_approvals` (one decision per post), the post row, `post_approval_history`, `post_comments` |
| Agency | Logged-in user | `/api/posts/[postId]/approval-status`, `/agency-step`, `/apply-workflow`, `/resubmit` | post row, `post_approval_history`, `post_approval_steps` |
| Comments | Anyone above | `/api/posts/[postId]/comments`, `src/lib/postComments.ts` | `post_comments`, `comment_mentions` |

- Portal sign-in: a token in `clients.portal_token` (old, no identity) or `portal_parties.portal_token`
  (per party), resolved in `src/lib/portalAuth.ts`. Individual people are `portal_members`, signed in with an
  emailed 6-digit code (`portal_login_codes`) and a cookie session (`portal_member_sessions`,
  `src/lib/portalMembers.ts`).
- Multi-step approval pipelines: `workflow_templates` (steps per post type) → `post_approval_steps` (one row
  per step per post).
- **Two different `post_type` vocabularies.** In `post_approvals` a calendar post is `'planner_scheduled'`;
  in `post_comments` and `post_approval_steps` it is `'calendar_scheduled'`. `'scheduled'` means the old
  `scheduled_posts` table and `'portal_upload'` means `client_uploads` in both. Don't mix them up.
- Written feedback must go through `recordFeedbackComment` so it lands in `post_comments`
  (see `CLAUDE.md` → Approval update emails).
- Every approval change should call `notifyApprovalWatchersAfterResponse` (`src/lib/approvalWatchers.ts`) →
  emails the `approval_watchers` list.
- Unread badges: portal actions are logged to `portal_activity` (`src/lib/portal-activity.ts`); the agency's
  "last looked" time per client is `client_activity_views`; `/api/clients/unread-counts` compares them.

### 1.3 Connecting social accounts

1. Each client has one Zernio **profile**: `clients.late_profile_id`. Created when the client is created
   (`/api/clients/create`, `POST /v1/profiles`) or on first connect (`/api/late/connect-platform`,
   `/api/late/connect-facebook`).
2. Connect route asks Zernio for an auth URL (`GET /v1/connect/{platform}?profileId=…&redirect_url=…`).
3. Zernio sends the browser back to `/api/late/oauth-callback` or `/api/late/facebook-callback`, which
   always finishes on the public `/oauth/complete` page (rules in `CLAUDE.md` → Social account connections).
4. The callback upserts a row in `social_connections` (keyed `client_id, platform`), but **nothing reads
   that table**. The real list of connected accounts always comes live from Zernio
   (`GET /v1/accounts?profileId=…`, `/api/late/get-accounts/[clientId]`, names via `src/lib/socialAccounts.ts`).
   Don't build features on `social_connections`: it can only hold one account per platform.
5. Remove: `/api/late/disconnect-account` → Zernio `DELETE /v1/accounts/{id}`. No local table changes.

### 1.4 Analytics and the learning loop

Details in `CLAUDE.md` → Analytics and the learning loop. Data path:

1. `src/lib/analytics/zernio.ts` reads Zernio's analytics API (posts + metrics, best times, demographics).
2. `refreshSnapshot` (`src/lib/analytics/store.ts`) upserts one `client_analytics` row per client: `posts`,
   `best_times`, `insights` (computed by `src/lib/analytics/insights.ts`, plus `insights.audience` from
   `src/lib/analytics/audience.ts`), `recommendations`. Refreshed after the response when older than 6h,
   persona weekly, recommendations weekly (`/api/cron/weekly-insights`).
3. `getPerformancePrompt(clientId)` turns the snapshot (+ persona + comment themes from `client_comments`)
   into text that goes into AI prompts: `/api/ai`, the Content Agent, `regenerateCaption`.
4. Monthly reports: `src/lib/analytics/reports.ts` → `client_reports` (frozen per month, `share_token`),
   public at `/report/[token]`; built on the 1st by `/api/cron/monthly-reports`.
5. Agency overview: `/api/analytics/portfolio` reads `client_analytics`, `client_comments`,
   `client_feed_checks`, `calendar_scheduled_posts`.

### 1.5 Comments inbox and Feed Checker

```mermaid
flowchart LR
  ZW[Zernio comment.received webhook] --> WH[/api/late/webhook/]
  WH --> DE[zernio_webhook_events: dedupe]
  WH --> CC[client_comments]
  WH -- ad comment --> AD[client_ad_posts]
  SY[src/lib/comments/sync.ts: on view + cron] --> CC
  CC --> TR[AI triage + actions: src/lib/comments/store.ts]
  FC[/api/cron/feed-checker/] --> FK[client_feed_checks]
```

1. Real time: `/api/late/webhook` checks the HMAC (`src/lib/zernio/webhook.ts`), inserts the event id into
   `zernio_webhook_events` (a duplicate id → skip), then upserts `client_comments`. Ad comments also record the
   ad post in `client_ad_posts` and backfill the thread.
2. Polling: `refreshComments` (`src/lib/comments/sync.ts`) at most every 10 min per client, using
   `clients.feed_agent_last_run` as the "last synced" time.
3. `src/lib/comments/store.ts` triages (sentiment, category, reply drafts) and applies actions; the
   row records `status`, `reply_text`, `auto_action`, `handled_by`.
4. Feed Checker (`src/lib/feedChecker/check.ts`, settings in `clients.feed_agent_settings`) writes one
   `client_feed_checks` row per checked post (`source`, `post_ref`, `content_hash`, `issues`, `status`) and
   reads `calendar_scheduled_posts.first_comment` / `first_comment_posted_at`. Raises `feed_check_issues`.

### 1.6 AI credits and billing

1. **Sign-up:** Stripe Checkout (`/api/stripe/checkout`, `src/lib/stripe.ts`). Since migration 022 the old
   auth trigger no longer creates a free subscription; the `subscriptions` row is created by the webhook /
   `/api/stripe/callback`.
2. **Stripe webhook** `/api/stripe/webhook` (`src/app/api/stripe/webhook/route.ts`):
   - `checkout.session.completed` → `upsertSubscription` (tier limits) or, for a paid credit pack
     (`metadata.type = credit_purchase`), `addPurchasedCredits` (also on `checkout.session.async_payment_succeeded`);
   - `customer.subscription.created/updated/deleted` → `upsertSubscription` / status update;
   - `invoice.paid` → `resetMonthlyUsage` + `billing_history` row; `invoice.payment_failed` → status.
   All writes go through `src/lib/subscriptionHelpers.ts` (service role).
3. **Buying credits:** `addPurchasedCredits` calls the SQL function `apply_ai_credit_purchase` (migrations/043): it
   inserts the Stripe checkout id into `ai_credit_purchases` and, only if that row is new, adds the pack to
   `user_profiles.ai_credits_purchased`. A re-sent webhook changes nothing. If it fails the webhook answers 500 and
   Stripe retries. Until 043 is run, the code adds to `ai_credits_purchased` directly (no re-send protection).
   Never store bought credits in `subscriptions`: `upsertSubscription` resets `max_ai_credits_per_month` on every
   plan update (B-054, D-037).
4. **Spending credits:** routes call `checkAICreditsPermission` before AI work and `trackAICreditUsage`
   after (`src/lib/subscriptionMiddleware.ts`). `splitCreditSpend` (`src/lib/aiCredits.ts`) takes bought credits
   first and charges the rest to `subscriptions.ai_credits_used_this_month`; a row goes in `ai_credit_usage`.
5. **Showing credits:** `creditBalance` (`src/lib/aiCredits.ts`) = monthly remaining + bought. The browser reads
   `subscriptions` and `user_profiles` directly (`src/lib/contexts/CreditsContext.tsx`, `ContentAgentPanel.tsx`,
   `Sidebar.tsx`, `PlanBadge.tsx`), so those tables' RLS matters; the billing page gets `purchasedCredits` from
   `/api/stripe/subscription`.
6. Trials: `/api/cron/check-trial-expiry` (daily) uses the `trial_*` columns from migration 002.

### 1.7 Media and uploads

- **Today everything new goes to Supabase Storage**, mostly the `media` bucket (see section 5). Browser
  uploads use `src/lib/blobUpload.ts` → `/api/upload-presigned-url` (signed upload URL, big files/videos)
  or `/api/upload-media` / `/api/upload-image` (small files, server-side).
- **Vercel Blob is legacy.** No code uploads to it any more. Old `media_gallery.media_url` values may still
  point at `*.public.blob.vercel-storage.com`; `src/lib/lateMedia.ts` still trusts that host, and the media
  gallery hard delete (`/api/media-gallery/[mediaId]`) calls Vercel Blob `del()` on the URL. That call does
  nothing for Supabase URLs, so the Supabase file is left in the bucket.
- Media Gallery (`media_gallery`) is the per-client photo bank the Content Agent picks from. The
  `analyze-media` Supabase Edge Function (`supabase/functions/analyze-media/`, called from the Media Gallery
  page) fills the `ai_*` columns.
- Before sending to Zernio, media is copied to Zernio's own storage (`/v1/media`, `/v1/media/presign`).
  Videos are the exception: they go to Zernio by their public `media` bucket URL (re-hosting can run the
  function out of memory, B-058, or past its time limit, B-062). `shouldPassByUrl` decides with a HEAD request:
  a video by extension or Content-Type, or anything over 30MB, is never downloaded. An Instagram video over the limit gets a compressed copy made by Zernio
  (see 1.1 step 4); the original stays as it is for every other platform.
- Derived files cached in `media`: `playable/` (MP4 versions, `src/lib/playableVideo.ts`),
  `email-thumbnails/` and `video-frames/` (`src/lib/emailMedia.ts`).

### 1.8 Notifications and emails

| What | Stored in | Written by | Shown / sent by |
|---|---|---|---|
| In-app bell for the agency | `agency_notifications` | `createNotification` (`src/lib/notifications.ts`), DB trigger `record_calendar_post_version` | `/api/notifications`, `/mark-all-read`, `/[id]/read` |
| Approval update emails | `approval_watchers` | `/api/clients/[clientId]/approval-watchers` | `sendApprovalUpdateEmail` via `src/lib/approvalWatchers.ts` |
| Comment / @mention emails | `comment_mentions`, `portal_members.email_notifications` | `src/lib/postComments.ts` | `sendCommentNotificationEmail` via `src/lib/commentNotifications.ts` |
| "Ready for approval" to a portal party | `portal_parties.notification_channel/config` | Portal party settings | `/api/notifications/send` → `sendApprovalRequestEmail` (email only) |
| Portal sign-in code | `portal_login_codes` | `/api/portal/members/request-code` | `sendPortalLoginCodeEmail` |
| Content Agent plan ready / published | `autopilot_plans.notification_sent*` | `src/lib/autopilot-engine.ts`, plan publish route | `sendAutopilotPlanReadyEmail`, `sendAutopilotPublishedEmail` |

All email goes through Resend in `src/lib/email.ts`. **Adding a notification type** needs both the
`NotificationType` union in `src/lib/notifications.ts` **and** the `agency_notifications_type_check`
constraint (last redefined in migration 042) — otherwise the insert fails silently.

### 1.9 Competitor research

See `CLAUDE.md` → Competitor Research and `docs/setup/COMPETITOR_RESEARCH_SETUP.md`. Tables:
`clients.research_profile` → `competitor_accounts` → run writes `competitor_research_reports` (queued /
running / done, `progress`, `report` JSON). Instagram data is cached for all clients in
`competitor_account_cache`; Meta's rate-limit usage is in `research_api_usage`. Ideas go to the calendar as
`calendar_unscheduled_posts`. Old captions/images are stripped by the RPC `purge_competitor_research_data`
(after each run and from `/api/cron/competitor-research`; note there is **no** GitHub Actions workflow for
that cron in `.github/workflows/`).

### 1.10 Scheduled jobs (GitHub Actions → `/api/cron/*`)

| Workflow | Route | When (UTC) | Main tables |
|---|---|---|---|
| `cron-autopilot-plans.yml` | `/api/cron/generate-autopilot-plans` | Sun 09:00 | `autopilot_plans`, `autopilot_candidates` |
| `cron-fill-gaps.yml` | `/api/cron/fill-gaps` | daily 17:43 | `clients.autopilot_settings`, `calendar_scheduled_posts`, `autopilot_plans` |
| `cron-feed-checker.yml` | `/api/cron/feed-checker` | 3×/day | `client_comments`, `client_feed_checks` |
| `cron-weekly-insights.yml` | `/api/cron/weekly-insights` | Sun 19:17 | `client_analytics`, `agency_notifications` |
| `cron-monthly-reports.yml` | `/api/cron/monthly-reports` | 1st of month | `client_reports`, `agency_notifications` |
| `cron-trial-expiry.yml` | `/api/cron/check-trial-expiry` | daily 00:00 | `subscriptions` |
| (none) | `/api/cron/competitor-research` | not scheduled | `competitor_research_reports`, `competitor_account_cache` |

---

## 2. Tables

"Written by" / "Read by" list the main files, not every one. Paths are under `src/` unless they start with
`supabase/` or `scripts/`. API routes are written as their URL path under `app/api/`.

### Accounts and billing

| Table | Holds | Key columns | Written by | Read by |
|---|---|---|---|---|
| `user_profiles` | One row per agency user (id = `auth.users.id`) | `email`, `full_name`, `company_name`, `ai_credits_purchased` (bought credits, never expire), `checklist_*` (006/007) | Sign-up trigger `handle_new_user` (archive SQL, unverified it is live), `lib/onboardingHelpers.ts`, `/api/user/*`, `lib/subscriptionMiddleware.ts` | `lib/contexts/CreditsContext.tsx`, `lib/postHistory.ts` (actor names), `lib/commentNotifications.ts`, settings pages |
| `subscriptions` | Plan, Stripe ids, limits and monthly usage per user | `user_id`, `stripe_customer_id`, `subscription_tier`, `subscription_status`, `max_ai_credits_per_month`, `ai_credits_used_this_month`, `trial_*` | `lib/subscriptionHelpers.ts` (from `/api/stripe/webhook`, `/callback`), `lib/subscriptionMiddleware.ts`, `/api/cron/check-trial-expiry` | `lib/subscriptionMiddleware.ts` (permission checks), browser components (`Sidebar`, `PlanBadge`, `CreditsContext`), `supabase/functions/generate-plan` |
| `billing_history` | Paid invoices | `user_id`, `stripe_invoice_id`, `amount_paid`, `status`, `paid_at` | `createBillingRecord` (`lib/subscriptionHelpers.ts`) on `invoice.paid` | `getBillingHistory` |
| `ai_credit_purchases` | One row per bought credit pack (Stripe checkout), so a pack is added once (043) | `stripe_checkout_session_id` (key), `user_id`, `credits`, `amount_total`, `currency` | `apply_ai_credit_purchase` via `addPurchasedCredits` (`lib/subscriptionHelpers.ts`) | Nothing in code yet (support/audit) |
| `ai_credit_usage` | Log of every credit spent | `user_id`, `client_id`, `action_type`, `credits_used`, `credit_type`, `metadata` (029) | `trackAICreditUsage` (`lib/subscriptionMiddleware.ts`) | Nothing in code (log only) |

### Clients and brand

| Table | Holds | Key columns | Written by | Read by |
|---|---|---|---|---|
| `clients` | One row per agency client; also holds most per-client settings as columns | `user_id` (owner), `name`, `late_profile_id`, `timezone`, `region`, `portal_token`, `portal_settings` (JSON, incl. `board_background`), `brand_tov`, `caption_dos/donts`, `posting_preferences`, `autopilot_settings`, `agent_media_ids`, `feed_agent_settings`, `feed_agent_last_run`, `research_profile` | `/api/clients/create`, `/api/clients/[clientId]` (+ `/tone-of-voice`, `/logo`, `/feed-checker`), `/api/late/connect-*`, `/api/board-background`, `lib/comments/sync.ts` | Almost everything: `lib/authHelpers.ts` (`requireClientOwnership`), `lib/portalAuth.ts`, AI context, crons |
| `projects` | Old grouping of posts per client; each client has a default project | `client_id`, `name`, `content_metadata` | `getOrCreateDefaultProject` (`lib/autopilot-engine.ts`), `/api/projects` | `/api/approval-sessions`, `lib/authHelpers.ts`, `supabase/functions/generate-plan` |
| `brand_documents` | Uploaded brand docs and their extracted text | `client_id`, `file_path`, `extracted_text`, `processing_status` | `/api/clients/[clientId]/brand-documents` | `/api/ai`, `lib/autopilot-agent/context.ts`, `/api/clients` |
| `website_scrapes` | Scraped client website text for AI context | `client_id`, `url`, `scraped_content`, `scrape_status` | `/api/clients/[clientId]/scrape-website`, `/analyze-website` | `/api/ai`, `lib/autopilot-agent/context.ts` |
| `client_brand_kits` | Design Studio brand kit (one row per client) | `client_id`, `kit` (JSON), `updated_by` | `/api/clients/[clientId]/brand-kit` | same route |
| `client_caption_libraries` | @accounts and #hashtag sets (one row per client) | `client_id`, `accounts`, `hashtag_sets`, `dismissed_handles` (033) | `lib/captionLibraryServer.ts` | `lib/captionLibraryServer.ts`, `withFacebookCaptions` |
| `client_caption_rules` | "Caption playbook" rules from feedback | `client_id`, `rule`, `source` | `lib/captionPlaybook.ts`, `/api/clients/[clientId]/caption-rules` | `lib/captionPlaybook.ts` (Content Agent) |
| `tags` / `post_tags` | Client-defined labels on posts | `tags.client_id, name, color`; `post_tags.post_id, tag_id` | `/api/tags`, `/api/clients/[clientId]/tags`, `/api/posts/[postId]/tags`, `/api/portal/tags`, `/api/portal/post-tags` | `/api/calendar/scheduled`, `/api/portal/calendar` |
| `content_events` | Dates the Content Agent plans around (client events, holidays) | `client_id`, `event_date`, `event_type`, `content_angle`, `is_active` | `lib/contentEvents.ts`, `/api/events/*`, `/api/portal/content-events` | `lib/autopilot-agent/context.ts`, `supabase/functions/generate-plan` |
| `regional_holidays` | Shared public-holiday list (seeded in 018) | `region`, `holiday_date`, `name` | migration 018 only | `lib/autopilot-agent/context.ts` |
| `calendar_events` | Notes/events shown on calendar days | `client_id`, `date`, `title`, `notes`, `type`, `color` | `/api/calendar/events`, `/api/portal/events` | same + `/api/portal/calendar` |

### Posts and calendar

| Table | Holds | Key columns | Written by | Read by |
|---|---|---|---|---|
| `calendar_scheduled_posts` | **The main post table**: every post with a date on the calendar (renamed from `planner_scheduled_posts`) | `client_id`, `project_id`, `caption`, `image_url`, `media_urls`, `scheduled_date`, `scheduled_time`, `target_platforms`, `approval_status`, `client_feedback`, `late_post_id`, `late_status`, `platforms_scheduled`, `caption_version`, `sent_caption*`, `sent_at`, `caption_changed_after_send`, `change_actor_*`, `first_comment`, `source`, `autopilot_plan_id`, `autopilot_status`, `post_type_tag`, `workflow_template_id` | `/api/calendar/scheduled`, `/api/late/schedule-post`, `lib/postHistory.ts`, portal/approval routes, autopilot confirm/publish, `/api/ingest/scheduled-posts`, `scripts/oneonethree-autopost/publish.ts` | Calendar, portal, approval link, analytics portfolio, Feed Checker, AI context, ~45 files |
| `calendar_unscheduled_posts` | Posts without a date (calendar side tray) | `client_id`, `project_id`, `caption`, `image_url`, `media_urls`, `post_notes` | `/api/calendar/unscheduled`, `/api/projects/add-post`, autopilot confirm / drafts to-calendar, competitor research ideas, `/api/posts/create` | `/api/calendar/unscheduled`, `/api/posts-by-id`, `lib/captionLibraryServer.ts` |
| `scheduled_posts` | **Two jobs:** (a) one row per Zernio post made from a calendar post; (b) the old "scheduled" post type still used by approval links | `post_id`, `client_id`, `late_post_id`, `account_ids`, `scheduled_time`, `status`, `image_url` | `/api/late/schedule-post`, legacy `/api/schedulePost` | `lib/lateReschedule.ts` (`zernioPostIdsForPost`), `lib/postHistory.ts` (caption sync), approval-link and portal routes |
| `posts` | Legacy Content Suite posts with edit sessions | `client_id`, `project_id`, `caption`, `image_url`, `status`, `approval_status`, `edit_count`, `original_caption` | `/api/posts-by-id/*`, `/api/posts/create` | `/api/posts-by-id`, `/api/clients/[clientId]/posts`, `lib/authHelpers.ts` |
| `post_revisions` | Caption edits on `posts` | `post_id`, `previous_caption`, `new_caption`, `revision_number` | `/api/posts-by-id/[postId]/revisions` | same, `components/EditHistoryModal.tsx` |
| `post_versions` | History of every calendar post change and every send | `post_id`, `client_id`, `event`, `caption_version`, `caption`, `changed_fields`, `snapshot`, `actor_type`, `actor_name` | DB trigger `record_calendar_post_version`, `recordPostEvent` (`lib/postHistory.ts`) | `/api/posts/[postId]/history`, `/api/calendar/changes`, `/api/portal/changes` |
| `media_gallery` | Per-client photo/video bank with AI tags | `client_id`, `media_url`, `media_type`, `ai_tags`, `ai_analysis_status`, `times_used`, `status` | `/api/media-gallery/*`, `supabase/functions/analyze-media`, autopilot confirm (usage counts) | `lib/autopilot-agent/context.ts`, `supabase/functions/generate-plan`, Media Gallery page |
| `preview_shares` | Shareable mock-ups from the public `/social-preview` tool (expire in 30 days) | `share_token`, `business_name`, `caption`, `expires_at` | `/api/preview-share` | same route |

### Approvals and portal

| Table | Holds | Key columns | Written by | Read by |
|---|---|---|---|---|
| `client_approval_sessions` | One-off approval links | `client_id`, `project_id`, `share_token`, `expires_at` | `/api/approval-sessions` | `lib/approvalSessions.ts`, `/api/approval-sessions/posts-by-token`, `/submit-approval` |
| `post_approvals` | Decision per post per approval link | `session_id`, `post_id`, `post_type` (`planner_scheduled` / `scheduled` / `portal_upload`), `approval_status`, `client_comments` | `/api/approval-sessions/submit-approval`, `/api/post-approvals` | `/api/calendar/scheduled`, `/api/portal/calendar`, approval-link routes |
| `post_approval_history` | Every approval status / feedback change | `post_id`, `changed_by`, `previous_/new_approval_status`, `previous_/new_client_feedback`, `metadata` | portal approvals, submit-approval, approval-status, resubmit routes | `/api/portal/approval-history`, `lib/approvalWatchers.ts` |
| `post_comments` | The one comment thread per post | `post_id`, `post_type` (`calendar_scheduled` / `scheduled` / `portal_upload`), `author_name`, `author_type`, `content`, `member_id`, `parent_comment_id` | `lib/postComments.ts` (`recordFeedbackComment`), `/api/posts/[postId]/comments` | calendar modal, portal modal, `/api/approval-sessions/posts-by-token` |
| `comment_mentions` | @mentions in comments, for emails | `comment_id`, `member_id`, `user_id`, `notified_at` | `lib/postComments.ts` | `lib/commentNotifications.ts` |
| `workflow_templates` | Reusable approval pipelines | `client_id`, `post_type_tag`, `steps` | `/api/workflow-templates` | `/api/posts/[postId]/apply-workflow` |
| `post_approval_steps` | One row per pipeline step per post | `post_id`, `post_type`, `step_order`, `party_id`, `status` | apply-workflow, agency-step, approve-step, approval-status, resubmit routes | `/api/posts/[postId]/approval-pipeline`, `/api/agency/kanban`, `/api/portal/calendar` |
| `client_uploads` | Files/posts the client adds in the portal | `client_id`, `file_url`, `status`, `notes`, `review_notes`, `target_date`, `target_time`, `carousel_group_id`, `carousel_order`, `party_id` | `/api/portal/upload`, `/api/client-uploads/*`, `/api/clients/[clientId]/uploads/*` | `/api/portal/inbox`, `/api/calendar/scheduled`, approval-link routes |
| `portal_parties` | Named parties (client, media agency…) with their own portal link | `client_id`, `name`, `role`, `portal_token`, `notification_channel`, `notification_config` | `/api/portal-parties` | `lib/portalAuth.ts`, `/api/notifications/send` |
| `portal_members` | Individual portal people (by email) | `client_id`, `party_id`, `email`, `name`, `email_notifications` | `lib/portalMembers.ts` | `lib/commentNotifications.ts`, `lib/approvalWatchers.ts`, `/api/portal/members/me` |
| `portal_login_codes` | Emailed 6-digit sign-in codes | `client_id`, `email`, `code_hash`, `expires_at`, `attempts` | `/api/portal/members/request-code` | `/api/portal/members/verify` |
| `portal_member_sessions` | Portal device sign-ins (hashed cookie tokens) | `member_id`, `token_hash`, `expires_at` | `lib/portalMembers.ts` | `lib/portalMembers.ts` |
| `portal_activity` | Log of portal actions (for unread badges/activity feed) | client id, action (unverified exact columns) | `lib/portal-activity.ts` | `/api/clients/unread-counts`, `/activity-logs`, `/activity-summary` |
| `client_activity_views` | When the agency user last opened each client | `user_id`, `client_id`, `last_viewed_at` | `/api/clients/[clientId]/mark-viewed` | `/api/clients/unread-counts` |
| `approval_watchers` | Who gets "Notify by email" approval updates | `client_id`, `email`, `member_id`, `unsubscribe_token` | `lib/approvalWatchers.ts` | `lib/approvalWatchers.ts` |

### Content Agent (autopilot) and AI

| Table | Holds | Key columns | Written by | Read by |
|---|---|---|---|---|
| `autopilot_plans` | One Content Agent run / weekly plan | `client_id`, `plan_week_start/end`, `status`, `approval_token`, `ai_plan_summary`, `notification_sent` | `lib/autopilot-engine.ts`, `lib/autopilot-gapfill.ts`, `/api/autopilot/plans/*`, `/api/cron/generate-autopilot-plans` | Content Agent UI (`components/ContentAgentPanel.tsx`), same routes |
| `autopilot_candidates` | Each suggested post (swipe cards, drafts, ad copy) | `autopilot_plan_id`, `client_id`, `media_gallery_id`, `caption`, `suggested_date/time`, `decision`, `saved_to_drafts`, `ad_status` | `lib/autopilot-engine.ts`, `/api/autopilot/candidates/*`, `/api/autopilot/drafts/*` | same |
| `content_preferences` | Likes/dislikes from swipes, used to learn style | `client_id`, `caption`, `liked`, `post_type`, `media_gallery_id` | `lib/preference-engine.ts`, `/api/autopilot/preferences` | `lib/preference-engine.ts`, `supabase/functions/generate-plan` |

### Analytics and reports

| Table | Holds | Key columns | Written by | Read by |
|---|---|---|---|---|
| `client_analytics` | One snapshot per client: a year of posts + metrics, best times, insights, audience, persona, recommendations | `client_id`, `posts`, `best_times`, `insights`, `recommendations`, `status`, `synced_at` | `lib/analytics/store.ts` | `lib/analytics/store.ts` (`getPerformancePrompt`, `getBestTimes`), `lib/captionLibraryServer.ts`, `/api/clients/[clientId]/analytics`, `/api/analytics/portfolio` |
| `client_reports` | Frozen monthly reports | `client_id`, `period_start`, `period_end`, `data`, `share_token` | `lib/analytics/reports.ts` | `/api/reports/[token]`, Analytics page, `/api/cron/monthly-reports` |

### Comments and Feed Checker

| Table | Holds | Key columns | Written by | Read by |
|---|---|---|---|---|
| `client_comments` | Comments on clients' social posts + AI triage + what was done | `client_id`, `platform`, `platform_comment_id` (unique with client+platform), `platform_post_id`, `message`, `sentiment`, `category`, `suggested_reply`, `status`, `is_ad` | `lib/comments/store.ts` (sync, webhook, actions) | `/api/clients/[clientId]/comments/*`, `lib/analytics/audience.ts`, `lib/feedChecker/check.ts`, `/api/analytics/portfolio` |
| `client_ad_posts` | Ad posts (dark/boosted) whose comments are tracked | `client_id`, `platform`, `post_id`, `ad_id`, `last_synced_at` | `lib/comments/store.ts`, `/api/clients/[clientId]/comments/ad-posts` | same |
| `client_feed_checks` | Feed Checker findings per post | `client_id`, `source`, `post_ref`, `late_post_id`, `calendar_post_id`, `issues`, `tov_score`, `status` | `lib/feedChecker/check.ts` | same, `/api/clients/[clientId]/feed-checker/checks/[checkId]`, `/api/analytics/portfolio` |
| `zernio_webhook_events` | Webhook event ids already handled (dedupe) | `id`, `event`, `received_at` | `/api/late/webhook` | `/api/late/webhook` (via unique id) |

### Zernio media

| Table | Holds | Key columns | Written by | Read by |
|---|---|---|---|---|
| `zernio_media_preparations` | Instagram copies Zernio compressed, per source file + target (044). Server-only (RLS on, no policies) | `source_url` + `target` (unique), `status` (`queued`/`running`/`succeeded`/`failed`/`retry_later`), `job_id`, `idempotency_key`, `attempt`, `prepared_url`, `changed`, `error_code`, `error_message`, `retry_after`, `client_id` | `lib/zernio/mediaPreparationStore.ts` (from `/api/late/schedule-post`) | same |

### Competitor research

| Table | Holds | Key columns | Written by | Read by |
|---|---|---|---|---|
| `competitor_accounts` | Up to 15 tracked IG/TikTok accounts per client | `client_id`, `platform`, `handle`, `relationship`, `followers_count` | `lib/competitor-research/run.ts`, `/api/clients/[clientId]/competitor-research/accounts*` | same |
| `competitor_research_reports` | One research run and its result | `client_id`, `status`, `progress`, `report`, `credits_used`, `raw_data_purged_at` | `lib/competitor-research/run.ts`, RPC `purge_competitor_research_data` | `/api/clients/[clientId]/competitor-research/*` |
| `competitor_account_cache` | Public account data shared by all clients (1 day) | `platform`, `handle`, `snapshot`, `fetched_at` | `lib/competitor-research/cache.ts` | same |
| `research_api_usage` | Meta rate-limit usage for the shared research account | `provider`, `usage_pct`, `regain_at` | `lib/competitor-research/apiUsage.ts` | same |

### Notifications

| Table | Holds | Key columns | Written by | Read by |
|---|---|---|---|---|
| `agency_notifications` | In-app bell for agency users | `user_id`, `client_id`, `type` (CHECK list), `title`, `body`, `link`, `read_at` | `lib/notifications.ts`, DB trigger `record_calendar_post_version` | `/api/notifications*` |

### Used in code but never created in any migration or archive SQL

These exist in production only if someone made them by hand. Check the live database before relying on them,
and if they exist, write a migration that documents them (`CREATE TABLE IF NOT EXISTS`).

| Table / column | Used by | Note |
|---|---|---|
| `clients` (the table itself) | everywhere | Only `ALTER TABLE clients` exists in SQL; its original `CREATE TABLE` is not in the repo. |
| `calendar_events` | `/api/calendar/events`, `/api/portal/events`, `/api/portal/calendar` | No schema anywhere. |
| `portal_activity` | `lib/portal-activity.ts` and unread-count routes | No schema anywhere. |
| `preview_shares` | `/api/preview-share` | No schema anywhere. |
| `social_connections` | `/api/late/oauth-callback` (write only) | No schema; never read. Errors are only logged. |
| `late_profiles` | `/api/late/get-profile` (no caller found) | Probably dead. |
| `ai_credit_usage_log` | `supabase/functions/generate-plan/index.ts` | Different from `ai_credit_usage`; errors swallowed. |
| `clients.portal_settings` | `/api/board-background`, portal | Column not in any SQL. |
| `scheduled_posts` columns | `/api/late/schedule-post` writes `post_id`, `client_id`, `late_post_id`, `account_ids`… | The archive `create-posts-tables.sql` shape (`post_data`, `week_index`…) doesn't match; real shape unverified. |
| `contact_submissions` | only a code comment in `/api/contact` | Contact form doesn't store anything. |

### Looks unused

- `subscriptions_backup_20260203` (migration 001) and `subscriptions_backup_pre_trial` (archive) — backups.
- `brand_insights`, `unscheduled_posts` (archive SQL) — no code uses them.
- `social_connections`, `late_profiles` — see above.
- Supabase Edge Functions `supabase/functions/generate-plan` and `swap-photo-caption` have no caller in `src/`
  (the app uses `/api/autopilot/generate-plan` and `/api/autopilot/plans/[planId]/swap-photo`); unverified
  whether anything outside the app calls them.

---

## 3. Database triggers, functions and RLS

### Triggers and functions

| Name | On | What it does | Source |
|---|---|---|---|
| `calendar_post_versions_trg` → `record_calendar_post_version()` | `calendar_scheduled_posts`, BEFORE INSERT/UPDATE | Writes `post_versions`, bumps `caption_version`, sets `caption_changed_after_send`, inserts `post_edited` / `post_published_stale` notifications. Never blocks a save (errors → warning). | 042 |
| `update_updated_at_column()` | `workflow_templates`, `post_approval_steps`, `media_gallery`, `content_events`, `autopilot_plans`, `autopilot_candidates` | Sets `updated_at` on update | Defined in archive `create-tags-schema.sql`; used by 008–014 |
| `assign_freemium_tier_to_new_users()` | trigger on `auth.users` (name not recorded) | No-op since 022 (subscriptions now come from Stripe) | 004, 005, 022 |
| `handle_new_user()` / `on_auth_user_created` | `auth.users` insert | Creates the `user_profiles` row (unverified that this is the live version) | archive `user-profiles-schema.sql`, `fix-signup-trigger-simple.sql` |
| `purge_competitor_research_data(retention_days)` | RPC, service role only | Strips captions/images from reports older than 90 days, deletes cache older than 7 days | 040; called in `lib/competitor-research/run.ts` |
| `apply_ai_credit_purchase(session_id, user_id, credits, amount_total, currency)` | RPC, service role only | Records a Stripe checkout in `ai_credit_purchases` and adds its credits to `user_profiles.ai_credits_purchased`, once; returns false for a repeat | 043; called by `addPurchasedCredits` (`lib/subscriptionHelpers.ts`) |

`purge_competitor_research_data` and `apply_ai_credit_purchase` are the only `.rpc()` calls in the code.

### Which Supabase client, and when RLS matters

| Client | Made by | RLS? | Used for |
|---|---|---|---|
| Service role ("admin") | `createSupabaseAdmin()` in `src/lib/supabaseServer.ts` (`NEXT_SUPABASE_SERVICE_ROLE`) | **Bypassed** | Crons, webhooks, portal and approval-link routes (no logged-in user), history, notifications, and many agency routes after an ownership check |
| User token | `createSupabaseWithToken()` via `requireAuth` / `requireClientOwnership` (`src/lib/authHelpers.ts`) | Applies | Most agency API routes |
| Cookie session | `createSupabaseServer()` | Applies | OAuth callbacks |
| Browser | `src/lib/supabaseClient.ts` (anon key) | Applies — the only guard | Direct reads in pages/components (`subscriptions`, `user_profiles`, …) |

- Typical policy: `client_id IN (SELECT id FROM clients WHERE user_id = auth.uid())`.
- **With the service role there is no safety net.** Any route that uses `createSupabaseAdmin()` for agency
  data must check ownership first (`requireClientOwnership`) or resolve a portal/approval token.
- Tables with RLS on and **no** policies are service-role only (fine, by design): `portal_members`,
  `portal_login_codes`, `portal_member_sessions`, `comment_mentions`, `approval_watchers`,
  `zernio_webhook_events`, `competitor_account_cache`, `research_api_usage`.
- `post_versions` has a SELECT policy only; writes happen in the trigger (SECURITY DEFINER) and via the
  service role.
- **No RLS in their migration:** `post_approval_history` (017) and `subscriptions_backup_20260203` (001).
  If RLS is also off in the live database, anyone with the public anon key could read them. Check in Supabase
  (Authentication → Policies).
- RLS state for the pre-migration tables (`clients`, `calendar_*`, `subscriptions`…) was set by archive SQL
  and is unverified; check the live policies before changing how those tables are read from the browser.

---

## 4. Storage

| Bucket | Paths | Written by | Notes |
|---|---|---|---|
| `media` | `uploads/<time>-<name>` | `/api/upload-presigned-url`, `/api/upload-media`, `/api/upload-image` (`uploads/<userId>-…`), `/api/media-gallery` | Main bucket for post media. Auto-created as public by `/api/upload-presigned-url` if missing. |
| `media` | `uploads/ingest/<clientId>/…` | `/api/ingest/media` | Ingest pipeline images |
| `media` | `uploads/oneonethree-assets/…` | `scripts/oneonethree-autopost/upload-asset.mjs` | Script assets |
| `media` | `brand-kits/<clientId>/fonts/…` | `/api/clients/[clientId]/brand-kit/font` | Brand kit font files |
| `media` | `playable/<sha1>.mp4` | `src/lib/playableVideo.ts` | Playable copies of videos |
| `media` | `email-thumbnails/`, `video-frames/` | `src/lib/emailMedia.ts` | Images used in emails |
| `client-logos` | `<clientId>-<time>-<name>` | `/api/clients/[clientId]/logo`, `/api/portal/brand-logo` | Client logos |
| `client-logos` | `company-logos/<userId>-…` | `/api/user/logo` | Agency logo |
| `client-logos` | `board-backgrounds/<clientId>-…` | `/api/board-background` | URL saved in `clients.portal_settings.board_background` |
| `portal-uploads` | `<time>-<name>` | `/api/portal/upload` | Client portal uploads (`client_uploads.file_url`) |
| `brand-documents` | `<clientId>/<time>-<rand>.<ext>` | `/api/clients/[clientId]/brand-documents` | Uploaded with the user's token, so storage policies apply |
| `preview-shares` | `<token>/<slot>.<ext>` | `/api/preview-share` | Public social-preview share images |

- Buckets other than `media` are not created by code; they were made by hand (settings unverified). All
  code uses `getPublicUrl`, so these buckets are expected to be public.
- **Vercel Blob:** nothing uploads there any more (see 1.7). Old URLs may remain in `media_gallery` and older
  post rows. `@vercel/blob` is only used to try deleting old files.
- Zernio keeps its own copy of every media file it publishes; deleting from our buckets doesn't affect posts
  already sent.

---

## 5. Migrations log

All migrations are run **by hand** in the Supabase SQL editor; nothing runs them automatically. There are two
files numbered 017.

| # | File | What it does | Run in production? |
|---|---|---|---|
| 001 | `001-backup-subscriptions.sql` | Copies `subscriptions` to `subscriptions_backup_20260203` | Assumed yes (not recorded before Dec 2026) |
| 002 | `002-add-trial-columns.sql` | Trial columns + indexes on `subscriptions` | Assumed yes (not recorded before Dec 2026) |
| 003 | `003-migrate-freemium-to-trial.sql` | Moves freemium users to a 30-day trial (data change) | Assumed yes (not recorded before Dec 2026) |
| 004 | `004-update-trigger-for-trial.sql` | Sign-up trigger function creates trial subscriptions | Assumed yes (not recorded before Dec 2026) |
| 005 | `005-rollback.sql` | **Emergency rollback of 002–004. Don't run.** | Assumed no (rollback only) |
| 006 | `006-add-onboarding-checklist.sql` | Onboarding checklist columns + policy on `user_profiles` | Assumed yes (not recorded before Dec 2026) |
| 007 | `007-add-connect-social-checklist.sql` | `checklist_connect_social` on `user_profiles` | Assumed yes (not recorded before Dec 2026) |
| 008 | `008-multi-party-portal.sql` | `portal_parties`, `workflow_templates`, `post_approval_steps`, `post_comments`; columns on calendar posts and `client_uploads` | Assumed yes (not recorded before Dec 2026) |
| 009 | `009-portal-performance-indexes.sql` | Indexes on `client_uploads` and `calendar_scheduled_posts` | Assumed yes (not recorded before Dec 2026) |
| 010 | `010-upload-review-notes.sql` | `client_uploads.review_notes` | Assumed yes (not recorded before Dec 2026) |
| 011 | `011-media-gallery.sql` | `media_gallery` table | Assumed yes (not recorded before Dec 2026) |
| 012 | `012-content-events.sql` | `content_events` table | Assumed yes (not recorded before Dec 2026) |
| 013 | `013-autopilot-plans.sql` | `autopilot_plans`; autopilot columns on `clients` and calendar posts | Assumed yes (not recorded before Dec 2026) |
| 014 | `014-autopilot-v2-swipe.sql` | `autopilot_candidates`, `content_preferences` | Assumed yes (not recorded before Dec 2026) |
| 015 | `015-media-gallery-nullify-fk-on-delete.sql` | Foreign keys to `media_gallery` become ON DELETE SET NULL | Assumed yes (not recorded before Dec 2026) |
| 016 | `016-carousel-support.sql` | `media_urls` on post tables, `carousel_group_id` on `client_uploads` | Assumed yes (not recorded before Dec 2026) |
| 017 | `017-carousel-order.sql` | `client_uploads.carousel_order` | Assumed yes (not recorded before Dec 2026) |
| 017 | `017-post-approval-history.sql` | `post_approval_history` table (no RLS) | Assumed yes (not recorded before Dec 2026) |
| 018 | `018-regional-context.sql` | `regional_holidays` table + NZ holiday seed data | Assumed yes (not recorded before Dec 2026) |
| 019 | `019-client-uploads-target-time.sql` | `client_uploads.target_time` | Assumed yes (not recorded before Dec 2026) |
| 020 | `020-agency-notifications.sql` | `agency_notifications` table | Assumed yes (not recorded before Dec 2026) |
| 021 | `021-paid-ad-copy.sql` | Ad-copy columns on `autopilot_candidates`, `clients.ad_copy_settings` | Assumed yes (not recorded before Dec 2026) |
| 022 | `022-disable-auto-trial-signup.sql` | Sign-up trigger stops creating subscriptions | Assumed yes (not recorded before Dec 2026) |
| 023 | `023-post-target-platforms.sql` | `calendar_scheduled_posts.target_platforms` | Assumed yes (not recorded before Dec 2026) |
| 024 | `024-fix-approval-link-comment-type.sql` | Relabels approval-link comments to `calendar_scheduled` (data fix) | Assumed yes (not recorded before Dec 2026) |
| 025 | `025-autopilot-drafts.sql` | Draft columns on `autopilot_candidates` | Assumed yes (not recorded before Dec 2026) |
| 026 | `026-brand-tone-of-voice.sql` | `clients.brand_tov*` columns | Assumed yes (not recorded before Dec 2026) |
| 027 | `027-caption-feedback.sql` | `client_caption_rules`; feedback columns | Assumed yes (not recorded before Dec 2026) |
| 028 | `028-agent-media-selection.sql` | `clients.agent_media_ids` | Assumed yes (not recorded before Dec 2026) |
| 029 | `029-ai-credit-usage-metadata.sql` | `ai_credit_usage.metadata` | Assumed yes (not recorded before Dec 2026) |
| 030 | `030-portal-members.sql` | `portal_members`, `portal_login_codes`, `portal_member_sessions`, `comment_mentions`; reply/member columns on `post_comments` | Assumed yes (not recorded before Dec 2026) |
| 031 | `031-brand-kits.sql` | `client_brand_kits` | Assumed yes (not recorded before Dec 2026) |
| 032 | `032-caption-library.sql` | `client_caption_libraries` | Assumed yes (not recorded before Dec 2026) |
| 033 | `033-caption-library-auto-import.sql` | `dismissed_handles` for auto-imported @handles | Assumed yes (not recorded before Dec 2026) |
| 034 | `034-client-analytics.sql` | `client_analytics`; `analytics_insights` notification type | Assumed yes (not recorded before Dec 2026) |
| 035 | `035-client-reports.sql` | `client_reports`; `monthly_report_ready` type | Assumed yes (not recorded before Dec 2026) |
| 036 | `036-comments-and-feed-checker.sql` | `client_comments`, `zernio_webhook_events`, `client_feed_checks`; `first_comment*` on calendar posts; feed agent columns on `clients` | Assumed yes (not recorded before Dec 2026) |
| 037 | `037-ad-comments.sql` | `client_ad_posts`; ad columns on `client_comments` | Assumed yes (not recorded before Dec 2026) |
| 038 | `038-approval-watchers.sql` | `approval_watchers` | Assumed yes (not recorded before Dec 2026) |
| 039 | `039-competitor-research.sql` | `competitor_accounts`, `competitor_research_reports`, `clients.research_profile` | Assumed yes (not recorded before Dec 2026) |
| 040 | `040-competitor-research-scale.sql` | `competitor_account_cache`, `research_api_usage`, queue columns, `purge_competitor_research_data()` | Assumed yes (not recorded before Dec 2026) |
| 041 | `041-recover-approval-comments.sql` | Allows `portal_upload` comments; backfills lost feedback into `post_comments` | Assumed yes (not recorded before Dec 2026) |
| 042 | `042-post-version-history.sql` | Version-history columns, `post_versions`, history trigger, new notification types | Assumed yes (not recorded before Dec 2026) |
| 043 | `043-ai-credit-purchases.sql` | `ai_credit_purchases`, function `apply_ai_credit_purchase` (bought credits added once per checkout), makes sure `user_profiles.ai_credits_purchased` exists | **Not yet — run by hand** |
| 044 | `044-zernio-media-preparations.sql` | `zernio_media_preparations` (cache of Instagram video compression). Until run, compression still works but isn't cached between requests | **Not yet — run by hand** |

Tables older than 001 (`clients`, `projects`, `posts`, `calendar_*`, `scheduled_posts`, `subscriptions`,
`user_profiles`, `client_uploads`, approval tables, tags…) were made with the loose SQL files now in
`docs/archive/sql/`. **Never re-run those files** — several drop policies, disable RLS or recreate tables.

### How to add a migration

1. Name it with the next number: `migrations/043-short-name.sql` (check no other branch took it).
2. Start with a comment block: what it does, why, "Run by hand in Supabase. Safe to run multiple times."
3. Make it idempotent: `CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, `CREATE INDEX IF NOT EXISTS`,
   `DROP ... IF EXISTS` before re-creating constraints/triggers, `DO $$ ... IF NOT EXISTS (pg_policies) $$` for policies.
4. Turn on RLS for new tables and add a policy (or leave none on purpose for service-role-only tables, and say so).
5. Where practical, make the code cope if it hasn't been run yet (see `isMissingSchema` in
   `src/lib/postHistory.ts` and `ANALYTICS_SETUP_MESSAGE` in `src/lib/analytics/store.ts`).
6. Update this file in the same change: the table rows in section 2, any flow in section 1, and a new row in
   the log above with "No — waiting to be run".
7. After it has been run in the Supabase SQL editor, change that row to "Yes — <date>".
