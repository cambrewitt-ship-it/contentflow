# Content Manager (repo: contentflow)

AI-powered social media management for agencies: plan and write posts with AI, get client approval
(portal and approval links), schedule to Facebook, Instagram and more through Zernio, then learn from
the results (analytics, comments inbox, monthly reports).

Next.js 16 (App Router) + React 19 + TypeScript, Supabase (Postgres, auth, storage), hosted on Vercel.

## Where to read

| | |
|---|---|
| `CLAUDE.md` | Rules for anyone (human or AI) changing the code, feature by feature. Start here. |
| `docs/ARCHITECTURE.md` | Map of the system: services, folders, access, background jobs, shared helpers, env vars. |
| `docs/DATA.md` | Tables, data flows (e.g. the life of a post) and the migrations log. |
| `docs/DECISIONS.md` | Why things are the way they are. |
| `docs/BUGS.md` | Known issues and past bugs, with causes and fixes. |
| `docs/CHANGELOG.md` | What changed, month by month. |
| `docs/setup/` | Setup guides that are still current. |
| `docs/archive/` | Old notes, SQL and scripts. Out of date: don't follow or run. |

## Running it locally

```bash
npm install
```

Create `.env.local` with the variables listed in `docs/ARCHITECTURE.md` ("Environment variables"), then:

```bash
npm run dev
```

## Checks

```bash
npm test            # unit tests (Vitest)
npm run typecheck   # fails on new TypeScript errors
npm run lint        # ESLint
npm run build       # production build
```

GitHub Actions runs all four on every push and pull request (`.github/workflows/ci.yml`).
Database changes are SQL files in `migrations/`, run by hand in the Supabase SQL editor (see `docs/DATA.md`).
