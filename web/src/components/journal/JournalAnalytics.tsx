"use client";

import { useMemo, useState } from "react";
import { Calculator, ChartLine } from "lucide-react";
import { cn, fmtDateIN, fmtNum } from "@/lib/format";
import {
  computeJournalAnalytics,
  fmtSignedInr,
  positionSize,
  type JournalRow,
} from "@/lib/journal";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { StatTile } from "@/components/ui/StatTile";
import { EmptyState } from "@/components/ui/StateViews";
import { INPUT_CLASS, LABEL_CLASS } from "@/components/ui/form";

const TH =
  "whitespace-nowrap px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle";
const TD = "whitespace-nowrap px-3 py-2 text-[12px] tabular-nums text-ink";

function toneText(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "text-subtle";
  return Number(v) > 0 ? "text-pos" : Number(v) < 0 ? "text-neg" : "text-muted";
}

/** Dependency-free cumulative P&L (equity) curve with drawdown shading below. */
function EquityChart({ points }: { points: Array<{ date: string; cumPnl: number; drawdown: number }> }) {
  const W = 720;
  const H = 190;
  const PAD = 8;
  if (points.length === 0) return null;
  const vals = points.map((p) => p.cumPnl);
  const min = Math.min(0, ...vals);
  const max = Math.max(0, ...vals);
  const span = max - min || 1;
  const x = (i: number) => PAD + (points.length === 1 ? (W - 2 * PAD) / 2 : (i / (points.length - 1)) * (W - 2 * PAD));
  const y = (v: number) => PAD + (1 - (v - min) / span) * (H - 2 * PAD);
  const line = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(p.cumPnl).toFixed(1)}`).join(" ");
  const area = `${line} L${x(points.length - 1).toFixed(1)},${y(0).toFixed(1)} L${x(0).toFixed(1)},${y(0).toFixed(1)} Z`;
  const last = points[points.length - 1];
  return (
    <figure>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="Cumulative realized P&L by exit date">
        <path d={area} fill="currentColor" opacity={0.1} className={last.cumPnl >= 0 ? "text-pos" : "text-neg"} />
        <line x1={PAD} x2={W - PAD} y1={y(0)} y2={y(0)} stroke="currentColor" strokeDasharray="3 3" opacity={0.35} className="text-subtle" />
        <path d={line} fill="none" strokeWidth={2} stroke="currentColor" className={last.cumPnl >= 0 ? "text-pos" : "text-neg"} />
        {points.map((p, i) =>
          p.drawdown > 0 ? (
            <circle key={p.date} cx={x(i)} cy={y(p.cumPnl)} r={2.2} fill="currentColor" className="text-warn">
              <title>{`${fmtDateIN(p.date)} · cum ${fmtSignedInr(p.cumPnl, 0)} · drawdown ${fmtSignedInr(-p.drawdown, 0)}`}</title>
            </circle>
          ) : null,
        )}
      </svg>
      <figcaption className="mt-1 flex flex-wrap justify-between gap-2 text-[10.5px] text-subtle">
        <span>{fmtDateIN(points[0].date)}</span>
        <span>Amber dots = below prior peak (drawdown)</span>
        <span>
          {fmtDateIN(last.date)} · <span className={toneText(last.cumPnl)}>{fmtSignedInr(last.cumPnl, 0)}</span>
        </span>
      </figcaption>
    </figure>
  );
}

/** GitHub-style daily realized P&L heatmap over the last 26 weeks. */
function PnlHeatmap({ daily }: { daily: Array<{ date: string; pnl: number; trades: number }> }) {
  const byDate = new Map(daily.map((d) => [d.date, d]));
  const maxAbs = Math.max(1, ...daily.map((d) => Math.abs(d.pnl)));
  const today = new Date();
  // Start on the Monday 25 weeks before this week's Monday.
  const monday = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate()));
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7) - 25 * 7);
  const weeks: Array<Array<{ date: string; pnl: number | null; trades: number }>> = [];
  for (let w = 0; w < 26; w += 1) {
    const week = [];
    for (let dow = 0; dow < 7; dow += 1) {
      const d = new Date(monday);
      d.setUTCDate(monday.getUTCDate() + w * 7 + dow);
      const iso = d.toISOString().slice(0, 10);
      const hit = byDate.get(iso);
      week.push({ date: iso, pnl: hit ? hit.pnl : null, trades: hit?.trades ?? 0 });
    }
    weeks.push(week);
  }
  return (
    <div className="thin-scroll overflow-x-auto pb-1">
      <div className="flex min-w-[560px] gap-[3px]" role="img" aria-label="Daily realized P&L heatmap, last 26 weeks">
        {weeks.map((week) => (
          <div key={week[0].date} className="flex flex-1 flex-col gap-[3px]">
            {week.map((cell) => {
              const intensity = cell.pnl === null ? 0 : 0.18 + 0.82 * Math.min(1, Math.abs(cell.pnl) / maxAbs);
              return (
                <div
                  key={cell.date}
                  title={
                    cell.pnl === null
                      ? `${fmtDateIN(cell.date)} · no closed trades`
                      : `${fmtDateIN(cell.date)} · ${fmtSignedInr(cell.pnl, 0)} · ${cell.trades} trade${cell.trades === 1 ? "" : "s"}`
                  }
                  className={cn(
                    "aspect-square w-full rounded-[3px]",
                    cell.pnl === null && "bg-surface-muted",
                    cell.pnl !== null && cell.pnl > 0 && "bg-pos",
                    cell.pnl !== null && cell.pnl < 0 && "bg-neg",
                    cell.pnl === 0 && "bg-subtle",
                  )}
                  style={cell.pnl === null ? undefined : { opacity: intensity }}
                />
              );
            })}
          </div>
        ))}
      </div>
      <div className="mt-1.5 flex justify-between text-[10.5px] text-subtle">
        <span>{fmtDateIN(weeks[0][0].date)}</span>
        <span>Green = net winning exit day · Red = losing · blank = no exits</span>
        <span>Today</span>
      </div>
    </div>
  );
}

function PositionSizeCalculator() {
  const [capital, setCapital] = useState("500000");
  const [riskPct, setRiskPct] = useState("1");
  const [entry, setEntry] = useState("");
  const [stop, setStop] = useState("");
  const result = useMemo(
    () =>
      positionSize({
        capital: Number(capital),
        riskPct: Number(riskPct),
        entry: Number(entry),
        stop: Number(stop),
      }),
    [capital, riskPct, entry, stop],
  );
  const entryNum = Number(entry);
  const stopNum = Number(stop);
  const direction = entryNum > 0 && stopNum > 0 ? (stopNum < entryNum ? "Long" : stopNum > entryNum ? "Short" : null) : null;
  return (
    <Panel>
      <PanelHeader
        eyebrow="Risk first"
        title="Position-size calculator"
        subtitle="Quantity = (capital × risk %) ÷ |entry − stop|, rounded down. R multiples show the rupee outcome at each reward level."
      />
      <div className="grid gap-4 px-5 py-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block">
          <span className={LABEL_CLASS}>Capital (₹)</span>
          <input className={INPUT_CLASS} inputMode="decimal" value={capital} onChange={(e) => setCapital(e.target.value)} />
        </label>
        <label className="block">
          <span className={LABEL_CLASS}>Risk per trade (%)</span>
          <input className={INPUT_CLASS} inputMode="decimal" value={riskPct} onChange={(e) => setRiskPct(e.target.value)} />
        </label>
        <label className="block">
          <span className={LABEL_CLASS}>Entry price (₹)</span>
          <input className={INPUT_CLASS} inputMode="decimal" placeholder="e.g. 2450" value={entry} onChange={(e) => setEntry(e.target.value)} />
        </label>
        <label className="block">
          <span className={LABEL_CLASS}>Stop price (₹)</span>
          <input className={INPUT_CLASS} inputMode="decimal" placeholder="e.g. 2380" value={stop} onChange={(e) => setStop(e.target.value)} />
        </label>
      </div>
      <div className="border-t border-line px-5 py-4">
        {!result || !direction ? (
          <p className="text-xs text-muted">Enter entry and stop prices (different from each other) to size the position.</p>
        ) : result.qty === 0 ? (
          <p className="text-xs text-warn">
            Risk budget is smaller than one share&apos;s risk (₹{fmtNum(result.riskPerShare, 2)}/share) — quantity rounds to 0.
          </p>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <StatTile label={`Quantity (${direction})`} value={fmtNum(result.qty, 0)} sub={`${fmtNum(result.pctOfCapital, 1)}% of capital`} tone="brand" />
              <StatTile label="Risk if stopped" value={fmtSignedInr(-result.riskRupees, 0)} sub={`₹${fmtNum(result.riskPerShare, 2)} per share`} tone="neg" />
              <StatTile label="Position value" value={`₹${fmtNum(result.positionValue, 0)}`} sub="Entry × quantity" />
              <StatTile
                label="1R target price"
                value={`₹${fmtNum(entryNum + (direction === "Long" ? result.riskPerShare : -result.riskPerShare), 2)}`}
                sub="Break-even on risk, before charges"
              />
            </div>
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              {[1, 1.5, 2, 3].map((r) => (
                <span key={r} className="rounded-full bg-surface-muted px-2 py-1 tabular-nums text-muted">
                  {r}R = <span className="font-semibold text-pos">{fmtSignedInr(result.riskRupees * r, 0)}</span>
                  {" · target ₹"}
                  {fmtNum(entryNum + (direction === "Long" ? 1 : -1) * result.riskPerShare * r, 2)}
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </Panel>
  );
}

export function JournalAnalytics({ entries }: { entries: JournalRow[] }) {
  const [net, setNet] = useState(true);
  const a = useMemo(() => computeJournalAnalytics(entries, net), [entries, net]);

  return (
    <div className="space-y-5">
      <Panel>
        <PanelHeader
          eyebrow="Journal analytics"
          title="Performance of closed trades"
          subtitle={
            net
              ? "Net of estimated delivery charges (brokerage capped ₹20/side, STT 0.1% both sides, exchange + SEBI + stamp + DP, GST 18%). Entries carry no broker charges, so this is a documented estimate — not a contract note."
              : "Gross P&L before any charges, straight from entry/exit/quantity."
          }
          right={
            <div className="flex rounded-lg border border-line p-0.5" role="group" aria-label="P&L basis">
              {(["Net", "Gross"] as const).map((label) => {
                const active = net === (label === "Net");
                return (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setNet(label === "Net")}
                    className={cn(
                      "focus-ring rounded-md px-3 py-1 text-[11.5px] font-medium transition-colors",
                      active ? "bg-brand-soft text-ink" : "text-muted hover:text-ink",
                    )}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          }
        />
        {a.closedTrades === 0 ? (
          <EmptyState
            icon={ChartLine}
            title="No closed trades yet"
            message="Close a journal entry (exit date + exit price) and analytics appear here: expectancy, profit factor, equity curve, drawdown, calendar heatmap and setup breakdown. Open trades are marked in the summary above, never mixed into realized stats."
          />
        ) : (
          <div className="space-y-5 px-5 py-4">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:grid-cols-6">
              <StatTile
                label={net ? "Net realized P&L" : "Gross realized P&L"}
                value={<span className={toneText(a.pnl)}>{fmtSignedInr(a.pnl, 0)}</span>}
                sub={`${a.closedTrades} closed · charges est. ${fmtSignedInr(-a.totalCharges, 0)}`}
              />
              <StatTile
                label="Win rate"
                value={a.winRate !== null ? `${(a.winRate * 100).toFixed(1)}%` : "—"}
                sub={`${a.wins}W · ${a.losses}L${a.flats ? ` · ${a.flats} flat` : ""}`}
                tone={a.winRate === null ? "neutral" : a.winRate >= 0.5 ? "pos" : "warn"}
              />
              <StatTile
                label="Expectancy / trade"
                value={a.expectancy !== null ? <span className={toneText(a.expectancy)}>{fmtSignedInr(a.expectancy, 0)}</span> : "—"}
                sub={a.avgR !== null ? `Average ${fmtNum(a.avgR, 2)}R where a stop was set` : "Set stops to track R"}
              />
              <StatTile
                label="Profit factor"
                value={a.profitFactor !== null ? fmtNum(a.profitFactor, 2) : "—"}
                sub="Gross wins ÷ gross losses"
                tone={a.profitFactor === null ? "neutral" : a.profitFactor >= 1 ? "pos" : "neg"}
              />
              <StatTile
                label="Avg win / avg loss"
                value={
                  <span className="text-[15px]">
                    <span className="text-pos">{a.avgWin !== null ? fmtSignedInr(a.avgWin, 0) : "—"}</span>
                    <span className="text-subtle"> / </span>
                    <span className="text-neg">{a.avgLoss !== null ? fmtSignedInr(a.avgLoss, 0) : "—"}</span>
                  </span>
                }
                sub={
                  a.avgWin !== null && a.avgLoss !== null && a.avgLoss !== 0
                    ? `Payoff ratio ${fmtNum(Math.abs(a.avgWin / a.avgLoss), 2)}`
                    : "Needs both wins and losses"
                }
              />
              <StatTile
                label="Max drawdown"
                value={a.maxDrawdown > 0 ? <span className="text-neg">{fmtSignedInr(-a.maxDrawdown, 0)}</span> : "₹0"}
                sub={
                  a.maxDrawdownPctOfPeak !== null
                    ? `${fmtNum(a.maxDrawdownPctOfPeak, 1)}% of peak cumulative P&L`
                    : "Peak-to-trough of cumulative P&L"
                }
              />
            </div>

            <div className="grid gap-5 xl:grid-cols-2">
              <div>
                <h3 className="mb-2 text-[12px] font-semibold text-ink">Equity curve (cumulative realized P&L)</h3>
                <EquityChart points={a.equityCurve} />
              </div>
              <div>
                <h3 className="mb-2 text-[12px] font-semibold text-ink">Calendar heatmap (daily realized P&L)</h3>
                <PnlHeatmap daily={a.dailyPnl} />
                {a.best && a.worst && (
                  <p className="mt-2 text-[11px] leading-relaxed text-muted">
                    Best: <span className="font-semibold text-ink">{a.best.entry.symbol}</span>{" "}
                    <span className="text-pos">{fmtSignedInr(net ? a.best.netPnl : a.best.grossPnl, 0)}</span> (
                    {fmtDateIN(a.best.exitDate)}) · Worst:{" "}
                    <span className="font-semibold text-ink">{a.worst.entry.symbol}</span>{" "}
                    <span className="text-neg">{fmtSignedInr(net ? a.worst.netPnl : a.worst.grossPnl, 0)}</span> (
                    {fmtDateIN(a.worst.exitDate)})
                  </p>
                )}
              </div>
            </div>

            <div>
              <h3 className="mb-2 text-[12px] font-semibold text-ink">Setup breakdown</h3>
              <div className="thin-scroll overflow-x-auto rounded-xl border border-line">
                <table className="w-full min-w-[640px] border-collapse">
                  <thead>
                    <tr className="border-b border-line bg-surface-2">
                      <th className={TH}>Setup</th>
                      <th className={cn(TH, "text-right")}>Trades</th>
                      <th className={cn(TH, "text-right")}>Win rate</th>
                      <th className={cn(TH, "text-right")}>P&L ({net ? "net" : "gross"})</th>
                      <th className={cn(TH, "text-right")}>Expectancy</th>
                      <th className={cn(TH, "text-right")}>Avg R</th>
                    </tr>
                  </thead>
                  <tbody>
                    {a.setups.map((s) => (
                      <tr key={s.setup} className="border-b border-line/60 last:border-0 hover:bg-surface-2">
                        <td className={cn(TD, "font-medium")}>{s.setup}</td>
                        <td className={cn(TD, "text-right")}>{s.trades}</td>
                        <td className={cn(TD, "text-right")}>{s.winRate !== null ? `${(s.winRate * 100).toFixed(0)}%` : "—"}</td>
                        <td className={cn(TD, "text-right font-medium", toneText(s.pnl))}>{fmtSignedInr(s.pnl, 0)}</td>
                        <td className={cn(TD, "text-right", toneText(s.expectancy))}>{fmtSignedInr(s.expectancy, 0)}</td>
                        <td className={cn(TD, "text-right")}>{s.avgR !== null ? `${fmtNum(s.avgR, 2)}R` : "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </Panel>
      <PositionSizeCalculator />
      <p className="flex items-center gap-1.5 text-[11px] text-subtle">
        <Calculator className="h-3.5 w-3.5" aria-hidden />
        Analytics are calculated in your browser from your journal entries — nothing is cached or sent anywhere.
      </p>
    </div>
  );
}
