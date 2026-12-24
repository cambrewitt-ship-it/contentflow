-- 044: Cache of Instagram copies Zernio compressed (media preparation)
--
-- Instagram refuses Reels/feed videos over 300MB and Story videos over 100MB. Before scheduling, the
-- app asks Zernio (POST /v2/media/preparations) to compress such a video for Instagram and sends the
-- compressed file to the Instagram account only (src/lib/zernio/mediaPreparation.ts). This table
-- remembers the result per source file + target, so re-scheduling or retrying the same post doesn't
-- prepare the same file again (Zernio allows 60 preparations an hour per team), remembers a file
-- that can never go (too big, HDR) so it isn't retried in a loop, and remembers a rate-limit wait.
--
-- Run by hand in the Supabase SQL editor. Safe to run more than once.
-- Until it is run, preparation still works; it just isn't cached between requests.

create table if not exists zernio_media_preparations (
  id uuid primary key default gen_random_uuid(),
  source_url text not null,                    -- the original file (as stored on the post)
  target text not null check (target in ('instagram', 'instagram_story')),
  client_id uuid references clients(id) on delete set null,
  attempt integer not null default 0,          -- bumped after a Zernio-side failure, for a fresh idempotency key
  idempotency_key text not null,
  job_id text,                                 -- Zernio job (GET /v2/jobs/{id}), kept ~72h by Zernio
  status text not null check (status in ('queued', 'running', 'succeeded', 'failed', 'retry_later')),
  prepared_url text,                           -- what Instagram gets (= source_url when Zernio changed nothing)
  changed boolean,
  original_size bigint,
  output_size bigint,
  error_code text,                             -- e.g. payload_too_large, invalid_field_value, rate_limited
  error_message text,                          -- the plain-English reason shown to the user
  retry_after timestamptz,                     -- with status retry_later: don't ask Zernio again before this
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (source_url, target)
);

create index if not exists zernio_media_preparations_client_id_idx on zernio_media_preparations (client_id);

-- Server-only (service role). No policies: browsers can't read or write it.
alter table zernio_media_preparations enable row level security;
