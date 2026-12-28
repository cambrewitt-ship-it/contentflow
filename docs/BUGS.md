Last reviewed: 2026-12-21.

# ContentFlow bug log

This file lists known problems and past bugs. For each one it records what people saw, what caused it, what fixed it, and what keeps it fixed.

## How to use this

- **Something broke?** Search this file first (try the screen name, the error text, or words like "413", "429", "carousel", "Zernio", "timezone"). Many bugs here have happened more than once.
- **Fixing a bug?** Add or update an entry in the same change (same commit) as the fix. Fill in all five fields and give the real cause. If nobody knows the cause, write "Cause: not recorded".
- **Fixed something listed under Open?** Move the entry to "Fixed bugs", keep its number, and set the Status to `Fixed YYYY-MM-DD (commit abc1234)`.
- **Changing code in a fragile area** (see the table at the end)? Read the matching entries and their "Don't re-break" lines before you start.
- Numbers never change. A new entry takes the next free number: **B-064**.
- "Zernio" and "LATE" mean the same posting service (see CLAUDE.md). The code still says LATE.

Template:

```
### B-NNN: <short symptom as a user would describe it>
- **Status:** Open | Limitation | Fixed YYYY-MM-DD (commit abc1234)
- **Symptom:** what someone saw
- **Cause:** what was actually wrong
- **Fix:** what changed (file paths)
- **Don't re-break:** the rule that keeps it fixed / how to check
```

---

## 1. Open / known issues

Every Open item below was checked against the code on 2026-12-21. "Limitation" means a rule set by Zernio, Meta or another outside service that the app has to work around. Code changes can't remove those.

### B-002: Type errors and lint errors don't stop a deploy
- **Status:** Open (risk), partly covered since 2026-12-21
- **Symptom:** Bugs that TypeScript would catch (a misspelled variable, a field that no longer exists) still go live.
- **Cause:** `next.config.ts` sets `typescript.ignoreBuildErrors: true` (added in f9b7b56 to work around a Next.js 15.5.4 type-generation bug) and `eslint.ignoreDuringBuilds: true` (2e9d56c), so Vercel deploys whatever compiles. About 74 old type errors exist (listed per file in `scripts/type-errors-baseline.json`). At least one is a real runtime bug (B-003).
- **Fix:** Partly. GitHub Actions (`.github/workflows/ci.yml`) now runs `npm run typecheck`, which fails on any new type error, plus lint, unit tests and a build, on every push and pull request. Vercel still deploys even if that check fails. Remaining: fix the old errors, then drop `ignoreBuildErrors`.
- **Don't re-break:** Don't raise the baseline to make the check pass. A name TypeScript can't find (`TS2304`) will crash at runtime; the check caught exactly that during the 2026-12-21 refactor of `schedule-post`.

### B-003: Admin "fix subscription" tool crashes
- **Status:** Open
- **Symptom:** Calling `/api/admin/fix-subscription` to repair a user's plan returns a server error.
- **Cause:** `src/app/api/admin/fix-subscription/route.ts` reads `stripeSubscription.current_period_start/end`. Since Stripe API version 2025-09-30, those fields live on the subscription's items, so the value is `undefined`, and `new Date(NaN).toISOString()` throws. The main Stripe routes were fixed for this (B-035), but this one was missed.
- **Fix:** Not fixed. Read `stripeSubscription.items.data[0]?.current_period_start/end`, as `src/app/api/stripe/webhook/route.ts` does.
- **Don't re-break:** Any new code that reads Stripe billing periods should read them from the subscription items.

