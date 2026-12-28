# ContentFlow architecture

Last reviewed: 2026-12-21. Keep this current: update it in the same change as any new service, folder, cron, env var or shared helper.

This is the map to read before touching code: what the parts are, how they connect, and where things live.
Feature-by-feature detail (how analytics, comments, approvals, Design Studio etc. work) is in `CLAUDE.md` — this
doc stays one level higher. `docs/archive/` is old and often wrong: don't rely on it.

Naming: the social posting provider is **Zernio (called LATE in the code)** — routes `src/app/api/late/*`,
env `LATE_API_KEY`, column `clients.late_profile_id`, base URL `https://getlate.dev/api/v1`. Don't rename these
as a side effect of other work. One exception uses Zernio's v2 API (`https://api.zernio.com/v2`, same key): video
media preparation for Instagram (D-038).

## 1. What ContentFlow is

ContentFlow (shown to users as "Content Manager", domain content-manager.io) is a web app for social media agencies
and small businesses. An agency user signs in, adds clients, and for each client plans posts on a calendar, writes
captions with AI, designs images, gets client approval, and schedules posts to Facebook, Instagram, LinkedIn, TikTok
and others through Zernio. Clients don't need an account: they review work in a **portal** (`/portal/[token]`) or a
one-off **approval link** (`/approval/[token]`), and can receive a monthly report link (`/report/[token]`). The app
also reads results back (analytics, comments) and uses them to make future AI writing better.

## 2. The big picture

```mermaid
flowchart LR
  B["Browser<br/>(agency user, portal client,<br/>approval link, public visitor)"] --> MW["src/middleware.ts<br/>rate limit + login check"]
  MW --> P["Next.js pages<br/>src/app/**/page.tsx"]
  MW --> API["API routes<br/>src/app/api/**/route.ts"]
  API --> LIB["Shared logic<br/>src/lib/*"]
  LIB --> SB[("Supabase<br/>Postgres, Auth, Storage")]
  LIB --> Z["Zernio (LATE)<br/>posting, accounts,<br/>analytics, comments"]
  LIB --> OAI["OpenAI<br/>captions, agent, vision, web search"]
  LIB --> ST["Stripe<br/>subscriptions + credit packs"]
  LIB --> RS["Resend<br/>email"]
  LIB --> AP["Apify<br/>IG search, TikTok"]
  LIB --> META["Meta Graph API<br/>Competitor Research"]
  GH["GitHub Actions crons"] -->|"Bearer CRON_SECRET"| API
  Z -->|"webhook comment.received"| API
  ST -->|"webhook"| API
  ING["Drafting agents<br/>scripts/oneonethree-autopost"] -->|"Bearer INGEST_API_TOKEN"| API
  B -. "errors" .-> SEN["Sentry"]
  API -. "errors" .-> SEN
  B -->|"direct upload (signed URL)"| SB
  B -->|"media gallery re-analyse"| EF["Supabase edge function<br/>analyze-media"]
```

- Everything runs as one Next.js 16 app (App Router, React 19) hosted on Vercel. There is no separate backend server.
- Pages are mostly big client components (`'use client'`) that call our own API routes with `fetch`.
- API routes do the work: check who is asking, read/write Supabase, call outside services.
- Supabase is the database, the login system for agency users, and file storage (images, videos, logos, fonts).
- Zernio does the actual publishing and holds the connected social accounts. We never talk to Instagram/Facebook
  directly for posting.
- OpenAI is the only AI provider. Model names live in one file (`src/lib/aiModel.ts`).
- Scheduled jobs are GitHub Actions workflows that `curl` our `/api/cron/*` routes. `vercel.json` has no crons.
- Long or slow work runs **after the response** is sent (Next.js `after()`), so the user isn't kept waiting.
- Zernio and Stripe push events to us through webhooks.

## 3. Outside services

