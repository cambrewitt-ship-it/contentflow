# ContentFlow — notes for AI assistants and contributors

The owner is not a developer: explain what changed and what it means for users in plain English.

## Read the docs before touching code, and keep them current

The living docs are in `docs/`. They're how the next session learns what this one did, so updating
them is part of every change, not a follow-up. Code is the source of truth: if a doc disagrees with
the code, fix the doc in the same change.

| Doc | Read it when | Update it (same commit) when |
|---|---|---|
| `docs/ARCHITECTURE.md` | Starting any task; before writing a helper (check "Shared helpers you must reuse") | You add a service, folder, cron, env var or shared helper |
| `docs/DATA.md` | Touching the database, a table, or anything that creates, moves, approves or sends posts | You add/change a table, column, trigger, bucket or data flow; a migration is run in Supabase (mark it in the migrations log) |
| `docs/DECISIONS.md` | Before changing or "cleaning up" something that looks odd | You make a choice a later session might undo (next free number at the top of the file) |
| `docs/BUGS.md` | Debugging anything (has it happened before?); before changing a listed fragile area | You fix a bug (add an entry), or find one you don't fix (add it under Open) |
| `docs/CHANGELOG.md` | You need recent history | Any user-visible change or fix: one plain-English line |

- Reuse before you write: search for an existing helper before adding a new one.
- Every API route checks access itself (`requireAuth`/`requireClientOwnership`, a share token, the cron secret or a
  webhook signature): the middleware only rate-limits `/api/` (docs/DECISIONS.md D-036). A route without a check is open to anyone.
- `docs/archive/` is old notes, SQL and scripts kept for reference. Often wrong: never follow it as
  current, never run anything from it. Setup guides that are still current live in `docs/setup/`.
- Feature rules stay in the sections below. Keep this file to rules; put detail in `docs/`.

## Checks that must pass

Run these before committing. GitHub runs the same on every push and pull request (`.github/workflows/ci.yml`).

- `npm test` — unit tests (Vitest; `src/**/*.test.ts`, next to the code they test). When you change logic
  that matters (scheduling, time zones, public routes, captions, credits), add or update a test. Keep that
  logic in `src/lib/` rather than inside a route file, so it can be tested (e.g. `src/lib/zernioSchedule.ts`).
- `npm run typecheck` — fails on any **new** TypeScript error. The app has old errors, listed per file in
  `scripts/type-errors-baseline.json`; never raise the baseline to get a pass. After fixing old errors, run
  `npm run typecheck -- --update`. This matters because `next build` ignores type errors (`next.config.ts`).
- `npm run lint` — ESLint; errors fail, warnings don't.
- `npm run build` — CI builds with placeholder env vars (see the workflow).

## LATE is now Zernio

Our social media posting/connection provider **LATE (getlate.dev) has been renamed
to Zernio**. They are the same service. The codebase still uses the old name
everywhere, and that is intentional for now — don't treat "LATE" and "Zernio" as
two different integrations:

- API routes live under `src/app/api/late/*` (connect, OAuth callbacks, posts, media, accounts).
- The API key env var is `LATE_API_KEY`; `late_profile_id` on `clients` is the Zernio profile id.
- Requests go to `https://getlate.dev/api/v1/...`.
- `late-proxy/` is the proxy for the same API.

When reading Zernio's docs, map them onto these LATE names. Don't rename routes,
env vars or database columns as a side effect of other work; if the API base URL
or env var is ever switched to Zernio's, do it as one deliberate change across
the whole codebase (and Vercel env vars).

## Colour palette

- The app is blue-spectrum only (navy → blue → sky → cyan, tokens in `src/app/globals.css`) with **subtle**
  orange accents (`--color-brand-orange`, e.g. AI sparkle icons). No purple, violet, indigo, fuchsia or pink
  in the UI — the AI gradient (`bg-gradient-ai`) is blue → cyan. Green/red/amber stay for status only.
