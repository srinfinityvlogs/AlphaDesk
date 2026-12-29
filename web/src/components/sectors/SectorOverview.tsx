"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowDownRight, ArrowUpRight, Minus, TrendingDown, TrendingUp } from "lucide-react";
import type { SectorBenchmarkSnapshot, SectorOverviewRow } from "@/lib/queries";
import {
  QUADRANT_META,
  QUADRANT_ORDER,
  clamp,
  quadrantTone,
  sectorDetailHref,
  type Quadrant,
  type SectorCoverage,
} from "@/lib/sectors";
import { cn, fmtDateIN, fmtNum, fmtPct, fmtSignedInt } from "@/lib/format";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { Badge } from "@/components/ui/Badge";
import { FreshnessBadge } from "@/components/ui/FreshnessBadge";
import { Callout, EmptyState } from "@/components/ui/StateViews";
import { MiniBar, StatTile } from "@/components/ui/StatTile";

type SortKey = "rank" | "day" | "month" | "shift" | "breadth";

const SORT_OPTIONS: Array<{ value: SortKey; label: string }> = [
  { value: "rank", label: "Rank order" },
  { value: "day", label: "Best 1-day" },
  { value: "month", label: "Best 4-week" },
  { value: "shift", label: "Biggest 15D climb" },
  { value: "breadth", label: "Most above 50 DMA" },
];

function signedTone(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "text-subtle";
  if (v > 0) return "text-pos";
  if (v < 0) return "text-neg";
  return "text-muted";
}

function RankShift({ change }: { change: number | null }) {
  if (change === null) {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] tabular-nums text-subtle" title="Needs 15 prior daily sessions">
        <Minus className="h-3 w-3" aria-hidden /> warm-up
      </span>
    );
  }
  if (change > 0) {
    return (
      <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold tabular-nums text-pos" title={`Climbed ${change} place${change === 1 ? "" : "s"} over 15 sessions`}>
        <ArrowUpRight className="h-3 w-3" aria-hidden />
        {fmtSignedInt(change)}
      </span>
    );
  }
  if (change < 0) {
    return (
      <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold tabular-nums text-neg" title={`Fell ${Math.abs(change)} place${Math.abs(change) === 1 ? "" : "s"} over 15 sessions`}>
        <ArrowDownRight className="h-3 w-3" aria-hidden />
        {fmtSignedInt(change)}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-0.5 text-[11px] tabular-nums text-muted" title="Rank unchanged over 15 sessions">
      <Minus className="h-3 w-3" aria-hidden /> 0
    </span>
  );
}

function StrengthScale({ ratio, span }: { ratio: number | null; span: number }) {
  const dev = ratio === null ? null : clamp(ratio - 100, -span, span);
  const width = dev === null ? 0 : (Math.abs(dev) / span) * 50;
  const left = dev === null ? 50 : dev >= 0 ? 50 : 50 - width;
  const pos = dev !== null && dev >= 0;
  const fmtEdge = (v: number) => fmtNum(v, Number.isInteger(span) ? 0 : 1);
  return (
    <div>
      <div
        className="relative h-2 w-full rounded-full bg-surface-muted"
        title={ratio === null ? "RS-Ratio unavailable" : `RS-Ratio ${fmtNum(ratio, 2)} on a centered 100 ± ${span} scale`}
      >
        {dev !== null && Math.abs(dev) > 1e-9 && (
          <div
            className={cn("absolute top-0 h-full rounded-full", pos ? "bg-pos" : "bg-neg")}
            style={{ left: `${left}%`, width: `${Math.max(width, 0.7)}%` }}
          />
        )}
        <div className="absolute left-1/2 top-1/2 h-3 w-[2px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-ink/55" />
      </div>
      <div className="mt-1 flex justify-between text-[9px] tabular-nums text-subtle">
        <span>{fmtEdge(100 - span)}</span>
        <span>100</span>
        <span>{fmtEdge(100 + span)}</span>
      </div>
    </div>
  );
}

