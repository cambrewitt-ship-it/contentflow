/** The fields an open post window copies from the calendar's list of posts. */
type SendState = {
  late_status?: string | null;
  late_post_id?: string | null;
  platforms_scheduled?: string[];
};

/**
 * Bring the open post window's sending status in line with the calendar's copy of the post.
 *
 * Returns `open` itself when nothing differs, so a React effect can store the result without causing
 * another render. A missing status and `null` count as the same: posts just created in the browser
 * have no `late_status` yet, and treating the two as different re-rendered the calendar forever (B-063).
 */
export function syncOpenPost<T extends SendState>(open: T, fresh: SendState): T {
  const sameStatus = (fresh.late_status ?? null) === (open.late_status ?? null);
  const samePlatforms = (fresh.platforms_scheduled ?? []).join() === (open.platforms_scheduled ?? []).join();
  if (sameStatus && samePlatforms) return open;
  return {
    ...open,
    late_status: fresh.late_status ?? null,
    late_post_id: fresh.late_post_id ?? null,
    platforms_scheduled: fresh.platforms_scheduled,
  };
}
