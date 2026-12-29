"use client";

import { useState } from "react";
import Link from "next/link";
import { cn, fmtCr, fmtNum, fmtPct } from "@/lib/format";
import type { GrowthLeadersPayload } from "@/lib/studies";
import { Panel, PanelHeader } from "@/components/ui/Panel";

const TH =
  "whitespace-nowrap px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle";
const TD = "whitespace-nowrap px-3 py-2 text-[12px] tabular-nums text-ink";
const INITIAL_ROWS = 40;

function toneText(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "text-subtle";
  return Number(v) > 0 ? "text-pos" : Number(v) < 0 ? "text-neg" : "text-muted";
}

export function GrowthLeadersView({ data }: { data: GrowthLeadersPayload }) {
  const [visible, setVisible] = useState(INITIAL_ROWS);
  const growers = data.growers.slice(0, visible);
  return (
    <div className="space-y-5">
      <Panel>
        <PanelHeader
          eyebrow="Sector growth ranking"
          title={`Fastest-growing sectors · ${data.fy_label ?? ""}`}
          subtitle="Median sales/profit YoY of reported members in the latest quarter (fund_v1.0 blended rank). Coverage = reported ÷ mapped members."
        />
        <div className="thin-scroll overflow-x-auto">
          <table className="w-full min-w-[820px] border-collapse">
            <thead>
              <tr className="border-b border-line bg-surface-2">
                <th className={cn(TH, "text-right")}>Rank</th>
                <th className={TH}>Sector</th>
                <th className={cn(TH, "text-right")}>Median sales YoY</th>
                <th className={cn(TH, "text-right")}>Median profit YoY</th>
                <th className={cn(TH, "text-right")}>Median OPM</th>
                <th className={cn(TH, "text-right")}>Profit up / down</th>
                <th className={cn(TH, "text-right")}>Coverage</th>
              </tr>
            </thead>
            <tbody>
              {data.sectors.map((s) => (
                <tr key={s.sector_id} className="border-b border-line/60 last:border-0 hover:bg-surface-2">
                  <td className={cn(TD, "text-right font-semibold")}>{s.blended_rank ?? "—"}</td>
                  <td className={cn(TD, "font-medium")}>
                    <Link
                      href={`/sectors?name=${encodeURIComponent(s.name)}`}
                      className="focus-ring rounded underline-offset-2 hover:text-brand hover:underline"
                    >
                      {s.name}
                    </Link>
                  </td>
                  <td className={cn(TD, "text-right", toneText(s.median_sales_yoy_pct))}>{fmtPct(s.median_sales_yoy_pct, 1)}</td>
                  <td className={cn(TD, "text-right", toneText(s.median_profit_yoy_pct))}>{fmtPct(s.median_profit_yoy_pct, 1)}</td>
                  <td className={cn(TD, "text-right")}>{s.median_opm_pct !== null ? `${fmtNum(s.median_opm_pct, 1)}%` : "—"}</td>
                  <td className={cn(TD, "text-right")}>
                    <span className="text-pos">{s.profit_up_count}</span>
                    <span className="text-subtle"> / </span>
                    <span className="text-neg">{s.profit_down_count}</span>
                  </td>
                  <td className={cn(TD, "text-right text-muted")}>
                    {s.reported_count}/{s.total_members}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Panel>

      <Panel>
        <PanelHeader
          eyebrow="Top growers"
          title="Fastest-growing companies this quarter"
          subtitle="Growth score = mean of sales and profit YoY, each capped at +200%. Universe: quarterly revenue ≥ ₹50 cr, profitable, both YoY figures reported. RS and 12M return are latest-session EOD."
        />
        <div className="thin-scroll overflow-x-auto">
          <table className="w-full min-w-[980px] border-collapse">
            <thead>
              <tr className="border-b border-line bg-surface-2">
                <th className={cn(TH, "text-right")}>#</th>
                <th className={TH}>Stock</th>
                <th className={TH}>Sector</th>
                <th className={cn(TH, "text-right")}>Growth score</th>
                <th className={cn(TH, "text-right")}>Sales YoY</th>
                <th className={cn(TH, "text-right")}>Profit YoY</th>
                <th className={cn(TH, "text-right")}>OPM</th>
                <th className={cn(TH, "text-right")}>Revenue</th>
                <th className={cn(TH, "text-right")}>PAT</th>
                <th className={cn(TH, "text-right")}>RS</th>
                <th className={cn(TH, "text-right")}>12M</th>
              </tr>
            </thead>
            <tbody>
              {growers.map((g, i) => (
                <tr key={g.symbol} className="border-b border-line/60 last:border-0 hover:bg-surface-2">
                  <td className={cn(TD, "text-right text-muted")}>{i + 1}</td>
                  <td className="px-3 py-2">
                    <Link
                      href={`/stocks?symbol=${encodeURIComponent(g.symbol)}`}
                      className="focus-ring rounded text-[12.5px] font-semibold text-ink underline-offset-2 hover:text-brand hover:underline"
                    >
                      {g.symbol}
                    </Link>
                    <div className="max-w-[220px] truncate text-[10.5px] text-muted">{g.company_name}</div>
                  </td>
                  <td className={cn(TD, "text-muted")}>{g.sector_name ?? "—"}</td>
                  <td className={cn(TD, "text-right font-semibold text-pos")}>{fmtNum(g.growth_score, 1)}</td>
                  <td className={cn(TD, "text-right", toneText(g.sales_yoy_pct))}>{fmtPct(g.sales_yoy_pct, 1)}</td>
                  <td className={cn(TD, "text-right", toneText(g.profit_yoy_pct))}>{fmtPct(g.profit_yoy_pct, 1)}</td>
                  <td className={cn(TD, "text-right")}>{g.opm_pct !== null ? `${fmtNum(g.opm_pct, 1)}%` : "—"}</td>
                  <td className={cn(TD, "text-right")}>{fmtCr(g.revenue_cr)}</td>
                  <td className={cn(TD, "text-right")}>{fmtCr(g.net_profit_cr)}</td>
                  <td className={cn(TD, "text-right")}>{g.rs_rank !== null ? fmtNum(g.rs_rank, 1) : "—"}</td>
                  <td className={cn(TD, "text-right", toneText(g.ret_12m))}>{fmtPct(g.ret_12m, 1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-line px-5 py-3 text-[11px] text-muted">
          <span>
            Rendering {growers.length} of {data.growers.length} growers
          </span>
          {visible < data.growers.length && (
            <>
              <button
                type="button"
                onClick={() => setVisible((v) => v + INITIAL_ROWS)}
                className="focus-ring rounded-md border border-line px-2.5 py-1 font-medium text-ink hover:bg-surface-2"
              >
                Show {Math.min(INITIAL_ROWS, data.growers.length - visible)} more
              </button>
              <button
                type="button"
                onClick={() => setVisible(data.growers.length)}
                className="focus-ring rounded-md border border-line px-2.5 py-1 font-medium text-ink hover:bg-surface-2"
              >
                Show all {data.growers.length}
              </button>
            </>
          )}
        </div>
      </Panel>
    </div>
  );
}
