Last reviewed: 2026-12-21.

# Decisions

Why things are the way they are — **read before changing any of these.** Many of them look like mistakes,
leftovers or inconsistencies, but they were chosen on purpose, usually after something broke. If you think one
is wrong, raise it with the owner first, then change it as one deliberate piece of work (and add a new entry
that replaces the old one) — never as a side effect of another task.

Every entry below is backed by `CLAUDE.md`, a code comment or a commit message. Where the reason was never
written down, the entry says "Why: not recorded — inferred: …".

How to add an entry: copy the template, use the next free number (**D-039**, then bump this), keep it short and plain. When a decision is
replaced, don't delete the old entry — add "**Replaced by D-NNN**" to its title line and write the new one.

```
### D-NNN: <title>
- **Date:** YYYY-MM-DD (or "before <date>" if unknown)
- **Decision:** …
- **Why:** …
- **Don't:** what an agent might be tempted to do that would break this
- **Where:** file paths
```

Names: the posting provider **LATE** (getlate.dev) is now called **Zernio**; same service, code still says LATE.

---

### D-001: All social posting goes through LATE (now Zernio)
- **Date:** 2025-08-18
- **Decision:** Publishing, scheduling, account connections, analytics, comments and demographics all come from one provider, LATE/Zernio. Ayrshare and a direct Meta API route were tried first and removed.
- **Why:** not recorded — inferred: one API covers every platform, so the app doesn't need its own Meta/TikTok/LinkedIn app reviews and tokens. (Commit 381bb0b "Remove Ayrshare integration and replace with LATE API".)
- **Don't:** add direct Meta/Instagram/TikTok publishing calls, or bring back Ayrshare. (Competitor Research's read-only Instagram Business Discovery account is the one exception — see D-030.)
- **Where:** `src/app/api/late/*`, `src/lib/lateMedia.ts`, `src/lib/lateReschedule.ts`, `src/lib/zernio/`, `late-proxy/`

### D-002: The approval system still says `planner_scheduled`
- **Date:** 2025-10-05
- **Decision:** When the "planner" was renamed "Calendar", the approval system kept the post type value `planner_scheduled` for calendar posts. Separately, post comments use `calendar_scheduled` for the same posts (since 2026-09-23).
- **Why:** kept "for logical distinction" (commit 6291be0); the comment value was corrected because comments saved as `scheduled` never showed in the threads (commit 46cd02a, migration 024).
- **Don't:** "tidy up" either value. They are stored in the database; renaming them in code hides existing approvals and comments.
- **Where:** `src/types/approval.ts`, `src/app/api/approval-sessions/*`, `src/app/api/post-approvals/route.ts`, `src/lib/postComments.ts`

### D-003: Builds ignore TypeScript and ESLint errors
- **Date:** 2025-10-19 (TypeScript), 2025-10-23/27 (ESLint)
- **Decision:** `next.config.ts` sets `typescript.ignoreBuildErrors: true` and `eslint.ignoreDuringBuilds: true`.
- **Why:** Next.js 15.5.4 generated wrong `.js` import paths in its type files, which failed every build (commit f9b7b56); ESLint warnings were blocking Vercel deploys (commits 2e9d56c, db000ff). The app has since moved to Next.js 16 (Dec 2025) and the setting was never revisited, so the original bug may no longer apply.
- **Don't:** treat a passing build as proof the code type-checks — `npm run typecheck` (run in CI since 2026-12-21) blocks new type errors. Don't remove these flags as part of other work: years of hidden type errors may surface and block deploys. Remove them only in a dedicated change once `tsc` is clean.
- **Where:** `next.config.ts`

