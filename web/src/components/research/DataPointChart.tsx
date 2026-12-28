"use client";

import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { fmtDateIN, fmtDateShortIN, fmtNum } from "@/lib/format";
import type { DataPointCard, DataPointItem, DataPointPoint } from "@/lib/research";
import { TooltipCard } from "@/components/charts/ChartBits";

const AXIS_TICK = { fill: "var(--subtle)", fontSize: 10 };
const GRID = "var(--grid)";
const AXIS_LINE = { stroke: "var(--line)" };

function pctTick(v: number | string): string {
  const n = Number(v);
  return `${n > 0 ? "+" : ""}${Number.isInteger(n) ? n : n.toFixed(1)}%`;
}

function levelTick(v: number | string): string {
  const n = Number(v);
  if (Math.abs(n) >= 1000) return n.toLocaleString("en-IN", { maximumFractionDigits: 0 });
  return fmtNum(n, Math.abs(n) >= 100 ? 0 : 1);
}

function shortDate(d: string): string {
  return d.length >= 10 ? d.slice(2, 7).replace("-", "/") : d;
}

function LegendDot({ color, label, dashed }: { color: string; label: string; dashed?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[10.5px] text-muted">
      <span
        className="inline-block h-[2px] w-4 rounded-full"
        style={dashed ? { borderTop: `2px dashed ${color}`, background: "transparent" } : { background: color }}
      />
      {label}
    </span>
  );
}

function EmptyChart({ message }: { message: string }) {
  return (
    <div className="flex h-full min-h-[140px] items-center justify-center rounded-xl border border-dashed border-line text-xs text-subtle">
      {message}
    </div>
  );
}