- Exceptions: Instagram's own brand gradient on its logo badges/story ring, and the Design Studio colour
  presets (they're for clients' designs, not the app's look).
- Stored colour keys stay for compatibility: calendar event colour `'purple'` now renders as "Sky".

## Social account connections (OAuth)

- The connect routes (`connect-platform`, `connect-facebook`) ask Zernio for an
  auth URL with a `redirect_url` pointing at `/api/late/oauth-callback` or
  `/api/late/facebook-callback`.
- Zernio returns to that callback with `connected=<platform>` (plus `profileId`,
  `username` when available) or `error`/`error_description`. Don't require
  other params.
- The callbacks never redirect straight to an auth-protected page: every outcome
  goes through the public `/oauth/complete` page (`oauthCompleteUrl` in
  `src/lib/returnPath.ts`). It forwards signed-in users to the dashboard and
  shows the result to browsers without a session (e.g. the Instagram/Facebook
  in-app browser), so connecting an account never ends on the login screen.
  Keep it that way for any new platform callback, and keep `/oauth/complete` in the public pages list
  (`src/lib/publicRoutes.ts`, pinned by its test). The callbacks are API routes, which the middleware never login-checks.
- Accounts are named with `src/lib/socialAccounts.ts` (Zernio sends `displayName`/`username`, not `name`):
  overview tiles, `/connect-platforms`, calendar Schedule buttons, the post modal, Content Suite and approval emails.
  A client can have two accounts on one platform, so select/schedule by account `_id`, never by platform.
- Scheduling to several accounts at once (Facebook + Instagram, etc.): the calendar toolbar, the calendar post modal
  and Content Suite let you tick one or more accounts, and `/api/late/schedule-post` sends **one** Zernio post with
  all of them in `platforms[]`. Platforms publish independently: the route returns `failedPlatforms` (with Zernio's
  reason) for any account Zernio didn't take, and a readable `error` when Zernio rejects the whole post. A calendar
  post sent to platforms one at a time has a Zernio post per send (`scheduled_posts`): moving or deleting it must go
  through `zernioPostIdsForPost` / `deleteZernioPosts` (`src/lib/lateReschedule.ts`) so none is left behind.
- Instagram refuses videos over 300MB (Stories 100MB). `schedule-post` compresses Instagram's copy first with Zernio
  **v2** media preparation (`prepareInstagramCopies`, `src/lib/zernio/mediaPreparation.ts`; never v1 `/v1/media/prepare`,
  which refuses over 200MB) and sends it as that account's `customMedia`; other platforms keep the original. A long
  encode answers 202 `media_preparing`: call the route from the browser with `postToSchedule` (`src/lib/schedulePostClient.ts`),
  never plain `fetch`. Any new code that publishes video to Zernio should do the same (docs/DECISIONS.md D-038).
- `ConnectedAccountsList` (overview + `/connect-platforms`) lists each account with Remove →
  `POST /api/late/disconnect-account` → Zernio `DELETE /v1/accounts/{id}` (only accounts on the client's own
  profile; Zernio keeps it 1h, reconnecting in that window restores it with its scheduled posts).

## Design Studio (image editor) and Brand Kits

- The in-app image editor is called **Design Studio** in the UI (never "Canva" —
  it's our own Fabric.js editor). Code: `src/components/image-editor/`; open it via
  `LazyImageEditor` from `@/components/image-editor`. Entry points: Content Suite
  (Design Studio button, thumbnail "Design" bar, "Design this photo" on the preview),
  Create Post ("Design" button) and the calendar post modal.
- Each client has a **Brand Kit** (logos, colours, heading/body fonts incl. uploaded
  font files, uploads library): table `client_brand_kits` (migrations/031-brand-kits.sql,
  run by hand in Supabase), API `/api/clients/[clientId]/brand-kit` (+ `/font` for
  font files, stored in the `media` bucket under `brand-kits/`). UI:
  `src/components/brand-kit/` — on the client dashboard and in the editor's Brand tab.
- Uploaded fonts are loaded with the FontFace API (CSP `font-src` doesn't allow
  storage URLs). Previews of a font in the DOM need `fontPreview()` from
  `image-editor/fonts.ts`, because globals.css forces the UI font (Geist) on `*` with `!important`.

## Caption @mentions and #hashtags

- Caption boxes use `CaptionTextarea` (`src/components/caption-library/`), a drop-in for
  `Textarea`/`textarea` (pass `clientId`, `unstyled` for a plain textarea). Typing `@` or `#`
  opens suggestions from the client's **caption library** — accounts to tag and hashtag sets
  (table `client_caption_libraries`, migrations/032-caption-library.sql, run by hand in Supabase;
  API `/api/clients/[clientId]/caption-library`) — plus handles/hashtags found in the client's
  past captions, and optional AI hashtag ideas (`/suggest-hashtags`, 1 AI credit).
- Neither Meta nor Zernio offers user or hashtag search. Instagram accounts the client hasn't used yet are found
  with "Search Instagram for …" in the @ menu (`/caption-library/search-accounts`, `src/lib/captionAccountSearch.ts`):
  Apify's Instagram Search Scraper (`APIFY_API_TOKEN`, ~$0.003/result, with `enhanceUserSearchWithFacebookPage` on,
  so results carry the linked Facebook Page name; several seconds, so only on click/Enter —
  never per keystroke) plus a Business Discovery exact-handle check (Competitor Research's IG account, respects its
  shared rate-limit budget). A picked result is saved to the caption library (its Facebook Page name, when there is one, becomes
  the account's Facebook name). Hashtags have no live lookup. Captions stay
  plain text: an account inserts `@instagramhandle` (a real tag on Instagram). Facebook can't tag
  via the API, so `withFacebookCaptions` (`src/lib/captionLibraryServer.ts`) sends Facebook a
  `customContent` caption with saved handles swapped for the account's Facebook name. Any new
  code that publishes to Zernio should do the same.
- The library is managed in "Accounts & Hashtags" on the client dashboard, or from the menu's
  "Manage" row. Portal (client-facing) caption boxes aren't wired up — the API is agency-only.
- Handles are saved automatically: every `@handle` in the client's past captions (calendar tables,
  plus posts made directly on Instagram, read from Zernio's `GET /v1/analytics?source=external`
  at most daily, after the GET response) becomes an account. Deleted ones go in `dismissed_handles`
  so they aren't re-added (migrations/033-caption-library-auto-import.sql). Logic lives in
  `src/lib/captionLibraryServer.ts`. Zernio analytics needs the Analytics add-on on legacy plans
  (402 otherwise — shown in the manager, not an error).

## Analytics and the learning loop

- Results come from Zernio's Analytics API (`src/lib/analytics/zernio.ts`: post list with metrics,
  best times, dashboard). Usage-based Zernio plans include it; 402 = no analytics (shown, not an error).