### D-004: Supabase service key is read from `NEXT_SUPABASE_SERVICE_ROLE`
- **Date:** 2025-10-23
- **Decision:** Server code reads the service-role key from `NEXT_SUPABASE_SERVICE_ROLE` (about 40 files). Two routes still read `SUPABASE_SERVICE_ROLE_KEY`.
- **Why:** routes were standardised on one name after client creation failed from the mismatch (commits c13bf4d, 98baab6). The two leftovers were never switched — not recorded why.
- **Don't:** rename the env var, or "fix" the two leftovers, without first checking which names are set in Vercel. Changing one without the other breaks the route in production.
- **Where:** `src/lib/supabaseServer.ts`; leftovers in `src/app/api/user/logo/route.ts`, `src/app/api/calendar/export-pdf/route.ts`

### D-005: No CSRF check in middleware
- **Date:** 2025-12-14
- **Decision:** CSRF protection is not run in `src/middleware.ts`; it is left to API routes.
- **Why:** middleware runs in the Edge Runtime, which doesn't support Node's `crypto` module, and the check caused errors there (comment in `src/middleware.ts`).
- **Don't:** re-enable `enhancedCSRFProtection` in middleware.
- **Where:** `src/middleware.ts`, `src/lib/csrfProtection.ts`

### D-006: Database migrations are run by hand, and code must work before they are
- **Date:** numbered migrations since 2026-02-08
- **Decision:** Schema changes are numbered SQL files in `migrations/` that the owner runs by hand in the Supabase SQL editor; each file says so and is written to be safe to run twice. New features keep working (with less functionality, or a clear "run migration N" message) until their migration is run.
- **Why:** not recorded — inferred: there is no migration runner (the `supabase/` folder only holds Edge Functions), so code can reach production before the SQL does. Commits 567aa1d, 2bae628, fefb2b8 and 348b4ac all build in this "works before the migration" fallback.
- **Don't:** assume a new table/column exists in production; don't edit an old migration that may already have run — add a new numbered file. Never run anything in `docs/archive/sql/`.
- **Where:** `migrations/`, e.g. the retry-without-new-columns logic in `src/lib/postHistory.ts`

### D-007: Built to fit Vercel's Hobby plan (uploads straight to storage, crons in GitHub)
- **Date:** 2026-05-06 / 2026-05-08
- **Decision:** Files upload from the browser straight to Supabase Storage with signed URLs (never through an API route). Scheduled jobs run from GitHub Actions, not Vercel cron. Some long AI jobs run as Supabase Edge Functions. Videos go to Zernio through its presigned upload (or by public URL), not a direct multipart upload.
- **Why:** Vercel API routes reject bodies over ~4.5MB ("413"), and moving off Vercel Blob/crons/long function limits allowed downgrading to Vercel Hobby (commits a304436, 04e3dd2). Zernio's direct `/v1/media` upload also only takes ~4.5MB, so every real video failed (commit 8e089f5).
- **Don't:** send files or base64 images through API route bodies; add `crons` or Pro-only settings to `vercel.json`; switch video uploads back to the direct Zernio upload.
- **Where:** `src/lib/blobUpload.ts`, `src/app/api/portal/upload/route.ts`, `src/lib/lateMedia.ts`, `.github/workflows/cron-*.yml`, `supabase/functions/`

### D-008: Logins are checked locally (`getClaims`), not with a call to Supabase per request
- **Date:** 2026-09-21
- **Decision:** API auth verifies the user's token with `supabase.auth.getClaims()` against cached keys.
- **Why:** calling `getUser()` on every request was exhausting Supabase's per-IP auth rate limit, causing sign-in errors (commit 49d1d4e).
- **Don't:** swap back to `getUser()` in shared auth helpers.
- **Where:** `src/lib/authHelpers.ts`, `src/lib/supabaseServer.ts`

### D-009: Fonts are self-hosted; uploaded brand fonts load through the FontFace API
- **Date:** 2026-09-22 (self-hosting), 2026-11-09 (brand fonts)
- **Decision:** App and Design Studio fonts are local files, not Google Fonts. Fonts clients upload to a Brand Kit are loaded with the FontFace API, and any DOM preview of a font uses `fontPreview()`.
- **Why:** Vercel builds failed fetching Google Fonts (commit 4ca70d8). The CSP `font-src` doesn't allow storage URLs, and `globals.css` forces the UI font on every element with `!important`, so previews must opt out (`CLAUDE.md`, commit 567aa1d).
- **Don't:** add `next/font/google`; add storage domains to `font-src` instead of using FontFace; remove the `!important` font rule to "fix" a preview.
- **Where:** `src/app/fonts/index.ts`, `src/components/image-editor/fonts.ts`, `src/app/globals.css`, `next.config.ts`

