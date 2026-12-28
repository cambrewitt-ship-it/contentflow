Last reviewed: 2026-12-21.

# Changelog

What changed in the app, month by month, in plain English — so anyone (including an AI agent) can see the
project's history before touching code. For *why* things are built a certain way, see `docs/DECISIONS.md`.

How to add an entry:
- Newest first. Put it under the current month's heading (`## January 2027`); add the heading if it's missing.
- One line per change a user would notice, or per important fix. Group several commits on the same feature into one line.
- Format: `- **YYYY-MM-DD** — what changed for users, in plain words (not code detail). (commit abc1234)`
- Skip typo fixes, formatting, lint and refactors nobody can see.
- If a change replaces or undoes an earlier one, say so ("replaces the 2026-09 Column view").

Names used below: the product is **Content Manager** (the repo is still called `contentflow`). The posting
provider **LATE** was renamed **Zernio** in late 2026; the code still says LATE. The "planner" became the
**Calendar** in October 2025, and "Autopilot" became the **Content Agent** in September 2026.

## December 2026

- **2026-12-29** — The calendar no longer slows down and crashes when you open a post you've just created and click inside it. (Sentry JAVASCRIPT-NEXTJS-42)
- **2026-12-24** — Scheduling a very large video no longer fails with "Media upload failed … (error 504)": videos are passed to Zernio by link instead of being downloaded and re-uploaded. While an Instagram video is being compressed, a note appears within seconds (not minutes), stays on screen on every page, and says you can close the post window and keep working as long as Content Manager stays open; the browser asks before you close it. (commit c3c1407)

- **2026-12-24** — Videos over 300MB can go to Instagram: when you schedule one, the Instagram copy is compressed first (this can take a few minutes; a note says so, keep the page open) and other platforms still get the original. Upload screens show a note when a video is over Instagram's limit. A video that can't be compressed (over 1GB, or HDR) now fails with a plain reason when you schedule it, instead of failing later at publish time. Needs migration 044 run in Supabase to remember compressed copies between tries. (commit 59bf06e)

- **2026-12-22** — Accounts with one business profile can open their dashboard again: since mid-November it crashed straight after login with "Application error: a client-side exception has occurred", in every browser. (commit 81d58f0)
- **2026-12-22** — The History section in the post window starts closed (click it to open). A warning still shows when the copy sent to Zernio is out of date.
- **2026-12-22** — Video posts schedule again: they failed with "Media upload failed" and a page of code, to any platform. Upload errors now show a plain reason.
- **2026-12-21** — Clients no longer get "Too many requests" errors in the portal (it happened a few minutes after opening it), on approval links, when playing videos or when uploading. The request limits now count properly and fit real use.
- **2026-12-21** — Bought AI credit packs are kept until used (they could disappear at plan renewal), can't be added twice if Stripe re-sends a payment, and show on the billing page and in the Content Agent. A job that runs past the last bought credits now takes the rest from the monthly allowance. Needs migration 043 run in Supabase.
- **2026-12-21** — Removed the Content Agent's unused "publish now" route (nothing called it; agent posts are scheduled from the calendar).
- **2026-12-21** — One post can now be scheduled to several accounts at once (e.g. Facebook + Instagram) from the calendar toolbar, the post window and the Content Suite. If one platform refuses, the others still go out and the reason is shown. (commit 5971dc6)
- **2026-12-21** — Moving or deleting a post now updates every copy Zernio has of it, not just the last one sent. (commit 5971dc6)
- **2026-12-21** — Safety checks: every push to GitHub now runs unit tests (scheduling, time zones, login/OAuth safety, Facebook captions, cron security), a type check that blocks new errors, lint and a build. New living docs in `docs/` (architecture, data, decisions, bugs, this changelog) that agents read before changing code and update as they go.
- **2026-12-21** — Housekeeping: 140 old notes, 64 loose SQL files and 16 one-off scripts moved out of the project root into `docs/archive` (kept, but not to be trusted or run). (commit 87d1664)
- **2026-12-17** — Password reset links work again; before this every link said "Invalid or expired". (commit ab467ef)
- **2026-12-14** — Calendar no longer hides newly added posts once a client has 200+ posts. (commit d19c316)
- **2026-12-08** — Post history: every change to a calendar post (caption, photos, date, status, platforms) is recorded with who did it and when, with word-by-word differences and "compare any two versions". (commit 6ad1f8e)
- **2026-12-08** — The calendar refuses to send a caption that someone changed after the page was loaded, and records exactly which copy was sent. (commit 6ad1f8e)
- **2026-12-08** — Caption edits to a post already with Zernio are sent to Zernio; if it already published, the agency is alerted that the live post has the old wording. (commit 6ad1f8e)
- **2026-12-08** — Calendar and client portal update live without reloading and show who changed what. (commit 6ad1f8e)
- **2026-12-04** — Client feedback no longer goes missing: every approval comment is kept on the post's comment thread, the approval link shows the whole thread, and lost older feedback was recovered. (commit cbc1668)