- Each client has a snapshot in `client_analytics` (migrations/034-client-analytics.sql, run by hand):
  a year of published posts with metrics (incl. posts made directly on the platforms), best times,
  computed insights and weekly AI recommendations. `src/lib/analytics/store.ts` refreshes it when
  older than 6h — after the response (`runAfterResponse`), never inline in AI prompts.
- `src/lib/analytics/insights.ts` turns results into "what works" (format, day/time, caption length,
  hashtags, top/weak posts, trend). Findings only claim a difference with 3+ posts per side and a
  15%+ gap. `formatPerformancePrompt` feeds them into caption generation (`/api/ai` via
  `getBrandContext().performance`), the Content Agent (context briefing + best-time `suggested_time`)
  and `regenerateCaption`. New AI writing paths should include `getPerformancePrompt(clientId)`.
- UI: Analytics page (`/dashboard/client/[clientId]/analytics`, `src/components/analytics/`),
  results in the calendar post modal (`PostResults`, by `late_post_id`), and the agency overview on
  `/dashboard` (`/api/analytics/portfolio`: status strip per client + "Needs attention").
  Recommendation buttons open the Content Agent with `?brief=`.
- Visuals: the Analytics page has tabs (Overview / When to post / What to post / Posts; deep-link with `?view=`).
  Charts are hand-built SVG in `src/components/analytics/charts.tsx` (day × hour heatmap, activity calendar,
  donut, weekday columns, post timeline, sparkline); data shaping in `src/lib/analytics/visuals.ts` (platform/format
  colours are fixed per entity). The analytics GET also returns `posts` (the snapshot's year, captions trimmed) and
  `bestTimes` for these. The client overview shows `AnalyticsOverview` (30-day KPIs + sparklines, best-time heatmap,
  platform split, top post).
- Audience (Analytics "Audience" tab, `src/components/analytics/AudienceView.tsx`; logic in `src/lib/analytics/audience.ts`):
  Zernio's `GET /v1/analytics/{instagram|facebook|linkedin|tiktok|youtube}/demographics` (entries are `{dimension, value}`;
  Instagram needs 100+ followers and is read twice — `follower_demographics` and `engaged_audience_demographics`; Facebook
  has country/city only since Meta dropped Page age/gender; LinkedIn is company pages only). Stored on the snapshot as
  `insights.audience` (no extra table), re-read at most daily inside `refreshSnapshot`. The **most engaged audience
  persona** ("Meet Sarah") is AI-written by `generatePersona` from engaged demographics + results + best times + comments,
  after the response and weekly (`refreshPersona`); `formatAudiencePersonaPrompt` adds it to `getPerformancePrompt`, so
  captions and the Content Agent write for that person. Top fans come live from `client_comments` (`getTopFans`).
  "Why {name}?" (`AudienceEvidence.tsx`) charts the data behind each claim — engaged vs all-followers shares with an
  engagement index, Zernio best times, format results, comment sentiment/questions — with takeaways computed from the
  numbers. The rules that pick the facts live in `audienceFacts.ts` (browser-safe), shared by the AI brief and the UI.
  The client overview shows a persona strip linking to `?view=audience`.