### D-010: Posts whose time has passed are scheduled one minute ahead
- **Date:** 2026-09-28
- **Decision:** If a post's time is now or in the past, it is sent to Zernio for one minute from now.
- **Why:** Zernio publishes past-due posts inside the request; an Instagram carousel takes ~90s, so our request was cut off, the calendar showed a failure while the post went live, and a retry posted it twice (commits 57b1202, 9f0955e).
- **Don't:** send `scheduledFor` in the past or "publish now" synchronously.
- **Where:** `src/lib/zernioSchedule.ts` (`PAST_DUE_BUFFER_MS`), used by `src/app/api/late/schedule-post/route.ts`

### D-011: OAuth links are built from the host the user is on, and the callbacks are public
- **Date:** 2026-09-28
- **Decision:** The return URL given to Zernio uses the request's own host, not `NEXT_PUBLIC_APP_URL`. The callback routes are public in middleware and read the session cookie themselves.
- **Why:** a host mismatch (e.g. `www.` vs bare domain) meant the session cookie wasn't sent, so users were bounced to login and "logged out" when connecting an account (commit fdf5918, `src/lib/requestAppUrl.ts`).
- **Don't:** hard-code the app URL for OAuth redirects; remove the callbacks from the middleware's public list.
- **Where:** `src/lib/requestAppUrl.ts`, `src/app/api/late/connect-platform/route.ts`, public lists in `src/lib/publicRoutes.ts` (used by `src/middleware.ts`)

### D-012: Content Agent runs cost 1 credit + 1 per post produced
- **Date:** 2026-09-29
- **Decision:** Agent runs are billed per candidate, not by tokens. Monthly credits reset on renewal and also lazily when a billing period has passed; the reset only happens if the last reset was before the boundary.
- **Why:** the agent loop resends the whole conversation each step, so token billing grew quadratically and charged hundreds of credits per run. The conditional reset stops webhook retries from wiping newer usage (commit 2cd3fec, comments in the files below).
- **Don't:** bill agent runs from token usage; make the reset unconditional; hard-code a credit estimate in the UI (use `estimateWorstCaseCredits()` — commit dc47eb1).
- **Where:** `src/lib/autopilot-agent/constants.ts`, `src/lib/subscriptionHelpers.ts`

### D-013: Text-only posts are allowed, but not on media-only platforms
- **Date:** 2026-10-05
- **Decision:** Posts can be saved and scheduled without media; Zernio gets no media items for them. Instagram, TikTok and YouTube are blocked with a clear message. Links in Post Notes are fetched server-side to write copy from the article, with an SSRF guard.
- **Why:** those platforms require media; the fetch guard (public IPs only, each redirect re-checked, timeout, size cap) stops the server being used to reach internal addresses (commit dff1c29).
- **Don't:** loosen the article fetcher's checks; send empty media items to Zernio.
- **Where:** `src/lib/articleFetcher.ts`, `src/app/api/late/schedule-post/route.ts`

### D-014: One place for AI model names, and `completionParams` for every call
- **Date:** 2026-10-15
- **Decision:** `AI_MODEL` (writing), `AI_MODEL_FAST` (bulk tagging) and `AGENT_MODEL` (Content Agent) are defined once. Calls use `completionParams()` to pick the right length/temperature/reasoning settings for the model.
- **Why:** newer reasoning models reject `max_tokens` and custom temperature, which made caption chat return 500 (commit 93f0893). The agent stays on a non-reasoning model because it needs function calling on Chat Completions (comment in `aiModel.ts`; commit e73e6e4). Competitor Research was moved onto the shared model too (commit 3868d74).
- **Don't:** hard-code a model name or `max_tokens` in a route; move the agent to a reasoning model without checking function-tool support.
- **Where:** `src/lib/aiModel.ts`, `src/lib/openaiParams.ts`