## November 2026

- **2026-11-30** — iPhone videos now play in Windows browsers (portal and approval links). (commit c45ff5d)
- **2026-11-29** — PDF exports show video posts as a thumbnail with a play button and a link to the portal, instead of a blank box. (commit d6de82a)
- **2026-11-25** — Videos can be posted without "Image upload failed (413)" errors. (commit 8e089f5)
- **2026-11-25** — Calendar board: deleting or moving posts already sent to Zernio no longer fails; dragging shows clearly where a post will land. (commit fcbd21f)
- **2026-11-25** — Videos play in approval-link previews; photos can be swapped or added in the calendar post window. (commits be16097, 348b4ac)
- **2026-11-25** — The caption @ menu can search Instagram for accounts to tag, including the account's linked Facebook Page name. (commits 7749e92, 24b5d10)
- **2026-11-24** — New Competitor Research page: track up to 15 Instagram/TikTok accounts and get insights and ready-to-post ideas in the client's voice. (commit 5605a12)
- **2026-11-24** — "Notify by email": chosen people get an email when a post is approved, sent back, commented on or moved. (commit abb1049)
- **2026-11-24** — Individual social accounts can be disconnected; account names (not just "Connected") appear on Schedule buttons, the connect page and emails. Two accounts on one platform are no longer posted to together by mistake. (commits 2f3aa8f, 171cf6b)
- **2026-11-24** — Home, /features and /social-preview pages now advertise the whole platform. (commit 9d8a828)
- **2026-11-17** — Analytics "Audience" tab: who follows and who engages, plus an AI-written "most engaged audience" persona with the data behind it. Captions and the Content Agent now write for that person. (commits aebfc07, bce3989)
- **2026-11-17** — Analytics shown with charts and best-time heatmaps; a results summary on each client's overview. (commit c82dea9)
- **2026-11-17** — The app's purple was replaced with a blue palette and small orange accents. (commit bb9094d)
- **2026-11-17** — Caption checker, "humanizer" and hook-writer tools in the post editor. (commit 883d0d6)
- **2026-11-17** — Calendar offers only Board and Month views (Column view removed); Board is no longer "beta". Sidebar starts open, and folds away in Board view. (commits e951485, 8244c95)
- **2026-11-11** — Full visual redesign of the app (new colours, font, sidebar with brand switcher, redesigned pages). The public landing page deliberately keeps its original look. (commits 1b15f5a, 6ac98f1)
- **2026-11-11** — Comments on ads and boosted posts show in the Comments inbox; live comment alerts switch on by themselves. (commits fefb2b8, c92f7c1)
- **2026-11-10** — Comments inbox with AI-drafted replies, keyword auto-DMs, and the Feed Checker (spelling/tone checks, missing links, comment moderation). (commit 889edad)
- **2026-11-10** — Scheduled background jobs actually run now; they had been silently sent to the login page. (commit 889edad)
- **2026-11-10** — Analytics: per-client results, post results in the calendar, weekly AI recommendations, and a "Needs attention" list for the agency. The AI now learns from what performed well. (commit 539829f)
- **2026-11-10** — "Keep the calendar filled" (the Content Agent drafts posts for empty days) and monthly client reports with a shareable link. (commit b74e4d3)
- **2026-11-10** — Typing @ or # in a caption suggests accounts to tag and hashtags; handles used in past captions are saved automatically. (commits 4ec1e5c, 2bae628)
- **2026-11-08** — Design Studio image editor (text, logos, overlays, filters, resizing) and per-client Brand Kits (logos, colours, fonts). (commits bce1979, 2e881fa, 567aa1d)
- **2026-11-03** — Connecting a social account never ends on the login page (e.g. inside Instagram's in-app browser), and successful connections are no longer reported as errors. (commits 815fcf7, b843cd0)
- **2026-11-03** — Dragging a post onto another week's "Add a post" button shows that it will move there. (commit 3409610)

## October 2026

- **2026-10-30** — Captions appear word by word as they are written, and generation is faster. (commits eb8320b, b308072)
- **2026-10-27** — Posting time can be changed from the post window, and the change also moves the post in Zernio. Changing a post's day is instant. (commits 77005aa, 2496609)
- **2026-10-27** — After connecting a social account you return to the screen you started on. (commit d9e98ba)
- **2026-10-27** — A token-protected "ingest" endpoint lets automated drafting agents add posts to chosen clients' calendars. (commit 8895643)
- **2026-10-27** — Autopost script gained a TikTok-style carousel look; footer links to PlanPulse and WebEdit. (commits ae16ece, a99a4a3)
- **2026-10-22** — Client portal: each person signs in with their own name and email (6-digit code), can reply to comments and @mention people, who get emailed. (commit 2908b6f)
- **2026-10-22** — Comment notification emails show the post's photo or a video thumbnail. (commit 1dc6a00)
- **2026-10-19** — Tagging posts is back in the Board view and post window. (commit 81eb3cd)
- **2026-10-19** — Caption chat is faster, shows a "thinking" animation, and no longer errors on newer OpenAI models. (commits 1531185, 93f0893)
- **2026-10-15** — Better captions: newer AI model, brand voice learned from the client's approved and published captions, reusable caption rules ("no emojis"), and a Tone of Voice guide drafted from the client's website. (commits 2503648, 0f8c040)
- **2026-10-15** — Drop a photo onto a week's "Add a post" button to start a post with it. (commit e416ee6)
- **2026-10-05** — Text-only posts, and captions written from a shared article link. (commit dff1c29)
- **2026-10-03** — The post picker is now called "Drafts", and a picked draft's caption can be edited. (commit 24358d4)
- **2026-10-02** — Board view: many more backgrounds (including ones built from the client's logo colours), a Trello-like picker, and Month view shown inside the board. (commits c8ee617, 9c4f062, e2bf8f7, a86732e)
- **2026-10-02** — "Select all" checkbox for each week; collapsed sidebar responds instantly. (commits 920f93e, 4babebb, addfedd)
- **2026-10-01** — Free social preview pages now also sell Content Manager; trial length on those pages corrected to 7 days. (commit 6cc0f31)

## September 2026

- **2026-09-30** — The app works properly on phones (bottom tab bar, full-screen windows, long-press to drag). (commit 6693ec5)
- **2026-09-30** — Unused pages removed and names made consistent ("Autopilot" → "Content Agent", "Settings" → "Agent Settings"). (commit 80b0125)
- **2026-09-29** — Content Agent no longer over-charges AI credits, and monthly credits now reset on renewal. (commits 2cd3fec, dc47eb1)
- **2026-09-29** — Content Agent lives inside the Content Suite; choose which photos a run may use; drafts shown as thumbnails with a preview. (commits 6349b05, 9a82638)
- **2026-09-29** — Approval status can be changed or cleared, and a post scheduled, from the post window; "Improve" button in the portal comment box. (commits 380aa0e, 343ab43)
- **2026-09-29** — The Board background is shared with the client portal, and the portal opens on the Board view. (commits 35b6881, fda0a31)
- **2026-09-28** — New Trello-style Board calendar view. (commits 7aa5694, 130f5e4)
- **2026-09-28** — Posts whose time has already passed are scheduled one minute ahead; fixes carousels showing "failed" while actually going live (and posting twice on retry). (commits 57b1202, 9f0955e)
- **2026-09-28** — Posts show which platforms they were scheduled/posted to and when; scheduling to a second platform no longer forgets the first. (commits d5a5bf1, f7ebb97)
- **2026-09-28** — Connecting a social account no longer logs you out. (commit fdf5918)
- **2026-09-28** — Content Agent: drafts, run briefs, brand tone of voice, caption feedback, and waiting out OpenAI rate limits instead of failing. (commits 111d0be, 07676e5, 5581103)
- **2026-09-23** — Calendar and portal approval links work the same way; client comments made on a link now show in the comment threads. (commit 46cd02a)
- **2026-09-22** — Carousels: uploading several photos makes a carousel post, and all photos are published (before, only the first). (commits be7a6eb, a9671fc)
- **2026-09-22** — Posts can be marked with their intended platforms, so approvers see the right preview. (commits ab3f4cc, 4e879fe)
- **2026-09-21** — Per-platform social preview landing pages; client logo in the portal; fixed sign-in errors caused by hitting Supabase's login rate limit. (commit 49d1d4e)
- **2026-09-14** — Autopost script publishes product-social drafts into the calendar. (commits dd4396a, b159310)
- **2026-09-09** — A scheduled post's day can be changed from the post window; posts can be dragged between weeks; agency can resubmit a post for approval. (commit 36a9224)
- **2026-09-04** — Captions editable directly in the post windows; uploaded videos play instead of going blank; automatic trial signup switched off. (commits 01d9b91, 102eda9)

## August 2026

- **2026-08-30** — Trello-style "add a post" in the portal, a rebuilt Content Agent (v2), and an in-app notifications bell. (commit c1ab9dc)
- **2026-08-16** — Chat mode for refining captions back and forth; billing fixed for Stripe's new API version. (commit 0300b88)
- **2026-08-14** — No more false "insufficient AI credits" message during caption generation. (commit 1e7ed4f)

## July 2026

- No changes recorded.

## June 2026

- **2026-06-01** — Carousel arrows on client calendar cards; downloading a carousel saves every photo; approval history kept for portal posts. (commits c3443fd, a2dccf6)

## May 2026

- **2026-05-27** — Carousels show correctly in the client calendar with the right approval status; portal bulk delete fixed. (commit f517d77)
- **2026-05-20** — Shareable links for the free preview tool; image uploads in the Content Suite no longer spin forever. (commits 69ebf56, 833af94)
- **2026-05-18** — Carousel support for client portal uploads, keeping the photo order and numbering each photo. (commits 32e3a96, 01aba8a, f0168fc, 0b448a8)
- **2026-05-12** — "Analyse all photos with AI" button in the media gallery. (commit 180646e)
- **2026-05-08** — File storage moved from Vercel Blob to Supabase Storage, scheduled jobs moved to GitHub Actions, and heavy AI jobs to Supabase Edge Functions, so the app can run on Vercel's cheaper plan. (commits 08f7b8a, 04e3dd2)
- **2026-05-06** — Portal video uploads up to 500MB (fixes "413" errors); videos play in portal windows and approval links, with thumbnails. (commits a304436, 91e5be9, cbe0e75, 89921fd)
- **2026-05-03** — Portal upgrades: tags, comments, kanban and strip calendar views, approvals fixes. (commits 6b6dae6, 3dc2ca7, f019617, 9c71de4)

## April 2026

- **2026-04-29** — First version of Autopilot (now the Content Agent) and the media gallery; scrolling calendar. (commit ea07610)
- **2026-04-23** — Social previews, PDF export and approval links inside the client portal. (commit 1af5793)
- **2026-04-14** — Bigger client portal: content inbox, kanban board, post window and a portal setup page. (commits 2c3a8fa, 4416762)
- **2026-04-12** — Dashboard / Content Suite / Calendar switch on client pages. (commit d70e4b5)
- **2026-04-08** — Notes and events can be added to calendar days. (commit 3a8bdd2)
- **2026-04-03** — Free social preview tool and blog pages; home page restructured for SEO; pricing updated; `llms.txt` for AI search. (commits f4481f4, 673338e, fb1d90f, 6dc49b9)

## March 2026

- **2026-03-03** — Onboarding checklist for new users, including a "connect a social account" step. (commits d9bf555, 3a25c2e)
- **2026-03-17** — Smoother trial signup and onboarding. (commits b6682b8, c52de0a)

## February 2026

- **2026-02-08** — The permanent free tier was replaced by a free trial (14 days at the time). (commits c007dd8, 5315474)
- **2026-02-22** — Tags on posts. (commits 51d66a0, a077eed)
- **2026-02-09** — Dashboard shows unread activity per client. (commit 70f63db)
- **2026-02-02** — Choosing a paid plan goes straight to checkout after signing up or logging in. (commit dbcca24)
- **2026-02-01** — Large images are compressed automatically before posting. (commit f77f184)

## January 2026

- **2026-01-16** — Posts can be duplicated in the calendar. (commit a30dee3)
- **2026-01-12** — Home dashboard improvements; sidebar adapts to the plan; national region option for clients. (commits 8a16492, 1024924)
- **2026-01-18** — Landing page reworked with a demo video and made mobile-friendly; features page fixed. (commits 71bc5e0, 9bfa222, 2eb814b, 6915702)
- **2026-01-25** — Deleting client uploads fixed. (commit d80219e)

## December 2025

- **2025-12-17** — Content Suite v2 with a ChatGPT-style input box; scheduling from it works end to end. (commits d36e3cf, 0636837, e797661)
- **2025-12-16** — Business profiles; logo upload and email copy fixes. (commits 7d1a180, ec8085d, db79aa7)
- **2025-12-16** — Images of 10MB+ can be uploaded (fixes "413" errors). (commits 7e55369, 872dc22)
- **2025-12-14** — Security hardening: stricter login token checks, webhook rate limits, safer logging, extra checks on calendar routes. (commits fa7245e, 0974036, dfbc158)
- **2025-12-10** — Upgraded to Next.js 16. (commits 8cae38e, 4fc5bec, bf2aef6)
- **2025-12-02** — Each client has a timezone, used for scheduling. (commit d6d9311)
- **2025-12-03** — AI credit count removed from the top bar; Google Ads/Tag Manager tracking fixes. (commits b04a7f0, b874830, 3aaa1a7)

## November 2025

- **2025-11-30** — AI captions no longer leak bits of the instructions into the text. (commit 2e1a2c9)
- **2025-11-24** — Client approval links: share selected posts with a client to approve without the portal. (commit 3e153c2)
- **2025-11-23** — Calendar PDF export (3-column layout, correct photo shapes). (commits 6e59ab5, e2808d0)
- **2025-11-17** — Google Tag Manager tracking installed. (commits 116386b, 8a3bd65)
- **2025-11-13** — Stripe product names and home/features pages updated. (commits adfd073, 910d1d0)
- **2025-11-10** — Client uploads shown and managed in the calendars; caption rules settings in the Content Suite. (commits 516792c, 4cd1922)
- **2025-11-05** — Password reset fixed; content ideas fixed. (commits a617943, 68a14d5)
- **2025-11-04** — "Column" calendar view added. (commit f1aeae0)
- **2025-11-03** — Clients have a region; holiday-based ideas only use that region's holidays. (commit 61f7ff6)
- **2025-11-02** — AI credits system, buying extra credits, and password reset. (commits 2fd2934, 641d2f7, 3d6ab4b)

## October 2025

- **2025-10-30** — Email verification link handling. (commits 0532223, 8271d3b)
- **2025-10-28** — Security: test endpoints removed, CORS tightened; after connecting a social account you land back on the client dashboard. (commits e875bd3, 9a06701)
- **2025-10-27** — Pricing shown on the home page; the client portal is always on (its on/off switch was removed). (commits 0d6c876, 2516c05)
- **2025-10-24** — Free ("freemium") plan with usage limits. Later replaced by a trial (Feb 2026). (commit a4955c4)
- **2025-10-19** — Builds set to ignore TypeScript and lint errors to get deploys through (see DECISIONS D-003). (commits f9b7b56, db000ff)
- **2025-10-16** — Calendar colour legend; published posts shown in green. (commit b17a6af)
- **2025-10-13** — Security work before launch (safe logging, safer images, audits). (commits a825a29, 775a923)
- **2025-10-11** — Paid subscriptions with Stripe (three plans) and a single Settings page. (commits 636b8a3, e9536dc)
- **2025-10-06** — Approvals built into the client portal's calendar. (commits 89343c3, d90b5cf)
- **2025-10-05** — "Planner" renamed "Calendar"; week view and a month view with photo thumbnails. (commits 93d7316, dde8853, 5c7a52b)
- **2025-10-01** — Portal uploads appear in the client's calendar; fixed the sidebar making hundreds of repeated requests. (commits 0f17a89, 40ebb55)

## September 2025

- **2025-09-30** — Portal calendar: drag and drop, delete, approval status, and old weeks hidden from approvals. (commits c6cad6d, 549673f, 5aea8bd)
- **2025-09-29** — Pick calendar posts to share with a client for approval. (commit 2e11520)
- **2025-09-25** — AI content ideas (with New Zealand holidays); projects page. (commits 433f8da, 555fc2d)
- **2025-09-24** — Client portal launched: a private link for clients to see the calendar, approve posts and upload content. (commit 362898f)
- **2025-09-21** — User accounts: each agency only sees its own clients. (commits c3198c4, d92a74b)
- **2025-09-17** — Collapsible sidebar. (commit 1977050)
- **2025-09-10** — App renamed from "ContentFlow v2" to "Content Manager"; new-client page fills itself in from the client's website. (commits cce679f, d2d1b5b)
- **2025-09-09** — Brand voice examples used when writing captions. (commit 9659b1d)
- **2025-09-08** — Clients can be deleted. (commit 40408ca)
- **2025-09-01** — Scheduling timezone fixes and AM/PM fix (later replaced by per-client timezones, Dec 2025). (commits 75f68bb, 75115ad)

## August 2025

- **2025-08-29** — Planner (now the Calendar) with drag and drop and per-platform scheduling. (commits ca81f99, 94f1cbb, 3e24319)
- **2025-08-28** — Content Suite overhaul. (commit d1e60ce)
- **2025-08-26** — AI fills in client details from their website; "Post Notes" and "Do's & Don'ts" steer captions. (commits 6775c60, 72f4ef9, 20ea3bf)
- **2025-08-25** — Brand information (company, tone, audience, documents, website) feeds AI captions. (commits 098ca4e, c253565)
- **2025-08-25** — First post published to Facebook through LATE — scheduling works end to end. (commit d3f0d01)
- **2025-08-19** — Connect social accounts through LATE, including choosing a Facebook Page. (commits 14e0c25, 4f347a0)
- **2025-08-18** — Ayrshare removed; LATE (now Zernio) became the posting provider, replacing the direct Meta API attempt from 15 Aug. (commits 381bb0b, 13c4521)
- **2025-08-13** — First scheduler with multi-platform support. (commits 3f09e69, a88aabf)
- **2025-08-07** — Project started. (commit 7adfd3e)
