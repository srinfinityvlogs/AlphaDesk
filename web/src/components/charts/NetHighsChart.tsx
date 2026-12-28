"use client";

import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { fmtDateIN, fmtDateShortIN, fmtNum } from "@/lib/format";
import { TooltipCard } from "./ChartBits";

export interface NetHighsPoint {
  date: string;
  nh: number;
  nl: number;
}

export function NetHighsChart({ data, height = 250 }: { data: NetHighsPoint[]; height?: number }) {
  const chartData = data.map((d) => ({
    date: d.date,
    highs: d.nh,
    lows: -d.nl,
    nh: d.nh,
    nl: d.nl,
    net: d.nh - d.nl,
  }));

  if (chartData.length < 2) {
    return (
      <div
        style={{ height }}
        className="flex items-center justify-center rounded-xl border border-dashed border-line text-xs text-subtle"
      >
        Needs at least two sessions of history for the net highs chart.
      </div>
    );
  }

  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={chartData} margin={{ top: 8, right: 10, bottom: 2, left: 0 }} barCategoryGap="12%">
          <CartesianGrid vertical={false} stroke="var(--grid)" strokeDasharray="3 3" />
          <XAxis
            dataKey="date"
            tickFormatter={(v) => fmtDateShortIN(String(v))}
            minTickGap={44}
            tickLine={false}
            axisLine={{ stroke: "var(--line)" }}
            tick={{ fill: "var(--subtle)", fontSize: 11 }}
            dy={6}
          />
          <YAxis
            allowDecimals={false}
            tickLine={false}
            axisLine={false}
            width={46}
            tickFormatter={(v) => {
              const n = Number(v);
              return n < 0 ? `−${Math.abs(n).toLocaleString("en-IN")}` : n.toLocaleString("en-IN");
            }}
            tick={{ fill: "var(--subtle)", fontSize: 10 }}
          />
          <ReferenceLine y={0} stroke="var(--line-strong)" />
          <Tooltip
            cursor={{ fill: "var(--surface-muted)", opacity: 0.45 }}
            content={({ active, payload }) => {
              if (!active || !payload || payload.length === 0) return null;
              const row = payload[0]?.payload as
                | { date?: string; nh?: number; nl?: number; net?: number }
                | undefined;
              if (!row?.date) return null;
              return (
                <TooltipCard
                  title={fmtDateIN(row.date)}
                  rows={[
                    { label: "New highs", value: fmtNum(row.nh ?? 0, 0), color: "var(--pos)" },
                    { label: "New lows", value: fmtNum(row.nl ?? 0, 0), color: "var(--neg)" },
                    {
                      label: "Net (NH − NL)",
                      value: `${(row.net ?? 0) > 0 ? "+" : ""}${fmtNum(row.net ?? 0, 0)}`,
                    },
                  ]}
                />
              );
            }}
          />
          <Bar dataKey="highs" name="New highs" fill="var(--pos)" radius={[2, 2, 0, 0]} isAnimationActive={false} />
          <Bar dataKey="lows" name="New lows" fill="var(--neg)" radius={[0, 0, 2, 2]} isAnimationActive={false} />
          <Line
            type="monotone"
            dataKey="net"
            name="Net new highs"
            stroke="var(--ink)"
            strokeOpacity={0.75}
            strokeWidth={1.5}
            dot={false}
            isAnimationActive={false}
          />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
