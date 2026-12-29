"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import type { IndexValuationRow, IndicesValuationPayload } from "@/lib/queries";
import { indexSlug, ordinal, peBand } from "@/lib/sectors";
import { cn, fmtDateIN, fmtNum, fmtPct } from "@/lib/format";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { Badge } from "@/components/ui/Badge";
import { FreshnessBadge } from "@/components/ui/FreshnessBadge";
import { Callout, EmptyState } from "@/components/ui/StateViews";
import { StatTile } from "@/components/ui/StatTile";

type CatKey = "ALL" | "BROAD" | "SECTORAL" | "THEMATIC" | "STRATEGY" | "OTHER";
type SortKey = "default" | "gainers" | "ret1y" | "pe" | "peband";

const CATEGORY_ORDER: Array<{ key: Exclude<CatKey, "ALL">; label: string }> = [
  { key: "BROAD", label: "Broad" },
  { key: "SECTORAL", label: "Sectoral" },
  { key: "THEMATIC", label: "Thematic" },
  { key: "STRATEGY", label: "Strategy" },
  { key: "OTHER", label: "Other" },
];

const CATEGORY_TONE: Record<string, "info" | "brand" | "plum" | "warn" | "neutral"> = {
  BROAD: "info",
  SECTORAL: "brand",
  THEMATIC: "plum",
  STRATEGY: "warn",
  OTHER: "neutral",
};

const CATEGORY_LABEL: Record<string, string> = {
  BROAD: "Broad",
  SECTORAL: "Sectoral",
  THEMATIC: "Thematic",
  STRATEGY: "Strategy",
  OTHER: "Other",
};

const SORT_OPTIONS: Array<{ value: SortKey; label: string }> = [
  { value: "default", label: "Default order (category, name)" },
  { value: "gainers", label: "Top 1-day gainers" },
  { value: "ret1y", label: "Best 1Y return" },
  { value: "pe", label: "Highest P/E" },
  { value: "peband", label: "Cheapest 7Y P/E percentile" },
];

const TH =
  "whitespace-nowrap px-3 py-2.5 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle";
const TH_R = cn(TH, "text-right");
const TD = "whitespace-nowrap px-3 py-2.5 text-[12px] tabular-nums text-ink";
const TD_R = cn(TD, "text-right");

function signedTone(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "text-subtle";
  if (v > 0) return "text-pos";
  if (v < 0) return "text-neg";
  return "text-muted";
}

function byNumberDesc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

function byNumberAsc(a: number | null, b: number | null): number {
  if (a === null && b === null) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a - b;
}