### D-015: Caption prompts — JSON output, brand voice decides tone, notes decide content
- **Date:** 2025-08-26, revised 2026-10-15
- **Decision:** Captions are requested as JSON. One brand-voice block goes first with a clear priority: brand voice decides how a caption sounds; Post Notes decide what it says. Voice examples are a style reference, not text to copy. No forced hashtags or invented urgency.
- **Why:** plain-text replies split multi-paragraph captions apart or lost short lines in the leakage clean-up (commit 0f8c040; comment above `parseCaptionsJson` in `src/app/api/ai/route.ts`). Post Notes were given top priority in Aug 2025 because they were being ignored (commit 20ea3bf).
- **Don't:** switch caption calls back to free text; reorder the prompt so examples or notes override the brand voice.
- **Where:** `src/app/api/ai/route.ts`, `src/lib/brandVoice.ts`

### D-016: Automated agents add posts through `/api/ingest`, never with the service key
- **Date:** 2026-10-27
- **Decision:** Scheduled drafting agents push posts with one bearer token (`INGEST_API_TOKEN`) that only reaches clients listed in `INGEST_ALLOWED_CLIENT_IDS`. Retries are de-duplicated by `external_id`.
- **Why:** so scheduled agents never hold the Supabase service key (commit 8895643, `src/lib/ingestAuth.ts`).
- **Don't:** give outside scripts the service key; drop the client allow-list.
- **Where:** `src/lib/ingestAuth.ts`, `src/app/api/ingest/*`

### D-017: Every social-connection result goes through the public `/oauth/complete` page
- **Date:** 2026-11-03
- **Decision:** OAuth callbacks never redirect straight to a logged-in page; they go to `/oauth/complete`, which forwards signed-in users and shows the result to anyone else. Callbacks accept Zernio's `connected=<platform>` (plus optional `profileId`, `username`) and don't require other params.
- **Why:** connections often finish in Instagram/Facebook's in-app browser, which has no session, so users ended on the login screen; and successful connections were rejected for "missing parameters" (`CLAUDE.md`, commits 815fcf7, b843cd0).
- **Don't:** redirect a callback to `/dashboard/...` directly; add required params; remove the callbacks or `/oauth/complete` from the middleware's public lists. New platform callbacks must follow the same path.
- **Where:** `src/app/api/late/oauth-callback/route.ts`, `src/app/api/late/facebook-callback/route.ts`, `src/lib/returnPath.ts` (`oauthCompleteUrl`), `src/lib/publicRoutes.ts` / `src/middleware.ts`

### D-018: Keep the LATE names in code even though the provider is now Zernio
- **Date:** 2026-11-03
- **Decision:** Routes stay under `src/app/api/late/*`, the key stays `LATE_API_KEY`, the column stays `late_profile_id`, requests go to `getlate.dev`.
- **Why:** the rename is cosmetic; changing names piecemeal would break routes, env vars and database columns (`CLAUDE.md`).
- **Don't:** rename any LATE route, env var or column as a side effect. If it's ever switched, do it in one deliberate change across code and Vercel env vars.
- **Where:** `src/app/api/late/*`, `late-proxy/`, `CLAUDE.md`

### D-019: A post's photos can't be edited once it's with Zernio (captions can)
- **Date:** 2026-11-08 (photos), 2026-12-08 (captions)
- **Decision:** The post window blocks image editing/swapping for posts Zernio has scheduled or published. Caption edits, in contrast, are pushed to Zernio, and if the post already published the agency is warned.
- **Why:** Zernio publishes the image it was sent, so changing ours wouldn't change theirs (commit 2e881fa, comment in `ClientPostDetailModal.tsx`). Captions can be updated through Zernio's API (commit 6ad1f8e).
- **Don't:** allow media edits on sent posts without also re-sending to Zernio.
- **Where:** `src/components/ClientPostDetailModal.tsx`, `src/lib/postHistory.ts` (`syncZernioCaptionAfterResponse`)