| Service | What we use it for | Env var names | Where in code |
|---|---|---|---|
| Supabase | Postgres DB, agency logins, storage buckets (`media`, `client-logos`, `portal-uploads`, `brand-documents`, `preview-shares`), 3 edge functions | `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_SUPABASE_SERVICE_ROLE` (also `SUPABASE_SERVICE_ROLE_KEY` in 2 routes, see §8) | `src/lib/supabaseServer.ts`, `src/lib/supabaseClient.ts`, `supabase/functions/` |
| Zernio (LATE) | Connect social accounts (OAuth), upload media, schedule/edit/delete posts, analytics, demographics, comments, comment automations, webhooks | `LATE_API_KEY` | `src/app/api/late/*`, `src/lib/zernio/`, `src/lib/lateReschedule.ts`, `src/lib/lateMedia.ts`, `src/lib/analytics/zernio.ts` |
| OpenAI | Captions, Content Agent (function calling), tone of voice, comment replies, Feed Checker, reports, persona, image tagging (vision), Competitor Research (vision + web search) | `OPENAI_API_KEY`, `OPENAI_MODEL`, `OPENAI_FAST_MODEL`, `OPENAI_AGENT_MODEL`, `OPENAI_FALLBACK_MODEL` | `src/lib/aiModel.ts`, `src/lib/openaiParams.ts`, `src/app/api/ai/route.ts`, `src/lib/autopilot-agent/` |
| Stripe | Subscriptions (starter / professional / agency, trial) and AI credit packs | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `NEXT_PUBLIC_STRIPE_*_PRICE_ID` | `src/lib/stripe.ts`, `src/app/api/stripe/*`, `src/lib/subscriptionHelpers.ts`, `src/lib/creditPackages.ts` |
| Resend | All app email: approval requests/updates, portal login codes, comment @mentions, Content Agent plan ready | `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | `src/lib/email.ts` |
| Apify | Instagram account search (caption @ menu), TikTok competitor posts | `APIFY_API_TOKEN`, `APIFY_INSTAGRAM_SEARCH_ACTOR`, `APIFY_TIKTOK_ACTOR` | `src/lib/captionAccountSearch.ts`, `src/lib/competitor-research/tiktok.ts` |
| Meta Graph API | Business Discovery lookups through our own IG account (Competitor Research, caption handle check) | `INSTAGRAM_RESEARCH_ACCOUNT_ID`, `INSTAGRAM_RESEARCH_ACCESS_TOKEN`, `META_GRAPH_API_VERSION` | `src/lib/competitor-research/instagram.ts` |
| Sentry | Error tracking (browser, server, edge). DSN is hard-coded in the config files | `SENTRY_AUTH_TOKEN` (build, source maps; unverified) | `sentry.server.config.ts`, `sentry.edge.config.ts`, `instrumentation.ts`, `instrumentation-client.ts`, `next.config.ts` |
| GitHub Actions | Runs the crons | repo secrets `APP_URL`, `CRON_SECRET` | `.github/workflows/cron-*.yml` |
| Google Tag Manager / GA / Meta Pixel | Marketing analytics on public pages | `NEXT_PUBLIC_GTM_ID` | `src/components/GoogleTagManager.tsx`, `src/lib/gtm.ts`, CSP in `next.config.ts` |
| Vercel Blob | **Legacy.** New uploads go to Supabase Storage. Only used to delete old blob files | (SDK reads its own token) | `src/app/api/media-gallery/[mediaId]/route.ts` |
| Upstash Redis | **Not active.** Wired only into `src/lib/rateLimit.ts` → `rateLimitMiddleware.ts` → `apiRateLimit.ts`, which nothing imports | `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | `src/lib/rateLimit.ts` |

## 4. Code map

### Pages (`src/app`)
- **Agency dashboard** — `dashboard/page.tsx` (all clients + "Needs attention"), `dashboard/clients/new`, `dashboard/subscription`.
- **Per-client pages** — `dashboard/client/[clientId]/`: overview (`page.tsx`), `calendar`, `content-suite`
  (caption writing + media), `autopilot` (Content Agent), `autopilot-settings`, `analytics`, `comments`,
  `feed-checker`, `competitor-research`, `media-gallery`, `connect-platforms`, `facebook-page-selection`.
  The calendar (3.6k lines) and content-suite (3.2k lines) pages are the largest files in the app.
- **Client portal** — `portal/[token]/page.tsx` (calendar, uploads, approvals) and `portal/[token]/kanban` (linked from approval emails).
- **Approval link** — `approval/[token]/page.tsx`.
- **Shared report** — `report/[token]/page.tsx`.
- **OAuth result** — `oauth/complete/page.tsx` (every social-connect callback lands here).
- **Account** — `auth/*` (login, signup, forgot/reset password), `settings/profile`, `settings/billing`. `/profile` and `/settings` just redirect.
- **Public/marketing** — `/` (`page.tsx` + `HomeContent.tsx`), `features`, `pricing`, `contact`, `terms`, `blog/*`, `social-preview/*`, `sitemap.ts`.

