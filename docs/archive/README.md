# Archive — old notes, scripts and SQL (do not trust as current)

Everything in this folder was moved out of the project root in December 2026. It is kept so nothing is lost,
but **none of it is kept up to date**, and much of it is already wrong (old product names, old AI models, fixes
that were later replaced, security "to do" lists that were since done or abandoned).

- `notes/` — one-off write-ups: fix summaries, security audits, setup guides, implementation notes.
- `sql/` — loose SQL scripts that were run (or not) by hand before the numbered `migrations/` folder existed.
  Some are dangerous to re-run (for example `temporarily-disable-rls.sql`). **Never run anything from here.**
- `scripts/` — one-off Node/shell scripts (bulk code rewrites, data fixes). Never run these either.
- `security-backup/` — an old copy of some API routes. It is not used by the app.

For how the app works today, read the living docs in `docs/` (start from `CLAUDE.md`):
`ARCHITECTURE.md`, `DATA.md`, `DECISIONS.md`, `BUGS.md`, `CHANGELOG.md`.

If something useful turns up here, copy the still-true part into the right living doc instead of linking here.
