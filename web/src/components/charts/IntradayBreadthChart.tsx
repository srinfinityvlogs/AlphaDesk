"use client";

import {
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { fmtNum } from "@/lib/format";
import { TooltipCard } from "./ChartBits";

export interface IntradayChartPoint {
  /** IST wall-clock slot `HH:MM` (09:15 … 15:30). */
  time: string;
  nearHighPct: number | null;
  nearLowPct: number | null;
  advancingPct: number | null;
  nearHigh: number;
  nearLow: number;
  advances: number;
  declines: number;
  ranged: number;
}

export function IntradayBreadthChart({
  data,
  dateLabel,
  height = 280,
}: {
  data: IntradayChartPoint[];
  dateLabel?: string | null;
  height?: number;
}) {
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 10, right: 12, bottom: 2, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--grid)" strokeDasharray="3 3" />
          <XAxis
            dataKey="time"
            tickFormatter={(v) => String(v)}
            minTickGap={28}
            tickLine={false}
            axisLine={{ stroke: "var(--line)" }}
            tick={{ fill: "var(--subtle)", fontSize: 11 }}
            dy={6}
          />
          <YAxis
            domain={[0, 100]}
            ticks={[0, 25, 50, 75, 100]}
            tickFormatter={(v) => `${v}%`}
            tickLine={false}
            axisLine={false}
            width={44}
            tick={{ fill: "var(--subtle)", fontSize: 11 }}
          />
          <ReferenceLine y={50} stroke="var(--line-strong)" strokeDasharray="4 4" strokeOpacity={0.6} />
          <Tooltip
            cursor={{ stroke: "var(--line-strong)", strokeWidth: 1 }}
            content={({ active, payload }) => {
              if (!active || !payload || payload.length === 0) return null;
              const row = payload[0]?.payload as IntradayChartPoint | undefined;
              if (!row) return null;
              const pct = (v: number | null) => (v === null ? "—" : `${fmtNum(v, 1)}%`);
              return (
                <TooltipCard
                  title={`${dateLabel ? `${dateLabel} · ` : ""}${row.time} IST`}
                  rows={[
                    {
                      label: "Near high",
                      value: `${pct(row.nearHighPct)} · n=${fmtNum(row.nearHigh, 0)}`,
                      color: "var(--pos)",
                    },
                    {
                      label: "Near low",
                      value: `${pct(row.nearLowPct)} · n=${fmtNum(row.nearLow, 0)}`,
                      color: "var(--neg)",
                    },
                    {
                      label: "Advancing",
                      value: pct(row.advancingPct),
                      color: "var(--info)",
                    },
                    {
                      label: "Advances / Declines",
                      value: `${fmtNum(row.advances, 0)} / ${fmtNum(row.declines, 0)}`,
                    },
                    {
                      label: "Ranged stocks",
                      value: fmtNum(row.ranged, 0),
                    },
                  ]}
                />
              );
            }}
          />
          <Line
            type="monotone"
            dataKey="nearHighPct"
            name="Near high"
            stroke="var(--pos)"
            strokeWidth={2.2}
            dot={false}
            connectNulls={false}
            isAnimationActive={false}
          />
          <Line
            type="monotone"
            dataKey="nearLowPct"
            name="Near low"
            stroke="var(--neg)"
            strokeWidth={2.2}
            dot={false}
            connectNulls={false}
            isAnimationActive={false}
          />
          <Line
            type="monotone"
            dataKey="advancingPct"
            name="Advancing"
            stroke="var(--info)"
            strokeWidth={1.6}
            strokeDasharray="4 3"
            dot={false}
            connectNulls={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