### API routes (`src/app/api`)
| Group | What's there |
|---|---|
| `late/*` | Zernio: connect/OAuth callbacks, accounts, disconnect, `schedule-post`, `upload-media`, `webhook` |
| `ai`, `ai-assist/*`, `portal/generate-caption` | Caption writing and caption tools (`/api/ai` is one big route with many `action`s) |
| `autopilot/*` | Content Agent: plans, candidates, drafts, swipe feedback, confirm (puts posts on the calendar as drafts) |
| `calendar/*` | Calendar posts (scheduled/unscheduled), events, live `changes` polling, PDF export |
| `posts/[postId]/*`, `posts-by-id/*`, `post-approvals` | Per-post comments, history, approval status/pipeline, tags, drafts, revisions |
| `clients/*`, `clients/[clientId]/*` | Client CRUD and every per-client feature (brand kit, caption library, analytics, comments, feed checker, competitor research, reports, approval watchers, uploads, tone of voice, website analysis) |
| `portal/*`, `portal-parties` | Everything the client portal calls (token auth) |
| `approval-sessions/*`, `approval-watchers/*` | Approval links; "Notify by email" unsubscribe |
| `analytics/portfolio`, `reports/[token]` | Agency overview; public report data |
| `media-gallery/*`, `media/playable`, `upload-*` | Media library, browser-playable video copies, uploads |
| `cron/*` | Scheduled jobs (§6) |
| `ingest/*` | Machine-to-machine: outside drafting agents push posts/media in |
| `stripe/*`, `user/*`, `onboarding`, `notifications/*`, `tags`, `events`, `workflow-templates`, `board-background` | Billing, account, onboarding checklist, in-app notifications, misc |
| `projects/*`, `schedulePost` | Older "projects" model; still called by content-suite/calendar (`projects`, `projects/add-post`) and `src/lib/store.ts` (`schedulePost`) |

**Looks unused — confirm before removing** (no caller found in `src/`, `supabase/` or `scripts/` except old codemods):
`publishToMeta` (the only user of `META_APP_ID`/`META_PAGE_ID`/`META_ACCESS_TOKEN`), `publishViaLate`, `cors-options`,
`csrf`, `admin/fix-subscription` (manual tool), `agency/kanban`, `late/start-connect`, `late/get-profile`,
`late/delete-post`, `portal-parties`, `portal/inbox`, `contact`, `auth/verify`, `auth/session`, `projects/simple`,
`posts/create`, `client-uploads` (top level), `clients/[clientId]/activity-summary`, `posts/[postId]/apply-workflow`,
`posts/[postId]/agency-step`, `events/holidays`.

