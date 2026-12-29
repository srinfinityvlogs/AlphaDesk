"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ArrowDownRight, ArrowUpRight, CalendarClock, Info } from "lucide-react";
import type { EarningsPayload, EarningsResultRow, EarningsSort } from "@/lib/stocks-server";
import {
  VERDICT_ORDER,
  VERDICT_RULE,
  VERDICT_TONE,
  earningsVerdict,
  profitYoyLabel,
  profitYoyTone,
  type EarningsVerdict,
} from "@/lib/stocks";
import { cn, fmtDateIN, fmtNum, fmtPct } from "@/lib/format";
import { Badge } from "@/components/ui/Badge";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { Callout } from "@/components/ui/StateViews";

const TH =
  "whitespace-nowrap px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle";
const TD = "whitespace-nowrap px-3 py-2 text-[12px] tabular-nums text-ink";

function toneText(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "text-subtle";
  return Number(v) > 0 ? "text-pos" : Number(v) < 0 ? "text-neg" : "text-muted";
}

const SORT_OPTIONS: Array<{ key: EarningsSort; label: string }> = [
  { key: "profit", label: "Profit YoY" },
  { key: "sales", label: "Sales YoY" },
  { key: "revenue", label: "Revenue" },
  { key: "move", label: "Post-result move" },
  { key: "name", label: "Symbol A–Z" },
];

const SOURCE_SHORT: Record<string, string> = {
  YAHOO_FINANCE_QUARTERLY: "Yahoo Finance",
  MANUAL_FINANCIALS_UPLOAD: "Manual upload",
  BSE_XBRL_RESULTS: "BSE XBRL",
};

function sourceLabel(code: string | null, name: string | null): string {
  if (code && SOURCE_SHORT[code]) return SOURCE_SHORT[code];
  return name ?? "Source not recorded";
}

function buildHref(p: {
  q: string | null;
  sort: EarningsSort;
  verdict: string | null;
  showAll?: boolean;
}): string {
  const sp = new URLSearchParams();
  if (p.q) sp.set("q", p.q);
  if (p.sort !== "profit") sp.set("sort", p.sort);
  if (p.verdict) sp.set("verdict", p.verdict);
  if (p.showAll) sp.set("showAll", "1");
  const s = sp.toString();
  return s ? `/earnings?${s}` : "/earnings";
}

function releaseCell(r: EarningsResultRow): { main: string; sub: string | null } {
  if (r.filed_at_ist) return { main: r.filed_at_ist, sub: "filed_at (IST)" };
  if (r.filed_date) return { main: r.filed_date, sub: "filing date — no time" };
  return { main: "Not available", sub: null };
}

// Freshness/computedAt are rendered by the server page header, so they are
// not serialized into the client payload.
export type EarningsViewPayload = Omit<EarningsPayload, "freshness" | "computedAt">;

