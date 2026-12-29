import { unstable_cache } from "next/cache";

/**
 * Server-side cache for AlphaDesk's read models.
 *
 * Almost everything the web app serves is end-of-day data that changes about
 * once a day (plus report editions three times a day), so re-querying Neon on
 * every page view was the main source of slowness. Wrapping the shared,
 * non-personal query functions here means repeat views are served from the
 * Next.js data cache and only the first view after `revalidateSeconds`
 * pays the database round-trip.
 *
 * Rules:
 * - Only cache shared EOD/report/research data. Never cache personal data
 *   (watchlist, journal, saved screener presets) or mutations.
 * - `revalidateSeconds` is the maximum staleness a reader can see after new
 *   data lands in Neon, so keep it small (60-300s).
 * - Arguments are part of the cache key automatically.
 */
export function cachedRead<Args extends unknown[], Result>(
  name: string,
  revalidateSeconds: number,
  fn: (...args: Args) => Promise<Result>,
): (...args: Args) => Promise<Result> {
  return unstable_cache(fn, [`alphadesk:${name}`], {
    revalidate: revalidateSeconds,
    tags: ["alphadesk-eod"],
  });
}

/** Default staleness window for end-of-day datasets. */
export const EOD_CACHE_SECONDS = 300;

/** Shorter window for freshness/report data that changes during the day. */
export const FRESH_CACHE_SECONDS = 60;