### Shared logic (`src/lib`)
| Area | Files |
|---|---|
| Supabase + auth | `supabaseServer.ts`, `supabaseClient.ts`, `authHelpers.ts`, `portalAuth.ts`, `portalMembers.ts`, `approvalSessions.ts`, `ingestAuth.ts`, `cronAuth.ts`, `authedFetch.ts` |
| Zernio | `zernio/api.ts` (client + comments/accounts/automations/webhooks; `zernioV2` for the one v2 call), `zernio/webhook.ts`, `zernio/mediaPreparation.ts` + `mediaPreparationStore.ts` (compress Instagram's copy of big videos), `lateReschedule.ts`, `lateMedia.ts`, `socialAccounts.ts`, `targetPlatforms.ts`, `platformLimits.ts`, `instagramVideoLimits.ts`, `schedulePostClient.ts`, `openPostSync.ts` (open post window follows the calendar) |
| AI writing | `aiModel.ts`, `openaiParams.ts`, `brandVoice.ts`, `calendarVoice.ts`, `captionPlaybook.ts`, `captionFeedback.ts`, `candidateCaption.ts`, `captionStream.ts`, `hookScore.ts`, `hookFormulas.ts`, `captionLint.ts`, `humanizer/`, `websiteAnalysis.ts`, `ai-utils.ts`, `ai-monitoring.ts` |
| Content Agent | `autopilot-engine.ts` (`generateContentPlan`, `regenerateCaption`), `autopilot-agent/` (loop, tools, context, briefs), `autopilot-gapfill.ts`, `preference-engine.ts` |
| Analytics + reports | `analytics/` (`store.ts` snapshot + `getPerformancePrompt`, `insights.ts`, `audience.ts`, `audienceFacts.ts`, `visuals.ts`, `reports.ts`, `zernio.ts`) |
| Social comments | `comments/` (`sync.ts`, `store.ts`), `feedChecker/check.ts` |
| Competitor Research | `competitor-research/` |
| Caption @/# library | `captionLibrary.ts`, `captionLibraryServer.ts`, `captionAccountSearch.ts` |
| Posts, history, approvals | `postHistory.ts`, `postComments.ts`, `commentNotifications.ts`, `mentions.ts`, `approvalWatchers.ts`, `textDiff.ts`, `postValidation.ts` |
| Media | `blobUpload.ts` (uploads to **Supabase Storage**, despite the name), `imageCompression.ts`, `videoUtils.ts`, `playableVideo.ts`, `pdfVideo.ts`, `feedPreviewPdf.ts`, `emailMedia.ts`, `droppedMedia.ts` |
| Billing + plans | `stripe.ts`, `subscriptionMiddleware.ts`, `subscriptionHelpers.ts`, `aiCredits.ts` (credit maths, browser-safe), `tierUtils.ts`, `creditPackages.ts`, `checkoutHelpers.ts`, `contexts/CreditsContext.tsx` |
| Email + notifications | `email.ts`, `notifications.ts` |
| Plumbing | `logger.ts`, `apiErrorHandler.ts`, `simpleRateLimit.ts`, `validators.ts`, `validationMiddleware.ts`, `returnPath.ts`, `requestAppUrl.ts`, `validateEnv.ts`, `utils.ts` |
| Browser state | `contentStore.tsx`, `store.ts` (zustand) |

**Looks unused — confirm before removing:** `safeLogger.ts`, `authMiddleware.ts`, `apiRateLimit.ts` + `rateLimitMiddleware.ts` + `rateLimit.ts`,
`utils/credits.ts`, `fileUploadSecurity.ts`, `cors.ts`, `apiCorsHelper.ts`, `timezones.ts`, `portal-activity.ts`
(no imports anywhere). `corsMiddleware.ts` and `csrfProtection.ts` are only used by the unused `cors-options`/`csrf` routes.

### Other folders
- `src/components/` — feature folders: `analytics/`, `brand-kit/`, `caption-library/`, `caption-tools/`,
  `image-editor/` (Design Studio), `post-history/`, `social-comments/` (Zernio comments + Feed Checker),
  `comments/` (internal team comment threads + @mentions), `marketing/`, `home/`, `ui/` (shadcn-style primitives).
  Many top-level components: calendars (`TrelloBoardCalendar`, `ColumnViewCalendar`, `MonthViewCalendar`,
  `PortalColumnViewCalendar`), post modals (`CalendarEventModal`, `CreatePostModal`, `PortalItemModal`), `ContentAgentPanel`, `Sidebar`.
  `ClientSelectorModal.tsx` looks unused.
- `src/contexts/` — `AuthContext` (agency session, `getAccessToken`), `PortalContext`, `UIThemeContext`. Note `CreditsContext` lives in `src/lib/contexts/` instead.
- `src/hooks/` — three small UI hooks. `src/types/` — shared types (`api`, `approval`, `autopilot`, `planner`).
- `src/examples/`, `src/tests/security-verification.ts` — not part of the app. There is no automated test suite.
- `supabase/functions/` (Deno) — `analyze-media` (called from the media gallery "re-analyse" button),
  `generate-plan` and `swap-photo-caption` (no caller found in `src/` — the Next.js routes do this work now; they
  default to `gpt-4o`, not `aiModel.ts`).
- `late-proxy/` — a tiny separate Vercel function that forwards to Zernio's `/v1/posts`. Nothing in `src/` calls it.
- `scripts/` — mostly one-off codemods and manual test scripts (`fix-all-syntax-errors*.js`, `migrate-console-to-logger*.js`,
  `security-migration.js` rewrite source files: **never run them**). `scripts/oneonethree-autopost/` is a separate
  package: a Claude Agent SDK drafting pipeline that pushes posts into the app through `/api/ingest/*`.
- `migrations/` — numbered SQL files (001–042), applied by hand (§9). `email-templates/` — Supabase auth email HTML.
- `docs/` — living docs (this file and its siblings), `docs/setup/COMPETITOR_RESEARCH_SETUP.md`, `docs/archive/` (old, don't trust).

## 5. Who can see what (auth and access)

| Who | How they get in | How routes check it |
|---|---|---|
| Agency user | Supabase Auth (email/password), session in cookies | Middleware requires a session for every non-public path. API routes then read the `Authorization: Bearer <access token>` header with `requireAuth` / `requireClientOwnership` / `requirePostOwnership` / `requireProjectOwnership` (`src/lib/authHelpers.ts`, used by ~114 routes). Ownership = `clients.user_id` equals the user. Browser code sends the token via `authedFetchJson` (`src/lib/authedFetch.ts`) or `getAccessToken()` from `AuthContext`. |
| Portal client | Link with a portal token (`clients.portal_token` or a `portal_parties` token); optional named members who sign in with an emailed code (cookie) | `resolvePortalToken` (`src/lib/portalAuth.ts`), `getPortalMember` (`src/lib/portalMembers.ts`). Token comes as `?portal_token=`/`?token=` or `X-Portal-Token`. |
| Approval-link client | `/approval/[token]` share token | Checked inside `src/app/api/approval-sessions/*` routes |
| Report viewer | `/report/[token]` share token | `src/app/api/reports/[token]` |
| GitHub Actions | `Authorization: Bearer $CRON_SECRET` | `rejectUnauthorizedCron` (`src/lib/cronAuth.ts`) — production only; refuses to run if `CRON_SECRET` is unset |
| Ingest agents | `Authorization: Bearer $INGEST_API_TOKEN`, limited to `INGEST_ALLOWED_CLIENT_IDS` | `checkIngestAuth` / `checkIngestClient` (`src/lib/ingestAuth.ts`) |
| Zernio / Stripe | Webhook signatures | `src/lib/zernio/webhook.ts` (HMAC derived from `LATE_API_KEY`), Stripe signature in `src/app/api/stripe/webhook` |

**What the middleware checks (D-036):** API routes (`/api/...`) are only rate-limited, never login-checked: every
API route checks access itself (table above). That's what lets signed-out approval-link clients, the portal, shared
previews, Zernio callbacks/webhooks, Stripe and crons in. So **a new API route without its own access check is open
to anyone** (see B-056). Pages need a login session unless they're in `src/lib/publicRoutes.ts`: `/`, `/auth/*` entry
pages, `/pricing`, `/features`, `/contact`, `/terms`, `/blog`, `/social-preview`, `/oauth/complete`, and anything
under `/report/`, `/portal/`, `/approval/`, `/blog/`, `/social-preview/`. Add any new public page there
(`requiresLoginSession` and its test).

**Supabase clients:**
- `createSupabaseAdmin()` (`src/lib/supabaseServer.ts`) — service role, **bypasses RLS**. Used by most API routes,
  crons and webhooks. Every route using it must check access itself first.
- `requireAuth(...).supabase` / `createSupabaseWithToken(token)` — acts as the user, so RLS applies.
- `supabase` from `src/lib/supabaseClient.ts` — browser client (cookie session). Never import the service role in browser code.
- RLS is enabled on many tables (19 migrations mention it), but most server reads go through the admin client, so
  in practice access control lives in the route code.

**Rate limiting:** `simpleRateLimitMiddleware` (`src/lib/simpleRateLimit.ts`) runs on every `/api/` request. It is
in-memory, so counts are per server instance, not global. Tiers are chosen by path prefix (whole segments, first
match wins); routes not listed get the signed-in tier. Polling pages must stay well inside their tier (B-001,
`simpleRateLimit.test.ts`).

## 6. Background work

**Crons** (GitHub Actions → `GET $APP_URL/api/cron/...` with the cron secret; all also have a manual "Run workflow" button).
NZ times are NZDT (UTC+13); in NZ winter they're an hour earlier.

| Workflow | Schedule (UTC) | NZ meaning | Route | What it does |
|---|---|---|---|---|
| `cron-fill-gaps.yml` | `43 17 * * *` | daily ~6:43am | `/api/cron/fill-gaps` | Content Agent drafts posts for opted-in clients short of `posts_per_week` in the next 7 days |
| `cron-feed-checker.yml` | `23 18`, `23 23`, `23 4` daily | 7:23am, 12:23pm, 5:23pm | `/api/cron/feed-checker` | Ensures the Zernio webhook, refreshes comment inboxes, runs Feed Checker + auto-moderation |
| `cron-weekly-insights.yml` | `17 19 * * 0` | Monday ~8:17am | `/api/cron/weekly-insights` | Refreshes analytics snapshots, writes AI recommendations, notifies |
| `cron-monthly-reports.yml` | `17 19`, `47 19`, `17 20` on the 1st | 2nd, ~8–9am | `/api/cron/monthly-reports` | Builds last month's client reports (3 runs; each skips finished ones) |
| `cron-autopilot-plans.yml` | `0 9 * * 0` | Sunday ~10pm | `/api/cron/generate-autopilot-plans` | Content plans for next week for clients with autopilot + auto-generate on |
| `cron-trial-expiry.yml` | `0 0 * * *` | daily ~1pm | `/api/cron/check-trial-expiry` | Marks expired no-card trials |
| *(none)* | — | — | `/api/cron/competitor-research` | Starts queued research runs and purges old data. **No workflow calls it**; queued runs only start on page visits |

Cron routes set `maxDuration = 300` (5 min) and stop early to leave headroom.

**Work after the response:** use `after()` from `next/server`, or `runAfterResponse` (`src/lib/analytics/store.ts`),
which wraps `after()` and logs failures. Existing wrappers built on it: `syncZernioCaptionAfterResponse`
(`postHistory.ts`), `notifyApprovalWatchersAfterResponse` (`approvalWatchers.ts`), `ensureZernioWebhookOccasionally`
(`zernio/webhook.ts`), analytics/persona refreshes, competitor research runs. Don't use a bare un-awaited
`fetch`/promise for background work — Vercel can stop it when the response ends.

**Server-to-server calls:** a few routes `fetch` our own API (`/api/notifications/send` from `portal/approve-step` and
`posts/[postId]/resubmit`; `/api/media-gallery/analyze` from `media-gallery`). The middleware lets them through (D-036),
but they carry no credentials, so the target route can't check access (B-056). Prefer calling the `src/lib` function directly.

**Webhooks in:** `/api/late/webhook` (Zernio `comment.received`; the app registers it itself, production only),
`/api/stripe/webhook` (subscriptions, credit purchases).

**Polling:** the calendar polls `/api/calendar/changes` (8s) and the portal polls `/api/portal/changes` (10s).

## 7. Shared helpers you must reuse

| Need to… | Use this | Don't… |
|---|---|---|
| Pick an OpenAI model | `AI_MODEL` / `AI_MODEL_FAST` / `AGENT_MODEL` from `src/lib/aiModel.ts` | hard-code `'gpt-…'` strings |
| Build OpenAI request params | `completionParams(model, {...})` (`src/lib/openaiParams.ts`) | set `max_tokens`/`temperature` by hand (reasoning models reject them) |
| Give AI the client's results/audience | `getPerformancePrompt(clientId)` (`src/lib/analytics/store.ts`) | call Zernio analytics inline in a prompt path |
| Use the client's tone of voice | `resolveBrandVoice` / `formatTovPromptSection` (`src/lib/brandVoice.ts`) | re-read and format TOV columns yourself |
| Check / charge AI credits | `checkAICreditsPermission(ForUser)` then `trackAICreditUsage` (`src/lib/subscriptionMiddleware.ts`) | use `src/lib/utils/credits.ts` (unused) or write to credit tables directly |
| Add bought credits / show a credit balance | `addPurchasedCredits` (`src/lib/subscriptionHelpers.ts`); `creditBalance`, `splitCreditSpend` (`src/lib/aiCredits.ts`) | store bought credits in `subscriptions`, or show a balance without bought credits (B-054) |
| Pick a rate-limit tier | `routePatterns` in `src/lib/simpleRateLimit.ts` (+ its test) | add rate limiting inside a route |
| Check plan limits | `checkClientLimitPermission`, `checkSocialMediaPostingPermission` (`subscriptionMiddleware.ts`) | read `subscriptions` and compare yourself |
| Get a Supabase client on the server | `createSupabaseAdmin()` / `createSupabaseWithToken()` (`src/lib/supabaseServer.ts`) | `createClient(url, process.env.NEXT_SUPABASE_SERVICE_ROLE)` inline (40 files still do — don't add more) |
| Check the agency user in an API route | `requireAuth` / `requireClientOwnership` / `requirePostOwnership` (`src/lib/authHelpers.ts`) | `authMiddleware.ts` wrappers (unused) or hand-rolled JWT parsing |
| Check a portal token | `resolvePortalToken` (`src/lib/portalAuth.ts`), `getPortalMember` (`portalMembers.ts`) | query `clients.portal_token` directly |
| Guard a cron route | `rejectUnauthorizedCron(req, name)` (`src/lib/cronAuth.ts`) | invent another secret check |
| Call our API from the browser | `authedFetchJson` (`src/lib/authedFetch.ts`) | capture a token in state and reuse it later |
| Log | `logger` (`src/lib/logger.ts`, redacts secrets; debug/info hidden in production) | `console.log` with request bodies, or `safeLogger.ts` (unused) |
| Return API errors | `handleApiError` / `ApiErrors` (`src/lib/apiErrorHandler.ts`) where it fits; never send stack traces or raw provider errors to the browser | invent a new error helper (`secureErrorHandler.ts` is a near-duplicate used once) |
| Validate input | zod schemas in `src/lib/validators.ts`, `isValidUUID` | write new ad-hoc regexes |
| Call Zernio | `zernio()` and friends in `src/lib/zernio/api.ts` | add another raw `fetch('https://getlate.dev/...')` (19 files still do) |
| Upload media to Zernio | `toLateMediaItem` / `uploadBufferToLateViaPresign` (`src/lib/lateMedia.ts`) | post large files through our own route body (413s) |
| Decide whether to download a stored file | `getRemoteMediaInfo` + `shouldPassByUrl` (`src/lib/lateMedia.ts`, HEAD only) | `fetch` a stored file to find out what it is (a video gets downloaded whole: B-058, B-062) |
| Send video to Instagram | `prepareInstagramCopies` (`src/lib/zernio/mediaPreparation.ts`, v2 media preparation; limits in `src/lib/instagramVideoLimits.ts`) | send an Instagram video over 300MB (Story 100MB) as is, or use v1 `/v1/media/prepare` (refuses over 200MB) |
| Call `/api/late/schedule-post` from the browser | `postToSchedule` (`src/lib/schedulePostClient.ts`; `BackgroundSendsBanner` in the dashboard layout shows sends still waiting) | call it with plain `fetch`: it can answer 202 `media_preparing`, which means "ask again", not success |
| Name a social account | `accountShortName` / `accountFullName` / `accountNames` / `platformName` (`src/lib/socialAccounts.ts`) | read `account.name` (Zernio sends `displayName`/`username`) |
| Move or delete a scheduled post | `zernioPostIdsForPost`, `deleteZernioPosts`, `syncLateSchedule` (`src/lib/lateReschedule.ts`) | touch only `late_post_id` (a post can have several Zernio posts) |
| Send Facebook a caption with names instead of @handles | `withFacebookCaptions` (`src/lib/captionLibraryServer.ts`) | send the Instagram caption to Facebook |
| Write a calendar post | `updateCalendarPost` / `updatePostRow` / `actorStamp` + `agencyActor` (`src/lib/postHistory.ts`) | update `calendar_scheduled_posts` without an actor stamp |
| Save approval feedback / post comments | `recordFeedbackComment` (`src/lib/postComments.ts`), `notifyCommentRecipients` (`commentNotifications.ts`) | store it only in `client_feedback` / `post_approvals.client_comments` |
| Tell watchers about approval changes | `notifyApprovalWatchersAfterResponse` (`src/lib/approvalWatchers.ts`) | send approval emails inline |
| In-app notification | `createNotification` (`src/lib/notifications.ts`) | insert into `agency_notifications` yourself |
| Send email | functions in `src/lib/email.ts` (+ `isEmailConfigured`) | `new Resend()` elsewhere |
| Run work after responding | `after()` or `runAfterResponse` (`src/lib/analytics/store.ts`) | un-awaited promises |
| Build redirect URLs / return paths | `getRequestAppUrl` (`requestAppUrl.ts`), `safeReturnPath`, `buildOAuthReturnUrl`, `oauthCompleteUrl` (`returnPath.ts`) | trust a `redirectTo` param or use `NEXT_PUBLIC_APP_URL` for OAuth returns |
| Upload a file from the browser | `uploadMediaToBlob` (`src/lib/blobUpload.ts` → Supabase Storage signed URL) | add a new upload route |
| Show a playable video | `playableVideoSrc` (`src/lib/videoUtils.ts`) | point `<video>` at raw HEVC uploads |

## 8. Environment variables

Names only. Set them in Vercel (Production/Preview) and `.env.local` for local dev. `src/lib/validateEnv.ts` checks the core ones at startup.

| Name | What for | Where needed |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase connection | server + browser |
| `NEXT_SUPABASE_SERVICE_ROLE` | Service-role key (main name) | server only |
| `SUPABASE_SERVICE_ROLE_KEY` | Same key under another name, read only by `api/user/logo` and `api/calendar/export-pdf` (and the edge functions / autopost script) | server only — likely a mistake, see report |
| `LATE_API_KEY` | Zernio API key; also seeds the webhook HMAC secret | server |
| `OPENAI_API_KEY` | OpenAI | server, edge functions |
| `OPENAI_MODEL`, `OPENAI_FAST_MODEL`, `OPENAI_AGENT_MODEL`, `OPENAI_FALLBACK_MODEL` | Optional model overrides | server |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Stripe | server |
| `NEXT_PUBLIC_STRIPE_STARTER_PRICE_ID`, `…_PROFESSIONAL_PRICE_ID`, `…_AGENCY_PRICE_ID`, `…_CREDITS_50/150/500_PRICE_ID` | Stripe price ids | server + browser |
| `RESEND_API_KEY`, `RESEND_FROM_EMAIL` | Email | server, edge functions |
| `NEXT_PUBLIC_APP_URL` (fallback `NEXT_PUBLIC_BASE_URL`) | Public app URL for links in emails, webhooks | server + browser |
| `CRON_SECRET` | Cron auth | server, production (also a GitHub secret with `APP_URL`) |
| `INGEST_API_TOKEN`, `INGEST_ALLOWED_CLIENT_IDS` | `/api/ingest/*` | server (optional) |
| `APIFY_API_TOKEN`, `APIFY_INSTAGRAM_SEARCH_ACTOR`, `APIFY_TIKTOK_ACTOR` | Apify | server (optional) |
| `INSTAGRAM_RESEARCH_ACCOUNT_ID`, `INSTAGRAM_RESEARCH_ACCESS_TOKEN`, `META_GRAPH_API_VERSION` | Competitor Research | server (optional) |
| `NEXT_PUBLIC_GTM_ID` | Google Tag Manager (has a hard-coded fallback) | browser |
| `CSRF_SECRET_KEY` | Required by `validateEnv.ts` and `csrfProtection.ts`; CSRF checks are not actually active | server |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Unused rate limiter (§3) | — |
| `META_APP_ID`, `META_APP_SECRET`, `META_PAGE_ID`, `META_ACCESS_TOKEN` | Only the unused `publishToMeta` route | — |
| `SENTRY_AUTH_TOKEN`, `NEXT_PUBLIC_SENTRY_DSN` | Listed as optional in `validateEnv.ts`; DSN is hard-coded in practice | build |
| `NODE_ENV`, `VERCEL_ENV`, `VERCEL_REGION`, `NEXT_RUNTIME`, `CI` | Set by the platform | — |
| Edge functions: `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | Supabase function secrets | Supabase dashboard |

## 9. Deploying and environments

- **Hosting:** Vercel builds and deploys the Next.js app (`npm run build`). `vercel.json` only has a no-op API rewrite.
- **Database changes:** new SQL goes in `migrations/NNN-name.sql` and is **run by hand in the Supabase SQL editor**
  — nothing applies migrations automatically. Code should cope with a migration not yet being run where practical
  (many features return a "needs a one-off database update" message on error `42P01`).
- **Edge functions** in `supabase/functions/` are deployed separately with the Supabase CLI (unverified how often).
- **Type errors and lint do not block deploys:** `next.config.ts` sets `typescript.ignoreBuildErrors: true` and
  `eslint.ignoreDuringBuilds: true`; `eslint.config.mjs` turns most rules into warnings and ignores `docs/archive/`.
  Run `npx tsc --noEmit` and `npm run lint` yourself — a green deploy does not mean the code type-checks.
- **Security headers / CSP** are in `next.config.ts`. A new outside domain the browser talks to (images, scripts,
  fonts) must be added to the CSP there. Storage-hosted fonts are loaded with the FontFace API for this reason.
- **Sentry** wraps the config (`withSentryConfig`), tunnels browser errors through `/monitoring`, and samples 100% of traces.
- **ffmpeg** (`ffmpeg-static`) is bundled only for the routes listed in `outputFileTracingIncludes` in `next.config.ts`;
  add a route there if it needs ffmpeg.
- **Environments:** local dev (`npm run dev`), Vercel preview, production. Zernio webhook registration and cron auth
  only happen in production.

## 10. Where to start for common jobs

- **Change how captions are written** → `src/app/api/ai/route.ts` (`getBrandContext`, prompt building), plus
  `brandVoice.ts`, `captionPlaybook.ts`, `analytics/store.ts` (`getPerformancePrompt`). Content Agent captions:
  `src/lib/autopilot-agent/` and `autopilot-engine.ts`.
- **Change the AI model** → `src/lib/aiModel.ts` only (and the env overrides in Vercel).
- **Add a new social platform callback** → copy `src/app/api/late/oauth-callback`; finish on `oauthCompleteUrl`;
  give it its own checks (API routes aren't login-checked by the middleware, D-036). Read the OAuth section of `CLAUDE.md`.
- **Change scheduling/publishing** → `src/app/api/late/schedule-post/route.ts`, `src/lib/lateReschedule.ts`,
  `src/lib/lateMedia.ts`, `withFacebookCaptions`.
- **Add a new API route** → put logic in `src/lib/`, keep the route thin, start with `requireClientOwnership`,
  log with `logger`, add a rate-limit tier in `simpleRateLimit.ts` if the path prefix is new.
- **Add a new cron** → route under `src/app/api/cron/` with `rejectUnauthorizedCron` and `maxDuration`, plus a
  workflow in `.github/workflows/` copying an existing one; add it to §6.
- **Add a table or column** → new numbered file in `migrations/`, tell the owner to run it in Supabase, handle the
  "not run yet" case in code.
- **Change what clients see** → portal: `src/app/portal/[token]/page.tsx`, `PortalItemModal.tsx`, `src/app/api/portal/*`;
  approval link: `src/app/approval/[token]/page.tsx`, `src/app/api/approval-sessions/*`.
- **Change emails** → `src/lib/email.ts`. In-app notifications → `src/lib/notifications.ts` (add the new type there).
- **Advertise a shipped feature** → `src/components/marketing/PlatformFeatures.tsx`.