### D-020: The image editor is called "Design Studio", never "Canva"
- **Date:** 2026-11-09
- **Decision:** The in-app editor is our own Fabric.js editor, named Design Studio in the UI, opened only through `LazyImageEditor`.
- **Why:** it is not Canva (`CLAUDE.md`); it was built because clients were bouncing between Canva, the scheduler and Meta Business Suite (commit bce1979). Not recorded why the name avoids "Canva" — inferred: it's another company's product name.
- **Don't:** label anything "Canva" in the app (the marketing "one tool instead of five" strip names Canva as what it replaces — that's fine); import the editor directly instead of via `LazyImageEditor`.
- **Where:** `src/components/image-editor/`

### D-021: Captions stay plain text; Facebook gets names instead of @handles
- **Date:** 2026-11-10, extended 2026-11-25
- **Decision:** Picking an account inserts `@instagramhandle`. Facebook can't tag through the API, so publishing sends Facebook its own caption (`customContent`) with saved handles swapped for the Facebook name. There is no live hashtag lookup, and Instagram account search runs only on click/Enter.
- **Why:** neither Meta nor Zernio offers user/hashtag search; the Apify search costs ~$0.003 per result and takes several seconds (`CLAUDE.md`, commits 4ec1e5c, 7749e92).
- **Don't:** publish to Zernio without `withFacebookCaptions`; search on every keystroke.
- **Where:** `src/lib/captionLibraryServer.ts`, `src/lib/captionAccountSearch.ts`, `src/components/caption-library/`

### D-022: Analytics are read from a stored snapshot and refreshed after the response
- **Date:** 2026-11-10
- **Decision:** Each client's results live in `client_analytics`, refreshed when older than 6h, in the background after the response. AI prompts use the stored insights only.
- **Why:** so caption generation and pages never wait on Zernio; `getPerformancePrompt` "never calls Zernio inline" (`CLAUDE.md`, `src/lib/analytics/store.ts`). A 402 means the client's plan has no analytics — shown, not an error.
- **Don't:** call Zernio's analytics inside an AI request or page load; treat 402 as a failure. New AI writing paths should include `getPerformancePrompt(clientId)`.
- **Where:** `src/lib/analytics/store.ts` (`runAfterResponse`), `src/lib/analytics/zernio.ts`

### D-023: "What works" findings need 3+ posts per side and a 15%+ gap
- **Date:** 2026-11-10
- **Decision:** The insights engine only claims a difference (format, day, hashtags, trend) when both groups have at least 3 posts and the gap is at least 15%.
- **Why:** "so small accounts don't get noise" (comment in `insights.ts`, `CLAUDE.md`).
- **Don't:** lower `MIN_GROUP`/`MIN_LIFT` to make more insights appear; let the AI invent findings the numbers don't support.
- **Where:** `src/lib/analytics/insights.ts`, `src/lib/analytics/audienceFacts.ts`