### B-004: Old, unused publishing routes still exist and don't follow today's rules
- **Status:** Open (risk; nothing in the UI calls them today)
- **Symptom:** None yet. If one of them were wired back up, posts would go to Zernio without the stale-caption check, the Facebook caption swap or the "who sent it" record, and some of the Zernio post ids saved would be empty.
- **Cause:** These routes are left over from older versions: `src/app/api/publishViaLate/route.ts`, `src/app/api/publishToMeta/route.ts`, `src/app/api/schedulePost/route.ts` (its only caller, `src/lib/store.ts`, isn't imported anywhere), `src/app/api/late/delete-post/route.ts` and `src/app/api/late/route.ts`. The Content Agent's old "publish now" route (`src/app/api/autopilot/plans/[planId]/publish`) was one of them: it skipped the sent caption, the `scheduled_posts` row and the history entry, read the wrong Zernio post id field (B-027) and used the ~4.5MB direct upload (B-019). It had no caller (Content Agent posts go to the calendar as drafts and are sent with Schedule), and was deleted on 2026-12-21.
- **Fix:** Partly: the Content Agent publish route was deleted 2026-12-21. For the rest, check for callers, then delete them or rebuild them on `/api/late/schedule-post` and `src/lib/lateReschedule.ts`.
- **Don't re-break:** Anything that publishes must go through `/api/late/schedule-post`, or at least reuse `withFacebookCaptions`, `actorStamp` and the `post._id` parsing.

### B-005: Some post changes show as "Unknown" in post history
- **Status:** Open (minor)
- **Symptom:** The History panel in the post modal lists a caption change with no name.
- **Cause:** These writes to `calendar_scheduled_posts` skip `updateCalendarPost` / `actorStamp`: Feed Checker "Apply fix" (`src/app/api/clients/[clientId]/feed-checker/checks/[checkId]/route.ts`, `apply_fix` and `set_first_comment`), Content Agent photo swap (`src/app/api/autopilot/plans/[planId]/swap-photo/route.ts`, which changes the caption and image) and the old project routes `src/app/api/projects/[projectId]/scheduled-posts/...`.
- **Fix:** Not fixed. Use `updateCalendarPost` from `src/lib/postHistory.ts` with an actor (`agencyActor(user)`).
- **Don't re-break:** Any route that changes a calendar post should stamp who did it (CLAUDE.md, "Post version history").

### B-006: No email when a payment fails or a trial ends
- **Status:** Open (missing feature)
- **Symptom:** The status changes in the database, but the customer isn't told their card failed, that their trial is about to end, or that it has ended.
- **Cause:** These are left as `TODO`s in `src/app/api/stripe/webhook/route.ts` (failed payment, trial ending soon) and `src/app/api/cron/check-trial-expiry/route.ts` (trial expired).
- **Fix:** Not fixed.
- **Don't re-break:** Not applicable.

### B-007: Credit badge would show wrong numbers if it were switched back on
- **Status:** Open (dormant)
- **Symptom:** None today, because the badge is commented out in `src/components/TopBar.tsx`.
- **Cause:** `src/components/CreditBadge.tsx` reads a `breakdown` field that `src/lib/contexts/CreditsContext.tsx` doesn't provide. (The context used to assume 10 credits a month for every plan; since 2026-12-21 it reads `max_ai_credits_per_month` through `creditBalance` in `src/lib/aiCredits.ts`.)
- **Fix:** Partly. Add `breakdown` (or drop it from the badge) before turning the badge back on.
- **Don't re-break:** Credit numbers shown to users must come from the same values the server checks (see B-036).

### B-008: Instagram captions can't be edited after a post is published
- **Status:** Limitation (Meta/Zernio)
- **Symptom:** You fix a caption in the calendar after the post went live, and Instagram still shows the old one.
- **Cause:** Neither Instagram's API nor Zernio allows editing a published Instagram caption. Facebook captions the app published can be edited (`POST /v1/posts/{id}/edit`).
- **Fix:** The app sets `caption_changed_after_send` and sends the agency a `post_published_stale` notification (`src/lib/postHistory.ts`).
- **Don't re-break:** Don't promise caption edits on published Instagram posts anywhere in the UI.

### B-009: Tagging @accounts doesn't work on Facebook
- **Status:** Limitation (Meta)
- **Symptom:** An `@handle` in a caption shows as plain text on Facebook.
- **Cause:** Facebook's API can't tag Pages or people.
- **Fix:** `withFacebookCaptions` (`src/lib/captionLibraryServer.ts`) sends Facebook a version of the caption with saved handles replaced by the account's Facebook name.
- **Don't re-break:** Any new code that publishes to Zernio must call `withFacebookCaptions`.

### B-010: Analytics or audience data missing for some clients
- **Status:** Limitation (Zernio/Meta)
- **Symptom:** The Analytics page says analytics aren't available, or the Audience tab is empty or partly empty.
- **Cause:** Zernio returns 402 on legacy plans that don't have the Analytics add-on. Instagram demographics need 100+ followers. Facebook has country and city only (Meta dropped Page age and gender). LinkedIn demographics are for company pages only.
- **Fix:** A 402 is shown as "no analytics", not as an error (`src/lib/analytics/zernio.ts`, `src/lib/analytics/audience.ts`).
- **Don't re-break:** Treat 402 as a normal state, not a failure.

### B-011: Comments on ads can't be listed directly, and some comments can't be "liked"
- **Status:** Limitation (Meta/Zernio)
- **Symptom:** Ad comments only show up once someone comments, or after an ad's post link has been pasted in. The Feed Checker replies with ❤️ instead of liking a comment.
- **Cause:** Zernio's ad listing (`/v1/ads/...`) needs a Meta Ads connection, which the app doesn't have. Meta's API has no "love" reaction, and liking Instagram comments is restricted.
- **Fix:** Ad comments come in through the `comment.received` webhook (`comment.ad`) and pasted post links (`/api/clients/[clientId]/comments/ad-posts`). The ❤️ reply is used where likes aren't allowed.
- **Don't re-break:** See CLAUDE.md, "Comments inbox and the Feed Checker".

### B-012: A new feature errors until its database migration has been run
- **Status:** Limitation (how this project is set up)
- **Symptom:** A newly shipped page shows "server error" in production.
- **Cause:** Files in `migrations/` are run by hand in the Supabase SQL editor. Deploying the code doesn't run them. See also B-021, where a missing migration caused 500s in Competitor Research.
- **Fix:** Routes should detect a missing table or column and show a clear setup message (look for `isMissingSchema` in existing code).
- **Don't re-break:** Each migration says in its header that it must be run by hand. Tell the owner which migration to run whenever you add one.

### B-055: Credit packs bought before 2026-12-21 may be missing from customers' balances
- **Status:** Open (needs a person to check). Fixed for new purchases, see B-054
- **Symptom:** A customer bought a credit pack, but now has fewer credits than they paid for.
- **Cause:** Before B-054, packs were added to `subscriptions.max_ai_credits_per_month`, which the next plan update from Stripe (`upsertSubscription`) resets to the plan's allowance. The app never recorded which checkouts were credit packs.
- **Fix:** Not fixed, because it needs the payment records. In the Stripe dashboard, list one-time payments with metadata `type = credit_purchase` (the `credits` metadata is the pack size), then add each affected customer's packs to `user_profiles.ai_credits_purchased` by hand. After that, `max_ai_credits_per_month` can be put back to the plan's allowance for those customers.
- **Don't re-break:** See B-054.

### B-056: The portal-step notification route doesn't check who is calling
- **Status:** Open (security, low risk)
- **Symptom:** None seen. Anyone who knows a portal party's id (a random UUID) and a post id could make the app send that party a "your turn to review" notification.
- **Cause:** `src/app/api/notifications/send/route.ts` has no access check. Other routes call it over HTTP without credentials (`src/app/api/portal/approve-step/route.ts`, `src/app/api/posts/[postId]/resubmit/route.ts`), so adding a normal login check would break them.
- **Fix:** Not fixed. Move the sending code into a `src/lib` function, have those routes call it directly, and add an access check to the route (or delete it if nothing else uses it).
- **Don't re-break:** Every API route must check access itself. The middleware doesn't (D-036).

### B-057: Scheduled jobs (Feed Checker, Fill Calendar Gaps, Weekly Insights) fail every run
- **Status:** Open (needs the owner to add two GitHub secrets)
- **Symptom:** In GitHub → Actions, every scheduled run of Feed Checker, Fill Calendar Gaps and Weekly Analytics Insights is red. Calendars aren't auto-filled, comments aren't auto-moderated, and Monday insights aren't sent.
- **Cause:** The repo secrets `APP_URL` and `CRON_SECRET` are empty in GitHub Actions. The log shows `curl -X GET "/api/cron/feed-checker"` with `Authorization: Bearer ` (blank) and `curl: (3) URL rejected: No host part in the URL`. Seen 2026-12-21.
- **Fix:** Not fixed in code (nothing is wrong there). In GitHub → repo Settings → Secrets and variables → Actions, add `APP_URL` (the live site address, e.g. `https://yourdomain.com`, no trailing slash) and `CRON_SECRET` (the same value as `CRON_SECRET` in Vercel's production env vars). Then use "Run workflow" on one cron to check it goes green.
- **Don't re-break:** Every `.github/workflows/cron-*.yml` needs both secrets. If `CRON_SECRET` changes in Vercel, change it in GitHub too.

### B-061: Anyone can get an upload URL for the media bucket
- **Status:** Open (found 2026-12-24, not fixed)
- **Symptom:** None seen yet. Risk: someone outside the app could upload files (up to 500MB each) to the public `media` bucket.
- **Cause:** `GET /api/upload-presigned-url` (`src/app/api/upload-presigned-url/route.ts`) hands out signed upload URLs without checking who is asking: no `requireAuth`, share token or portal token (the middleware only rate-limits it, D-036). Both signed-in agency users (`src/lib/blobUpload.ts`) and portal/approval pages without a login may call it, so the fix has to accept either.
- **Fix:** Not done. Check a signed-in user or a valid portal token before creating the URL.
- **Don't re-break:** —

---

## 2. Fixed bugs (newest first)

### B-063: Calendar crashes after opening a post you've just created
- **Status:** Fixed 2026-12-29
- **Symptom:** On the calendar, someone created a post, clicked its new card, then clicked inside the post window, and the whole page was replaced by an error. Before the crash the page was already re-rendering non-stop (slow, hot laptop). Sentry issue JAVASCRIPT-NEXTJS-42 ("Maximum update depth exceeded", minified React error #185), first seen 2026-12-17; its session replay shows these steps.
- **Cause:** The effect in `calendar/page.tsx` that keeps an open post window in step with the calendar compared `late_status` with `!==` but saved it as `?? null`. `POST /api/calendar/scheduled` returns a new post without `late_status`, so the check was `undefined !== null`, true every time, and each pass set state again. React only stopped it once a dialog opened from the post window. Reloading the calendar gave the post a real `null`, which hid the bug.
- **Fix:** The comparison moved to `syncOpenPost` in `src/lib/openPostSync.ts`, which treats missing and `null` as the same and returns the same object when nothing changed. Test: `src/lib/openPostSync.test.ts`.
- **Don't re-break:** An effect that sets the state it depends on must compare the value it would store, and must keep the same object when nothing changed. Posts added to the calendar in the browser can lack fields the calendar API returns.

### B-062: Scheduling a big video failed with "Media upload failed … (error 504)"
- **Status:** Fixed 2026-12-24 (commit c3c1407)
- **Symptom:** Scheduling the 396MB Feijoa video from the calendar failed before it reached Zernio: `/api/late/upload-media` answered 504 `FUNCTION_INVOCATION_TIMEOUT`, and the alert said "the server couldn't process this photo or video (error 504)".
- **Cause (most likely; the stored URL and Vercel log weren't checked):** `upload-media` (and `toLateMediaItem` for carousel items) only recognised a video by its URL's extension or by starting a download and reading its Content-Type, with no timeout. When that check missed, they downloaded the whole file into the function and re-uploaded it to Zernio, which can't finish inside the 300s limit. Same family as B-058.
- **Fix:** `getRemoteMediaInfo` + `shouldPassByUrl` (`src/lib/lateMedia.ts`) check a stored file with HEAD (no download) first: a video by extension or Content-Type, or anything over 30MB (`MAX_REHOST_BYTES`; photos are compressed in the browser), goes to Zernio by its public URL. Only small photos are downloaded, with a 60s timeout. Used by `/api/late/upload-media` and `toLateMediaItem`. Tests: `src/lib/lateMedia.test.ts`.
- **Don't re-break:** Never download a file into a function without checking its size first (HEAD), and give every server-side media fetch a timeout.

### B-060: Instagram Reel failed to publish because the video was over 300MB
- **Status:** Fixed 2026-12-24 (commit 59bf06e)
- **Symptom:** A scheduled Feijoa Instagram post was accepted when it was scheduled, then failed at publish time. The video was 396MB.
- **Cause:** Meta's Instagram API refuses a Reel (or feed/carousel video) over 300MB and a Story video over 100MB. The app sent the original file to every platform, and Zernio's automatic compression doesn't cover Reels or carousel videos over 300MB ("fails unless you prepare it first"). Zernio's v1 `/v1/media/prepare` can't help: it refuses files over 200MB.
- **Fix:** `/api/late/schedule-post` now runs `prepareInstagramCopies` (`src/lib/zernio/mediaPreparation.ts`) first: an Instagram video over 280MB (Story 90MB) is compressed by Zernio v2 (`POST /v2/media/preparations`, polled with `GET /v2/jobs/{id}`), and only the Instagram account gets the compressed file (`customMedia`). Long encodes and rate limits answer 202 and the browser re-sends (`src/lib/schedulePostClient.ts`). Results are cached in `zernio_media_preparations` (migration 044). Files that can't go (over 1GB, HDR over 300MB, still too big) fail the Instagram account with a plain reason. Upload screens show a note when a video is over the limit (`InstagramVideoSizeNotice`). Decision D-038.
- **Don't re-break:** Every path that sends video to Instagram through Zernio goes through `prepareInstagramCopies`. Don't use v1 `/v1/media/prepare` for videos; keep the `Idempotency-Key` derived from the file, not random; call the schedule route with `postToSchedule`, not plain `fetch`. Tests: `src/lib/zernio/mediaPreparation.test.ts`.

### B-059: Dashboard crashed with "Application error: a client-side exception has occurred" for one-brand accounts
- **Status:** Fixed 2026-12-22 (commit 81d58f0)
- **Symptom:** Right after logging in, the Home dashboard showed the loading skeleton and then a blank page saying "Application error: a client-side exception has occurred". It happened in every browser, for every account with exactly one business profile (customers reported it as an "encryption" error). Accounts with two or more brands were fine. Sentry issue JAVASCRIPT-NEXTJS-40 ("An unknown Component is an async Client Component", minified React error #482), first seen 2026-11-18.
- **Cause:** For one-brand accounts, `/dashboard` renders the brand page component (`src/app/dashboard/client/[clientId]/page.tsx`) inside `SingleBrandHome`, passing a `params` promise built with `useMemo`. The brand page reads it with `use()`, which suspends on a promise it hasn't seen. With no Suspense boundary in between, `SingleBrandHome` suspended while mounting, React threw away its `useMemo`, each retry made a new promise, and React gave up with #482. Introduced with the new dashboard overview (6ac98f1, 2026-11-11).
- **Fix:** `SingleBrandHome` in `src/app/dashboard/page.tsx` wraps the brand page in `<Suspense>` (fallback: the dashboard's loading skeleton, now `DashboardSkeleton`), so it mounts and keeps one promise.
- **Don't re-break:** Any component that renders a page component itself (passing it a `params` promise) needs a `<Suspense>` boundary between the component that creates the promise and the one that calls `use()`. Check with a production build (`npm run build && npm start`): dev mode doesn't show #482 the same way. Test Home with a one-brand account, a single-client plan (redirects to the brand page) and a two-brand account.

### B-058: Scheduling a video post failed with "Media upload failed … (500): <!DOCTYPE html>…"
- **Status:** Fixed 2026-12-22
- **Symptom:** Scheduling a calendar post failed before reaching Zernio, to one platform or several, and the alert showed a raw HTML error page.
- **Cause (most likely; the Vercel log wasn't checked):** `/api/late/upload-media` (and `toLateMediaItem` for carousel items) downloaded the whole video into the serverless function to re-host it on Zernio, holding several copies in memory. A long video ran the function out of memory, which kills it before any `catch` runs, so Vercel answered with the Next.js HTML 500 page.
- **Fix:** Videos in public storage are handed to Zernio by URL (Zernio accepts any public HTTPS URL), never downloaded. The calendar turns non-JSON upload errors into a readable message.
- **Don't re-break:** Don't buffer videos in a function to re-upload them; pass the public URL. If a future change must re-host, stream it, don't buffer it.

### B-054: Bought AI credits could disappear, and spends that ran past them were undercharged
- **Status:** Fixed 2026-12-21. Needs `migrations/043-ai-credit-purchases.sql` run in Supabase for re-send protection
- **Symptom:** Customers who bought a credit pack could lose those credits later, usually around their plan's renewal. The billing page and the Content Agent never showed bought credits.
- **Cause:** `addPurchasedCredits` (`src/lib/subscriptionHelpers.ts`) added packs to `subscriptions.max_ai_credits_per_month`, which every Stripe plan update resets to the plan's allowance. Spending used a different field (`user_profiles.ai_credits_purchased`) that nothing ever increased. A failed top-up was logged and the webhook still answered 200, so Stripe never retried. Spending took bought credits first but dropped the rest: a 5-credit run with 2 bought credits left cost 2 in total. `CreditsContext` assumed 10 monthly credits for every plan.
- **Fix:** Packs now go to `user_profiles.ai_credits_purchased` through `apply_ai_credit_purchase` (migration 043), which records each Stripe checkout once in `ai_credit_purchases`, so a re-sent webhook can't add a pack twice. Failures make the webhook answer 500 so Stripe retries. Only paid checkouts add credits (`checkout.session.async_payment_succeeded` covers delayed payments). Spending splits with `splitCreditSpend`, and balances use `creditBalance` (both in `src/lib/aiCredits.ts`, tested): the billing page (via `/api/stripe/subscription`'s `purchasedCredits`), the Content Agent and `CreditsContext`. Credits bought before this fix: see B-055.
- **Don't re-break:** Never store bought credits in `subscriptions`: Stripe updates overwrite it. Any credit number shown to users must include bought credits.

### B-001: Portal, approval links, videos and uploads failed with "Too many requests" (429)
- **Status:** Fixed 2026-12-21. Earlier rounds: B-034
- **Symptom:** Clients in the portal got errors when approving, commenting or uploading, usually a few minutes after opening it. Approval links, video players and uploads failed now and then, seemingly at random.
- **Cause:** Three problems in `src/lib/simpleRateLimit.ts`. (1) The portal tier allowed 20 requests an hour, but since 2026-12-08 the portal polls `/api/portal/changes` every 10 seconds, so it used that up in about 3 minutes. (2) Folders missing from `routePatterns` (`/api/approval-sessions`, `/api/media`, `/api/upload-presigned-url` and about 10 more) fell into the 10-per-15-minutes `public` tier. (3) A broken "did the settings change?" check wiped the count on almost every request, so limits mostly didn't apply. But for the few visitors whose window happened to start just after a round number, the full strict limit did apply, which is why the failures looked random.
- **Fix:** Limits sized for real use (portal and approval links 600 per 15 min, video/file streaming 2000 per 15 min, AI 100 an hour). Any route not listed now gets the signed-in tier instead of the strict one, and prefixes match whole path segments (`/api/media` no longer catches `/api/media-gallery`). Each count remembers its window, so counting works. Pinned by `src/lib/simpleRateLimit.test.ts`.
- **Don't re-break:** Only give a route the `public` tier if anyone can spam it (the contact form). Anything that polls needs a tier that covers polling for an hour plus normal use (see the test).

### B-013: Moving or deleting a scheduled post failed, or left copies behind on Zernio
- **Status:** Fixed 2026-12-21 (commits fcbd21f, 5971dc6)
- **Symptom:** Deleting a post that had been sent to Zernio showed an error. After a post went to several accounts, moving or deleting it left the other copies scheduled.
- **Cause:** The browser and then the server both called Zernio's delete. The second call got a 400, which failed the whole delete. Posts Zernio no longer had (or that had already published) also caused errors. A calendar post sent to platforms one at a time has several Zernio posts, but only the last id was being moved or deleted.
- **Fix:** Only the server deletes, once. Posts Zernio no longer has are just removed from the calendar. All Zernio ids for a post are collected with `zernioPostIdsForPost` and removed with `deleteZernioPosts` (`src/lib/lateReschedule.ts`). Callers: `src/app/api/calendar/scheduled/route.ts` and `src/app/api/portal/delete-post/route.ts`.
- **Don't re-break:** Never call Zernio delete or move from the browser. Always go through `lateReschedule.ts`. Test with a post sent to two accounts.

### B-014: Password reset links never worked
- **Status:** Fixed 2026-12-17 (commit ab467ef). Earlier attempts: a617943 (2025-11-05), and the loop fix in `docs/archive/notes/PASSWORD_RESET_INFINITE_LOOP_FIX.md`
- **Symptom:** Clicking the reset email showed "Invalid or expired reset link". An earlier version got stuck in an endless "signed in" loop.
- **Cause:** The browser Supabase client uses the PKCE flow, so emails arrive as `/auth/reset-password?code=…`, but the page only accepted old `#access_token` links. `/auth/confirm` wasn't in the middleware's public routes, so signed-out users were sent to login before it ran, and missing-token errors went to `/login`, a page that doesn't exist. The earlier loop happened because the page set up the recovery session again on every re-render.
- **Fix:** `src/app/auth/reset-password/page.tsx` accepts `?token_hash=&type=recovery`, `?code=`, legacy `#access_token` and `?error=` links, removes the token from the URL before using it, and confirms success on login (`?reset=success`). `src/app/auth/confirm/route.ts` is public in `src/middleware.ts` and sends recovery links to the reset page.
- **Don't re-break:** Keep `/auth/confirm` and `/auth/reset-password` public. Test a real reset email in a signed-out browser after any auth change.

### B-015: Calendar posts disappeared once a client had 200+ posts
- **Status:** Fixed 2026-12-14 (commit d19c316)
- **Symptom:** A newly added post showed up for a moment, then vanished from the calendar. It was still in the database.
- **Cause:** The calendar asked for `limit=200`, which returned the 200 earliest posts, old ones included. The next live-update refresh replaced the view with those 200.
- **Fix:** `src/app/api/calendar/scheduled/route.ts` returns every post when no limit is given, reading Supabase's 1000-row pages in a stable date/time/id order. The calendar and client overview stopped passing `limit=200`. `src/app/api/portal/calendar/route.ts` pages the same way.
- **Don't re-break:** Supabase silently stops at 1000 rows. Any list that can grow must page through results or filter by date range. Never put a fixed `limit` on calendar loads.

### B-016: The calendar scheduled an old caption after the client had edited it
- **Status:** Fixed 2026-12-08 (commit 6ad1f8e)
- **Symptom:** A client edited a caption on an approval link and approved it, but the agency's open calendar tab sent the caption it had loaded earlier. Nothing recorded what was actually sent.
- **Cause:** `/api/late/schedule-post` trusted the caption held in the browser.
- **Fix:** `schedule-post` takes `expectedCaption` and returns 409 `caption_changed` if the saved caption is different. It records `sent_caption`, `sent_caption_version` and `sent_at`. A database trigger (`migrations/042-post-version-history.sql`) records every change. The calendar polls `/api/calendar/changes`. The approval link and portal also send `expected_caption`.
- **Don't re-break:** Never schedule from browser state alone. Keep the 409 check. Stamp writes with `src/lib/postHistory.ts` (see B-005).

### B-017: Approval comments went missing
- **Status:** Fixed 2026-12-04 (commits cbc1668, 8c811c2)
- **Symptom:** Feedback a client left in the portal (Improve, mobile review, bulk approve) didn't show in the calendar's or the portal's comment thread.
- **Cause:** That feedback was only saved in `client_feedback` / `post_approvals.client_comments`, single fields that the next status change overwrites. Approval-link comments were written without checking for errors. Comments on portal uploads were rejected by the `post_type` check constraint. The recovery migration then failed because `scheduled_posts.client_id` is **text** in production while `clients.id` is a uuid.
- **Fix:** `recordFeedbackComment` in `src/lib/postComments.ts` is used by `src/app/api/portal/approvals/route.ts` and `src/app/api/approval-sessions/submit-approval/route.ts`. `migrations/041-recover-approval-comments.sql` allows `portal_upload` and recovers old feedback (comparing ids as text).
- **Don't re-break:** All written feedback goes into `post_comments` through `recordFeedbackComment`. Valid `post_type` values are `calendar_scheduled`, `scheduled` and `portal_upload`. In SQL, compare `scheduled_posts.client_id` as text.

### B-018: iPhone videos played as a black box on Windows
- **Status:** Fixed 2026-11-30 (commit c45ff5d)
- **Symptom:** In the portal or an approval link, a reel showed its length but only a black frame. It worked on Macs.
- **Cause:** iPhone videos are HEVC (often 10-bit) `.mov` files, which Chrome, Edge and Firefox on most Windows PCs can't play.
- **Fix:** Video players load `/api/media/playable` (`src/app/api/media/playable/route.ts`, `src/lib/playableVideo.ts`). It makes an H.264 720p copy once with ffmpeg, caches it under `playable/` in the media bucket, and redirects to it. The original file is still what gets published.
- **Don't re-break:** New video players should use the helper in `src/lib/videoUtils.ts`. Keep ffmpeg in `outputFileTracingIncludes` in `next.config.ts`. This route is affected by B-001.

### B-019: Videos (and large photos) failed to post with "Image upload failed" / 413
- **Status:** Fixed 2026-11-25 (commit 8e089f5). Earlier: f77f184 (2026-02-01, image compression)
- **Symptom:** Scheduling a post with a real video failed. Large photos failed before the compression fix.
- **Cause:** Zernio's direct multipart `/v1/media` upload only accepts about 4.5MB. Every video was also sent with media type `image`.
- **Fix:** `src/lib/lateMedia.ts` compresses photos with sharp, and sends videos and anything over the limit through `POST /v1/media/presign` + PUT (up to 5GB). If that fails, it passes the public storage URL. `schedule-post` marks videos as `type: 'video'`.
- **Don't re-break:** Use `lateMedia.ts` for every upload to Zernio, never a direct multipart upload (B-004 still does one).

### B-020: Dragging posts on the calendar didn't work or gave no feedback
- **Status:** Fixed 2026-11-25 (commits fcbd21f, 3409610). Earlier: 9daeb93 (2025-11-04), 36a9224 (2026-09-09)
- **Symptom:** Posts dropped on a day or another week didn't move, or moved without any sign of where they'd land.
- **Cause:** In 9daeb93, the drop handler split the post key on every hyphen, which broke UUIDs. In 36a9224, drop zones for empty week space carried no date, so the drop silently failed. Later, the "Add a post" button only accepted files, not posts, and drop targets weren't highlighted.
- **Fix:** `src/components/TrelloBoardCalendar.tsx` and `src/components/ColumnViewCalendar.tsx` split keys on the first hyphen only, give every day and week drop zone a date, open a day picker for week drops, and highlight the target.
- **Don't re-break:** Ids are UUIDs that contain hyphens. Don't build keys like `type-id` and then split them on every `-`. After changing drag and drop, test: drop on a day, on empty week space, and on "Add a post".

### B-021: Competitor Research returned 500 errors
- **Status:** Fixed 2026-11-25 (commit 348b4ac)
- **Symptom:** The Competitor Research page failed with a server error.
- **Cause:** The research profile pre-filled from the brand profile had key offerings and region text longer than validation allowed. Missing migrations (039/040) also caused 500s.
- **Fix:** `src/lib/competitor-research/profile.ts` trims those fields. `src/app/api/clients/[clientId]/competitor-research/route.ts` returns a clear setup message when tables are missing.
- **Don't re-break:** When pre-filling from other data, trim it to the validator's limits. See B-012.

### B-022: Caption chat and the Content Agent failed after switching to a newer OpenAI model
- **Status:** Fixed 2026-11-24 (commits 93f0893, e73e6e4)
- **Symptom:** Caption chat returned a 500, and the Content Agent stopped working, after `OPENAI_MODEL` was changed.
- **Cause:** gpt-5+ and o-series models reject `max_tokens` and custom `temperature`. gpt-6.x also rejects function tools combined with `reasoning_effort` other than `none`.
- **Fix:** `completionParams()` in `src/lib/openaiParams.ts` picks the right parameters for each model family. It's used by `src/app/api/ai/route.ts`, `src/lib/autopilot-agent/loop.ts` and others.
- **Don't re-break:** Every OpenAI call must build its parameters with `openaiParams.ts`. After changing the model, test caption chat and one Content Agent run.

### B-023: Connecting a social account ended on the login page, or failed after it worked
- **Status:** Fixed 2026-11-03 (commits 815fcf7, b843cd0). Earlier: 9a06701 (2025-10-28), fdf5918 (2026-09-28), d9e98ba (2026-10-27)
- **Symptom:** After connecting Instagram or Facebook, the user was logged out or landed on the login screen, or saw "Missing required OAuth parameters" even though the account had connected. In the Instagram/Facebook in-app browser, connecting always ended at login.
- **Cause:** This happened several times for different reasons. The return URL was built from `NEXT_PUBLIC_APP_URL` rather than the host the user was on, so the session cookie wasn't sent back. The callbacks weren't public in the middleware. The callback expected a Bearer header, which a browser redirect never has. Zernio returns `connected=<platform>` without the other parameters the code required. The callbacks redirected straight to auth-protected pages.
- **Fix:** `src/lib/requestAppUrl.ts` builds the return URL from the request host. Both callbacks (`src/app/api/late/oauth-callback/route.ts`, `facebook-callback/route.ts`) are public, authenticate from the cookie, accept `connected=`, and send every outcome through the public `/oauth/complete` page (`oauthCompleteUrl` in `src/lib/returnPath.ts`).
- **Don't re-break:** Follow the rules in CLAUDE.md under "Social account connections". Test connecting in a fresh browser and on a phone.

### B-024: Changing a post's day or time didn't change when it went out
- **Status:** Fixed 2026-10-27 (commits 77005aa, 2496609)
- **Symptom:** A post moved to a new day in the calendar still published at the old time. In the portal, the day pill kept showing the old day.
- **Cause:** Only the app's database record changed. The post already scheduled in Zernio wasn't moved. The portal modal didn't update its local state.
- **Fix:** `syncLateSchedule` in `src/lib/lateReschedule.ts` moves the post in Zernio when it's still scheduled there, and refuses moves into the past. It's called from `src/app/api/calendar/scheduled/route.ts` and `src/app/api/portal/calendar/route.ts`. Both modals update right away and undo the change if saving fails.
- **Don't re-break:** Any change to a post's date or time must also go through `syncLateSchedule`.

### B-025: Content Agent used hundreds of credits per run, and credits never reset monthly
- **Status:** Fixed 2026-09-29 (commits 2cd3fec, dc47eb1)
- **Symptom:** One agent run used up a month of credits. Monthly credits didn't come back on renewal. The agent panel never warned about low credits, then the server refused with a 402. The billing page's "used/max" looked like credits remaining.
- **Cause:** Billing was based on total tokens ÷ 500. The agent re-sends the whole conversation every step, so cost grew quadratically. Nothing reset `ai_credits_used_this_month` on renewal. The panel used a hard-coded 13-credit estimate while the server required `estimateWorstCaseCredits()`.
- **Fix:** Runs now cost 1 credit plus 1 per draft (`src/lib/autopilot-agent/constants.ts`). Credits reset on `invoice.paid` (`src/app/api/stripe/webhook/route.ts`), with a fallback reset in the credit check (`src/lib/subscriptionMiddleware.ts`, guarded by `usage_reset_date`). The panel and billing page use the shared estimate. `migrations/029` adds the missing `metadata` column.
- **Don't re-break:** The UI and the server must use the same credit functions. Never bill by token count inside the agent loop.

### B-026: Dropdown menus ignored clicks on their options
- **Status:** Fixed 2026-09-28 (commit 275010c)
- **Symptom:** Picking an option did nothing (e.g. the holiday region stayed on GB).
- **Cause:** The outside-click listener runs before React's handlers, so it closed the menu on every click, including clicks on an option. The option's `onClick` never ran.
- **Fix:** `src/components/ui/select.tsx` ignores clicks inside the select.
- **Don't re-break:** Capture-phase outside-click handlers must check `ref.contains(target)`.

### B-027: An Instagram carousel showed "failed" but went live, and retrying posted it twice
- **Status:** Fixed 2026-09-28 (commits 9f0955e, 57b1202)
- **Symptom:** Scheduling a post whose time had passed showed an error, but the post appeared on Instagram. Retrying published it again. `late_post_id` was saved empty.
- **Cause:** Zernio publishes past-due posts inside the request, and a carousel took about 90s, longer than the route's 60s limit. The response id is at `post._id`, which the code didn't read.
- **Fix:** `src/app/api/late/schedule-post/route.ts` schedules past-due posts one minute ahead (`PAST_DUE_BUFFER_MS`) so Zernio queues them and replies straight away. `maxDuration` is 300, and the code reads `post._id`.
- **Don't re-break:** Never send Zernio a `scheduledFor` that has already passed. Read the post id from `post._id` first.

### B-028: The "posted to" banner only showed the last platform
- **Status:** Fixed 2026-09-28 (commit f7ebb97)
- **Symptom:** A post sent to Facebook and then Instagram only listed Instagram.
- **Cause:** Each schedule replaced `platforms_scheduled` instead of adding to it, and the calendar made its own follow-up write.
- **Fix:** `schedule-post` merges into the existing list and returns it. The calendar uses the returned list.
- **Don't re-break:** Add to `platforms_scheduled`, never overwrite it.

### B-029: Content Agent runs failed partway through
- **Status:** Fixed 2026-09-27 (commit 5581103)
- **Symptom:** An agent run stopped with an error.
- **Cause:** Each step re-sends the growing conversation, so runs hit OpenAI's tokens-per-minute limit (429).
- **Fix:** `src/lib/autopilot-agent/loop.ts` retries 429s with 5–25s waits (about 75s in total, within the route's 300s limit).
- **Don't re-break:** Keep the retries, and keep total wait time under the route's `maxDuration`.

### B-030: Carousels went out with only the cover photo
- **Status:** Fixed 2026-09-22 (commit a9671fc)
- **Symptom:** A multi-photo post published to social media as a single photo.
- **Cause:** `schedule-post` only sent `image_url` and ignored `media_urls`.
- **Fix:** `schedule-post` sends every photo in `media_urls`. Upload logic moved to `src/lib/lateMedia.ts`. The Content Suite saves `media_urls`.
- **Don't re-break:** Carousels live in `media_urls`, and `image_url` is just the cover. Keep `carousel_order` when sorting (see B-037).

### B-031: Vercel build failed loading Google Fonts
- **Status:** Fixed 2026-09-22 (commit 4ca70d8)
- **Symptom:** Deploy failed with "next/font/google queries have exactly one entry".
- **Cause:** Turbopack couldn't resolve the `next/font/google` Montserrat files.
- **Fix:** Fonts are served from local woff2 files (`src/app/fonts/index.ts`, `next/font/local`).
- **Don't re-break:** Don't add `next/font/google` again. Add font files locally.

### B-032: Social posting, logins and page loads hit Supabase's auth rate limit
- **Status:** Fixed 2026-09-21 (commit 49d1d4e)
- **Symptom:** Random auth failures under normal use.
- **Cause:** Every API request called `supabase.auth.getUser()`, which is a network round trip, so the app ran into Supabase's per-IP auth rate limit.
- **Fix:** `src/lib/authHelpers.ts` checks the JWT locally with `auth.getClaims()`.
- **Don't re-break:** In API routes, use the helpers in `authHelpers.ts` (`requireAuth`, `requireClientOwnership`) instead of calling `getUser()` yourself.

### B-033: Uploaded videos previewed for a moment, then went blank
- **Status:** Fixed 2026-09-04 (commits 102eda9, 01d9b91)
- **Symptom:** Videos in the calendar and portal showed a frame and then turned grey, with no way to play them. Thumbnails pulsed forever.
- **Cause:** Previews used `<img>` tags for video URLs, and a later video error wiped the frame that had already loaded. Canvas snapshots were blocked by missing CORS headers.
- **Fix:** `src/components/VideoThumbnail.tsx` keeps the decoded frame, shows the paused video when a snapshot isn't possible, and has a timeout. Modals and previews use real `<video controls>`.
- **Don't re-break:** Check whether media is a video (`src/lib/videoUtils.ts`) before rendering it. Never put a video URL in an `<img>`.

### B-034: Normal app use hit "Too many requests" (429)
- **Status:** Fixed 2026-09-04 (commit 102eda9). Earlier: 643c882 (2025-12-15). Finished by B-001
- **Symptom:** Tagging posts, loading the calendar or logging in failed with 429.
- **Cause:** In `src/lib/simpleRateLimit.ts`, dashboard routes fell into the `public` tier (10 requests per 15 minutes), and the `authenticated` tier was 100 per 15 minutes.
- **Fix:** Added many `/api/...` prefixes to `routePatterns`, raised `authenticated` to 1000 per 15 minutes, and counted requests per user from the JWT.
- **Don't re-break:** See B-001: unlisted routes now default to the signed-in tier.

### B-035: Stripe billing dates were missing
- **Status:** Fixed 2026-08-16 (commit 0300b88). Leftover: B-003
- **Symptom:** Subscription period start and end dates weren't saved after checkout or renewal.
- **Cause:** In Stripe API version 2025-09-30, `current_period_start/end` moved from the subscription to its line items.
- **Fix:** `src/app/api/stripe/webhook/route.ts`, `callback/route.ts`, `verify-checkout/route.ts` and `subscription/route.ts` read them from `items.data[0]`.
- **Don't re-break:** Read the period dates from the items.

### B-036: "Insufficient AI credits" showed when credits weren't the problem
- **Status:** Fixed 2026-08-14 (commit 1e7ed4f)
- **Symptom:** Caption generation said "0 credits remaining" for users who had credits.
- **Cause:** The client treated every 403 from `/api/ai` as a credits error, but `requireClientOwnership` also returns 403 for access problems. The message was hard-coded.
- **Fix:** `src/lib/contentStore.tsx` and `CaptionGenerationColumn.tsx` only show the credits dialog when the server says it's a credits problem (`INSUFFICIENT_CREDITS`), and they show the server's message.
- **Don't re-break:** Decide what went wrong from the error code, not the HTTP status alone.

### B-037: Carousel photos appeared as separate posts, in the wrong order, or wouldn't delete
- **Status:** Fixed 2026-06-01 (commits f0168fc, 0b448a8, f517d77, a2dccf6)
- **Symptom:** A 5-photo upload showed as 5 calendar cards, the cover was the last photo, deleting removed only one photo, portal bulk delete failed with 401, and downloads only saved one image or opened a new tab.
- **Cause:** Uploads weren't grouped by `carousel_group_id`. `carousel_order` wasn't passed to the modal or the approval page, so everything defaulted to 0. Uploads were placed by `created_at` instead of `target_date`. Portal bulk delete called `/api/calendar/scheduled`, which needs an agency Bearer token. Downloads used `<a download>` on a URL from another site.
- **Fix:** Uploads are grouped and sorted by `carousel_order` in `src/components/PortalColumnViewCalendar.tsx`, `ColumnViewCalendar.tsx` and `src/app/api/approval-sessions/posts-by-token/route.ts`. The portal uses `/api/portal/delete-post`. Downloads fetch each file as a blob.
- **Don't re-break:** Always sort carousel items by `carousel_order`, and act on the whole group. The portal must only call `/api/portal/*` routes.

### B-038: Content Suite image upload spun forever
- **Status:** Fixed 2026-05-20 (commit 833af94)
- **Symptom:** After the move to Supabase Storage, photo uploads never finished.
- **Cause:** The `media` bucket might not exist, and the direct upload to Supabase could fail on CORS with no fallback. The spinner had no error state.
- **Fix:** `src/app/api/upload-presigned-url/route.ts` creates the bucket if it's missing. `src/lib/blobUpload.ts` falls back to a server upload, and the UI shows an error.
- **Don't re-break:** Every upload spinner needs an error state.

### B-039: Uploads failed with 413 "Request Entity Too Large"
- **Status:** Fixed 2026-05-06 (commit a304436). Earlier: 217435b (2025-12-08), 872dc22 (2025-12-09), 7e55369 (2025-12-16). See also B-019
- **Symptom:** Photos over about 4MB, and any video, failed to upload or to generate captions. Some failures showed as a JSON parse error.
- **Cause:** Vercel rejects request bodies over **4.5MB** before the app's code runs, and base64 adds about 33%. Vercel returns plain text, which broke `response.json()`.
- **Fix:** Files go straight from the browser to storage through signed upload URLs (`src/lib/blobUpload.ts`, `/api/upload-presigned-url`, `/api/portal/upload`). Images are compressed before being sent to `/api/ai`. Uploads moved from Vercel Blob to Supabase Storage in 08f7b8a.
- **Don't re-break:** Never send file contents through an API route. Upload to storage and pass the URL. Read error responses with `.json().catch(...)`.

### B-040: Signing up failed
- **Status:** Fixed 2026-02-09 (commit 5315474)
- **Symptom:** New users couldn't create an account.
- **Cause:** The trial-signup database trigger had no `search_path` and failed under RLS. Its error blocked the signup.
- **Fix:** `migrations/004-update-trigger-for-trial.sql` adds `SET search_path TO 'public'` and an exception handler.
- **Don't re-break:** Database trigger functions need `SET search_path` and must not throw during signup.

### B-041: "Get started" on the pricing page went to login instead of checkout
- **Status:** Fixed 2026-02-02 (commit dbcca24)
- **Symptom:** Choosing a paid plan while logged out ended at `/auth/login?redirect=/pricing`, with no checkout.
- **Cause:** The chosen `priceId` was lost on the way through signup and login.
- **Fix:** `src/app/pricing/page.tsx`, `src/app/auth/signup/page.tsx` and `src/app/auth/login/page.tsx` carry `priceId` through and start checkout after signing in.
- **Don't re-break:** Test the logged-out "Get started" flow after changing auth pages.

### B-042: Posts went out at the wrong time or on the wrong day
- **Status:** Fixed 2025-12-02 (commit d6d9311). Earlier: c5a1cda (2025-08-31), 75f68bb (2025-09-01), aa37a6e (2025-09-02)
- **Symptom:** Posts appeared in Zernio at a different time, or on a different day, from the calendar.
- **Cause:** At first the date was converted through `new Date()` (which uses the server's timezone, UTC on Vercel). The first "fix" added 24 hours to make up for it, and that was removed a day later. Later every client was hard-coded to `Pacific/Auckland`.
- **Fix:** `schedule-post` sends the local wall-clock time (`2024-09-16T18:00:00`) plus the client's own `timezone` (`clients.timezone`, default `Pacific/Auckland`). `zonedLocalToUtcMs` in `src/lib/lateReschedule.ts` handles comparisons in UTC.
- **Don't re-break:** Never add or subtract hours to fix a timezone. Pass the local time and the IANA timezone name. Don't parse a date-only string with `new Date()` on the server.

### B-043: AI caption generation said "I'm sorry, I can't assist with that" or failed on images
- **Status:** Fixed 2025-10-28 (commits ba38e3b, 129bb01, 9b5e10e). Earlier: 293a08b (2025-08-25)
- **Symptom:** Captions failed for uploaded photos, and images vanished after navigating back to the Content Suite.
- **Cause:** The browser sent `blob:` URLs, which only work in that browser tab, so OpenAI and the server couldn't read them. The CSP also blocked `blob:` fetches.
- **Fix:** Images are turned into base64 or public HTTPS URLs before being sent (`src/lib/contentStore.tsx`). `blob:` was added to `connect-src` in `next.config.ts`.
- **Don't re-break:** Never send a `blob:` URL to the server or save it in the database.

### B-044: Pages made hundreds of API calls and flickered
- **Status:** Fixed 2025-10-27 (commits faa7817, 3db17b2, 40ebb55, 256d965), plus the password-reset loop (B-014)
- **Symptom:** The portal calendar's day cards kept reloading. The sidebar called `/api/clients` hundreds of times. The Content Suite froze.
- **Cause:** `useEffect` dependency lists included functions that are rebuilt on every render (e.g. `getAccessToken`, fetch functions), so each render triggered another fetch.
- **Fix:** Unstable functions were removed from dependency lists or wrapped in `useCallback` (`src/components/Sidebar.tsx`, the calendar page, the Content Suite page, the portal calendar).
- **Don't re-break:** After adding a `useEffect` that fetches, open the browser's network tab and check it runs once. Don't put functions that aren't wrapped in `useCallback` in its dependency list.

### B-045: Creating a client failed with an empty error
- **Status:** Fixed 2025-10-23 (commit 98baab6)
- **Symptom:** "Create client" failed with a blank error.
- **Cause:** The code used two different names for the Supabase service key (`SUPABASE_SERVICE_ROLE_KEY` and `NEXT_SUPABASE_SERVICE_ROLE`), and validation rejected an empty `brand_voice_examples`.
- **Fix:** Standardised on `NEXT_SUPABASE_SERVICE_ROLE` (`createSupabaseAdmin` in `src/lib/supabaseServer.ts`) and relaxed the validator in `src/lib/validators.ts`.
- **Don't re-break:** Two routes still read `SUPABASE_SERVICE_ROLE_KEY` (`src/app/api/user/logo/route.ts`, `src/app/api/calendar/export-pdf/route.ts`), so keep **both** variables set in Vercel, or switch those routes to `createSupabaseAdmin()`.

### B-046: Approvals made in the portal didn't show in the agency calendar
- **Status:** Fixed 2025-10-06 (commit d90b5cf)
- **Symptom:** A client approved a post in the portal, but the agency calendar still showed it as pending.
- **Cause:** The portal sent the wrong `post_type`, so the approval updated a different table.
- **Fix:** The portal sends the `post_type` that matches the table the post lives in. The portal calendar page from that time has since been replaced by `src/app/portal/[token]/page.tsx`.
- **Don't re-break:** `post_type` decides which table an approval or comment updates. Check it whenever you add a new kind of post (see B-017).

### B-047: The build broke after a bulk find-and-replace of apostrophes
- **Status:** Fixed 2025-10-02 (commits 5ccca79, 50fd674, 95785c2, 8ebffed, eafb15e, d3b4fe5, 898e3dc)
- **Symptom:** Several broken deploys in one day.
- **Cause:** An automated replacement of `'` with `&apos;` (to satisfy a lint rule) also changed apostrophes inside JavaScript strings and code, which broke the syntax. Each partial fix broke something else.
- **Fix:** The broken lines were repaired by hand, one commit at a time.
- **Don't re-break:** Don't run bulk find-and-replace across `.tsx` files. Fix lint warnings one file at a time and build after each change.

### B-048: Deleting a client failed, and so did recreating its Zernio profile
- **Status:** Fixed 2025-09-21 (commit d92a74b)
- **Symptom:** Deleting a client errored, and creating a client could fail with "profile already exists".
- **Cause:** The delete request had no Authorization header. Zernio won't delete a profile that still has connected accounts, and it rejects duplicate profile names.
- **Fix:** Accounts are disconnected first (`disconnectAllLateAccounts`), and the "already exists" response is handled.
- **Don't re-break:** Disconnect accounts before deleting a Zernio profile.

### B-049: Editing a post from the old planner said "Cannot edit this post in its current status"
- **Status:** Fixed 2025-09-16 (commit 09e1435)
- **Symptom:** Saving changes to a planner/calendar post was refused.
- **Cause:** `src/app/api/posts-by-id/[postId]/route.ts` applied the `posts` table's status rules to calendar posts, which don't have that status field.
- **Fix:** Calendar posts are detected and allowed to be edited.
- **Don't re-break:** `posts-by-id` serves several tables. Check which table a post came from before applying status rules.

### B-050: The same client was created twice
- **Status:** Fixed 2025-09-14 (commit 33d90ce)
- **Symptom:** Clicking "Create" once (or twice quickly) made two clients.
- **Cause:** The form could be submitted twice before the first request finished.
- **Fix:** Guarded with state and a ref in the new-client form (then `src/app/dashboard/clients/new-v2/page.tsx`, since replaced) and `src/app/api/clients/create/route.ts`.
- **Don't re-break:** Buttons that create things must be disabled while their request is running.

### B-051: Logs filled with image data
- **Status:** Fixed 2025-09-02 (commit aa37a6e). See `docs/archive/notes/binary-flood-fix-summary.md`
- **Symptom:** The terminal and Vercel logs filled with huge blocks of characters, hiding real errors.
- **Cause:** Request bodies containing base64 images were logged with `JSON.stringify`.
- **Fix:** Logs only list keys and sizes (`schedule-post`, the client create route, the LATE proxy).
- **Don't re-break:** Never log whole request bodies, captions with media, or tokens. Use `logger` and log metadata only.

### B-052: Next.js 15 upgrade broke API routes
- **Status:** Fixed 2025-08-26 (commits a72ba76, 2b07fe0)
- **Symptom:** API routes errored on `params` and `cookies()`.
- **Cause:** Next.js 15 made `params` and `cookies()` async.
- **Fix:** `await params` and `await cookies()` in routes.
- **Don't re-break:** In route handlers, `params` is a Promise. `npx tsc --noEmit` reports places where `cookies()` isn't awaited (`src/lib/supabaseServer.ts`, `src/app/auth/callback/route.ts`, `src/app/api/auth/login/route.ts`). Check those if auth cookies stop working.

### B-053: Content Suite showed a hydration error, or old content after a refresh
- **Status:** Fixed 2025-08-25 (commit 2ec572e). See also `docs/archive/notes/content-suite-blank-refresh-fix.md`
- **Symptom:** A React hydration mismatch error, broken images, or text from a previous session coming back.
- **Cause:** State was read from `localStorage` during the first render, which differs between server and browser. `clearAll()` reset React state but not `localStorage`.
- **Fix:** `localStorage` is read only after the component mounts (a `hasHydrated` flag), and `clearAll()` clears the stored keys.
- **Don't re-break:** Don't read `localStorage` or `window` during render. Clear storage whenever you clear the matching state.

---

## 3. Fragile areas

These parts of the app have been fixed most often. After changing anything here, run the checks in the last column.

| Area | Why it breaks | Main files | What to check after changing it |
|---|---|---|---|
| Scheduling to Zernio | Zernio's response shapes, size limits and timing; several Zernio posts per calendar post; the caption must match what was approved; Instagram's video size limits | `src/app/api/late/schedule-post/route.ts`, `src/lib/lateReschedule.ts`, `src/lib/lateMedia.ts`, `src/lib/captionLibraryServer.ts`, `src/lib/zernio/mediaPreparation.ts` | Schedule a photo, a carousel, a video and a past-due post to two accounts. Schedule a video over 300MB to Instagram + Facebook (Instagram gets the compressed copy, Facebook the original). Then move it and delete it, and confirm Zernio matches (B-013, B-019, B-027, B-030, B-060) |
| Calendar loading and drag and drop | Row limits, UUID keys, optimistic updates, live polling | `src/app/dashboard/client/[clientId]/calendar/page.tsx`, `src/components/TrelloBoardCalendar.tsx`, `ColumnViewCalendar.tsx`, `src/app/api/calendar/scheduled/route.ts` | Client with 200+ posts. Drag to a day, to another week and to "Add a post". Network tab shows no repeating fetches (B-015, B-020, B-044) |
| Approvals, comments, history | Several tables keyed by `post_type`, single-value fields that get overwritten, actor stamping | `src/app/api/portal/approvals/route.ts`, `src/app/api/approval-sessions/*`, `src/lib/postComments.ts`, `src/lib/postHistory.ts`, `src/lib/approvalWatchers.ts` | Approve, improve and comment from the portal and from an approval link. Check the thread, the history and the email (B-016, B-017) |
| Social account connection (OAuth) | Cookies, host names, public routes, Zernio's callback parameters | `src/app/api/late/oauth-callback/route.ts`, `facebook-callback/route.ts`, `src/lib/returnPath.ts`, `src/lib/requestAppUrl.ts`, `src/middleware.ts`, `src/app/oauth/complete/page.tsx` | Connect Instagram and Facebook in a fresh browser and on a phone (B-023) |
| Login, signup, password reset | PKCE vs legacy links, middleware public lists, DB triggers | `src/app/auth/*`, `src/middleware.ts`, `src/contexts/AuthContext.tsx`, `migrations/004-*` | Signed-out password reset from a real email. New signup. Logged-out "Get started" (B-014, B-040, B-041) |
| Home dashboard (`/dashboard`) | Rendering a page component inline without a Suspense boundary, data that only some accounts have | `src/app/dashboard/page.tsx`, `src/app/dashboard/layout.tsx`, `src/app/dashboard/client/[clientId]/page.tsx` | Production build: Home with one brand, a single-client plan and two brands, all load without "Application error" (B-059) |
| Uploads and media | Vercel's 4.5MB body limit, HEVC video, carousels, `blob:` URLs | `src/lib/blobUpload.ts`, `src/app/api/upload-presigned-url/route.ts`, `src/app/api/portal/upload/route.ts`, `src/components/VideoThumbnail.tsx`, `src/lib/playableVideo.ts` | Upload a 20MB photo, an iPhone video and a 5-photo carousel. View them in the portal on a Windows browser (B-018, B-033, B-037, B-039) |
| AI credits and billing | UI and server computing credits differently, Stripe API changes, missed webhooks | `src/lib/subscriptionMiddleware.ts`, `src/lib/subscriptionHelpers.ts`, `src/app/api/stripe/webhook/route.ts`, `src/lib/autopilot-agent/constants.ts` | Credits shown = credits the server allows. A run costs what the panel said. Renewal resets usage (B-025, B-036, B-035) |
| OpenAI calls | Each model family accepts different parameters, plus rate limits | `src/lib/openaiParams.ts`, `src/app/api/ai/route.ts`, `src/lib/autopilot-agent/loop.ts` | Caption chat and one Content Agent run on the configured `OPENAI_MODEL` (B-022, B-029) |
| Rate limiting | Limits too low for polling pages; counts are per server instance | `src/lib/simpleRateLimit.ts` | `npm test` (`simpleRateLimit.test.ts`); a page that polls stays well inside its tier (B-001, B-034) |
| Timezones | Server runs in UTC; clients are in many zones | `schedule-post`, `src/lib/lateReschedule.ts`, `src/lib/timezones.ts` | Schedule for a client in a different timezone and compare the time in Zernio (B-042) |
| Database migrations | Run by hand; ids typed differently in production (`scheduled_posts.client_id` is text) | `migrations/` | Tell the owner which migration to run. The route handles a missing table (B-012, B-017) |
| Build settings | Type and lint errors are ignored, so broken code can ship | `next.config.ts` | Run `npx tsc --noEmit` and compare the error count before and after your change (B-002) |
