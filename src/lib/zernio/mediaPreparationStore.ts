/**
 * The cache behind `prepareInstagramVideo`: one row per (source file URL, target) in
 * `zernio_media_preparations` (migrations/044-zernio-media-preparations.sql, run by hand).
 * Re-scheduling or retrying a post with the same video reuses the compressed copy instead of
 * spending another of Zernio's 60 preparations an hour. Server-only (service role; the table has no
 * policies, so browsers can't read it).
 *
 * Until the migration is run, every call quietly does nothing: preparation still works, and the
 * idempotency key alone makes a retry return Zernio's existing job.
 */
import logger from '@/lib/logger';
import { createSupabaseAdmin } from '@/lib/supabaseServer';
import { isMissingSchema } from '@/lib/postHistory';
import type { InstagramPreparationTarget } from '@/lib/instagramVideoLimits';
import type { PreparationRecord, PreparationStore } from '@/lib/zernio/mediaPreparation';

const TABLE = 'zernio_media_preparations';

export function supabasePreparationStore(clientId?: string | null): PreparationStore {
  let missingTable = false;
  let admin: ReturnType<typeof createSupabaseAdmin> | null = null;
  const db = () => (admin ??= createSupabaseAdmin());

  return {
    async get(sourceUrl: string, target: InstagramPreparationTarget) {
      if (missingTable) return null;
      const { data, error } = await db()
        .from(TABLE)
        .select('*')
        .eq('source_url', sourceUrl)
        .eq('target', target)
        .maybeSingle();
      if (error) {
        if (isMissingSchema(error)) {
          missingTable = true;
          logger.warn('Media preparation cache needs migrations/044-zernio-media-preparations.sql');
        } else {
          logger.warn('Could not read media preparation cache', { error: error.message });
        }
        return null;
      }
      return (data as PreparationRecord | null) ?? null;
    },
    async save(record: PreparationRecord) {
      if (missingTable) return;
      const { error } = await db()
        .from(TABLE)
        .upsert(
          { ...record, client_id: clientId ?? null, updated_at: new Date().toISOString() },
          { onConflict: 'source_url,target' }
        );
      if (error) {
        if (isMissingSchema(error)) missingTable = true;
        else logger.warn('Could not save media preparation cache', { error: error.message });
      }
    },
  };
}