export function EarningsView({ payload }: { payload: EarningsViewPayload }) {
  const { quarters, selected, fyLabel, rows, sort, verdict, verdictCounts, upcoming } = payload;
  // Render only the first page of rows initially (each SSR row is ~1.7 kB of
  // HTML); all rows are already in the client payload, so "Show more" is
  // instant. Same for the upcoming-dates table.
  const PAGE = 40;
  const [visible, setVisible] = useState(PAGE);
  useEffect(() => setVisible(PAGE), [rows]);
  const [visibleUpcoming, setVisibleUpcoming] = useState(15);
  useEffect(() => setVisibleUpcoming(15), [upcoming]);

  const base = useMemo(
    () => ({ q: selected, sort, verdict, showAll: payload.showAll }),
    [selected, sort, verdict, payload.showAll],
  );

  const verdictOf = (r: EarningsResultRow): EarningsVerdict | null =>
    earningsVerdict({
      net_profit_cr: r.net_profit_cr,
      profit_yoy_pct: r.profit_yoy_pct,
      profit_turn_flag: r.profit_turn_flag,
    });

  const countLine = payload.truncated
    ? `Showing ${rows.length} of ${payload.totalRows.toLocaleString("en-IN")} results`
    : `${payload.totalRows.toLocaleString("en-IN")} result${payload.totalRows === 1 ? "" : "s"}${
        verdict ? ` tagged ${verdict}` : ""
      }`;

  return (
    <div className="space-y-5">
      <Callout tone="info" title="What this page reads — and what it does not">
        Quarterly revenue, operating profit, net profit, OPM and EPS are stored in{" "}
        <span className="font-medium text-ink">financial_results</span> from the Yahoo Finance
        fallback (partial coverage, Latest Available) or your own CSV / Excel uploads. The
        verdict tag is a <span className="font-medium text-ink">rule-based label</span> on reported
        net-profit YoY — it is not an analyst beat/miss estimate. Release times show{" "}
        <span className="font-medium text-ink">filed_at</span> only when a manual upload supplied
        a timestamp; Yahoo rows have no filing time, so the post-result move stays “—”.
      </Callout>

      {/* Controls */}
      <div className="card px-4 py-3.5 sm:px-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-subtle">
              Quarter
            </div>
            <div className="mt-1.5 flex flex-wrap gap-1.5">
              {quarters.map((qq) => {
                const on = qq.period_end === selected;
                return (
                  <Link
                    key={qq.period_end}
                    href={buildHref({ ...base, q: qq.period_end, verdict: null })}
                    aria-current={on ? "true" : undefined}
                    className={cn(
                      "focus-ring inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12px] font-medium transition-colors",
                      on
                        ? "border-ink bg-ink text-bg"
                        : "border-line bg-surface text-muted hover:text-ink",
                    )}
                    title={`${qq.fy_label} · period ending ${fmtDateIN(qq.period_end)} · ${qq.companies} companies · ${qq.with_filed_at} with a filing timestamp`}
                  >
                    {qq.fy_label}
                    <span className={cn("text-[10.5px] tabular-nums", on ? "text-bg/70" : "text-subtle")}>
                      {qq.companies}
                    </span>
                  </Link>
                );
              })}
            </div>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div>
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-subtle">
                Sort by
              </div>
              <div className="flex flex-wrap gap-1">
                {SORT_OPTIONS.map((s) => (
                  <Link
                    key={s.key}
                    href={buildHref({ ...base, sort: s.key })}
                    aria-current={sort === s.key ? "true" : undefined}
                    className={cn(
                      "focus-ring rounded-full px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                      sort === s.key ? "bg-brand-soft text-brand" : "text-muted hover:bg-surface-muted hover:text-ink",
                    )}
                  >
                    {s.label}
                  </Link>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-line pt-3">
          <span className="mr-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-subtle">
            Verdict
          </span>
          <Link
            href={buildHref({ ...base, verdict: null })}
            className={cn(
              "focus-ring rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-colors",
              !verdict ? "border-ink bg-ink text-bg" : "border-line bg-surface text-muted hover:text-ink",
            )}
          >
            All <span className="tabular-nums opacity-75">{payload.totalQuarterRows}</span>
          </Link>
          {VERDICT_ORDER.map((v) => {
            const c = verdictCounts[v] ?? 0;
            const on = verdict === v;
            return (
              <Link
                key={v}
                href={buildHref({ ...base, verdict: on ? null : v })}
                title={`${v}: ${VERDICT_RULE[v]} — ${c} companies this quarter`}
                className={cn(
                  "focus-ring rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                  on
                    ? "border-brand bg-brand text-white"
                    : "border-line bg-surface text-muted hover:text-ink",
                  c === 0 && !on && "opacity-45",
                )}
              >
                {v} <span className="tabular-nums opacity-75">{c}</span>
              </Link>
            );
          })}
          {payload.noVerdictCount > 0 && (
            <span
              className="rounded-full border border-dashed border-line px-2.5 py-1 text-[11px] text-subtle"
              title="Net profit is present but prior-year profit YoY is unavailable (no matching prior-year quarter), so no rule-based verdict is assigned."
            >
              No verdict {payload.noVerdictCount}
            </span>
          )}
        </div>
      </div>

      {/* Results table */}
      {!selected ? (
        <Panel>
          <div className="px-6 py-10 text-center">
            <h3 className="text-sm font-semibold text-ink">No quarterly results stored yet</h3>
            <p className="mx-auto mt-1 max-w-lg text-xs leading-relaxed text-muted">
              Import results from the Yahoo Finance fallback or upload your own CSV / Excel:
            </p>
            <pre className="mx-auto mt-3 w-fit max-w-full overflow-x-auto rounded-lg bg-surface-muted px-3 py-2 text-left text-[11px] leading-relaxed text-ink">
{`cd engine
.venv/bin/alphadesk import-results-yahoo --min-at20 5 --limit 600
.venv/bin/alphadesk import-results ../data/templates/financial_results_template.csv`}
            </pre>
            <p className="mx-auto mt-3 max-w-lg text-[11px] leading-relaxed text-subtle">
              Nothing is shown until rows exist in <code>financial_results</code> — this page never
              fabricates a quarter.
            </p>
          </div>
        </Panel>
      ) : (
        <div>
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2 text-[12px]">
            <div className="text-[12px] text-muted">
              <span className="font-semibold text-ink">{fyLabel}</span> · quarter ended{" "}
              {fmtDateIN(selected)} · <span className="font-medium text-ink">{countLine}</span>
            </div>
            <div className="flex items-center gap-1.5">
              {payload.truncated && (
                <Link
                  href={buildHref({ ...base, showAll: true })}
                  className="focus-ring inline-flex items-center rounded-full bg-brand px-3 py-1.5 text-[11.5px] font-semibold text-white transition-opacity hover:opacity-90"
                >
                  Show all {payload.totalRows.toLocaleString("en-IN")} results
                </Link>
              )}
              {payload.showAll && payload.totalRows > payload.rowCap && (
                <Link
                  href={buildHref({ ...base, showAll: false })}
                  className="focus-ring inline-flex items-center rounded-full border border-line bg-surface px-3 py-1.5 text-[11.5px] font-medium text-muted transition-colors hover:text-ink"
                >
                  Cap at {payload.rowCap}
                </Link>
              )}
            </div>
          </div>

          {rows.length === 0 ? (
            <div className="card px-6 py-10 text-center">
              <h3 className="text-sm font-semibold text-ink">
                No {fyLabel} results are tagged “{verdict}”
              </h3>
              <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted">
                {payload.totalQuarterRows} companies have reported for this quarter. Remove the
                verdict filter to see them all.
              </p>
            </div>
          ) : (
            <div className="card thin-scroll max-h-[74vh] overflow-auto">
              <table className="w-full min-w-[1220px] border-collapse">
                <thead className="sticky top-0 z-10 bg-surface">
                  <tr className="border-b border-line">
                    <th className={TH}>Stock</th>
                    <th className={TH}>Sector</th>
                    <th className={cn(TH, "text-right")}>Revenue (₹ Cr)</th>
                    <th className={cn(TH, "text-right")}>Sales YoY</th>
                    <th className={cn(TH, "text-right")} title="Operating profit margin = operating profit ÷ revenue">
                      OPM
                    </th>
                    <th className={cn(TH, "text-right")}>Net profit (₹ Cr)</th>
                    <th className={cn(TH, "text-right")}>Profit YoY</th>
                    <th className={cn(TH, "text-right")}>EPS</th>
                    <th className={TH}>Verdict</th>
                    <th className={TH}>Released</th>
                    <th className={cn(TH, "text-right")} title="Adjusted-close move from the prior session to the session that first traded after the filing timestamp">
                      Post-result move
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, visible).map((r) => {
                    const v = verdictOf(r);
                    const rel = releaseCell(r);
                    const verdictTone = v ? VERDICT_TONE[v] : "neutral";
                    return (
                      <tr key={`${r.stock_id}-${r.period_end}`} className="border-b border-line/60 last:border-0 hover:bg-surface-2">
                        <td className="px-3 py-2">
                          <Link
                            href={`/stocks?symbol=${encodeURIComponent(r.symbol)}`}
                            className="focus-ring rounded text-[12.5px] font-semibold text-ink underline-offset-2 hover:text-brand hover:underline"
                          >
                            {r.symbol}
                          </Link>
                          <div className="max-w-[190px] truncate text-[10.5px] text-muted" title={r.company_name}>
                            {r.company_name}
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1 text-[10px] text-subtle">
                            <span>{r.basis === "CONSOLIDATED" ? "Consolidated" : r.basis === "STANDALONE" ? "Standalone" : r.basis}</span>
                            <span aria-hidden>·</span>
                            <span title={r.source_name ?? r.source_code ?? ""}>{sourceLabel(r.source_code, r.source_name)}</span>
                          </div>
                        </td>
                        <td className="max-w-[150px] truncate px-3 py-2 text-[11.5px] text-muted" title={r.sector_name ?? "Not mapped to a sector"}>
                          {r.sector_name ?? "—"}
                        </td>
                        <td className={cn(TD, "text-right font-medium")}>
                          {r.revenue_cr !== null ? fmtNum(r.revenue_cr, 0) : <span className="text-subtle">—</span>}
                        </td>
                        <td className={cn(TD, "text-right", toneText(r.sales_yoy_pct))}>{fmtPct(r.sales_yoy_pct, 1)}</td>
                        <td className={cn(TD, "text-right")}>{r.opm_pct !== null ? `${fmtNum(r.opm_pct, 1)}%` : "—"}</td>
                        <td className={cn(TD, "text-right font-medium", r.net_profit_cr !== null && r.net_profit_cr < 0 ? "text-neg" : "")}>
                          {r.net_profit_cr !== null ? fmtNum(r.net_profit_cr, 0) : <span className="text-subtle">—</span>}
                        </td>
                        <td
                          className={cn(
                            TD,
                            "text-right font-medium",
                            profitYoyTone(r) === "pos"
                              ? "text-pos"
                              : profitYoyTone(r) === "neg"
                                ? "text-neg"
                                : profitYoyTone(r) === "warn"
                                  ? "text-warn"
                                  : "text-muted",
                          )}
                          title={
                            r.profit_turn_flag
                              ? "Profit YoY is not meaningful (loss base or loss-making quarter); the flag shows the direction."
                              : "Reported net profit vs the same quarter a year earlier."
                          }
                        >
                          {r.net_profit_cr === null
                            ? "—"
                            : profitYoyLabel(r)}
                        </td>
                        <td className={cn(TD, "text-right")}>{r.eps !== null ? `₹${fmtNum(r.eps, 2)}` : "—"}</td>
                        <td className="px-3 py-2">
                          {v ? (
                            <Badge tone={verdictTone} title={`${VERDICT_RULE[v]}${r.profit_turn_flag ? ` · flag: ${r.profit_turn_flag}` : ""}`}>
                              {v}
                            </Badge>
                          ) : (
                            <span className="text-[11px] text-subtle" title="Net profit or prior-year comparison is unavailable — no verdict assigned.">
                              —
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2">
                          {rel.sub ? (
                            <>
                              <div className="text-[11.5px] tabular-nums text-ink">{rel.main}</div>
                              <div className="text-[10px] text-subtle">{rel.sub}</div>
                            </>
                          ) : (
                            <span className="text-[11px] text-subtle">{rel.main}</span>
                          )}
                        </td>
                        <td className={cn(TD, "text-right", toneText(r.post_move_pct))}>
                          {r.post_move_pct !== null ? (
                            <span className="inline-flex items-center justify-end gap-0.5">
                              {r.post_move_pct > 0 && <ArrowUpRight className="h-3 w-3" aria-hidden />}
                              {r.post_move_pct < 0 && <ArrowDownRight className="h-3 w-3" aria-hidden />}
                              {fmtPct(r.post_move_pct, 2)}
                            </span>
                          ) : (
                            <span className="text-subtle" title="Needs a filing timestamp (filed_at) on a trading day to pick the first trading session after the release.">
                              —
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {visible < rows.length && (
        <div className="-mt-2 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setVisible((v) => v + PAGE)}
            className="focus-ring inline-flex items-center rounded-full border border-line bg-surface px-3 py-1.5 text-[11.5px] font-medium text-muted transition-colors hover:text-ink"
          >
            Show {Math.min(PAGE, rows.length - visible)} more results
          </button>
          <button
            type="button"
            onClick={() => setVisible(rows.length)}
            className="focus-ring inline-flex items-center rounded-full border border-line bg-surface px-3 py-1.5 text-[11.5px] font-medium text-muted transition-colors hover:text-ink"
          >
            Show all {rows.length} results
          </button>
          <span className="text-[11px] text-subtle">
            Rendering {visible} of {rows.length}
          </span>
        </div>
      )}

      {/* Verdict legend */}
      <Panel>
        <PanelHeader
          eyebrow="Rule book"
          title="How the verdict tag is assigned"
          subtitle="Deterministic, top to bottom — the first matching rule wins. Calculated from reported numbers, not analyst expectations."
        />
        <div className="grid grid-cols-1 gap-x-6 gap-y-2 px-5 py-4 sm:grid-cols-2">
          {VERDICT_ORDER.map((v) => (
            <div key={v} className="flex items-start gap-2 text-[12px] leading-relaxed">
              <Badge tone={VERDICT_TONE[v]}>{v}</Badge>
              <span className="text-muted">{VERDICT_RULE[v]}</span>
            </div>
          ))}
          <div className="flex items-start gap-2 text-[12px] leading-relaxed">
            <Badge tone="neutral">—</Badge>
            <span className="text-muted">
              Net profit is known but the prior-year quarter is missing (or has no comparable profit),
              so profit YoY is NM and no verdict is forced.
            </span>
          </div>
        </div>
      </Panel>

      {/* Upcoming expected earnings */}
      <Panel>
        <PanelHeader
          eyebrow="Calendar"
          title="Upcoming expected earnings dates"
          subtitle={`From the Yahoo Finance calendar, as of ${fmtDateIN(payload.today)}. These are expected dates published by a third party — companies can and do move them.`}
          right={<Badge tone={upcoming.length > 0 ? "info" : "neutral"}>{upcoming.length > 0 ? `${Math.min(upcoming.length, payload.upcomingTotal)} shown` : "None stored"}</Badge>}
        />
        {upcoming.length === 0 ? (
          <div className="flex items-start gap-2.5 px-5 py-5 text-xs leading-relaxed text-muted">
            <CalendarClock className="mt-0.5 h-4 w-4 shrink-0 text-subtle" aria-hidden />
            <span>
              No future expected earnings dates are stored. They are refreshed per stock whenever{" "}
              <code className="rounded bg-surface-muted px-1">alphadesk import-results-yahoo</code>{" "}
              runs; a stock Yahoo has no calendar for simply stays absent.
            </span>
          </div>
        ) : (
          <div className="thin-scroll overflow-x-auto">
            <table className="w-full min-w-[620px] border-collapse">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Expected date</th>
                  <th className={TH}>Stock</th>
                  <th className={TH}>Sector</th>
                  <th className={TH}>Note</th>
                </tr>
              </thead>
              <tbody>
                {upcoming.slice(0, visibleUpcoming).map((u, i) => (
                  <tr key={`${u.symbol}-${u.event_date}-${i}`} className="border-b border-line/60 last:border-0">
                    <td className="whitespace-nowrap px-3 py-2 text-[12px] font-medium tabular-nums text-ink">
                      {fmtDateIN(u.event_date)}
                    </td>
                    <td className="px-3 py-2">
                      <Link
                        href={`/stocks?symbol=${encodeURIComponent(u.symbol)}`}
                        className="focus-ring rounded text-[12.5px] font-semibold text-ink underline-offset-2 hover:text-brand hover:underline"
                      >
                        {u.symbol}
                      </Link>
                      <span className="ml-2 text-[11px] text-muted">{u.company_name}</span>
                    </td>
                    <td className="px-3 py-2 text-[11.5px] text-muted">{u.sector_name ?? "—"}</td>
                    <td className="px-3 py-2 text-[11px] text-subtle">{u.title ?? "Expected earnings date"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {visibleUpcoming < upcoming.length && (
          <div className="border-t border-line px-5 py-2.5">
            <button
              type="button"
              onClick={() => setVisibleUpcoming(upcoming.length)}
              className="focus-ring inline-flex items-center rounded-full border border-line bg-surface px-3 py-1.5 text-[11.5px] font-medium text-muted transition-colors hover:text-ink"
            >
              Show all {upcoming.length} expected dates
            </button>
          </div>
        )}
        {payload.upcomingTotal > upcoming.length && (
          <div className="border-t border-line px-5 py-2.5 text-[11px] text-subtle">
            Showing the first {upcoming.length} of {payload.upcomingTotal} expected dates.
          </div>
        )}
      </Panel>

      <p className="flex items-start gap-1.5 text-[11px] leading-relaxed text-subtle">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        Coverage is partial: the Yahoo Finance fallback fills quarters only for stocks it recognises
        and typically lacks revenue or operating profit for banks and NBFCs. A blank cell is shown as
        “—” and is never estimated. Upload your own rows (template in{" "}
        <code className="rounded bg-surface-muted px-1">data/templates/</code>) to override or fill
        any stock-quarter, including the filing timestamp needed for post-result moves.
      </p>
    </div>
  );
}