function DrawdownZoneChart({ points, zones }: { points: DataPointPoint[]; zones?: number[] }) {
  const data = points
    .filter((p) => typeof p.v === "number")
    .map((p) => ({ d: p.d, v: p.v as number }));
  if (data.length < 2) return <EmptyChart message="Needs at least two sessions of drawdown history." />;
  const min = Math.min(...data.map((p) => p.v), ...(zones ?? [-20]));
  const domainMin = Math.floor(min / 5) * 5 - 5;
  return (
    <div className="h-full min-h-[200px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 10, right: 12, bottom: 2, left: -8 }}>
          <defs>
            <linearGradient id="dp-dd-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--neg)" stopOpacity={0.18} />
              <stop offset="100%" stopColor="var(--neg)" stopOpacity={0.03} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke={GRID} strokeDasharray="3 3" />
          <XAxis
            dataKey="d"
            tickFormatter={shortDate}
            minTickGap={46}
            tickLine={false}
            axisLine={AXIS_LINE}
            tick={AXIS_TICK}
            dy={6}
          />
          <YAxis
            domain={[domainMin, 2]}
            ticks={[0, -5, -10, -15, -20, -25, -30, -35, -40].filter((t) => t >= domainMin)}
            tickFormatter={(v) => `${v}%`}
            tickLine={false}
            axisLine={false}
            width={52}
            tick={AXIS_TICK}
          />
          {(zones ?? [-10, -20]).map((z) => (
            <ReferenceLine
              key={z}
              y={z}
              stroke={z <= -20 ? "var(--neg)" : "var(--warn)"}
              strokeDasharray="4 4"
              strokeOpacity={0.7}
            />
          ))}
          <Tooltip
            cursor={{ stroke: "var(--line-strong)", strokeDasharray: "3 3" }}
            content={({ active, payload }) => {
              if (!active || !payload || payload.length === 0) return null;
              const row = payload[0]?.payload as { d?: string; v?: number } | undefined;
              if (!row?.d) return null;
              return (
                <TooltipCard
                  title={fmtDateIN(row.d)}
                  rows={[{ label: "From all-time high", value: `${fmtNum(row.v ?? 0, 2)}%`, color: "var(--neg)" }]}
                />
              );
            }}
          />
          <Area
            type="monotone"
            dataKey="v"
            stroke="var(--neg)"
            strokeWidth={1.8}
            fill="url(#dp-dd-fill)"
            dot={false}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

function HBarChart({ items }: { items: DataPointItem[] }) {
  if (items.length === 0) return <EmptyChart message="No ranked values available." />;
  const height = Math.max(132, items.length * 25 + 14);
  const labelWidth = Math.min(128, Math.max(62, Math.max(...items.map((i) => i.label.length)) * 7.2));
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={items} layout="vertical" margin={{ top: 2, right: 46, bottom: 2, left: 2 }} barCategoryGap="22%">
          <XAxis type="number" hide />
          <YAxis
            type="category"
            dataKey="label"
            width={labelWidth}
            tickLine={false}
            axisLine={false}
            tick={{ fill: "var(--muted)", fontSize: 10.5 }}
          />
          <ReferenceLine x={0} stroke="var(--line-strong)" />
          <Tooltip
            cursor={{ fill: "var(--surface-muted)", opacity: 0.5 }}
            content={({ active, payload }) => {
              if (!active || !payload || payload.length === 0) return null;
              const row = payload[0]?.payload as DataPointItem | undefined;
              if (!row) return null;
              return (
                <TooltipCard
                  title={row.label}
                  rows={[
                    {
                      label: "Price return",
                      value: pctTick(row.value),
                      color: row.value >= 0 ? "var(--pos)" : "var(--neg)",
                    },
                  ]}
                />
              );
            }}
          />
          <Bar dataKey="value" radius={[3, 3, 3, 3]} isAnimationActive={false} background={{ fill: "var(--surface-muted)", radius: 3 }}>
            {items.map((it) => (
              <Cell key={it.label} fill={it.value >= 0 ? "var(--pos)" : "var(--neg)"} />
            ))}
            <LabelList
              dataKey="value"
              position="right"
              formatter={((value: unknown) => pctTick(Number(value))) as never}
              style={{ fill: "var(--muted)", fontSize: 10, fontVariantNumeric: "tabular-nums" }}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function ColumnChart({
  items,
  highlight,
  seasonality,
}: {
  items: DataPointItem[];
  highlight?: string;
  seasonality?: boolean;
}) {
  if (items.length === 0) return <EmptyChart message="No period returns available." />;
  return (
    <div className="h-full min-h-[200px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={items} margin={{ top: 8, right: 8, bottom: 2, left: -12 }} barCategoryGap={seasonality ? "18%" : "26%"}>
          <CartesianGrid vertical={false} stroke={GRID} strokeDasharray="3 3" />
          <XAxis
            dataKey="label"
            tickLine={false}
            axisLine={AXIS_LINE}
            tick={{ fill: "var(--subtle)", fontSize: 10 }}
            interval={0}
            dy={6}
            tickFormatter={(v) => (seasonality ? String(v).slice(0, 3) : String(v).length >= 4 ? `'${String(v).slice(2)}` : String(v))}
          />
          <YAxis tickFormatter={(v) => `${v}%`} tickLine={false} axisLine={false} width={48} tick={AXIS_TICK} />
          <ReferenceLine y={0} stroke="var(--line-strong)" />
          <Tooltip
            cursor={{ fill: "var(--surface-muted)", opacity: 0.45 }}
            content={({ active, payload }) => {
              if (!active || !payload || payload.length === 0) return null;
              const row = payload[0]?.payload as DataPointItem | undefined;
              if (!row) return null;
              const rows = seasonality
                ? [
                    { label: "Average return", value: pctTick(row.value), color: row.value >= 0 ? "var(--pos)" : "var(--neg)" },
                    { label: "Positive months", value: `${fmtNum(row.win_rate_pct ?? 0, 0)}%` },
                    { label: "Observations", value: fmtNum(row.count ?? 0, 0) },
                  ]
                : [{ label: "Calendar-year return", value: pctTick(row.value), color: row.value >= 0 ? "var(--pos)" : "var(--neg)" }];
              return <TooltipCard title={row.label} rows={rows} />;
            }}
          />
          <Bar dataKey="value" radius={[3, 3, 0, 0]} isAnimationActive={false}>
            {items.map((it) => {
              const isHighlight = highlight !== undefined && it.label === highlight;
              const fill = isHighlight ? "var(--brand)" : it.value >= 0 ? "var(--pos)" : "var(--neg)";
              return <Cell key={it.label} fill={fill} fillOpacity={it.partial ? 0.55 : 1} />;
            })}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

function DmaLineChart({ points }: { points: DataPointPoint[] }) {
  const data = points
    .filter((p) => typeof p.index === "number" && typeof p.dma === "number")
    .map((p) => ({ d: p.d, index: p.index as number, dma: p.dma as number }));
  if (data.length < 2) return <EmptyChart message="Needs at least two sessions of index history." />;
  return (
    <div className="flex h-full min-h-[200px] w-full flex-col">
      <div className="min-h-0 flex-1">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 10, right: 12, bottom: 2, left: -2 }}>
            <CartesianGrid vertical={false} stroke={GRID} strokeDasharray="3 3" />
            <XAxis
              dataKey="d"
              tickFormatter={shortDate}
              minTickGap={46}
              tickLine={false}
              axisLine={AXIS_LINE}
              tick={AXIS_TICK}
              dy={6}
            />
            <YAxis
              domain={["auto", "auto"]}
              tickFormatter={levelTick}
              tickLine={false}
              axisLine={false}
              width={54}
              tick={AXIS_TICK}
            />
            <Tooltip
              cursor={{ stroke: "var(--line-strong)", strokeDasharray: "3 3" }}
              content={({ active, payload }) => {
                if (!active || !payload || payload.length === 0) return null;
                const row = payload[0]?.payload as { d?: string; index?: number; dma?: number } | undefined;
                if (!row?.d) return null;
                const gap = (row.index && row.dma ? (row.index / row.dma - 1) * 100 : null) ?? null;
                return (
                  <TooltipCard
                    title={fmtDateIN(row.d)}
                    rows={[
                      { label: "Index", value: fmtNum(row.index ?? 0, 1), color: "var(--brand)" },
                      { label: "200-DMA", value: fmtNum(row.dma ?? 0, 1), color: "var(--warn)" },
                      {
                        label: "Gap",
                        value: gap === null ? "—" : `${gap >= 0 ? "+" : ""}${fmtNum(gap, 1)}%`,
                      },
                    ]}
                  />
                );
              }}
            />
            <Line
              type="monotone"
              dataKey="dma"
              stroke="var(--warn)"
              strokeWidth={1.6}
              strokeDasharray="4 3"
              dot={false}
              isAnimationActive={false}
            />
            <Line type="monotone" dataKey="index" stroke="var(--brand)" strokeWidth={2} dot={false} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-3">
        <LegendDot color="var(--brand)" label="Index close" />
        <LegendDot color="var(--warn)" label="200-session SMA" dashed />
      </div>
    </div>
  );
}

function RatioLineChart({ points }: { points: DataPointPoint[] }) {
  const data = points
    .filter((p) => typeof p.v === "number")
    .map((p) => ({ d: p.d, v: p.v as number }));
  if (data.length < 2) return <EmptyChart message="Needs both indices for the relative-strength ratio." />;
  const min = Math.min(...data.map((p) => p.v), 100);
  const max = Math.max(...data.map((p) => p.v), 100);
  const pad = Math.max(2, (max - min) * 0.12);
  return (
    <div className="h-full min-h-[200px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 10, right: 12, bottom: 2, left: -8 }}>
          <defs>
            <linearGradient id="dp-ratio-fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="var(--plum)" stopOpacity={0.2} />
              <stop offset="100%" stopColor="var(--plum)" stopOpacity={0.02} />
            </linearGradient>
          </defs>
          <CartesianGrid vertical={false} stroke={GRID} strokeDasharray="3 3" />
          <XAxis
            dataKey="d"
            tickFormatter={shortDate}
            minTickGap={46}
            tickLine={false}
            axisLine={AXIS_LINE}
            tick={AXIS_TICK}
            dy={6}
          />
          <YAxis
            domain={[Math.floor((min - pad) * 10) / 10, Math.ceil((max + pad) * 10) / 10]}
            tickFormatter={(v) => levelTick(v)}
            tickLine={false}
            axisLine={false}
            width={52}
            tick={AXIS_TICK}
          />
          <ReferenceLine y={100} stroke="var(--line-strong)" strokeDasharray="3 3" />
          <Tooltip
            cursor={{ stroke: "var(--line-strong)", strokeDasharray: "3 3" }}
            content={({ active, payload }) => {
              if (!active || !payload || payload.length === 0) return null;
              const row = payload[0]?.payload as { d?: string; v?: number } | undefined;
              if (!row?.d) return null;
              return (
                <TooltipCard
                  title={fmtDateIN(row.d)}
                  rows={[
                    {
                      label: "Smallcap / largecap ratio",
                      value: `${fmtNum(row.v ?? 0, 1)} (start = 100)`,
                      color: "var(--plum)",
                    },
                  ]}
                />
              );
            }}
          />
          <Area
            type="monotone"
            dataKey="v"
            stroke="var(--plum)"
            strokeWidth={1.8}
            fill="url(#dp-ratio-fill)"
            dot={false}
            isAnimationActive={false}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}

export function DataPointChart({ card }: { card: DataPointCard }) {
  const d = card.data ?? {};
  switch (card.kind) {
    case "drawdown_zone":
      return <DrawdownZoneChart points={d.points ?? []} zones={d.zones} />;
    case "hbar":
      return <HBarChart items={d.items ?? []} />;
    case "column":
      return (
        <ColumnChart
          items={d.items ?? []}
          highlight={d.highlight}
          seasonality={d.highlight !== undefined || (d.items ?? []).some((i) => typeof i.win_rate_pct === "number")}
        />
      );
    case "dma_line":
      return <DmaLineChart points={d.points ?? []} />;
    case "ratio_line":
      return <RatioLineChart points={d.points ?? []} />;
    default:
      return <EmptyChart message={`Chart type "${card.kind}" is not supported in this build.`} />;
  }
}

export function DataPointLegendChips({ card }: { card: DataPointCard }) {
  const d = card.data ?? {};
  if (card.kind === "drawdown_zone") {
    return (
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-muted">
        <LegendDot color="var(--neg)" label="Drawdown from running all-time high" />
        <LegendDot color="var(--warn)" label="−10% & −20% zones" dashed />
      </div>
    );
  }
  return null;
}

// Re-export helper for tests/consumers that want a compact axis label.
export function dataPointAxisDate(d: string): string {
  return fmtDateShortIN(d);
}