### D-024: Cron routes are public in middleware but need `CRON_SECRET`
- **Date:** 2026-11-10
- **Decision:** `/api/cron/*` skips the login check; each route calls `rejectUnauthorizedCron`, which in production refuses to run without a matching `CRON_SECRET` (and refuses entirely if it isn't set). GitHub Actions call them on a schedule.
- **Why:** the middleware was redirecting cron calls to the login page, so scheduled jobs never ran (commit 889edad, `src/lib/cronAuth.ts`).
- **Don't:** add a cron route without `rejectUnauthorizedCron`; remove `/api/cron/` from the public list.
- **Where:** `src/lib/cronAuth.ts`, `src/lib/publicRoutes.ts` / `src/middleware.ts`, `.github/workflows/cron-*.yml`

### D-025: The Zernio webhook registers itself
- **Date:** 2026-11-11
- **Decision:** The app registers its own `comment.received` webhook (production only), rechecked at most every 6 hours after dashboard/Comments page loads and by the Feed Checker cron. Its HMAC secret is derived from `LATE_API_KEY`.
- **Why:** so nobody has to set anything up or run a workflow (commit c92f7c1, `src/lib/zernio/webhook.ts`).
- **Don't:** move registration into a manual step; change the secret derivation (existing webhooks would fail signature checks).
- **Where:** `src/lib/zernio/webhook.ts`, `src/app/api/late/webhook/route.ts`

### D-026: The public landing page keeps its old design
- **Date:** 2026-11-11
- **Decision:** After the app-wide redesign, the landing page (`/`) was restored to its pre-redesign look via a scoped `.legacy-theme`.
- **Why:** not recorded — inferred: the owner wanted the marketing page unchanged (the commit says "pixel-identical on desktop", commit 6ac98f1).
- **Don't:** "bring the landing page in line" with the new design system or delete `legacy-landing.css` as unused.
- **Where:** `src/app/HomeContent.tsx`, `src/styles/legacy-landing.css`

### D-027: Blue-only colour palette with subtle orange accents
- **Date:** 2026-11-17
- **Decision:** No purple, violet, indigo, fuchsia or pink in the UI; the AI gradient is blue → cyan; orange only for small accents; green/red/amber only for status. Exceptions: Instagram's own gradient and Design Studio colour presets. The stored calendar colour key `'purple'` is kept and shows as "Sky".
- **Why:** not recorded beyond the rule itself — inferred: brand choice by the owner (`CLAUDE.md`, commit bb9094d). The `'purple'` key is kept so saved events still work.
- **Don't:** use purple/indigo/pink Tailwind classes; rename the `'purple'` key.
- **Where:** `src/app/globals.css`, `CLAUDE.md`

### D-028: Pick social accounts by account id, never by platform
- **Date:** 2026-11-24
- **Decision:** Account selection and scheduling use Zernio's account `_id`; names come from `socialAccounts.ts` (`displayName`/`username`).
- **Why:** a client can have two accounts on one platform; selecting by platform posted to both (commit 2f3aa8f). Zernio sends no `name` field, so the connect page showed "Connected" (commit 171cf6b).
- **Don't:** key anything by platform name when choosing where to post; read `account.name`.
- **Where:** `src/lib/socialAccounts.ts`, `src/components/ConnectedAccountsList.tsx` (and the calendar/Content Suite schedule pickers)

### D-029: Approval update emails never go to the person who made the change
- **Date:** 2026-11-24
- **Decision:** "Notify by email" fires after the response on approvals, feedback, comments and portal date moves. The person who made the change is never emailed; agency drag-moves in the calendar don't email; the portal "Improve" comment that repeats the status feedback is skipped.
- **Why:** to avoid duplicate/self emails (`CLAUDE.md`, comment in `approvalWatchers.ts`). Why drag-moves are excluded: not recorded — inferred: agencies move posts constantly while planning.
- **Don't:** send these emails inline (blocking the request); forget to call `notifyApprovalWatchersAfterResponse` from a new route that changes approval status.
- **Where:** `src/lib/approvalWatchers.ts`

### D-030: Competitor Research shares one Instagram rate limit across all clients
- **Date:** 2026-11-24
- **Decision:** All Instagram research goes through ContentFlow's own IG account. Accounts are cached for a day for everyone, Meta's usage headers are recorded, and new runs queue (instead of failing) once usage passes 80%. Competitor captions/images are stripped after 90 days.
- **Why:** one Meta token means one shared limit for the whole app (comment in `apiUsage.ts`, commit 5605a12).
- **Don't:** call Business Discovery without the usage tracking; raise `PAUSE_AT_PCT` to "speed things up"; keep competitor content beyond 90 days.
- **Where:** `src/lib/competitor-research/`, `docs/setup/COMPETITOR_RESEARCH_SETUP.md`

### D-031: All post comments and approval feedback live in `post_comments`
- **Date:** 2026-12-04
- **Decision:** Feedback is written to the post's comment thread with `recordFeedbackComment`. `client_feedback` and `post_approvals.client_comments` are not relied on for history.
- **Why:** those fields hold a single value that the next status change overwrites, so client comments went missing (commit cbc1668, `CLAUDE.md`).
- **Don't:** save feedback only to `client_feedback`/`client_comments`; add a second comments table.
- **Where:** `src/lib/postComments.ts`, `migrations/041-recover-approval-comments.sql`

### D-032: Post history is written by a database trigger; the browser's copy is never trusted for sending
- **Date:** 2026-12-08
- **Decision:** A trigger (`record_calendar_post_version`) records every change to a calendar post, so no code path can skip it; app code adds "who" via `updateCalendarPost`/`actorStamp`. `/api/late/schedule-post` takes `expectedCaption` and returns 409 `caption_changed` if the saved caption differs; it saves `sent_caption`/`sent_at`.
- **Why:** a client changed and approved a caption on an approval link while an open calendar tab scheduled the old one, and nothing recorded what was sent (commit 6ad1f8e, migration 042).
- **Don't:** write calendar posts without the actor stamp (history shows "Unknown"); schedule from browser state without `expectedCaption`; let API callers overwrite the history/sent columns directly.
- **Where:** `src/lib/postHistory.ts`, `src/app/api/late/schedule-post/route.ts`, `src/app/api/calendar/scheduled/route.ts`, `migrations/042-post-version-history.sql`

### D-033: The calendar loads every post (no 200 limit)
- **Date:** 2026-12-14
- **Decision:** `/api/calendar/scheduled` returns all posts when no limit is given, reading Supabase's 1000-row pages in a stable date/time/id order. The portal does the same.
- **Why:** with a 200 limit, clients with 200+ posts saw new posts vanish after the next live refresh (commit d19c316).
- **Don't:** add `limit=200` (or any limit) back to the calendar or client overview requests; drop the `id` tiebreaker from the ordering.
- **Where:** `src/app/api/calendar/scheduled/route.ts`

### D-034: One Zernio post for several accounts; moves/deletes reach every Zernio copy
- **Date:** 2026-12-21
- **Decision:** Scheduling to several accounts sends **one** Zernio post with all of them in `platforms[]`; the route reports accounts Zernio didn't take (`failedPlatforms`). Older posts sent one platform at a time have several Zernio posts, so moves/deletes must use `zernioPostIdsForPost`/`deleteZernioPosts`.
- **Why:** platforms publish independently, so one failure shouldn't block the rest; moving/deleting only the last copy left the others behind (commit 5971dc6, `CLAUDE.md`).
- **Don't:** loop one request per platform; use the single `late_post_id` alone when moving or deleting.
- **Where:** `src/app/api/late/schedule-post/route.ts`, `src/lib/lateReschedule.ts`

### D-035: Old notes, SQL and scripts are archived, not deleted — and not trusted
- **Date:** 2026-12-21
- **Decision:** 140 old notes, 64 loose SQL files and 16 one-off scripts live in `docs/archive/`, excluded from type checks and lint.
- **Why:** agents treated every doc in the root as current, and many were wrong or dangerous to re-run (commit 87d1664, `docs/archive/README.md`).
- **Don't:** follow instructions from `docs/archive/`, run its SQL or scripts, or move files back to the root. Copy anything still true into a living doc instead.
- **Where:** `docs/archive/`

### D-036: The middleware never login-checks API routes; every API route checks access itself
- **Date:** 2026-12-21 (made explicit; it has worked this way since rate limiting was added to the middleware)
- **Decision:** `src/middleware.ts` only rate-limits `/api/...` requests. Login redirects apply to pages only (`requiresLoginSession` in `src/lib/publicRoutes.ts`). Each API route checks access itself: `requireAuth`/`requireClientOwnership` (`src/lib/authHelpers.ts`), a portal/approval/report share token, `rejectUnauthorizedCron`, or a webhook signature.
- **Why:** signed-out callers depend on it: approval-link clients (`/api/approval-sessions/*`), the portal, shared previews, Zernio's OAuth callbacks and webhooks, Stripe and GitHub Actions. The old code reached the same result by accident (the rate limiter returned before the login check), and the lists of "public API routes" it kept were never used. Checked by running the app on 2026-12-21: signed-out API calls reach their routes, which answer 401 themselves.
- **Don't:** add a login/session check for `/api/` in the middleware (it would break approval links and webhooks), or write an API route without its own access check (see B-056).
- **Where:** `src/middleware.ts`, `src/lib/publicRoutes.ts` (+ test), `src/lib/authHelpers.ts`

### D-037: Bought AI credits live in `user_profiles`, recorded once per Stripe checkout
- **Date:** 2026-12-21
- **Decision:** Credit packs add to `user_profiles.ai_credits_purchased` via `apply_ai_credit_purchase` (migrations/043), which records the Stripe checkout id in `ai_credit_purchases` first. Bought credits never expire and are spent before the monthly allowance. Credit maths lives in `src/lib/aiCredits.ts`.
- **Why:** `subscriptions.max_ai_credits_per_month` is overwritten by every Stripe plan update, so packs stored there disappeared (B-054). Stripe re-sends webhooks, so adding credits must be safe to repeat.
- **Don't:** add bought credits to `subscriptions`, or add credits anywhere except through `addPurchasedCredits`. Don't catch-and-ignore a failed top-up: the webhook must answer 500 so Stripe retries.
- **Where:** `src/lib/subscriptionHelpers.ts`, `src/app/api/stripe/webhook/route.ts`, `src/lib/subscriptionMiddleware.ts`, `src/lib/aiCredits.ts`

### D-038: Big Instagram videos are compressed by Zernio v2 before scheduling, for Instagram only
- **Date:** 2026-12-24
- **Decision:** Before `/api/late/schedule-post` sends a post, an Instagram video over 280MB (Story: 90MB) is compressed
  with Zernio's v2 media preparation (`POST https://api.zernio.com/v2/media/preparations`, polled with
  `GET /v2/jobs/{id}`) and the result goes in that Instagram account's `customMedia`. Posts stay on v1. Other platforms
  keep the original file. The idempotency key is made from the file URL + target (+ attempt), and results are cached in
  `zernio_media_preparations`. If compression outlasts ~25s or is rate limited, the route answers 202
  `media_preparing` and the browser re-sends the same request (`postToSchedule`) until it's done (up to an hour).
  The wait is short on purpose so the person is told within seconds; `BackgroundSendsBanner` (dashboard layout) keeps
  it on screen on every page, so the post window can be closed (only closing Content Manager stops it).
