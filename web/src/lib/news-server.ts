import { cachedRead } from "@/lib/cache";
import { isDatabaseConfigured, query } from "@/lib/db";

/**
 * Headlines feed from the same RSS sources the engine report collector uses
 * (engine/alphadesk/collectors/report_feeds.py RSS_FEEDS). Fetched server-side,
 * cached 900s, fail-soft per feed. Headline link-outs only — no article text.
 */

export interface NewsItem {
  title: string;
  link: string;
  source: string;
  section: string;
  publishedAt: string | null;
  symbols: string[];
}

export interface NewsPayload {
  fetchedAt: string;
  items: NewsItem[];
  failedFeeds: string[];
}

const FEEDS = [
  { id: "rbi_press", name: "RBI Press Releases", section: "Economy & Policy", url: "https://www.rbi.org.in/pressreleases_rss.xml" },
  { id: "sebi", name: "SEBI", section: "Economy & Policy", url: "https://www.sebi.gov.in/sebirss.xml" },
  { id: "bs_markets", name: "Business Standard — Markets", section: "Markets", url: "https://www.business-standard.com/rss/markets-106.rss" },
  { id: "mint_markets", name: "Mint — Markets", section: "Markets", url: "https://www.livemint.com/rss/markets" },
  { id: "bs_companies", name: "Business Standard — Companies", section: "Companies", url: "https://www.business-standard.com/rss/companies-101.rss" },
  { id: "mint_companies", name: "Mint — Companies", section: "Companies", url: "https://www.livemint.com/rss/companies" },
  { id: "bs_economy", name: "Business Standard — Economy", section: "Economy & Policy", url: "https://www.business-standard.com/rss/economy-102.rss" },
  { id: "mint_economy", name: "Mint — Economy", section: "Economy & Policy", url: "https://www.livemint.com/rss/economy" },
  { id: "cnbc_world", name: "CNBC — World Markets", section: "World", url: "https://www.cnbc.com/id/10000664/device/rss/rss.html" },
] as const;

const MAX_PER_FEED = 12;

function decodeEntities(s: string): string {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/\s+/g, " ")
    .trim();
}

function tag(block: string, name: string): string {
  const m = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
  return m ? decodeEntities(m[1]) : "";
}

function parseFeed(xml: string, feed: (typeof FEEDS)[number]): NewsItem[] {
  const blocks = xml.match(/<(?:item|entry)(?:\s[^>]*)?>[\s\S]*?<\/(?:item|entry)>/gi) ?? [];
  const items: NewsItem[] = [];
  for (const block of blocks.slice(0, MAX_PER_FEED)) {
    const title = tag(block, "title");
    let link = tag(block, "link");
    if (!link) {
      const href = block.match(/<link[^>]*href="([^"]+)"/i);
      link = href ? href[1] : "";
    }
    if (!title || !link) continue;
    const rawDate = tag(block, "pubDate") || tag(block, "published") || tag(block, "updated");
    const parsed = rawDate ? new Date(rawDate) : null;
    items.push({
      title,
      link,
      source: feed.name,
      section: feed.section,
      publishedAt: parsed && !Number.isNaN(parsed.getTime()) ? parsed.toISOString() : null,
      symbols: [],
    });
  }
  return items;
}

async function fetchFeed(feed: (typeof FEEDS)[number]): Promise<NewsItem[]> {
  const res = await fetch(feed.url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
      Accept: "application/rss+xml, application/xml, text/xml, */*",
    },
    signal: AbortSignal.timeout(12_000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return parseFeed(await res.text(), feed);
}

/** Slim symbol/company list for headline tagging; empty when DB unconfigured. */
const getSymbolNames = cachedRead("news-symbol-names", 3600, async () => {
  if (!isDatabaseConfigured()) return [] as { symbol: string; name: string }[];
  try {
    return await query<{ symbol: string; name: string }>(
      `SELECT symbol, name FROM stocks WHERE name IS NOT NULL AND length(name) >= 5`,
    );
  } catch {
    return [];
  }
});

function tagSymbols(items: NewsItem[], stocks: { symbol: string; name: string }[]): void {
  if (!stocks.length) return;
  // Match on the distinctive first words of the company name (e.g. "Reliance Industries" → "reliance industries").
  const needles = stocks
    .map((s) => ({
      symbol: s.symbol,
      needle: s.name.toLowerCase().replace(/\b(limited|ltd\.?|india|industries|corporation|company)\b/g, "").replace(/\s+/g, " ").trim(),
    }))
    .filter((n) => n.needle.length >= 5);
  for (const item of items) {
    const hay = ` ${item.title.toLowerCase()} `;
    const found: string[] = [];
    for (const { symbol, needle } of needles) {
      if (hay.includes(needle) && !found.includes(symbol)) {
        found.push(symbol);
        if (found.length >= 3) break;
      }
    }
    item.symbols = found;
  }
}

async function fetchNewsImpl(): Promise<NewsPayload> {
  const results = await Promise.allSettled(FEEDS.map(fetchFeed));
  const items: NewsItem[] = [];
  const failedFeeds: string[] = [];
  results.forEach((r, i) => {
    if (r.status === "fulfilled") items.push(...r.value);
    else failedFeeds.push(FEEDS[i].name);
  });
  const seen = new Set<string>();
  const deduped = items.filter((it) => {
    const key = it.title.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  deduped.sort((a, b) => (b.publishedAt ?? "").localeCompare(a.publishedAt ?? ""));
  tagSymbols(deduped, await getSymbolNames());
  return { fetchedAt: new Date().toISOString(), items: deduped.slice(0, 100), failedFeeds };
}

/** 900s cache shared by all viewers; per-feed failures degrade gracefully. */
export const getNews = cachedRead("news", 900, fetchNewsImpl);