function SectorCard({
  row,
  rank,
  total,
  benchmarkName,
  span,
  thin,
}: {
  row: SectorOverviewRow;
  rank: number | null;
  total: number;
  benchmarkName: string;
  span: number;
  thin: boolean;
}) {
  const adv = row.advances ?? 0;
  const dec = row.declines ?? 0;
  const unch = row.unchanged ?? 0;
  const traded = adv + dec + unch;
  const abovePct = row.pct_above_50dma;
  const eligible = row.eligible_50dma ?? 0;
  const q = row.quadrant;
  return (
    <article
      className={cn(
        "card-muted flex flex-col gap-3 px-4 py-3.5",
        thin && "border-warn/35",
      )}
      title={`${row.name} — rank #${rank ?? "—"} of ${total} by RS-Ratio vs ${benchmarkName}`}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <span className="shrink-0 rounded-md bg-surface px-1.5 py-0.5 text-[10px] font-semibold tabular-nums text-muted">
              #{rank ?? "—"}
            </span>
            <h3 className="min-w-0 truncate text-[13.5px] font-semibold tracking-tight">
              <Link
                href={sectorDetailHref(row.name)}
                title={`Open ${row.name} sector detail`}
                className="focus-ring underline-offset-2 hover:text-brand hover:underline"
              >
                {row.name}
              </Link>
            </h3>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[10.5px] text-subtle">
            <span>
              {row.members ?? 0} mapped member{row.members === 1 ? "" : "s"}
            </span>
            {thin && (
              <span className="rounded border border-warn/30 bg-warn-soft px-1 py-px text-[9.5px] font-semibold uppercase tracking-wide text-warn">
                thin sample
              </span>
            )}
            {row.linked_index_symbol ? (
              <span className="truncate">Index proxy · {row.linked_index_symbol}</span>
            ) : (
              <span>No Nifty sectoral proxy</span>
            )}
          </div>
        </div>
        {q ? (
          <Badge tone={quadrantTone(q)} dot className="shrink-0">
            {q}
          </Badge>
        ) : (
          <Badge tone="neutral" className="shrink-0">
            Warm-up
          </Badge>
        )}
      </div>

      {/* Strength */}
      <div>
        <div className="flex items-end justify-between gap-3">
          <div>
            <div className="text-[9.5px] font-semibold uppercase tracking-[0.12em] text-subtle">
              RS-Ratio vs benchmark
            </div>
            <div className="mt-0.5 flex items-baseline gap-1.5">
              <span
                className={cn(
                  "text-[24px] font-semibold leading-none tracking-tight tabular-nums",
                  row.rs_ratio === null
                    ? "text-subtle"
                    : row.rs_ratio >= 100
                      ? "text-pos"
                      : "text-neg",
                )}
              >
                {row.rs_ratio === null ? "—" : fmtNum(row.rs_ratio, 2)}
              </span>
              {row.rs_ratio !== null && (
                <span className="text-[10px] tabular-nums text-subtle">
                  {row.rs_ratio >= 100 ? "above" : "below"} 100
                </span>
              )}
            </div>
          </div>
          <div className="text-right">
            <div className="text-[9.5px] font-semibold uppercase tracking-[0.12em] text-subtle">
              RS-Momentum
            </div>
            <div
              className={cn(
                "mt-0.5 text-[15px] font-semibold leading-none tabular-nums",
                row.rs_momentum === null
                  ? "text-subtle"
                  : row.rs_momentum >= 100
                    ? "text-ink"
                    : "text-muted",
              )}
            >
              {row.rs_momentum === null ? "—" : fmtNum(row.rs_momentum, 2)}
            </div>
            <div className="mt-1">
              <RankShift change={row.rank_change_15d} />
            </div>
          </div>
        </div>
        <div className="mt-2.5">
          <StrengthScale ratio={row.rs_ratio} span={span} />
        </div>
      </div>

      {/* Returns + breadth */}
      <div className="grid grid-cols-3 gap-2 border-t border-line pt-3">
        <div>
          <div className="text-[9.5px] font-semibold uppercase tracking-[0.1em] text-subtle">1 day</div>
          <div className={cn("mt-0.5 text-[13px] font-semibold tabular-nums", signedTone(row.ret_1d))}>
            {fmtPct(row.ret_1d)}
          </div>
        </div>
        <div>
          <div className="text-[9.5px] font-semibold uppercase tracking-[0.1em] text-subtle">4 weeks</div>
          <div className={cn("mt-0.5 text-[13px] font-semibold tabular-nums", signedTone(row.ret_4w))}>
            {fmtPct(row.ret_4w)}
          </div>
        </div>
        <div>
          <div className="flex items-baseline justify-between gap-1">
            <span className="text-[9.5px] font-semibold uppercase tracking-[0.1em] text-subtle">
              &gt; 50 DMA
            </span>
            <span className="text-[12.5px] font-semibold tabular-nums text-ink">
              {abovePct === null ? "—" : `${fmtNum(abovePct, 0)}%`}
            </span>
          </div>
          <MiniBar
            pct={abovePct}
            tone={abovePct === null ? "info" : abovePct >= 60 ? "pos" : abovePct < 40 ? "neg" : "info"}
            className="mt-1.5"
          />
          <div className="mt-1 text-[9.5px] text-subtle">{eligible > 0 ? "of eligible members" : "warm-up"}</div>
        </div>
      </div>

      {/* Breadth + strongest */}
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-line pt-2.5 text-[11px]">
        <span className="tabular-nums text-muted">
          <span className="font-semibold text-pos">{fmtNum(adv, 0)}</span> up ·{" "}
          <span className="font-semibold text-neg">{fmtNum(dec, 0)}</span> down
          {unch > 0 && <span className="text-subtle"> · {fmtNum(unch, 0)} flat</span>}
          {traded > 0 && (
            <span className="ml-1 text-[10px] text-subtle">of {fmtNum(traded, 0)} traded</span>
          )}
        </span>
        <span className="tabular-nums text-muted">
          {row.strongest_symbol ? (
            <>
              Leader{" "}
              <span className="font-semibold text-ink">{row.strongest_symbol}</span>{" "}
              <span className={signedTone(row.strongest_ret_1d)}>
                {fmtPct(row.strongest_ret_1d)}
              </span>
            </>
          ) : (
            <span className="text-subtle">No leader (no traded members)</span>
          )}
        </span>
      </div>
    </article>
  );
}

