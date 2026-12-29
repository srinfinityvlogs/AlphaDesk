import Link from "next/link";
import { isAccessGateEnabled } from "@/lib/access";
import { LockButton } from "@/components/auth/LockButton";

const exploreLinks = [
  { href: "/", label: "Dashboard" },
  { href: "/breadth", label: "Market Breadth" },
  { href: "/sectors", label: "Sectors" },
  { href: "/stocks", label: "Stocks" },
  { href: "/watchlist", label: "Watchlist" },
  { href: "/journal", label: "Journal" },
  { href: "/screeners", label: "Screeners" },
  { href: "/earnings", label: "Earnings" },
  { href: "/flows", label: "Flows" },
  { href: "/reports", label: "Reports" },
  { href: "/market-data", label: "Market Data" },
  { href: "/methodology", label: "Methodology" },
  { href: "/data-sources", label: "Data Sources" },
  { href: "/data-health", label: "Data Health" },
];

const studyLinks = [
  { href: "/market-data?tab=points", label: "Data Points" },
  { href: "/market-data?tab=multibaggers", label: "Multibaggers" },
  { href: "/market-data?tab=comebacks", label: "Comebacks" },
  { href: "/market-data?tab=themes", label: "Thematic baskets" },
];

export function SiteFooter() {
  const gateEnabled = isAccessGateEnabled();
  return (
    <footer className="no-print mt-12 border-t border-line bg-surface-2">
      <div className="mx-auto grid grid-cols-1 max-w-[1320px] gap-9 px-4 py-11 sm:px-6 md:grid-cols-[1.5fr_1fr_1fr] lg:px-8">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="font-serif text-[22px] tracking-tight text-ink">AlphaDesk</span>
            <span className="rounded-full border border-line px-2 py-0.5 text-[10px] font-medium text-subtle">
              Personal research terminal
            </span>
          </div>
          <p className="mt-3 max-w-md text-xs leading-relaxed text-muted">
            A calm, honest read on the Indian equity market: official NSE end-of-day data,
            transparent breadth calculations, a 10-check regime, a stock-intelligence layer
            (screeners with saved presets, swing setups, charts, earnings), deterministic morning
            and post-market reports, 20-year market-data studies from a local Parquet archive, an
            optional broker-quote intraday breadth layer, and a personal workspace with a watchlist
            and optional trading journal — with every metric labelled Sourced or Calculated and
            every dataset carrying its freshness.
          </p>
          <div className="mt-4 flex flex-wrap gap-1.5 text-[10px] font-medium text-subtle">
            <span className="rounded-md border border-line bg-surface px-2 py-1">breadth_v1.0</span>
            <span className="rounded-md border border-line bg-surface px-2 py-1">ind_v1.1</span>
            <span className="rounded-md border border-line bg-surface px-2 py-1">sector_v1.0</span>
            <span className="rounded-md border border-line bg-surface px-2 py-1">fund_v1.0</span>
            <span className="rounded-md border border-line bg-surface px-2 py-1">flow_v1.0</span>
            <span className="rounded-md border border-line bg-surface px-2 py-1">report_v1.0</span>
            <span className="rounded-md border border-line bg-surface px-2 py-1">study_v1.0</span>
            <span className="rounded-md border border-line bg-surface px-2 py-1">ops_v1.0</span>
            <span className="rounded-md border border-line bg-surface px-2 py-1">intraday_v1.0</span>
            <span className="rounded-md border border-line bg-surface px-2 py-1">EOD + optional intraday</span>
            <span className="rounded-md border border-line bg-surface px-2 py-1">India · IST</span>
          </div>
        </div>

        <div>
          <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle">
            Explore AlphaDesk
          </div>
          <ul className="mt-3 space-y-2 text-[13px]">
            {exploreLinks.map((l) => (
              <li key={l.href}>
                <Link href={l.href} className="text-muted transition-colors hover:text-ink">
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>

        <div>
          <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle">
            Market Data · study_v1.0
          </div>
          <ul className="mt-3 space-y-2 text-[13px]">
            {studyLinks.map((l) => (
              <li key={l.href}>
                <Link
                  href={l.href}
                  className="text-muted transition-colors hover:text-ink"
                >
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="border-t border-line">
        <div className="mx-auto max-w-[1320px] space-y-1.5 px-4 py-5 text-[11px] leading-relaxed text-subtle sm:px-6 lg:px-8">
          <p>
            <span className="font-medium text-muted">Personal use only.</span> AlphaDesk is built
            for one person&apos;s research and is not investment advice, a recommendation, or a
            solicitation. Data is pulled from official NSE and Nifty Indices public pages, plus an
            optional Upstox market-quote feed for intraday breadth, on a best-effort basis and must
            not be redistributed or used commercially.
          </p>
          <p>
            Sourced metrics are shown as published by the exchange; Calculated metrics follow the
            formulas documented in{" "}
            <Link href="/methodology" className="text-muted underline decoration-line underline-offset-2 hover:text-ink">
              Methodology
            </Link>
            . Unverified price anomalies are flagged in{" "}
            <Link href="/data-health" className="text-muted underline decoration-line underline-offset-2 hover:text-ink">
              Data Health
            </Link>{" "}
            rather than silently adjusted.
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <span className="rounded-md border border-line bg-surface px-2 py-0.5 text-[10px] font-medium text-subtle">
              Personal workspace · watchlist + journal + saved presets
            </span>
            {gateEnabled && <LockButton />}
          </div>
        </div>
      </div>
    </footer>
  );
}
