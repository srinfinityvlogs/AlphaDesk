"use client";

import { useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { FreshnessRow } from "@/lib/queries";
import {
  buildCashChartData,
  cashMetricValue,
  type CashPayload,
  type CashStreak,
  type ChartGranularity,
  type ChartRange,
  type CashMetric,
} from "@/lib/flows";
import { cn, fmtDateIN, fmtDateShortIN, fmtNum } from "@/lib/format";
import { Badge } from "@/components/ui/Badge";
import { FreshnessBadge } from "@/components/ui/FreshnessBadge";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { Callout } from "@/components/ui/StateViews";
import { TooltipCard } from "@/components/charts/ChartBits";

function signedCr(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "—";
  const n = Number(v);
  const sign = n > 0 ? "+" : n < 0 ? "-" : "";
  return `${sign}₹${Math.abs(n).toLocaleString("en-IN", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })} Cr`;
}

function netTone(v: number | null | undefined): string {
  if (v === null || v === undefined || v === 0) return "text-ink";
  return v > 0 ? "text-pos" : "text-neg";
}

const TH =
  "whitespace-nowrap px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle";
const TD = "whitespace-nowrap px-3 py-2 text-[12px] tabular-nums text-ink";

function StreakCard({ streak }: { streak: CashStreak }) {
  const active = streak.length > 0 && streak.direction !== 0;
  const badgeTone = !active ? "neutral" : streak.direction === 1 ? "pos" : "neg";
  const verb = streak.direction === 1 ? "buying" : streak.direction === -1 ? "selling" : "flat";
  return (
    <div className="card p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-subtle">
          {streak.category} {streak.category === "FII" ? "net cash · FII/FPI" : "net cash · domestic institutions"}
        </div>
        <Badge tone={badgeTone} dot>
          {active ? `${streak.length}-session ${verb} streak` : "No active streak"}
        </Badge>
      </div>
      <div className="mt-2 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className={cn("font-serif text-[30px] leading-none tracking-tight tabular-nums", netTone(streak.latest_net))}>
          {signedCr(streak.latest_net)}
        </span>
        <span className="text-[11px] text-subtle">latest net {streak.latest_date ? `· ${fmtDateShortIN(streak.latest_date)}` : ""}</span>
      </div>
      <div className="mt-2 text-[11.5px] leading-relaxed text-muted">
        {active && streak.since ? (
          <>
            <span className="font-medium text-ink">{streak.category}</span> has been {verb} cash equities for{" "}
            <span className="font-medium text-ink">{streak.length}</span> consecutive session
            {streak.length === 1 ? "" : "s"} since {fmtDateIN(streak.since)}.{" "}
            <span className="text-subtle">Calculated · flow_v1.0 streak rule</span>
          </>
        ) : (
          <>Latest net is flat or there is no sign run yet. <span className="text-subtle">Calculated · flow_v1.0 streak rule</span></>
        )}
      </div>
    </div>
  );
}

const GRANULARITIES: Array<{ key: ChartGranularity; label: string }> = [
  { key: "daily", label: "Daily" },
  { key: "monthly", label: "Monthly" },
];
const RANGES: Array<{ key: ChartRange; label: string; hint: string }> = [
  { key: "1M", label: "1M", hint: "Trailing ~1 month of stored sessions" },
  { key: "3M", label: "3M", hint: "Trailing ~3 months of stored sessions" },
  { key: "6M", label: "6M", hint: "Trailing ~6 months of stored sessions" },
];
const METRICS: Array<{ key: CashMetric; label: string }> = [
  { key: "FII", label: "FII" },
  { key: "DII", label: "DII" },
  { key: "NET", label: "FII + DII (net)" },
];

function SegButton({
  on,
  onClick,
  children,
  title,
}: {
  on: boolean;
  onClick: () => void;
  children: React.ReactNode;
  title?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={on}
      title={title}
      className={cn(
        "focus-ring rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-colors",
        on
          ? "border-ink bg-ink text-bg"
          : "border-line bg-surface text-muted hover:border-line-strong hover:text-ink",
      )}
    >
      {children}
    </button>
  );
}

export function CashFlowsPanel({
  cash,
  freshness,
}: {
  cash: CashPayload;
  freshness?: FreshnessRow;
}) {
  const [segmentKey, setSegmentKey] = useState<string>(cash.primary ?? cash.segments[0]?.key ?? "");
  const [granularity, setGranularity] = useState<ChartGranularity>("daily");
  const [range, setRange] = useState<ChartRange>("1M");
  const [metric, setMetric] = useState<CashMetric>("NET");

  const active = cash.segments.find((s) => s.key === segmentKey) ?? cash.segments[0] ?? null;
  const days = active?.days ?? [];
  const latest = active?.latest ?? null;

  const chartData = useMemo(() => {
    if (!active) return [];
    return buildCashChartData(active.days, granularity, range).map((d) => ({
      ...d,
      plot: cashMetricValue(d, metric),
    }));
  }, [active, granularity, range, metric]);

  const recent = useMemo(() => [...days].reverse().slice(0, 10), [days]);

  const metricLabel = metric === "FII" ? "FII/FPI net cash" : metric === "DII" ? "DII net cash" : "FII + DII combined net cash";

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-brand">
            Cash market · daily
          </div>
          <h2 className="mt-0.5 font-serif text-[26px] leading-tight tracking-tight text-ink">
            FII / DII daily cash
          </h2>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <FreshnessBadge status={freshness?.status} />
          <Badge tone="info">Sourced · NSE provisional</Badge>
        </div>
      </div>

      {!active || days.length === 0 ? (
        <Panel className="p-6">
          <h3 className="text-sm font-semibold text-ink">No FII/DII cash rows stored yet</h3>
          <p className="mt-1 max-w-xl text-xs leading-relaxed text-muted">
            NSE publishes FII/FPI and DII cash-market buy, sell and net figures after each session.
            Run the sync on a trading evening; the free endpoint serves the latest session only, so
            history builds up one session at a time.
          </p>
          <pre className="mt-3 w-fit max-w-full overflow-x-auto rounded-lg bg-surface-muted px-3 py-2 text-[11px] leading-relaxed text-ink">
{`cd engine
.venv/bin/alphadesk sync-fii-dii`}
          </pre>
          <p className="mt-3 max-w-xl text-[11px] leading-relaxed text-subtle">
            Optional: set <code>UPSTOX_ANALYTICS_TOKEN</code> in <code>.env</code> to also pull
            NSE-only cash history (latest 30 trading days per sync) from Upstox. That series is
            stored separately as <code>NSE_CASH</code> and never blended with NSE&apos;s combined
            provisional series.
          </p>
        </Panel>
      ) : (
        <>
          {cash.segments.length > 1 && (
            <div className="card flex flex-wrap items-center gap-2 px-4 py-3">
              <span className="text-[10px] font-semibold uppercase tracking-[0.14em] text-subtle">
                Cash series
              </span>
              {cash.segments.map((s) => (
                <SegButton
                  key={s.key}
                  on={active.key === s.key}
                  onClick={() => setSegmentKey(s.key)}
                  title={s.note}
                >
                  {s.label}
                </SegButton>
              ))}
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <StreakCard streak={active.streaks.fii} />
            <StreakCard streak={active.streaks.dii} />
          </div>

          <Panel>
            <PanelHeader
              eyebrow="Latest session · Sourced"
              title={
                <span className="flex flex-wrap items-center gap-2">
                  {latest ? fmtDateIN(latest.date) : "Latest session"}
                  {latest?.provisional ? <Badge tone="warn">Provisional</Badge> : <Badge tone="neutral">Final</Badge>}
                </span>
              }
              subtitle={
                <>
                  {active.note} Values in ₹ crore, as published by the exchange.
                </>
              }
            />
            <div className="overflow-x-auto">
              <table className="w-full min-w-[520px] border-collapse">
                <thead>
                  <tr className="border-b border-line bg-surface-2">
                    <th className={TH}>Investor</th>
                    <th className={cn(TH, "text-right")}>Buy (₹ Cr)</th>
                    <th className={cn(TH, "text-right")}>Sell (₹ Cr)</th>
                    <th className={cn(TH, "text-right")}>Net (₹ Cr)</th>
                    <th className={TH}>Sign</th>
                  </tr>
                </thead>
                <tbody>
                  {(
                    [
                      { key: "fii", label: "FII / FPI", buy: latest?.fii_buy, sell: latest?.fii_sell, net: latest?.fii_net },
                      { key: "dii", label: "DII", buy: latest?.dii_buy, sell: latest?.dii_sell, net: latest?.dii_net },
                    ] as const
                  ).map((r) => (
                    <tr key={r.key} className="border-b border-line/60 last:border-0 hover:bg-surface-2">
                      <td className="px-3 py-2 text-[12.5px] font-medium text-ink">{r.label}</td>
                      <td className={cn(TD, "text-right")}>{fmtNum(r.buy, 2)}</td>
                      <td className={cn(TD, "text-right")}>{fmtNum(r.sell, 2)}</td>
                      <td className={cn(TD, "text-right font-semibold", netTone(r.net))}>{signedCr(r.net)}</td>
                      <td className="px-3 py-2 text-[11.5px] text-muted">
                        {r.net === null || r.net === undefined ? "—" : r.net > 0 ? "Net buyer" : r.net < 0 ? "Net seller" : "Flat"}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-surface-2/70">
                    <td className="px-3 py-2 text-[12px] font-medium text-muted">FII + DII combined</td>
                    <td className={cn(TD, "text-right text-muted")}>—</td>
                    <td className={cn(TD, "text-right text-muted")}>—</td>
                    <td className={cn(TD, "text-right font-semibold", netTone(latest?.combined_net))}>
                      {signedCr(latest?.combined_net)}
                    </td>
                    <td className="px-3 py-2 text-[11px] text-subtle">Calculated · same-session cash sum</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </Panel>

          <Panel>
            <PanelHeader
              eyebrow="Cash flow chart · Sourced daily · Calculated aggregates"
              title={metricLabel}
              subtitle={`${granularity === "daily" ? "Per session" : "Calendar-month sum of session values"} · ₹ crore · series: ${active.label}`}
              right={
                <div className="flex flex-wrap items-center gap-1.5">
                  {GRANULARITIES.map((g) => (
                    <SegButton key={g.key} on={granularity === g.key} onClick={() => setGranularity(g.key)}>
                      {g.label}
                    </SegButton>
                  ))}
                </div>
              }
            />
            <div className="space-y-3 px-4 pb-4 pt-4 sm:px-5">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="flex items-center gap-1.5">
                  <span className="mr-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-subtle">Range</span>
                  {RANGES.map((r) => (
                    <SegButton key={r.key} on={range === r.key} onClick={() => setRange(r.key)} title={r.hint}>
                      {r.label}
                    </SegButton>
                  ))}
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="mr-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-subtle">Metric</span>
                  {METRICS.map((m) => (
                    <SegButton key={m.key} on={metric === m.key} onClick={() => setMetric(m.key)}>
                      {m.label}
                    </SegButton>
                  ))}
                </div>
              </div>

              {chartData.length === 0 ? (
                <div className="flex h-[240px] items-center justify-center rounded-lg border border-dashed border-line text-[12px] text-subtle">
                  No stored cash sessions fall inside the selected window.
                </div>
              ) : (
                <div style={{ height: 270 }} className="w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData} margin={{ top: 10, right: 8, bottom: 2, left: 0 }}>
                      <CartesianGrid vertical={false} stroke="var(--grid)" strokeDasharray="3 3" />
                      <XAxis
                        dataKey="label"
                        minTickGap={18}
                        tickLine={false}
                        axisLine={{ stroke: "var(--line)" }}
                        tick={{ fill: "var(--subtle)", fontSize: 11 }}
                        dy={6}
                      />
                      <YAxis
                        tickFormatter={(v) => fmtNum(Number(v), 0)}
                        tickLine={false}
                        axisLine={false}
                        width={64}
                        tick={{ fill: "var(--subtle)", fontSize: 11 }}
                      />
                      <ReferenceLine y={0} stroke="var(--line-strong)" strokeWidth={1} />
                      <Tooltip
                        cursor={{ fill: "var(--surface-muted)", opacity: 0.45 }}
                        content={({ active: tipActive, payload }) => {
                          if (!tipActive || !payload || payload.length === 0) return null;
                          const row = payload[0]?.payload as (typeof chartData)[number] | undefined;
                          if (!row) return null;
                          const rows = [
                            { label: metricLabel, value: signedCr(row.plot), color: (row.plot ?? 0) >= 0 ? "var(--pos)" : "var(--neg)" },
                          ];
                          if (metric === "FII") {
                            rows.push(
                              { label: "FII buy", value: `${fmtNum(row.fii_buy, 2)} Cr`, color: "var(--info)" },
                              { label: "FII sell", value: `${fmtNum(row.fii_sell, 2)} Cr`, color: "var(--subtle)" },
                            );
                          } else if (metric === "DII") {
                            rows.push(
                              { label: "DII buy", value: `${fmtNum(row.dii_buy, 2)} Cr`, color: "var(--brand)" },
                              { label: "DII sell", value: `${fmtNum(row.dii_sell, 2)} Cr`, color: "var(--subtle)" },
                            );
                          } else {
                            rows.push(
                              { label: "FII net", value: signedCr(row.fii_net), color: "var(--info)" },
                              { label: "DII net", value: signedCr(row.dii_net), color: "var(--brand)" },
                            );
                          }
                          const title =
                            granularity === "monthly"
                              ? `${row.fullLabel}${row.partial ? " · partial month" : ""} · ${row.sessions ?? 0} session${(row.sessions ?? 0) === 1 ? "" : "s"}`
                              : fmtDateIN(row.fullLabel);
                          return <TooltipCard title={title} rows={rows} />;
                        }}
                      />
                      <Bar dataKey="plot" name={metricLabel} radius={[3, 3, 0, 0]} isAnimationActive={false}>
                        {chartData.map((d) => (
                          <Cell
                            key={d.key}
                            fill={(d.plot ?? 0) >= 0 ? "var(--pos)" : "var(--neg)"}
                            fillOpacity={0.82}
                          />
                        ))}
                      </Bar>
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
              <div className="text-[11px] leading-relaxed text-subtle">
                Bars are green for net buying and rose for net selling. Monthly bars sum the stored
                sessions in each calendar month; the latest month is month-to-date and labelled in
                the tooltip. The &ldquo;FII + DII&rdquo; metric is the same-session cash sum of the two
                categories in this dataset only.
              </div>
            </div>
          </Panel>

          {days.length < 15 && (
            <Callout tone="info" title="History is still accumulating — that is expected">
              NSE&apos;s free <code>fiidiiTradeReact</code> endpoint serves{" "}
              <span className="font-medium text-ink">only the latest session</span>. The combined
              provisional series therefore starts {fmtDateIN(active.first_date)} and currently holds{" "}
              <span className="font-medium text-ink">{days.length}</span> stored session
              {days.length === 1 ? "" : "s"}; longer ranges and monthly bars fill in as you sync
              after each trading day. Optional Upstox NSE-only cash history (daily, up to 30 trading
              days per request, from 1 Apr 2026) is{" "}
              {cash.upstox_configured ? "configured and stored as a separate NSE_CASH series." : "inactive because UPSTOX_ANALYTICS_TOKEN is not configured."}
            </Callout>
          )}

          <Panel>
            <PanelHeader
              eyebrow="Stored history"
              title="Recent cash sessions"
              subtitle={`Last ${recent.length} of ${days.length} stored session${days.length === 1 ? "" : "s"} · ₹ crore · Sourced values`}
            />
            <div className="thin-scroll max-h-[340px] overflow-auto">
              <table className="w-full min-w-[560px] border-collapse">
                <thead className="sticky top-0 z-10 bg-surface">
                  <tr className="border-b border-line">
                    <th className={TH}>Session</th>
                    <th className={cn(TH, "text-right")}>FII net</th>
                    <th className={cn(TH, "text-right")}>DII net</th>
                    <th className={cn(TH, "text-right")}>Combined net</th>
                    <th className={TH}>Flag</th>
                  </tr>
                </thead>
                <tbody>
                  {recent.map((d) => (
                    <tr key={d.date} className="border-b border-line/60 last:border-0 hover:bg-surface-2">
                      <td className="whitespace-nowrap px-3 py-2 text-[12px] tabular-nums text-ink">{fmtDateIN(d.date)}</td>
                      <td className={cn(TD, "text-right", netTone(d.fii_net))}>{signedCr(d.fii_net)}</td>
                      <td className={cn(TD, "text-right", netTone(d.dii_net))}>{signedCr(d.dii_net)}</td>
                      <td className={cn(TD, "text-right font-medium", netTone(d.combined_net))}>{signedCr(d.combined_net)}</td>
                      <td className="px-3 py-2 text-[11px] text-subtle">{d.provisional ? "Provisional" : "Final"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Panel>
        </>
      )}
    </div>
  );
}
