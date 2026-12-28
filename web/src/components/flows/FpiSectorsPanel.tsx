"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useTransition } from "react";
import { ArrowLeft, ArrowRight, ChevronDown } from "lucide-react";
import type { FreshnessRow } from "@/lib/queries";
import {
  flowHeatColor,
  fpiLongestRuns,
  fpiSixMonthLeaders,
  fpiTurnarounds,
  heatScale,
  monthLabel,
  type FpiBacktestRow,
  type FpiSectorPayload,
  type FpiSectorRow,
} from "@/lib/flows";
import { cn, fmtDateIN, fmtDateShortIN, fmtNum, fmtPct } from "@/lib/format";
import { Badge } from "@/components/ui/Badge";
import { FreshnessBadge } from "@/components/ui/FreshnessBadge";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { StatTile } from "@/components/ui/StatTile";

function signedCr(v: number | null | undefined, digits = 0): string {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "—";
  const n = Number(v);
  const sign = n > 0 ? "+" : n < 0 ? "-" : "";
  return `${sign}₹${Math.abs(n).toLocaleString("en-IN", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })} Cr`;
}

function signedCrPlain(v: number | null | undefined, digits = 0): string {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "—";
  const n = Number(v);
  const sign = n > 0 ? "+" : n < 0 ? "-" : "";
  return `${sign}${Math.abs(n).toLocaleString("en-IN", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`;
}

function lakhCr(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "—";
  return `₹${(Number(v) / 1e5).toLocaleString("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: 2 })} lakh Cr`;
}

function netTone(v: number | null | undefined): string {
  if (v === null || v === undefined || v === 0) return "text-ink";
  return v > 0 ? "text-pos" : "text-neg";
}

/** Percent with 2 decimals, but never rounds a real non-zero excess to "+0.00%". */
function fmtExcess(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "—";
  if (v !== 0 && Math.abs(v) < 0.005) return fmtPct(v, 3);
  return fmtPct(v, 2);
}

function StreakBadge({ len, dir }: { len: number | null; dir: number | null }) {
  const l = len ?? 0;
  const d = dir ?? 0;
  if (l <= 0 || d === 0) return <Badge tone="neutral">flat</Badge>;
  return (
    <Badge tone={d > 0 ? "pos" : "neg"}>
      {d > 0 ? "↑" : "↓"} {l}F {d > 0 ? "buy" : "sell"}
    </Badge>
  );
}

