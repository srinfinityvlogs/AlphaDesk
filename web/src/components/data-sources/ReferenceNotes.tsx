"use client";

import { Panel } from "@/components/ui/Panel";

/**
 * Static reference text (classification legend + terms notes). Kept in a
 * client component so the long copy ships once in the cached JS bundle
 * instead of twice in every HTML response (markup + RSC flight).
 */
const CLASS_LEGEND: Array<{ code: string; meaning: string }> = [
  { code: "A", meaning: "Official and freely accessible" },
  { code: "B", meaning: "Free data with usage, rate-limit, anti-bot, or personal-use limitations" },
  { code: "C", meaning: "Requires manual downloading or uploading (at least initially / fallback)" },
  { code: "D", meaning: "Requires a paid data provider" },
  { code: "E", meaning: "Calculated internally from other legitimate datasets" },
];

export function ReferenceNotes() {
  return (
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <Panel className="p-5">
          <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle">
            Classification legend
          </div>
          <ul className="mt-3 space-y-2.5">
            {CLASS_LEGEND.map((c) => (
              <li key={c.code} className="flex items-start gap-3 text-[12px] leading-relaxed">
                <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-line bg-surface-muted text-[11px] font-semibold text-ink">
                  {c.code}
                </span>
                <span className="text-muted">{c.meaning}</span>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel className="p-5">
          <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle">
            Terms &amp; access notes
          </div>
          <ul className="mt-3 space-y-2.5 text-[12px] leading-relaxed text-muted">
            <li>
              <span className="font-medium text-ink">Personal research use only.</span> NSE and Nifty
              Indices pages are fetched politely (rate-limited, cached raw responses) from a local
              residential connection because NSE&apos;s Akamai edge blocks cloud IPs. Data is never
              redistributed.
            </li>
            <li>
              <span className="font-medium text-ink">NSE index P/E, P/B and dividend yield</span> are
              hosted only as latest-day snapshots (ind_close_all). Historical sessions from the
              Nifty Indices historical API carry OHLC only (33 core indices, backfilled up to 6
              years), so valuation ratios show “—” on older dates and no 7-year P/E bands are
              computed from a handful of stored valuation sessions.
            </li>
            <li>
              <span className="font-medium text-ink">Sector composites</span> are equal-weight,
              price-only aggregates of active mainboard stocks that carry an NSE industry label from
              the Nifty Total Market constituents file. Unmapped active stocks are excluded and the
              coverage count is shown on the Sectors page. The RRG view is an open approximation
              (documented in Methodology), not the proprietary RRG® methodology.
            </li>
            <li>
              <span className="font-medium text-ink">Official market-cap tiers</span> come from the
              AMFI half-yearly list, which is a manual upload (Class C). Until it is imported, cap
              tiers use the Nifty 100 / Midcap 150 / Smallcap 250 membership proxy and are labelled
              as such.
            </li>
            <li>
              <span className="font-medium text-ink">Quarterly fundamentals</span> have no free
              official bulk source. Rows come from manual CSV / Excel uploads (Class C, with an
              optional filing timestamp) or from the Yahoo Finance quarterly fallback
              (<code className="rounded bg-surface-muted px-1 text-[11px]">yfinance</code>, Class B,
              personal use only — it is an unofficial interface to Yahoo Finance data and may be rate
              limited or incomplete). Coverage is partial and labelled Latest Available; nothing is
              estimated or back-filled from memory. Future expected earnings dates are the Yahoo
              calendar&apos;s estimates and can move.
            </li>
            <li>
              <span className="font-medium text-ink">20-year market-data studies use a local archive.</span>{" "}
              The 33 core Nifty indices come from the official Nifty Indices historical API
              (Class A). Current active NSE mainboard price history comes from Yahoo Finance via{" "}
              <code className="rounded bg-surface-muted px-1 text-[11px]">yfinance</code> (Class B,
              personal use only, split/bonus-adjusted closes, no dividends). The archive is a local
              ZSTD Parquet store on the Mac read by DuckDB; it is never uploaded to Postgres. Only
              compact study snapshots (<code className="rounded bg-surface-muted px-1 text-[11px]">study_v1.0</code>)
              are stored. Because delisted, merged and renamed companies are absent, every
              Multibaggers / Comebacks count is survivorship-biased and labelled as such.
            </li>
            <li>
              <span className="font-medium text-ink">Automated reports are deterministic and
              link out rather than copy.</span>{" "}
              Morning, preliminary and final editions are assembled by AlphaDesk&apos;s own report
              engine (<code className="rounded bg-surface-muted px-1 text-[11px]">report_v1.0</code>)
              from stored Postgres tables plus two Class B external inputs: a Yahoo Finance snapshot
              of global indices, commodities and FX (daily closes via{" "}
              <code className="rounded bg-surface-muted px-1 text-[11px]">yfinance</code>, personal
              use only, with a clearly flagged reuse of the latest stored snapshot up to 4 days old
              if a fetch fails) and public RSS feeds (RBI, SEBI, Business Standard, Mint and CNBC).
              Headlines are shown as title, source, time and an external link only — article text
              is never reproduced. Optional Telegram delivery is off unless you set your own bot
              token and chat id. No language model is involved.
            </li>
            <li>
              <span className="font-medium text-ink">Institutional flows are two separate datasets.</span>{" "}
              NSE&apos;s free <code className="rounded bg-surface-muted px-1 text-[11px]">fiidiiTradeReact</code>{" "}
              endpoint serves only the latest session&apos;s combined provisional FII/FPI and DII
              cash figures, so that daily history accumulates one session per sync. The optional
              Upstox connector (NSE cash only, from 1 Apr 2026) needs your own{" "}
              <code className="rounded bg-surface-muted px-1 text-[11px]">UPSTOX_ANALYTICS_TOKEN</code>,
              is not configured by default, and is stored as a separate <code>NSE_CASH</code>{" "}
              segment. NSDL&apos;s fortnightly sector-wise FPI tables are parsed from its static
              pages under the 23-sector taxonomy that begins with the fortnight ended 30 Apr 2022
              (pre-2022 legacy taxonomies are excluded); a manual CSV / Excel / saved-HTML upload is
              the supported fallback when the download is blocked. NSE cash flows and NSDL FPI
              sector flows are never added together. Paid feeds are never assumed.
            </li>
          </ul>
        </Panel>
      </div>
  );
}
