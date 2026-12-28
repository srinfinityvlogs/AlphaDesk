"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowDownRight, ArrowUpRight, IndianRupee, Loader2 } from "lucide-react";
import type {
  RevenueCompany,
  RevenueProfitPayload,
  RevenueSectorCard,
} from "@/lib/stocks-server";
import { TURN_FLAG_LABEL } from "@/lib/stocks";
import { cn, fmtDateIN, fmtNum, fmtPct } from "@/lib/format";
import { Badge } from "@/components/ui/Badge";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { StatTile } from "@/components/ui/StatTile";
import { Callout } from "@/components/ui/StateViews";

type SortKey = "profit" | "sales" | "up" | "in";

const SORTS: Array<{ key: SortKey; label: string; hint: string }> = [
  { key: "profit", label: "Profit growth", hint: "Median net-profit YoY across reported companies, highest first" },
  { key: "sales", label: "Sales growth", hint: "Median revenue YoY across reported companies, highest first" },
  { key: "up", label: "Profits up", hint: "Number of companies whose net profit grew YoY" },
  { key: "in", label: "Results in", hint: "Companies with a stored result for the quarter, as a share of sector members" },
];

function toneText(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "text-subtle";
  return Number(v) > 0 ? "text-pos" : Number(v) < 0 ? "text-neg" : "text-muted";
}

function nullsLastDesc(a: number | null, b: number | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return b - a;
}

function sortCards(cards: RevenueSectorCard[], key: SortKey): RevenueSectorCard[] {
  const arr = [...cards];
  arr.sort((a, b) => {
    if (key === "sales") {
      return nullsLastDesc(a.median_sales_yoy_pct, b.median_sales_yoy_pct) || a.name.localeCompare(b.name);
    }
    if (key === "up") {
      const da = a.reported_count > 0 ? a.profit_up_count / a.reported_count : -1;
      const db = b.reported_count > 0 ? b.profit_up_count / b.reported_count : -1;
      return db - da || a.name.localeCompare(b.name);
    }
    if (key === "in") {
      const ra = a.total_members > 0 ? a.reported_count / a.total_members : -1;
      const rb = b.total_members > 0 ? b.reported_count / b.total_members : -1;
      return rb - ra || a.name.localeCompare(b.name);
    }
    return (
      nullsLastDesc(a.median_profit_yoy_pct, b.median_profit_yoy_pct) ||
      b.reported_count - a.reported_count ||
      a.name.localeCompare(b.name)
    );
  });
  return arr;
}

function CompanyChip({ c }: { c: RevenueCompany }) {
  const label = c.profit_turn_flag
    ? (TURN_FLAG_LABEL[c.profit_turn_flag] ?? "NM")
    : c.profit_yoy_pct !== null
      ? fmtPct(c.profit_yoy_pct, 0)
      : "—";
  const flagText = c.profit_turn_flag ? ` · ${label}` : "";
  return (
    <Link
      href={`/stocks?symbol=${encodeURIComponent(c.symbol)}`}
      title={`${c.company_name}: net profit ₹${fmtNum(c.net_profit_cr, 0)} Cr, profit YoY ${
        c.profit_yoy_pct !== null ? fmtPct(c.profit_yoy_pct, 1) : "NA"
      }${flagText}`}
      className="focus-ring inline-flex max-w-full items-center gap-1 rounded-full border border-line bg-surface px-2 py-0.5 text-[11px] transition-colors hover:border-brand/40"
    >
      <span className="font-semibold text-ink">{c.symbol}</span>
      <span
        className={cn(
          "truncate font-medium tabular-nums",
          c.profit_turn_flag === "TURNAROUND"
            ? "text-pos"
            : c.profit_turn_flag
              ? "text-neg"
              : toneText(c.profit_yoy_pct),
        )}
      >
        {label}
      </span>
    </Link>
  );
}