- `/api/cron/weekly-insights` (GitHub Actions, Monday NZ morning) refreshes every connected client,
  writes recommendations and sends an `analytics_insights` notification.

## Keeping calendars filled, and monthly reports

- "Keep the calendar filled" (`autopilot_settings.fill_gaps`, Agent Settings): `/api/cron/fill-gaps`
  (daily, GitHub Actions) checks each opted-in client's next 7 days against
  `posting_preferences.posts_per_week` and, if short, runs the Content Agent for that window with a
  brief built from the analytics (`src/lib/autopilot-gapfill.ts`). Skips clients with a plan waiting
  or run in the last 3 days, or without enough AI credits. The engine's own "plan ready"
  notification/email tells the manager.
- Monthly client reports: `client_reports` (migrations/035-client-reports.sql), built by
  `src/lib/analytics/reports.ts` (month totals from Zernio, the month's posts from the snapshot, an
  AI-written plain-English summary), frozen per month with a `share_token`. Public page
  `/report/[token]` + `/api/reports/[token]` (`/report/` is a public page prefix in `src/lib/publicRoutes.ts`; the API checks the token; noindex), printable
  to PDF. Agency UI: "Monthly reports" card on the Analytics page. `/api/cron/monthly-reports` builds
  last month's for every connected client on the 1st and sends a `monthly_report_ready` notification.

## Comments inbox and the Feed Checker

- Zernio's Comments API (`src/lib/zernio/api.ts`) feeds `client_comments` (migrations/036-comments-and-feed-checker.sql):
  synced per client (`src/lib/comments/sync.ts`, at most every 10 min on view + cron) and pushed in real time
  by the `comment.received` webhook at `/api/late/webhook` (public; HMAC secret derived from `LATE_API_KEY`
  in `src/lib/zernio/webhook.ts`; the app registers the webhook itself — `ensureZernioWebhookOccasionally` after
  dashboard/Comments page loads, and the Feed Checker cron — production only, no user setup).