function compactCell(v: number | null): string {
  if (v === null) return "—";
  if (v === 0) return "0";
  const abs = Math.abs(v);
  const sign = v > 0 ? "+" : "-";
  if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(abs >= 10000 ? 0 : 1)}k`;
  return `${sign}${Math.round(abs).toLocaleString("en-IN")}`;
}

const navBtn =
  "focus-ring inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-1.5 text-[11.5px] font-medium text-muted transition-colors hover:text-ink";
const navBtnDisabled =
  "inline-flex items-center gap-1 rounded-full border border-dashed border-line px-2.5 py-1.5 text-[11.5px] font-medium text-subtle/50";

function LeaderRow({
  name,
  value,
  tone,
}: {
  name: string;
  value: number;
  tone: string;
}) {
  return (
    <li className="flex items-baseline justify-between gap-3 py-1.5">
      <span className="min-w-0 truncate text-[12px] text-ink" title={name}>
        {name}
      </span>
      <span className={cn("shrink-0 text-[11.5px] font-semibold tabular-nums", tone)}>
        {signedCr(value)}
      </span>
    </li>
  );
}

function BacktestTable({ rows }: { rows: FpiBacktestRow[] }) {
  const TH =
    "whitespace-nowrap px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle";
  const TD = "whitespace-nowrap px-3 py-2 text-[12px] tabular-nums text-ink";
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[640px] border-collapse">
        <thead>
          <tr className="border-b border-line bg-surface-2">
            <th className={TH}>Signal</th>
            <th className={TH}>Horizon</th>
            <th className={cn(TH, "text-right")}>Fortnights</th>
            <th className={cn(TH, "text-right")}>Signals (n)</th>
            <th className={cn(TH, "text-right")}>Avg sector return</th>
            <th className={cn(TH, "text-right")}>Avg equal-weight benchmark</th>
            <th className={cn(TH, "text-right")}>Avg excess</th>
            <th className={cn(TH, "text-right")}>Hit rate</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.signal}-${r.horizon}`} className="border-b border-line/60 last:border-0 hover:bg-surface-2">
              <td className="px-3 py-2">
                <Badge tone={r.signal === "BUY" ? "pos" : "neg"} dot>
                  {r.signal === "BUY" ? "Net buy ≥ threshold" : "Net sell ≤ −threshold"}
                </Badge>
              </td>
              <td className="px-3 py-2 text-[12px] text-ink">
                {r.horizon === "SAME" ? "Same fortnight" : "Next fortnight"}
                <div className="text-[10px] text-subtle">
                  {r.horizon === "SAME" ? "contemporaneous, not tradeable" : "after the flow fortnight"}
                </div>
              </td>
              <td className={cn(TD, "text-right")}>{fmtNum(r.fortnights, 0)}</td>
              <td className={cn(TD, "text-right")}>{fmtNum(r.observations, 0)}</td>
              <td className={cn(TD, "text-right", netTone(r.avg_sector_return_pct))}>
                {fmtPct(r.avg_sector_return_pct, 2)}
              </td>
              <td className={cn(TD, "text-right", netTone(r.avg_benchmark_return_pct))}>
                {fmtPct(r.avg_benchmark_return_pct, 2)}
              </td>
              <td className={cn(TD, "text-right font-semibold", netTone(r.avg_excess_return_pct))}>
                {fmtExcess(r.avg_excess_return_pct)}
              </td>
              <td className={cn(TD, "text-right font-medium")}>
                {r.hit_rate_pct === null ? "—" : `${fmtNum(r.hit_rate_pct, 1)}%`}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PeriodMatrixTable({
  sectors,
  others,
  total,
}: {
  sectors: FpiSectorRow[];
  others: FpiSectorPayload["selected"] extends infer S ? (S extends { others: infer O } ? O : never) : never;
  total: FpiSectorPayload["selected"] extends infer S ? (S extends { total: infer T } ? T : never) : never;
}) {
  const TH =
    "whitespace-nowrap px-3 py-2 text-right text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle";
  const TD = "whitespace-nowrap px-3 py-2 text-right text-[12px] tabular-nums text-ink";
  const rows = [...sectors.map((s) => ({ name: s.sector_name, tag: "Sector", ...s })), ...(others ? [{ name: "Others (NSDL catch-all)", tag: "Other", ...others }] : []), ...(total ? [{ name: "Grand Total", tag: "Total", ...total }] : [])];
  return (
    <div className="thin-scroll max-h-[420px] overflow-auto">
      <table className="w-full min-w-[760px] border-collapse">
        <thead className="sticky top-0 z-10 bg-surface">
          <tr className="border-b border-line">
            <th className="whitespace-nowrap px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle">
              Investor flow (₹ Cr)
            </th>
            <th className={TH} title="Net investment in equity during the selected fortnight">Net equity</th>
            <th className={TH} title="Net investment in debt during the selected fortnight">Net debt</th>
            <th className={TH} title="Net investment in hybrid instruments">Net hybrid</th>
            <th className={TH} title="Total net investment (equity + debt + hybrid + others as reported)">Net total</th>
            <th className={TH} title="Assets under custody at the end of the selected fortnight">AUC total</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr
              key={r.name}
              className={cn(
                "border-b border-line/60 last:border-0 hover:bg-surface-2",
                r.name === "Grand Total" && "bg-surface-2/70 font-medium",
              )}
            >
              <td className="px-3 py-2 text-[12px] text-ink">
                {r.name}
                <span className="ml-1.5 text-[10px] text-subtle">{r.tag}</span>
              </td>
              <td className={cn(TD, netTone(r.net_equity_cr))}>{signedCrPlain(r.net_equity_cr)}</td>
              <td className={cn(TD, netTone(r.net_debt_cr))}>{signedCrPlain(r.net_debt_cr)}</td>
              <td className={cn(TD, netTone(r.net_hybrid_cr))}>{signedCrPlain(r.net_hybrid_cr)}</td>
              <td className={cn(TD, netTone(r.net_total_cr))}>{signedCrPlain(r.net_total_cr)}</td>
              <td className={cn(TD, "text-ink")}>{r.auc_total_cr === null ? "—" : fmtNum(r.auc_total_cr, 0)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function FpiSectorsPanel({
  fpi,
  freshness,
}: {
  fpi: FpiSectorPayload;
  freshness?: FreshnessRow;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const selected = fpi.selected;
  const selEnd = fpi.selected_period_end;

  const selIdx = useMemo(
    () => fpi.periods.findIndex((p) => p.period_end === selEnd),
    [fpi.periods, selEnd],
  );
  const newer = selIdx > 0 ? fpi.periods[selIdx - 1] : null;
  const older = selIdx >= 0 && selIdx + 1 < fpi.periods.length ? fpi.periods[selIdx + 1] : null;

  const sectors = selected?.sectors ?? [];
  const leaders = useMemo(() => fpiSixMonthLeaders(sectors), [sectors]);
  const turnarounds = useMemo(() => fpiTurnarounds(sectors), [sectors]);
  const runs = useMemo(() => fpiLongestRuns(sectors), [sectors]);

  const sortedByFlow = useMemo(
    () =>
      [...sectors].sort((a, b) => {
        const av = a.net_equity_cr;
        const bv = b.net_equity_cr;
        if (av === null && bv === null) return a.display_order - b.display_order;
        if (av === null) return 1;
        if (bv === null) return -1;
        return bv - av;
      }),
    [sectors],
  );
  const maxAbsFlow = useMemo(
    () => Math.max(1, ...sectors.map((s) => Math.abs(s.net_equity_cr ?? 0))),
    [sectors],
  );

  const heatValues = useMemo(
    () => fpi.heatmap.rows.flatMap((r) => r.values),
    [fpi.heatmap.rows],
  );
  const scale = useMemo(() => heatScale(heatValues), [heatValues]);

  const onPick = (pe: string) => {
    startTransition(() => {
      router.push(pe ? `/flows?tab=fpi&period=${encodeURIComponent(pe)}` : "/flows?tab=fpi");
    });
  };

  if (!selected || fpi.periods.length === 0) {
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-brand">
              Custodian flows · fortnightly
            </div>
            <h2 className="mt-0.5 font-serif text-[26px] leading-tight tracking-tight text-ink">
              NSDL FPI by sector
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <FreshnessBadge status={freshness?.status} />
            <Badge tone="plum">Sourced · NSDL</Badge>
          </div>
        </div>
        <Panel className="p-6">
          <h3 className="text-sm font-semibold text-ink">No NSDL FPI sector rows stored yet</h3>
          <p className="mt-1 max-w-xl text-xs leading-relaxed text-muted">
            NSDL publishes fortnightly sector-wise FPI net investment and assets under custody
            (AUC) across 23 sectors. AlphaDesk can backfill it from NSDL&apos;s static HTML pages
            or take a manual upload when the scripted download is blocked.
          </p>
          <pre className="mt-3 w-fit max-w-full overflow-x-auto rounded-lg bg-surface-muted px-3 py-2 text-[11px] leading-relaxed text-ink">
{`cd engine
.venv/bin/alphadesk backfill-fpi-sectors
# fallback (tidy CSV / Excel or a saved NSDL HTML page):
.venv/bin/alphadesk import-fpi-sectors ../data/your_fpi_sector_file.csv`}
          </pre>
          <p className="mt-3 max-w-xl text-[11px] leading-relaxed text-subtle">
            Nothing is shown until rows exist in <code>fpi_sector_flows</code>. The current
            23-sector NSDL taxonomy begins with the fortnight ended 30 Apr 2022, so that is the
            default backfill start.
          </p>
        </Panel>
      </div>
    );
  }

  const total = selected.total;
  const others = selected.others;
  const aumLakh = total?.auc_total_cr ?? null;
  const equityAum = total?.auc_equity_cr ?? null;
  const debtAum = total?.auc_debt_cr ?? null;
  const selectedComplete = sectors.length >= 23;
  const selectedRange =
    selected.period_start && selected.period_end
      ? `${fmtDateIN(selected.period_start)} → ${fmtDateIN(selected.period_end)}`
      : fmtDateIN(selected.period_end);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-brand">
            Custodian flows · fortnightly
          </div>
          <h2 className="mt-0.5 font-serif text-[26px] leading-tight tracking-tight text-ink">
            NSDL FPI by sector
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <FreshnessBadge status={freshness?.status} />
          <Badge tone="plum">Sourced · NSDL</Badge>
        </div>
      </div>

      {/* Fortnight selector */}
      <Panel className="px-4 py-3.5 sm:px-5">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0 flex-1">
            <label htmlFor="fpi-period" className="text-[10px] font-semibold uppercase tracking-[0.14em] text-subtle">
              Fortnight · period ending (1st–15th &amp; 16th–end)
            </label>
            <div className="relative mt-1.5 max-w-md">
              <select
                id="fpi-period"
                value={selected.period_end}
                disabled={pending}
                onChange={(e) => onPick(e.target.value)}
                className="focus-ring w-full appearance-none rounded-lg border border-line bg-surface py-2 pl-3 pr-9 text-[12.5px] font-medium text-ink disabled:opacity-60"
              >
                {fpi.periods.map((p) => (
                  <option key={p.period_end} value={p.period_end}>
                    {fmtDateIN(p.period_start)} – {fmtDateIN(p.period_end)}
                    {p.period_end === fpi.periods[0].period_end ? " · latest" : ""}
                  </option>
                ))}
              </select>
              <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle" aria-hidden />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {older ? (
              <Link href={`/flows?tab=fpi&period=${encodeURIComponent(older.period_end)}`} className={navBtn} title={`Older: ${selectedRange}`}>
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Older
              </Link>
            ) : (
              <span className={navBtnDisabled} aria-disabled="true">
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Older
              </span>
            )}
            <Link href="/flows?tab=fpi" className={cn(navBtn, selIdx === 0 && "border-ink bg-ink text-bg hover:text-bg")} title="Jump to the latest stored fortnight">
              Latest
            </Link>
            {newer ? (
              <Link href={`/flows?tab=fpi&period=${encodeURIComponent(newer.period_end)}`} className={navBtn} title="Newer fortnight">
                Newer <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            ) : (
              <span className={navBtnDisabled} aria-disabled="true">
                Newer <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </span>
            )}
          </div>
        </div>
        <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line pt-2.5 text-[11px] text-muted">
          <span className="font-medium text-ink">{selectedRange}</span>
          <span className="text-subtle">·</span>
          <span>{fpi.periods.length} stored fortnights</span>
          <span className="text-subtle">·</span>
          <span>
            {sectors.length} of 23 NSDL sectors present {selectedComplete ? "" : "(partial period)"}
          </span>
          {pending && <span className="text-brand">Loading…</span>}
        </div>
      </Panel>

      {/* AUM + totals tiles */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatTile
          label="Total FPI AUC"
          value={aumLakh !== null ? lakhCr(aumLakh) : "—"}
          sub={
            equityAum !== null || debtAum !== null
              ? `Equity ${lakhCr(equityAum)} · Debt ${lakhCr(debtAum)}`
              : "Grand Total row missing"
          }
          tone="brand"
          hint="Assets under custody of FPI flows at the end of the selected fortnight (NSDL Grand Total, INR). 1 lakh crore = 100,000 ₹ crore."
        />
        <StatTile
          label="Net equity · fortnight"
          value={total?.net_equity_cr !== null && total?.net_equity_cr !== undefined ? signedCr(total.net_equity_cr) : "—"}
          sub="Grand Total net investment in equity"
          tone={total?.net_equity_cr ? (total.net_equity_cr > 0 ? "pos" : "neg") : "neutral"}
          hint="NSDL custodian-settled net equity investment for the selected fortnight. Not the same measure as NSE FII/FPI cash and never added to it."
        />
        <StatTile
          label="Net total · fortnight"
          value={total?.net_total_cr !== null && total?.net_total_cr !== undefined ? signedCr(total.net_total_cr) : "—"}
          sub="Equity, debt and hybrid net investment as reported by NSDL"
          tone={total?.net_total_cr ? (total.net_total_cr > 0 ? "pos" : "neg") : "neutral"}
        />
        <StatTile
          label="Latest stored fortnight"
          value={selIdx === 0 ? monthLabel(fpi.periods[0].period_end.slice(0, 7)) : fmtDateShortIN(fpi.periods[0].period_end)}
          sub={
            selIdx === 0
              ? `Period ended ${fmtDateIN(fpi.periods[0].period_end)}`
              : `Viewing ${fmtDateIN(selected.period_end)} of ${fpi.periods.length}`
          }
          tone={selIdx === 0 ? "neutral" : "warn"}
        />
      </div>

      {/* Diverging sector bars */}
      <Panel>
        <PanelHeader
          eyebrow="Selected fortnight · Sourced NSDL values · Calculated streak tags"
          title="Net equity flows by sector"
          subtitle="Net FPI investment in equity per NSDL sector (₹ crore), sorted from largest net buy to largest net sell. Bar length is scaled to the largest absolute flow this fortnight."
          right={
            <div className="flex flex-wrap items-center gap-2 text-[10.5px] text-subtle">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-pos" aria-hidden /> Net buy
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-sm bg-neg" aria-hidden /> Net sell
              </span>
              <span className="hidden sm:inline">· streak = consecutive fortnights with same sign (F = fortnights)</span>
            </div>
          }
        />
        {sortedByFlow.length === 0 ? (
          <div className="px-5 py-8 text-center text-[12px] text-subtle">
            This stored period has no sector rows. Re-run the FPI sync or import the fortnight.
          </div>
        ) : (
          <div className="overflow-x-auto px-4 py-4 sm:px-5">
            <div className="min-w-[600px] space-y-1">
              {sortedByFlow.map((s) => {
                const v = s.net_equity_cr;
                const abs = Math.abs(v ?? 0);
                const pct = Math.min(100, (abs / maxAbsFlow) * 50);
                const tip = [
                  s.sector_name,
                  `Net equity: ${signedCr(v)}`,
                  `Net debt: ${signedCr(s.net_debt_cr)} · Net hybrid: ${signedCr(s.net_hybrid_cr)}`,
                  `Net total: ${signedCr(s.net_total_cr)}`,
                  `AUC total: ${s.auc_total_cr !== null ? `₹${fmtNum(s.auc_total_cr, 0)} Cr` : "—"} · AUC equity: ${s.auc_equity_cr !== null ? `₹${fmtNum(s.auc_equity_cr, 0)} Cr` : "—"}`,
                  `Trailing 12-fortnight net equity: ${s.cum_6m_net_equity_cr !== null ? signedCr(s.cum_6m_net_equity_cr) : "needs 12 fortnights"}`,
                  s.mapped_index ? `Backtest proxy: ${s.mapped_index}` : "No Nifty sectoral index proxy (excluded from backtest)",
                ].join("\n");
                return (
                  <div
                    key={s.sector_name}
                    className="grid grid-cols-[minmax(0,176px)_1fr_88px_96px] items-center gap-2.5 rounded-md px-1 py-[3px] hover:bg-surface-2"
                    title={tip}
                  >
                    <div className="truncate text-[11.5px] text-ink">{s.sector_name}</div>
                    <div className="relative h-4 overflow-hidden rounded-[3px] bg-surface-muted/60">
                      <div className="absolute left-1/2 top-0 h-full w-px -translate-x-1/2 bg-line-strong/80" aria-hidden />
                      {v !== null && v !== 0 && (
                        <div
                          className="absolute top-[3px] h-[10px] rounded-[2px]"
                          style={{
                            left: v > 0 ? "50%" : `${50 - pct}%`,
                            width: `${pct}%`,
                            backgroundColor: v > 0 ? "var(--pos)" : "var(--neg)",
                            opacity: 0.86,
                          }}
                        />
                      )}
                    </div>
                    <div className={cn("text-right text-[11.5px] font-medium tabular-nums", netTone(v))}>
                      {v === null ? "—" : signedCr(v)}
                    </div>
                    <div className="flex justify-end">
                      <StreakBadge len={s.equity_streak_len} dir={s.equity_streak_dir} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
        {(others || total) && (
          <div className="grid gap-2 border-t border-line px-4 py-3 text-[11.5px] sm:grid-cols-3 sm:px-5">
            <div className="flex items-baseline justify-between gap-2 sm:block">
              <span className="text-subtle">Others (NSDL catch-all) net equity · AUC total</span>
              <span className="block tabular-nums text-ink">
                {others ? `${signedCr(others.net_equity_cr)} · ${others.auc_total_cr !== null ? `₹${fmtNum(others.auc_total_cr, 0)} Cr` : "—"}` : "—"}
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-2 sm:block">
              <span className="text-subtle">Grand Total net equity · net total</span>
              <span className="block tabular-nums font-medium text-ink">
                {total ? `${signedCr(total.net_equity_cr)} · ${signedCr(total.net_total_cr)}` : "—"}
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-2 sm:block">
              <span className="text-subtle">Grand Total AUC (total · equity)</span>
              <span className="block tabular-nums text-ink">
                {total ? `${total.auc_total_cr !== null ? `₹${fmtNum(total.auc_total_cr, 0)} Cr` : "—"} · ${total.auc_equity_cr !== null ? `₹${fmtNum(total.auc_equity_cr, 0)} Cr` : "—"}` : "—"}
              </span>
            </div>
          </div>
        )}
      </Panel>

      {/* 6M leaders / turned around / longest runs */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <Panel>
          <PanelHeader
            eyebrow="Calculated · trailing 12 fortnights"
            title="6-month most bought"
            subtitle={`Sectors with the highest cumulative net equity flow through ${fmtDateIN(selected.period_end)}.`}
          />
          <div className="px-4 py-2 sm:px-5">
            {leaders.completeCount === 0 ? (
              <p className="py-3 text-[12px] leading-relaxed text-muted">
                Needs a complete 12-fortnight window of stored fortnights ending at this period.
                Only {fpi.heatmap.periods.length} stored fortnight{fpi.heatmap.periods.length === 1 ? "" : "s"}{" "}
                available up to {fmtDateIN(selected.period_end)} — nothing is extrapolated.
              </p>
            ) : (
              <ul className="divide-y divide-line/60">
                {leaders.bought.map((x) => (
                  <LeaderRow key={x.sector_name} name={x.sector_name} value={x.cum_net_cr} tone={x.cum_net_cr >= 0 ? "text-pos" : "text-neg"} />
                ))}
              </ul>
            )}
          </div>
        </Panel>

        <Panel>
          <PanelHeader
            eyebrow="Calculated · trailing 12 fortnights"
            title="6-month most sold"
            subtitle="Sectors with the most negative cumulative net equity flow over the same 12 fortnights."
          />
          <div className="px-4 py-2 sm:px-5">
            {leaders.completeCount === 0 ? (
              <p className="py-3 text-[12px] leading-relaxed text-muted">
                Needs 12 stored fortnights up to this period — not enough history yet.
              </p>
            ) : leaders.sold.length === 0 ? (
              <p className="py-3 text-[12px] leading-relaxed text-muted">
                No sector had a negative 12-fortnight cumulative net equity flow at this period.
              </p>
            ) : (
              <ul className="divide-y divide-line/60">
                {leaders.sold.map((x) => (
                  <LeaderRow key={x.sector_name} name={x.sector_name} value={x.cum_net_cr} tone="text-neg" />
                ))}
              </ul>
            )}
          </div>
        </Panel>

        <Panel>
          <PanelHeader
            eyebrow="Calculated · sign flip vs prior fortnight"
            title="Turned around"
            subtitle="Sectors that switched between net buying and net selling versus the immediately preceding stored fortnight."
          />
          <div className="px-4 py-2 sm:px-5">
            {turnarounds.length === 0 ? (
              <p className="py-3 text-[12px] leading-relaxed text-muted">
                {selIdx + 1 >= fpi.periods.length && fpi.periods.length === 1
                  ? "Needs a prior stored fortnight to compare against — only one period is stored so far."
                  : "No sector flipped sign versus the prior stored fortnight."}
              </p>
            ) : (
              <ul className="divide-y divide-line/60">
                {turnarounds.slice(0, 6).map((t) => (
                  <li key={t.sector_name} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-1.5">
                    <span className="min-w-0 max-w-[58%] truncate text-[12px] text-ink" title={t.sector_name}>
                      {t.sector_name}
                    </span>
                    <span className="whitespace-nowrap text-[11.5px] tabular-nums text-muted">
                      {signedCrPlain(t.prev)} <span aria-hidden>→</span>{" "}
                      <span className={cn("font-semibold", netTone(t.latest))}>{signedCr(t.latest)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Panel>

        <Panel>
          <PanelHeader
            eyebrow="Calculated · current streak at selected period"
            title="Longest current runs"
            subtitle="Consecutive fortnights of the same net-equity sign ending at this period."
          />
          <div className="px-4 py-2 sm:px-5">
            {runs.length === 0 ? (
              <p className="py-3 text-[12px] leading-relaxed text-muted">
                No active buy or sell streaks at this period.
              </p>
            ) : (
              <ul className="divide-y divide-line/60">
                {runs.map((r) => (
                  <li key={r.sector_name} className="flex items-center justify-between gap-3 py-1.5">
                    <span className="min-w-0 truncate text-[12px] text-ink" title={r.sector_name}>
                      {r.sector_name}
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span className={cn("text-[11.5px] font-medium tabular-nums", netTone(r.latest_net))}>
                        {signedCr(r.latest_net)}
                      </span>
                      <StreakBadge len={r.length} dir={r.direction} />
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Panel>
      </div>

      {/* 23 x 12 heatmap */}
      <Panel>
        <PanelHeader
          eyebrow="Calculated · 23 sectors × up to 12 fortnights"
          title="Sector flow heatmap"
          subtitle={`Net equity flow per NSDL sector per fortnight (₹ crore), ending with the selected period ${fmtDateIN(selected.period_end)}. Green = net buy, rose = net sell; colour is scaled to the 95th percentile of |flow| (${fmtNum(scale, 0)} Cr). Hover a cell for the full value.`}
          right={
            <div className="flex items-center gap-2 text-[10px] text-subtle">
              <span>sell</span>
              <span
                className="h-2.5 w-28 rounded-full"
                style={{
                  background:
                    "linear-gradient(90deg, rgba(190,18,60,0.9) 0%, rgba(190,18,60,0.15) 50%, rgba(21,128,61,0.15) 50%, rgba(21,128,61,0.9) 100%)",
                }}
                aria-hidden
              />
              <span>buy</span>
            </div>
          }
        />
        {fpi.heatmap.rows.length === 0 ? (
          <div className="px-5 py-8 text-center text-[12px] text-subtle">No heatmap history stored yet.</div>
        ) : (
          <div className="thin-scroll overflow-x-auto px-4 py-4 sm:px-5">
            <div
              className="min-w-[840px]"
              role="img"
              aria-label={`Sector net equity flow heatmap for ${fpi.heatmap.rows.length} sectors across ${fpi.heatmap.periods.length} fortnights ending ${selected.period_end}`}
            >
              <div
                className="grid items-end gap-[3px]"
                style={{ gridTemplateColumns: `168px repeat(${fpi.heatmap.periods.length}, minmax(0, 1fr))` }}
              >
                <div className="pb-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle">Sector</div>
                {fpi.heatmap.periods.map((p, i) => (
                  <div
                    key={p.period_end}
                    className={cn(
                      "pb-1 text-center text-[9.5px] leading-tight",
                      i === fpi.heatmap.periods.length - 1 ? "font-semibold text-ink" : "text-subtle",
                    )}
                    title={`${fmtDateIN(p.period_start)} → ${fmtDateIN(p.period_end)}${i === fpi.heatmap.periods.length - 1 ? " (selected)" : ""}`}
                  >
                    <div>{fmtDateShortIN(p.period_end)}</div>
                    <div className="text-[8.5px] text-subtle">{p.period_end.slice(2, 4)}</div>
                  </div>
                ))}
              </div>
              <div className="mt-[3px] space-y-[3px]">
                {fpi.heatmap.rows.map((row) => (
                  <div
                    key={row.sector_name}
                    className="grid items-stretch gap-[3px]"
                    style={{ gridTemplateColumns: `168px repeat(${fpi.heatmap.periods.length}, minmax(0, 1fr))` }}
                  >
                    <div
                      className="flex items-center rounded-[3px] bg-surface pr-2 text-[11px] text-ink"
                      title={row.sector_name}
                    >
                      <span className="truncate">{row.sector_name}</span>
                    </div>
                    {row.values.map((v, i) => {
                      const c = flowHeatColor(v, scale);
                      const isSel = i === row.values.length - 1;
                      return (
                        <div
                          key={`${row.sector_name}-${fpi.heatmap.periods[i]?.period_end ?? i}`}
                          className={cn(
                            "flex h-[25px] items-center justify-center rounded-[3px] text-[10px] font-medium tabular-nums",
                            isSel && "ring-2 ring-ink/70 ring-offset-1 ring-offset-surface",
                            v === null && "border border-dashed border-line/70",
                          )}
                          style={c.backgroundColor === "transparent" ? undefined : { backgroundColor: c.backgroundColor, color: c.color }}
                          title={`${row.sector_name} · ${fmtDateIN(fpi.heatmap.periods[i]?.period_end)}\nNet equity: ${v === null ? "not stored" : signedCr(v)}${isSel ? " (selected period)" : ""}`}
                        >
                          {compactCell(v)}
                        </div>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
        <div className="border-t border-line px-4 py-2.5 text-[11px] leading-relaxed text-subtle sm:px-5">
          The heatmap covers the 23 NSDL sectors and excludes the “Others” catch-all and “Grand
          Total” rows. Cell labels are rounded for reading (values ≥ ₹1,000 Cr shown in thousands);
          hover for exact ₹ crore figures.
        </div>
      </Panel>

      {/* Empirical backtest */}
      <Panel>
        <PanelHeader
          eyebrow="Calculated · flow_v1.0 empirical backtest"
          title="Does sector flow line up with sector returns?"
          subtitle={
            fpi.backtest.length > 0
              ? `All stored fortnights through ${fmtDateIN(fpi.backtest[0].as_of_period_end)} · signal when |net equity flow| ≥ ₹${fmtNum(fpi.backtest[0].threshold_cr, 0)} Cr · ${fpi.backtest[0].mapped_sectors} mapped sectors with a Nifty sectoral index proxy.`
              : "Runs automatically once fortnights and mapped sector-index closes are stored."
          }
        />
        {fpi.backtest.length === 0 ? (
          <div className="px-5 py-8 text-center text-[12px] leading-relaxed text-muted">
            No backtest has been computed yet. Import NSDL fortnights (or run{" "}
            <code className="rounded bg-surface-muted px-1">alphadesk recompute-flows</code>) so the
            empirical table can be built against mapped Nifty sectoral indices.
          </div>
        ) : (
          <>
            <BacktestTable rows={fpi.backtest} />
            <div className="space-y-2.5 border-t border-line px-4 py-3.5 text-[11.5px] leading-relaxed text-muted sm:px-5">
              <p>
                <span className="font-medium text-ink">How to read it.</span> For every stored
                sector-fortnight with net equity flow at or above +₹
                {fmtNum(fpi.backtest_threshold_cr, 0)} Cr (BUY) or at or below −₹
                {fmtNum(fpi.backtest_threshold_cr, 0)} Cr (SELL), the table compares that
                sector&apos;s mapped Nifty sectoral index return with the equal-weight average
                return of all mapped sector indices. <span className="font-medium text-ink">Same
                fortnight</span> is contemporaneous (not tradeable — NSDL publishes after the
                fortnight ends); <span className="font-medium text-ink">next fortnight</span> is
                the following stored fortnight. A BUY hit is a sector beating the equal-weight
                benchmark; a SELL hit is a sector underperforming it.
              </p>
              <p>
                <span className="font-medium text-ink">Mapped sectors ({fpi.mapped_sectors.length} of 23):</span>{" "}
                {fpi.mapped_sectors.join(" · ")}.
              </p>
              <p>
                <span className="font-medium text-ink">Not mapped ({fpi.unmapped_sectors.length}):</span>{" "}
                {fpi.unmapped_sectors.join(" · ")} — these have no matching long-history official
                Nifty sectoral index in AlphaDesk&apos;s index table, so they are excluded rather
                than proxied with something unrelated.
              </p>
              <p className="rounded-lg border border-warn/25 bg-warn-soft px-3 py-2 text-ink">
                <span className="font-semibold">Historical correlation, not causation.</span> Sector
                flows are noisy, NSDL data is revised and published with a lag, and no costs, taxes
                or slippage are modelled. This table is a sanity check on the data, not a strategy
                and not investment advice.
              </p>
            </div>
          </>
        )}
      </Panel>

      {/* Sourced detail table */}
      <Panel>
        <PanelHeader
          eyebrow="Selected fortnight · Sourced NSDL table"
          title="Sector flow & AUC detail"
          subtitle={`${selectedRange} · ₹ crore, as published by NSDL. Net total and AUC are sourced; streaks shown above are calculated.`}
        />
        <PeriodMatrixTable sectors={sectors} others={others} total={total} />
      </Panel>

    </div>
  );
}