function SectorCard({
  s,
  rankShown,
}: {
  s: RevenueSectorCard;
  rankShown: number | null;
}) {
  const inPct = s.total_members > 0 ? Math.min(100, (s.reported_count / s.total_members) * 100) : 0;
  const noResults = s.reported_count === 0;
  return (
    <article className={cn("card flex flex-col gap-3 p-4", noResults && "opacity-80")}>
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2.5">
          <span
            className={cn(
              "flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold tabular-nums",
              rankShown !== null
                ? rankShown <= 3
                  ? "border-brand/30 bg-brand-soft text-brand"
                  : "border-line bg-surface-muted text-muted"
                : "border-dashed border-line text-subtle",
            )}
            title={
              rankShown !== null
                ? `Blended rank #${rankShown} — 40% median profit YoY + 30% median sales YoY + 30% share of companies with profit up (percentile ranks, requires ≥2 results)`
                : "Rank needs at least 2 results in the sector"
            }
          >
            {rankShown !== null ? `#${rankShown}` : "–"}
          </span>
          <div className="min-w-0">
            <h3 className="text-[13px] font-semibold leading-tight tracking-tight text-ink">{s.name}</h3>
            <div className="mt-0.5 text-[10.5px] text-subtle">
              {s.code} · {s.total_members} member{s.total_members === 1 ? "" : "s"}
            </div>
          </div>
        </div>
        <Badge tone={noResults ? "neutral" : s.reported_count === s.total_members ? "pos" : "info"}>
          {s.reported_count} of {s.total_members} in
        </Badge>
      </div>

      <div className="h-1 w-full overflow-hidden rounded-full bg-surface-muted" aria-hidden>
        <div className="h-full rounded-full bg-brand" style={{ width: `${inPct}%` }} />
      </div>

      {noResults ? (
        <p className="text-[11.5px] leading-relaxed text-muted">
          No stored result for this sector yet. The card stays visible so “0 of {s.total_members}” is
          honest — nothing is estimated.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-x-4 gap-y-2.5">
            <div>
              <div className="text-[9.5px] font-semibold uppercase tracking-[0.1em] text-subtle">Median profit YoY</div>
              <div className={cn("mt-0.5 text-[20px] font-semibold leading-none tabular-nums", toneText(s.median_profit_yoy_pct))}>
                {fmtPct(s.median_profit_yoy_pct, 1)}
              </div>
              <div className="mt-1 text-[10.5px] text-subtle">
                {s.profit_up_count} up · {s.profit_down_count} down
              </div>
            </div>
            <div>
              <div className="text-[9.5px] font-semibold uppercase tracking-[0.1em] text-subtle">Median sales YoY</div>
              <div className={cn("mt-0.5 text-[20px] font-semibold leading-none tabular-nums", toneText(s.median_sales_yoy_pct))}>
                {fmtPct(s.median_sales_yoy_pct, 1)}
              </div>
              <div className="mt-1 text-[10.5px] text-subtle">
                OPM {s.median_opm_pct !== null ? `${fmtNum(s.median_opm_pct, 1)}%` : "—"}
              </div>
            </div>
          </div>

          <dl className="grid grid-cols-2 gap-x-4 border-t border-line pt-2.5 text-[11.5px]">
            <div>
              <dt className="text-[9.5px] font-semibold uppercase tracking-[0.1em] text-subtle">Total revenue</dt>
              <dd className="font-medium tabular-nums text-ink">{s.total_revenue_cr !== null ? `₹${fmtNum(s.total_revenue_cr, 0)} Cr` : "—"}</dd>
            </div>
            <div>
              <dt className="text-[9.5px] font-semibold uppercase tracking-[0.1em] text-subtle">Total net profit</dt>
              <dd className={cn("font-medium tabular-nums", s.total_net_profit_cr !== null && s.total_net_profit_cr < 0 ? "text-neg" : "text-ink")}>
                {s.total_net_profit_cr !== null ? `₹${fmtNum(s.total_net_profit_cr, 0)} Cr` : "—"}
              </dd>
            </div>
          </dl>

          {(s.top.length > 0 || s.bottom.length > 0) && (
            <div className="space-y-1.5 border-t border-line pt-2.5">
              {s.top.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="mr-0.5 inline-flex items-center gap-0.5 text-[9.5px] font-semibold uppercase tracking-[0.1em] text-pos">
                    <ArrowUpRight className="h-3 w-3" aria-hidden /> Top
                  </span>
                  {s.top.map((c) => (
                    <CompanyChip key={c.symbol} c={c} />
                  ))}
                </div>
              )}
              {s.bottom.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="mr-0.5 inline-flex items-center gap-0.5 text-[9.5px] font-semibold uppercase tracking-[0.1em] text-neg">
                    <ArrowDownRight className="h-3 w-3" aria-hidden /> Soft
                  </span>
                  {s.bottom.map((c) => (
                    <CompanyChip key={c.symbol} c={c} />
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </article>
  );
}

export function RevenueProfit({ initial }: { initial: RevenueProfitPayload }) {
  const [payload, setPayload] = useState<RevenueProfitPayload>(initial);
  const [sort, setSort] = useState<SortKey>("profit");
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const selected = payload.selected;
  const cards = useMemo(
    () => (selected ? sortCards(selected.sectors, sort) : []),
    [selected, sort],
  );

  const best = useMemo(() => {
    if (!selected) return null;
    const ranked = selected.sectors.filter((s) => s.blended_rank !== null);
    if (ranked.length === 0) return null;
    return [...ranked].sort((a, b) => (a.blended_rank ?? 999) - (b.blended_rank ?? 999))[0];
  }, [selected]);
  const weakest = useMemo(() => {
    if (!selected) return null;
    const ranked = selected.sectors.filter((s) => s.blended_rank !== null);
    if (ranked.length === 0) return null;
    return [...ranked].sort((a, b) => (b.blended_rank ?? 0) - (a.blended_rank ?? 0))[0];
  }, [selected]);
  const mostIn = useMemo(() => {
    if (!selected) return null;
    const arr = [...selected.sectors].sort(
      (a, b) => b.reported_count - a.reported_count || a.name.localeCompare(b.name),
    );
    return arr[0] ?? null;
  }, [selected]);

  const loadQuarter = async (periodEnd: string) => {
    if (periodEnd === payload.selected?.period_end || loading) return;
    setLoading(periodEnd);
    setError(null);
    try {
      const res = await fetch(`/api/sectors/revenue?q=${encodeURIComponent(periodEnd)}`, { cache: "no-store" });
      const data = (await res.json()) as { payload?: RevenueProfitPayload; error?: string };
      if (!res.ok || !data.payload) throw new Error(data.error ?? `Request failed (${res.status})`);
      setPayload(data.payload);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load that quarter");
    } finally {
      setLoading(null);
    }
  };

  if (!payload.selected) {
    return (
      <Panel>
        <PanelHeader
          eyebrow="Sector fundamentals · fund_v1.0"
          title="Sector Revenue & Profit"
          subtitle="Median revenue and profit growth by sector, built only from stored quarterly results."
        />
        <div className="px-6 py-10 text-center">
          <h3 className="text-sm font-semibold text-ink">No sector fundamentals computed yet</h3>
          <p className="mx-auto mt-1 max-w-lg text-xs leading-relaxed text-muted">
            Load quarterly results (Yahoo Finance fallback or a manual CSV / Excel upload) and run the
            fundamentals recompute:
          </p>
          <pre className="mx-auto mt-3 w-fit max-w-full overflow-x-auto rounded-lg bg-surface-muted px-3 py-2 text-left text-[11px] leading-relaxed text-ink">
{`cd engine
.venv/bin/alphadesk import-results-yahoo --min-at20 5 --limit 600
.venv/bin/alphadesk recompute-fundamentals`}
          </pre>
          <p className="mx-auto mt-3 max-w-lg text-[11px] leading-relaxed text-subtle">
            Cards appear only for sectors and quarters that exist in{" "}
            <code>sector_fundamentals_quarterly</code> — no revenue or profit number is estimated.
          </p>
        </div>
      </Panel>
    );
  }

  const sel = payload.selected;
  return (
    <div className="space-y-5">
      <Callout tone="info" title="What is counted — and what is estimated">
        Every figure here is <span className="font-medium text-ink">Calculated</span> from stored
        quarterly results (<span className="font-medium text-ink">Sourced</span> from the Yahoo
        Finance fallback or your own uploads; coverage is partial and changes by sector). Per
        company and quarter, one result is used, preferring consolidated over standalone. Sector
        medians use only companies with that value; totals are simple sums of ₹ crore, not growth
        rates. Ranks are percentile-based and need at least{" "}
        {payload.minReported} reported companies plus one comparable metric (profit YoY, sales YoY
        or profit-up share); a quarter without prior-year comparables therefore ranks few or no
        sectors. Banks and NBFCs often lack revenue / operating
        profit in the fallback, so their sectors may show “0 of N results in” or partial lines.
      </Callout>

      <div className="card px-4 py-3.5 sm:px-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-subtle">Quarter</div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {payload.quarters.map((q) => {
                const on = sel.period_end === q.period_end;
                const busy = loading === q.period_end;
                return (
                  <button
                    key={q.period_end}
                    type="button"
                    onClick={() => loadQuarter(q.period_end)}
                    aria-pressed={on}
                    disabled={loading !== null}
                    className={cn(
                      "focus-ring inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-medium transition-colors disabled:cursor-wait disabled:opacity-70",
                      on ? "border-ink bg-ink text-bg" : "border-line bg-surface text-muted hover:text-ink",
                    )}
                    title={`Quarter ended ${fmtDateIN(q.period_end)}`}
                  >
                    {busy && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}
                    {q.fy_label}
                  </button>
                );
              })}
            </div>
          </div>
          <div>
            <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-subtle">Sort sectors by</div>
            <div className="flex flex-wrap gap-1" role="group" aria-label="Sort sectors">
              {SORTS.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  onClick={() => setSort(s.key)}
                  aria-pressed={sort === s.key}
                  title={s.hint}
                  className={cn(
                    "focus-ring rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                    sort === s.key ? "bg-brand-soft text-brand" : "text-muted hover:bg-surface-muted hover:text-ink",
                  )}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-2.5 text-[11px] text-subtle">
          <span>
            <span className="font-semibold text-ink">{sel.fy_label}</span> · quarter ended {fmtDateIN(sel.period_end)}
          </span>
          <span>
            {sel.totalReported} result{sel.totalReported === 1 ? "" : "s"} across {sel.totalSectors} sectors
            {" "}({sel.totalMembers} mapped members)
          </span>
          <span>
            {sel.rankedCount} sector{sel.rankedCount === 1 ? "" : "s"} ranked (≥{payload.minReported} results)
          </span>
          {payload.status && (
            <span className="inline-flex items-center gap-1.5">
              <Badge tone="info">{payload.status}</Badge>
              {payload.lastSuccessAt ? `computed ${payload.lastSuccessAt.slice(0, 16)}` : ""}
            </span>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-neg/25 bg-neg-soft px-4 py-3 text-xs text-neg">
          Could not load that quarter: {error}. The previous selection is still shown.
        </div>
      )}

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
        <StatTile
          label={`Best blended sector · ${sel.fy_label}`}
          value={best ? best.name : "—"}
          tone="pos"
          sub={
            best
              ? `#${best.blended_rank} · median profit YoY ${fmtPct(best.median_profit_yoy_pct, 1)} · ${best.reported_count} of ${best.total_members} in`
              : `Needs at least ${payload.minReported} results in a sector`
          }
        />
        <StatTile
          label="Weakest blended sector"
          value={weakest ? weakest.name : "—"}
          tone={weakest ? "neg" : "neutral"}
          sub={
            weakest
              ? `#${weakest.blended_rank} · median profit YoY ${fmtPct(weakest.median_profit_yoy_pct, 1)} · ${weakest.reported_count} of ${weakest.total_members} in`
              : "No ranked sectors yet"
          }
        />
        <StatTile
          label="Most results in"
          value={mostIn ? mostIn.name : "—"}
          tone="brand"
          sub={
            mostIn
              ? `${mostIn.reported_count} of ${mostIn.total_members} members · median profit YoY ${fmtPct(mostIn.median_profit_yoy_pct, 1)}`
              : "—"
          }
        />
      </div>

      {payload.sectorsAwaiting.length > 0 && (
        <p className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-muted">
          <IndianRupee className="h-3.5 w-3.5 text-subtle" aria-hidden />
          <span className="font-medium text-ink">Awaiting any stored result:</span>
          {payload.sectorsAwaiting.slice(0, 8).map((name) => (
            <span key={name} className="rounded-full border border-dashed border-line px-2 py-0.5 text-[11px] text-subtle">
              {name}
            </span>
          ))}
          {payload.sectorsAwaiting.length > 8 && <span className="text-subtle">+{payload.sectorsAwaiting.length - 8} more</span>}
        </p>
      )}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
        {cards.map((s) => (
          <SectorCard key={s.sector_id} s={s} rankShown={s.blended_rank} />
        ))}
      </div>

      <p className="text-[11px] leading-relaxed text-subtle">
        Ranking method (fund_v1.0): for sectors with at least {payload.minReported} results, each
        sector gets a percentile score (1–99) on median profit YoY (40%), median sales YoY (30%)
        and the share of companies with profit up YoY (30%); missing components are dropped and the
        weights renormalised. Profit and sales YoY are clipped to ±200% before ranking so one
        low-base number cannot dominate. Rank 1 = strongest. “Top / Soft” chips are the two highest
        and two lowest profit-YoY companies in the sector (companies with a valid YoY figure only).
        Revenue and net profit totals are sums across reported companies, not sector GDP. Computed{" "}
        {payload.computedAt} IST.
      </p>
    </div>
  );
}