export function SectorOverview({
  snapshots,
  coverage,
  status,
}: {
  snapshots: SectorBenchmarkSnapshot[];
  coverage: SectorCoverage | null;
  status: string | null;
}) {
  const [benchmark, setBenchmark] = useState<string>(snapshots[0]?.symbol ?? "NIFTY_TOTAL_MARKET");
  const [sortBy, setSortBy] = useState<SortKey>("rank");

  const snapshot = snapshots.find((s) => s.symbol === benchmark) ?? snapshots[0];

  const rows = useMemo(() => {
    const base = snapshot ? [...snapshot.rows] : [];
    const nullLast = (a: number | null, b: number | null, dir: "asc" | "desc") => {
      if (a === null && b === null) return 0;
      if (a === null) return 1;
      if (b === null) return -1;
      return dir === "asc" ? a - b : b - a;
    };
    base.sort((a, b) => {
      switch (sortBy) {
        case "day":
          return nullLast(a.ret_1d, b.ret_1d, "desc") || (a.rank_pos ?? 99) - (b.rank_pos ?? 99);
        case "month":
          return nullLast(a.ret_4w, b.ret_4w, "desc") || (a.rank_pos ?? 99) - (b.rank_pos ?? 99);
        case "shift":
          return nullLast(a.rank_change_15d, b.rank_change_15d, "desc") || (a.rank_pos ?? 99) - (b.rank_pos ?? 99);
        case "breadth":
          return nullLast(a.pct_above_50dma, b.pct_above_50dma, "desc") || (a.rank_pos ?? 99) - (b.rank_pos ?? 99);
        case "rank":
        default:
          return nullLast(a.rank_pos, b.rank_pos, "asc") || a.name.localeCompare(b.name);
      }
    });
    return base;
  }, [snapshot, sortBy]);

  if (!snapshot || snapshot.rows.length === 0) {
    return (
      <Panel>
        <EmptyState
          title="No sector snapshot yet"
          message="Run `alphadesk recompute-sectors` after prices and index history are loaded. Sector metrics are calculated from stored daily closes."
        />
      </Panel>
    );
  }

  const total = snapshot.rows.length;
  const quadrantCounts: Record<Quadrant, number> = { Leading: 0, Weakening: 0, Lagging: 0, Improving: 0 };
  for (const r of snapshot.rows) {
    if (r.quadrant && r.quadrant in quadrantCounts) quadrantCounts[r.quadrant as Quadrant] += 1;
  }
  const maxAbs = Math.max(
    1,
    ...snapshot.rows.map((r) => (r.rs_ratio === null ? 0 : Math.abs(r.rs_ratio - 100))),
  );
  const span = Math.ceil(maxAbs * 1.15 * 2) / 2;

  const thinCodes = new Set(coverage?.thin_sectors ?? []);
  const nameByCode = new Map(snapshot.rows.map((r) => [r.code, r.name]));
  const thinNames = Array.from(thinCodes).map((c) => nameByCode.get(c) ?? c);
  const mapped = coverage?.mapped_active_stocks ?? null;
  const universe = coverage?.active_universe ?? null;
  const unmapped = coverage?.unmapped_active_stocks ?? null;

  const bestDay = [...snapshot.rows].sort((a, b) => (b.ret_1d ?? -Infinity) - (a.ret_1d ?? -Infinity))[0];
  const worstDay = [...snapshot.rows].sort((a, b) => (a.ret_1d ?? Infinity) - (b.ret_1d ?? Infinity))[0];

  return (
    <Panel>
      <PanelHeader
        eyebrow="Snapshot · daily · sector_v1.0"
        title="Sector strength board"
        subtitle={
          <>
            Equal-weight sector composites ranked by RS-Ratio against the selected benchmark. Session{" "}
            <span className="font-medium text-ink">{fmtDateIN(snapshot.trade_date)}</span>; sector
            history starts {fmtDateIN(snapshot.first_date)}. Each composite is split/bonus-adjusted
            and excludes unverified anomaly stock-days.
          </>
        }
        right={
          <>
            <label className="flex items-center gap-1.5 text-[11px] text-muted">
              <span className="sr-only sm:not-sr-only">Benchmark</span>
              <select
                aria-label="Overview benchmark"
                value={snapshot.symbol}
                onChange={(e) => setBenchmark(e.target.value)}
                className="focus-ring rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 text-[12px] font-medium text-ink"
              >
                {snapshots.map((s) => (
                  <option key={s.symbol} value={s.symbol}>
                    vs {s.name}
                  </option>
                ))}
              </select>
            </label>
            <select
              aria-label="Sort sectors"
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
            <FreshnessBadge status={status} />
          </>
        }
      />

      <div className="space-y-4 px-4 py-4 sm:px-5">
        {/* Rotation summary */}
        <div className="grid grid-cols-2 gap-2.5 lg:grid-cols-4">
          {QUADRANT_ORDER.map((q) => {
            const meta = QUADRANT_META[q];
            return (
              <StatTile
                key={q}
                label={`${q} · ${meta.position}`}
                value={`${quadrantCounts[q]} of ${total}`}
                tone={meta.tone}
                sub={meta.blurb}
                hint={`${q}: ${meta.rule}. ${meta.blurb}`}
              />
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[11.5px] text-muted">
          <span className="inline-flex items-center gap-1.5">
            <TrendingUp className="h-3.5 w-3.5 shrink-0 text-pos" aria-hidden />
            <span className="whitespace-nowrap">Best 1-day:</span>{" "}
            <button
              type="button"
              className="focus-ring rounded font-medium text-ink underline decoration-line underline-offset-2 hover:decoration-ink"
              onClick={() => {
                setSortBy("day");
              }}
            >
              {bestDay?.name ?? "—"}
            </button>{" "}
            <span className={signedTone(bestDay?.ret_1d)}>{fmtPct(bestDay?.ret_1d ?? null)}</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <TrendingDown className="h-3.5 w-3.5 shrink-0 text-neg" aria-hidden />
            <span className="whitespace-nowrap">Weakest 1-day:</span>{" "}
            <span className="font-medium text-ink">{worstDay?.name ?? "—"}</span>{" "}
            <span className={signedTone(worstDay?.ret_1d)}>{fmtPct(worstDay?.ret_1d ?? null)}</span>
          </span>
          <span className="ml-auto text-[10.5px] text-subtle">
            Scale: 100 ± {fmtNum(span, Number.isInteger(span) ? 0 : 1)} RS-Ratio points per bar
          </span>
        </div>

        {/* Sector cards */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 2xl:grid-cols-3">
          {rows.map((row) => (
            <SectorCard
              key={row.sector_id}
              row={row}
              rank={row.rank_pos}
              total={total}
              benchmarkName={snapshot.name}
              span={span}
              thin={Boolean(row.members !== null && row.members < 5) || thinCodes.has(row.code)}
            />
          ))}
        </div>

        <Callout tone="neutral" title="What these sector numbers cover — and what they do not">
          <ul className="list-disc space-y-1 pl-4">
            <li>
              <span className="font-medium text-ink">Stock coverage:</span>{" "}
              {mapped !== null && universe !== null ? (
                <>
                  {fmtNum(mapped, 0)} of {fmtNum(universe, 0)} active NSE mainboard stocks
                  {unmapped !== null ? ` (${fmtNum(unmapped, 0)} unmapped, excluded)` : ""} carry an
                  NSE industry label sourced from Nifty Total Market constituents. Sectors describe
                  mapped members only.
                </>
              ) : (
                "Sector composites use active NSE mainboard stocks that carry an NSE industry label; unmapped stocks are excluded."
              )}
            </li>
            <li>
              <span className="font-medium text-ink">Equal-weight, not cap-weighted:</span> each
              composite is the daily equal-weight mean return of its mapped members, chained from
              100. Suspended members are carried at their last price (0% return). The official
              Nifty sectoral index (where linked) is shown as a reference only and is not the
              benchmark for these cards.
            </li>
            <li>
              <span className="font-medium text-ink">Flags & warm-up:</span> stock-days flagged as
              unverified price anomalies (≥35% move with no verified split/bonus) are excluded from
              returns, breadth and leader picks. 4-week return needs 20 sessions; % above 50 DMA
              needs a 50-session average.
              {thinNames.length > 0 && (
                <>
                  {" "}
                  Thin samples (&lt;5 mapped members): {thinNames.join(", ")} — read with caution.
                </>
              )}
            </li>
            <li>
              <span className="font-medium text-ink">More on each sector:</span> select a sector
              name to open its detail view (rank history, linked index valuation where one exists,
              quarterly revenue/profit fundamentals where results coverage exists and the member
              list). Sector revenue &amp; profit tables are also on the Revenue &amp; Profit tab;
              FII/DII flows live on the separate Flows page. No placeholder figures are displayed.
            </li>
          </ul>
        </Callout>
      </div>
    </Panel>
  );
}