export function IndicesTable({
  data,
  status,
  historyStatus,
}: {
  data: IndicesValuationPayload | null;
  status: string | null;
  historyStatus?: string | null;
}) {
  const [category, setCategory] = useState<CatKey>("ALL");
  const [sortBy, setSortBy] = useState<SortKey>("default");
  const [query, setQuery] = useState("");
  // Render only the first page of rows initially (each SSR row is ~2.5 kB of
  // HTML and there are ~170 indices); all rows are already in the client
  // payload, so "Show more" is instant and sorting/filtering is unaffected.
  const PAGE = 40;
  const [visibleCount, setVisibleCount] = useState(PAGE);
  useEffect(() => setVisibleCount(PAGE), [category, sortBy, query]);

  const rows = data?.rows ?? [];
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = rows.filter((r) => {
      if (category !== "ALL" && r.category !== category) return false;
      if (!q) return true;
      return `${r.name} ${r.symbol} ${r.category}`.toLowerCase().includes(q);
    });
    if (sortBy === "default") return filtered;
    const sorted = [...filtered];
    if (sortBy === "gainers") sorted.sort((a, b) => byNumberDesc(a.pct_change, b.pct_change));
    if (sortBy === "ret1y") sorted.sort((a, b) => byNumberDesc(a.ret_1y, b.ret_1y));
    if (sortBy === "pe") sorted.sort((a, b) => byNumberDesc(a.pe_ratio, b.pe_ratio));
    if (sortBy === "peband") {
      // Only indices with a full band (>= 104 weekly samples) are ranked; warm-up rows stay last.
      const effective = (r: IndexValuationRow) =>
        r.pe_percentile !== null && r.pe_history_n >= 104 ? r.pe_percentile : null;
      sorted.sort((a, b) => byNumberAsc(effective(a), effective(b)));
    }
    return sorted;
  }, [rows, category, sortBy, query]);

  if (!data || rows.length === 0) {
    return (
      <Panel>
        <EmptyState
          title="No index snapshot loaded"
          message="Index levels, P/E, P/B and dividend yield are loaded from the NSE ind_close_all snapshot by `alphadesk daily` (or `alphadesk backfill`). Nothing is shown until that data exists."
        />
      </Panel>
    );
  }

  const counts = data.counts;
  const extendedHistory = rows.filter((r) => data.levelDate !== null && r.level_date === data.levelDate && r.sessions > 30).length;
  const hasFilters = category !== "ALL" || query.trim() !== "" || sortBy !== "default";
  const clearFilters = () => {
    setCategory("ALL");
    setSortBy("default");
    setQuery("");
  };

  return (
    <Panel>
      <PanelHeader
        eyebrow="Sourced levels & valuation · Calculated returns"
        title="NSE Indices — levels, valuation & long-horizon returns"
        subtitle={
          <>
            All {counts.total} tracked Nifty indices in the database (India VIX excluded). Valuation
            ratios and the latest snapshot levels are sourced from NSE / Nifty Indices public
            files; 1Y return, 3Y/5Y CAGR and the trailing 7-year P/E percentile band are calculated
            from stored history wherever enough data exists. Select an index for its detail page.
          </>
        }
        right={
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="text-[10px] font-medium uppercase tracking-[0.08em] text-subtle" title="NSE ind_close_all daily all-indices snapshot (levels + P/E, P/B, dividend yield)">
              Snapshot
            </span>
            <FreshnessBadge status={status} />
            {historyStatus && historyStatus !== status && (
              <>
                <span className="ml-1 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle" title="Nifty Indices historical API (OHLC for 33 core indices)">
                  History
                </span>
                <FreshnessBadge status={historyStatus} />
              </>
            )}
          </div>
        }
      />

      <div className="space-y-4 px-4 py-4 sm:px-5">
        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-3 xl:grid-cols-5">
          <StatTile
            label="Indices in table"
            value={fmtNum(counts.total, 0)}
            tone="brand"
            sub={`${fmtNum(counts.byCategory.BROAD ?? 0, 0)} broad · ${fmtNum(counts.byCategory.SECTORAL ?? 0, 0)} sectoral · ${fmtNum(counts.byCategory.THEMATIC ?? 0, 0)} thematic · ${fmtNum(counts.byCategory.STRATEGY ?? 0, 0)} strategy · ${fmtNum(counts.byCategory.OTHER ?? 0, 0)} other`}
          />
          <StatTile
            label="Valuation snapshot"
            value={data.valuationDate ? fmtDateIN(data.valuationDate) : "—"}
            tone="info"
            sub={`${fmtNum(counts.withValuation, 0)} of ${fmtNum(counts.total, 0)} indices carry P/E, P/B or yield · ${data.valuationSessions} valuation session${data.valuationSessions === 1 ? "" : "s"} stored`}
            hint="The latest session on which any index had P/E, P/B or dividend yield stored."
          />
          <StatTile
            label="7Y P/E bands available"
            value={`${fmtNum(counts.withPeBand, 0)} of ${fmtNum(counts.total, 0)}`}
            tone={counts.withPeBand > 0 ? "brand" : "neutral"}
            sub={
              data.peHistorySince
                ? `Weekly NSE archive P/E samples since ${fmtDateIN(data.peHistorySince)} · ${fmtNum(data.peHistoryRows, 0)} samples stored`
                : "Run `alphadesk backfill-index-valuations` to build 7Y P/E bands."
            }
            hint="Indices with at least 104 weekly P/E samples in the trailing 7 years (about 2 years of samples)."
          />
          <StatTile
            label="1Y return available"
            value={`${fmtNum(counts.ret1y, 0)} of ${fmtNum(counts.total, 0)}`}
            tone={counts.ret1y > 0 ? "brand" : "neutral"}
            sub="Absolute price return; needs about one year of stored closes."
          />
          <StatTile
            label="5Y CAGR available"
            value={`${fmtNum(counts.ret5y, 0)} of ${fmtNum(counts.total, 0)}`}
            tone={counts.ret5y > 0 ? "brand" : "neutral"}
            sub={
              data.historySince
                ? `Annualised price return; long history starts ${fmtDateIN(data.historySince)} for the backfilled core indices.`
                : "Annualised price return where five years of closes exist."
            }
          />
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2.5">
          <div
            role="group"
            aria-label="Index category"
            className="no-scrollbar flex max-w-full flex-wrap items-center gap-1 rounded-2xl border border-line bg-surface-2 p-1 sm:rounded-full"
          >
            <button
              type="button"
              aria-pressed={category === "ALL"}
              onClick={() => setCategory("ALL")}
              className={cn(
                "focus-ring rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                category === "ALL" ? "bg-ink text-bg" : "text-muted hover:bg-surface-muted hover:text-ink",
              )}
            >
              All <span className="tabular-nums opacity-70">{counts.total}</span>
            </button>
            {CATEGORY_ORDER.map((c) => (
              <button
                key={c.key}
                type="button"
                aria-pressed={category === c.key}
                onClick={() => setCategory(c.key)}
                className={cn(
                  "focus-ring rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                  category === c.key ? "bg-ink text-bg" : "text-muted hover:bg-surface-muted hover:text-ink",
                )}
              >
                {c.label} <span className="tabular-nums opacity-70">{counts.byCategory[c.key] ?? 0}</span>
              </button>
            ))}
          </div>

          <div className="relative min-w-[160px] flex-1 sm:max-w-[230px]">
            <Search
              className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-subtle"
              aria-hidden
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search index or symbol…"
              aria-label="Search indices"
              className="focus-ring w-full rounded-lg border border-line bg-surface-2 py-1.5 pl-8 pr-8 text-[12px] text-ink placeholder:text-subtle"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear search"
                className="focus-ring absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-subtle hover:text-ink"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <select
            aria-label="Sort indices"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as SortKey)}
            className="focus-ring rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 text-[12px] font-medium text-ink"
          >
            {SORT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>

          <span className="text-[11px] tabular-nums text-subtle">
            {visible.length} of {counts.total} shown
            {hasFilters && (
              <button
                type="button"
                onClick={clearFilters}
                className="focus-ring ml-2 rounded text-brand underline decoration-brand/40 underline-offset-2 hover:text-brand-strong"
              >
                Clear filters
              </button>
            )}
          </span>
        </div>

        {/* Table */}
        <p className="text-[11px] text-subtle lg:hidden">
          Scroll the table sideways to see Level, 1 day, valuation ratios and returns.
        </p>
        <div className="thin-scroll overflow-x-auto rounded-xl border border-line">
          <table className="w-full min-w-[1080px] border-collapse">
            <thead className="bg-surface-2">
              <tr className="border-b border-line">
                <th className={TH}>Index</th>
                <th className={TH}>Category</th>
                <th className={TH_R}>Level</th>
                <th className={TH_R}>1 day</th>
                <th className={TH_R} title="Sourced from NSE ind_close_all (latest valuation session)">
                  P/E
                </th>
                <th className={TH_R} title="Calculated trailing 7-year percentile of the latest P/E vs weekly NSE archive samples (index_val_v1.0)">
                  7Y P/E band
                </th>
                <th className={TH_R} title="Sourced from NSE ind_close_all (latest valuation session)">
                  P/B
                </th>
                <th className={TH_R} title="Sourced dividend yield, in percent">
                  Div yield
                </th>
                <th className={TH_R} title="Calculated absolute price return over about one year">
                  1Y return
                </th>
                <th className={TH_R} title="Calculated annualised price return (CAGR) over about three years">
                  3Y CAGR
                </th>
                <th className={TH_R} title="Calculated annualised price return (CAGR) over about five years">
                  5Y CAGR
                </th>
                <th className={TH_R} title="Session of the valuation snapshot used for this row">
                  Val. as of
                </th>
              </tr>
            </thead>
            <tbody>
              {visible.length === 0 && (
                <tr>
                  <td colSpan={12} className="px-4 py-10 text-center text-[12px] text-muted">
                    No index matches these filters.{" "}
                    <button
                      type="button"
                      onClick={clearFilters}
                      className="focus-ring rounded font-medium text-brand underline decoration-brand/40 underline-offset-2"
                    >
                      Clear filters
                    </button>
                  </td>
                </tr>
              )}
              {visible.slice(0, visibleCount).map((r: IndexValuationRow) => {
                const shortHistory = r.ret_5y === null;
                const band = peBand(r.pe_percentile, r.pe_history_n);
                return (
                  <tr key={r.symbol} className="border-b border-line/70 transition-colors last:border-0 hover:bg-surface-2">
                    <td className="px-3 py-2.5">
                      <Link
                        href={`/indices/${indexSlug(r.symbol)}`}
                        className="focus-ring rounded text-[12.5px] font-medium leading-tight text-ink underline-offset-2 hover:text-brand hover:underline"
                      >
                        {r.name}
                      </Link>
                      <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-subtle">
                        <span className="font-mono">{r.symbol}</span>
                        <span>·</span>
                        <span title={`Stored daily sessions: ${fmtNum(r.sessions, 0)} (since ${fmtDateIN(r.first_date)})`}>
                          {fmtNum(r.sessions, 0)} sessions
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-2.5">
                      <Badge tone={CATEGORY_TONE[r.category] ?? "neutral"}>
                        {CATEGORY_LABEL[r.category] ?? r.category}
                      </Badge>
                    </td>
                    <td className={cn(TD_R, "font-medium")}>
                      <div>{fmtNum(r.close, 2)}</div>
                      <div className="mt-0.5 text-[10px] font-normal text-subtle" title={`Level as of ${fmtDateIN(r.level_date)}`}>
                        {fmtDateIN(r.level_date)}
                      </div>
                    </td>
                    <td className={cn(TD_R, "font-medium", signedTone(r.pct_change))}>
                      {r.pct_change === null ? "—" : fmtPct(r.pct_change)}
                    </td>
                    <td className={TD_R} title={r.pe_ratio === null ? "No valuation stored" : `P/E ${fmtNum(r.pe_ratio, 2)}`}>
                      {r.pe_ratio === null ? <span className="text-subtle">—</span> : fmtNum(r.pe_ratio, 2)}
                    </td>
                    <td className={TD_R}>
                      {r.pe_percentile === null || r.pe_history_n < 104 ? (
                        <span
                          className="text-subtle"
                          title={`Needs at least 104 weekly P/E samples in the last 7 years; ${r.pe_history_n} stored${r.pe_history_first ? ` since ${fmtDateIN(r.pe_history_first)}` : ""}.`}
                        >
                          —
                        </span>
                      ) : (
                        <span
                          className="inline-flex flex-col items-end gap-0.5"
                          title={`${band.hint} ${fmtNum(r.pe_percentile, 1)}th percentile of ${fmtNum(r.pe_history_n, 0)} weekly samples (mid-rank).`}
                        >
                          <Badge tone={band.tone}>{band.label}</Badge>
                          <span className="text-[10px] tabular-nums text-subtle">
                            {ordinal(r.pe_percentile)} pct · n={fmtNum(r.pe_history_n, 0)}
                          </span>
                        </span>
                      )}
                    </td>
                    <td className={TD_R}>
                      {r.pb_ratio === null ? <span className="text-subtle">—</span> : fmtNum(r.pb_ratio, 2)}
                    </td>
                    <td className={TD_R}>
                      {r.div_yield === null ? (
                        <span className="text-subtle">—</span>
                      ) : (
                        `${fmtNum(r.div_yield, 2)}%`
                      )}
                    </td>
                    <td className={cn(TD_R, "font-medium", signedTone(r.ret_1y))}>
                      {r.ret_1y === null ? (
                        <span className="font-normal text-subtle" title="Insufficient stored price history">—</span>
                      ) : (
                        fmtPct(r.ret_1y)
                      )}
                    </td>
                    <td className={cn(TD_R, signedTone(r.ret_3y))}>
                      {r.ret_3y === null ? (
                        <span className="text-subtle" title="Insufficient stored price history">—</span>
                      ) : (
                        fmtPct(r.ret_3y)
                      )}
                    </td>
                    <td className={cn(TD_R, signedTone(r.ret_5y))}>
                      {r.ret_5y === null ? (
                        <span className="text-subtle" title={shortHistory ? "Insufficient stored price history" : undefined}>—</span>
                      ) : (
                        fmtPct(r.ret_5y)
                      )}
                    </td>
                    <td className={cn(TD_R, "text-[11px] text-muted")}>
                      {r.valuation_date ? (
                        fmtDateIN(r.valuation_date)
                      ) : (
                        <span className="text-subtle" title="No P/E, P/B or dividend yield stored for this index">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {visibleCount < visible.length && (
          <div className="-mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setVisibleCount((v) => v + PAGE)}
              className="focus-ring inline-flex items-center rounded-full border border-line bg-surface px-3 py-1.5 text-[11.5px] font-medium text-muted transition-colors hover:text-ink"
            >
              Show {Math.min(PAGE, visible.length - visibleCount)} more indices
            </button>
            <button
              type="button"
              onClick={() => setVisibleCount(visible.length)}
              className="focus-ring inline-flex items-center rounded-full border border-line bg-surface px-3 py-1.5 text-[11.5px] font-medium text-muted transition-colors hover:text-ink"
            >
              Show all {visible.length} indices
            </button>
            <span className="text-[11px] text-subtle">
              Rendering {Math.min(visibleCount, visible.length)} of {visible.length}
            </span>
          </div>
        )}

        <Callout tone="neutral" title="Reading these index numbers">
          <ul className="list-disc space-y-1 pl-4">
            <li>
              <span className="font-medium text-ink">Dates can differ by row.</span> The latest
              valuation snapshot is{" "}
              <span className="font-medium text-ink">
                {data.valuationDate ? fmtDateIN(data.valuationDate) : "not loaded"}
              </span>
              ; the latest stored level is{" "}
              <span className="font-medium text-ink">
                {data.levelDate ? fmtDateIN(data.levelDate) : "—"}
              </span>
              . {extendedHistory > 0 ? `${extendedHistory} indices` : "Extended-history indices"} use
              a later close from the Nifty Indices historical API, so each row shows both its level
              date and its valuation date.
            </li>
            <li>
              <span className="font-medium text-ink">Returns are price returns.</span> 1Y is the
              absolute change in the index level; 3Y and 5Y are annualised (CAGR). Dividends are not
              included (these are price indices, not total-return indices).
            </li>
            <li>
              <span className="font-medium text-ink">History limits.</span> Only the backfilled core
              indices have years of daily closes; indices fed only by the NSE snapshot show “—” for
              long-horizon returns. Rows show their stored session count so short history is
              visible.
            </li>
            <li>
              <span className="font-medium text-ink">7-year P/E band (Calculated · index_val_v1.0).</span>{" "}
              Weekly P/E samples are sourced from the public NSE <code className="rounded bg-surface-muted px-1">ind_close_all</code>{" "}
              archive (one sample per week, {data.peHistorySince ? `since ${fmtDateIN(data.peHistorySince)}` : "backfill pending"}).
              The percentile is the share of an index&apos;s own weekly P/E samples over the trailing 7 years that
              sit below its latest P/E, with ties counted as half. Bands: Cheap (≤20), Below usual (20–40),
              Usual (40–60), Above usual (60–80), Expensive (&gt;80). A band is shown only with at least 104
              samples (about 2 years), so{" "}
              <span className="font-medium text-ink">
                {fmtNum(counts.withPeBand, 0)} of {fmtNum(counts.total, 0)}
              </span>{" "}
              indices qualify today; the rest show “—” and never a placeholder. A percentile is a
              relative-richness reading, not a forecast.
            </li>
            <li>
              <span className="font-medium text-ink">Categories</span> follow the Nifty Indices
              grouping stored at ingestion; indices not yet classified as Broad, Sectoral, Thematic
              or Strategy appear under Other. India VIX is excluded from this valuation table.
            </li>
          </ul>
        </Callout>
      </div>
    </Panel>
  );
}