- **Why:** Meta refuses Reels over 300MB and Story videos over 100MB at publish time, so a 396MB Feijoa Reel was
  accepted by Zernio and failed later. v1 `/v1/media/prepare` refuses anything over 200MB (413), so it can't help; v2
  takes up to 1GB. Thresholds sit under the hard limits because the limit is where it fails, not where it's safe.
  `customMedia` keeps Facebook/TikTok/YouTube on the full-quality original. The browser retry is used because a
  re-encode can outlast the route's 300s limit and there's no frequent cron to finish it server-side; the same key
  returns the same job, so retrying never compresses twice or posts twice.
- **Don't:** use v1 `/v1/media/prepare` for this; prepare videos for every platform; drop the `Idempotency-Key` or
  make it random; call `/api/late/schedule-post` with plain `fetch` (a 202 is not success); move the whole app to v2
  as a side effect (that's one deliberate change, CLAUDE.md "LATE is now Zernio").
- **Where:** `src/lib/zernio/mediaPreparation.ts`, `src/lib/zernio/mediaPreparationStore.ts`, `src/lib/zernio/api.ts`
  (`zernioV2`), `src/lib/instagramVideoLimits.ts`, `src/lib/schedulePostClient.ts`, `src/app/api/late/schedule-post/route.ts`,
  `migrations/044-zernio-media-preparations.sql`