- `src/lib/comments/store.ts`: AI triage (sentiment, category, reply + private-reply drafts in the brand's voice),
  actions (reply, private DM, hide/unhide, like/unlike, delete, done), `autoModerate` (Feed Checker settings), and the
  audience summary that `getPerformancePrompt` adds to every AI prompt ("questions people keep asking").
  UI: `/dashboard/client/[clientId]/comments` (`src/components/social-comments/`), comments in the calendar post modal,
  keyword auto-DMs (Zernio comment automations), counts in the dashboard "Needs attention".
- Feed Checker (`src/lib/feedChecker/check.ts`, `/dashboard/client/[clientId]/feed-checker`, settings in
  `clients.feed_agent_settings`): checks recent Facebook/Instagram posts and the next 7 days of calendar posts for
  spelling/grammar/tone of voice and "link in comments" with no link; posts pending "first comments"
  (`calendar_scheduled_posts.first_comment`: Zernio's `firstComment` on Facebook at scheduling, the checker on
  Instagram); hides spam/abuse or all negative comments and likes positive ones (❤️ reply fallback where likes
  aren't allowed — Meta's API has no "love" reaction and Instagram comment likes are restricted). Facebook captions
  the app published can be fixed in place (`POST /v1/posts/{id}/edit`); Instagram captions can't be edited.
  `/api/cron/feed-checker` runs 3×/day.
- Ad comments (dark posts, boosted posts) without an ad account connection: `comment.received` carries `comment.ad`,
  so the webhook flags them (`client_comments.is_ad`), records the ad post in `client_ad_posts`
  (migrations/037-ad-comments.sql) and backfills its whole thread with the Page/Instagram connection
  (`syncAdThread`); tracked ad posts re-sync with every comments refresh. Ads can also be added by pasting a
  Facebook post link/ID (`/api/clients/[clientId]/comments/ad-posts`). Zernio's own ad listing (`platform=metaads`,
  `/v1/ads/...`) needs a Meta Ads connection, which the app doesn't have.
- Cron routes, like all API routes, aren't login-checked by the middleware; they're guarded by `rejectUnauthorizedCron`
  (`src/lib/cronAuth.ts`): production requires `CRON_SECRET`.

## Competitor Research

- Sidebar → Engage → Competitor Research (`/dashboard/client/[clientId]/competitor-research`,
  `src/components/CompetitorResearch*.tsx`, logic in `src/lib/competitor-research/`). Setup and env vars:
  `docs/setup/COMPETITOR_RESEARCH_SETUP.md`; tables in migrations/039 and 040 (run by hand in Supabase).
- Each client has a niche profile (`clients.research_profile`: category, location, language, keywords, trend search
  on/off) and up to 15 tracked Instagram/TikTok accounts (`competitor_accounts`). A run (`runCompetitorResearch`,
  continued with `after()`) pulls 90 days of posts, ranks them against each account's own median, has the vision
  model read the top posts, adds OpenAI web-search trends, and writes insights + post ideas in the client's voice
  (`competitor_research_reports`). Ideas go to the calendar as unscheduled text drafts. 5 credits/run, 1/search.
- Instagram = Graph API Business Discovery through ContentFlow's own IG account (`INSTAGRAM_RESEARCH_*`), one shared
  rate limit: accounts are cached a day for all clients (`competitor_account_cache`), Meta's usage headers are
  recorded (`research_api_usage`) and runs queue above 80% instead of failing. TikTok = Apify (`APIFY_API_TOKEN`),
  optional. Competitor captions/images are stripped from reports after 90 days (`purge_competitor_research_data`).
- `/api/cron/competitor-research` starts queued runs and purges old data; queued runs also start on page visits.

## Approval update emails ("Notify by email")

- Calendar action bar → "Notify by email" (`src/components/ApprovalNotifyButton.tsx`): per-client list of
  addresses (typed, or picked from portal members / the agency owner) in `approval_watchers`
  (migrations/038-approval-watchers.sql, run by hand). API `/api/clients/[clientId]/approval-watchers`.
- `notifyApprovalWatchersAfterResponse` (`src/lib/approvalWatchers.ts`) emails them (Resend,
  `sendApprovalUpdateEmail`) after the response on: portal approve/improve/reject/clear (`/api/portal/approvals`),
  approval links (`/api/approval-sessions/submit-approval`), pipeline steps (`/api/portal/approve-step`), agency
  status changes (`/api/posts/[postId]/approval-status`), comments (`/api/posts/[postId]/comments`) and portal
  date/time moves (`PATCH /api/portal/calendar`). Agency drag-moves in the calendar don't email. The person who made
  the change is never emailed. Emails list the connected account names (live from Zernio `listAccounts`; the
  post's platforms when set, else all connected). The portal "Improve" comment that echoes the status feedback is skipped (one email).
  Any new route that changes approval status should call it too.
- Post comments live in one place: `post_comments` (keyed by `post_id` + `post_type`: `calendar_scheduled` /
  `scheduled` / `portal_upload`), read by the calendar modal, the portal modal and the approval link page
  (`posts-by-token` returns each post's thread). Written approval feedback must go there via
  `recordFeedbackComment` (`src/lib/postComments.ts`) — `client_feedback` and `post_approvals.client_comments`
  are single values that later status changes overwrite, so feedback saved only there goes missing.
- Footer "Stop these emails" → public `/api/approval-watchers/unsubscribe` (checks its token itself).

## Post version history and "sent with this copy"

- Every change to a calendar post (caption, media, date/time, status, platforms) is a row in `post_versions`
  (migrations/042-post-version-history.sql, run by hand), written by the database trigger
  `record_calendar_post_version`, so no code path can skip it. Captions carry `caption_version`.
- **Who**: write calendar posts with `updateCalendarPost` / `updatePostRow` / `actorStamp` (`src/lib/postHistory.ts`)
  and a `PostActor` (`agencyActor(user)`, or `{ type: 'portal' | 'approval_link', name }`). Writes without the stamp
  show as "Unknown" in the history — any new route that changes a post should stamp it.
- **What went out**: `/api/late/schedule-post` takes `expectedCaption` (the caption the browser loaded) and returns
  409 `caption_changed` if the saved caption differs — never schedule from browser state alone. On success it saves
  `sent_caption`/`sent_caption_version`/`sent_at` and a `sent` history row. The approval link and portal send
  `expected_caption` with caption edits for the same reason.
- A caption change on a post Zernio already has goes to Zernio (`syncZernioCaptionAfterResponse`: `PUT /v1/posts/{id}`
  for every Zernio post made from it, all platforms resent, Facebook caption rebuilt). Published posts can't be edited
  that way, so `caption_changed_after_send` is set and the agency gets a `post_published_stale` notification; client-side
  caption edits notify `post_edited` (both from the trigger, link `/calendar?post=<id>`, which opens the post).
- UI: `PostHistory` (`src/components/post-history/`) in the calendar post modal — word diffs (`src/lib/textDiff.ts`),
  "sent with version N" banner, compare any two versions. Live updates: the calendar polls `/api/calendar/changes`
  (8s, plus on focus) and shows `LiveChangeToasts`; the portal polls `/api/portal/changes` (10s) and reloads its posts.

## Marketing pages (home, /features, /social-preview)

- Cold traffic lands on `/social-preview/*`; the home page and `/features` pitch the product. All three render
  `PlatformFeatures` (`src/components/marketing/PlatformFeatures.tsx`): the "One tool instead of five" strip
  (Canva / ChatGPT / Meta Business Suite / email chains / reporting tools) and seven feature pillars with
  hand-built mockup visuals. `PLATFORM_FEATURE_LIST` feeds the schema.org `featureList`.
- When a feature ships, add it to the right pillar there so every landing page advertises it. Keep claims true to
  what the app does (e.g. the "Needs attention" chips match `/api/analytics/portfolio`).
