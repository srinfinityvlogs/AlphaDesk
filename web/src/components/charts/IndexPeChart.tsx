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
import type { IndexValuationPoint } from "@/lib/queries";
import { fmtDateIN, fmtDateShortIN, fmtNum } from "@/lib/format";
import { TooltipCard } from "./ChartBits";

export interface IndexPeChartProps {
  points: IndexValuationPoint[];
  /** Percentile thresholds computed from the same weekly P/E series. */
  p20: number | null;
  p50: number | null;
  p80: number | null;
  height?: number;
}

export function IndexPeChart({ points, p20, p50, p80, height = 280 }: IndexPeChartProps) {
  const data = points.filter((p) => p.pe !== null);
  if (data.length < 2) {
    return (
      <div
        style={{ height }}
        className="flex items-center justify-center rounded-xl border border-dashed border-line text-[12px] text-subtle"
      >
        Not enough weekly P/E samples to draw a chart yet.
      </div>
    );
  }

  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 10, right: 16, bottom: 2, left: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--grid)" strokeDasharray="3 3" />
          <XAxis
            dataKey="d"
            tickFormatter={(v) => fmtDateShortIN(String(v))}
            minTickGap={54}
            tickLine={false}
            axisLine={{ stroke: "var(--line)" }}
            tick={{ fill: "var(--subtle)", fontSize: 11 }}
            dy={6}
          />
          <YAxis
            domain={["auto", "auto"]}
            tickFormatter={(v) => fmtNum(Number(v), 1)}
            tickLine={false}
            axisLine={false}
            width={42}
            tick={{ fill: "var(--subtle)", fontSize: 11 }}
          />
          {p20 !== null && (
            <ReferenceLine y={p20} stroke="var(--pos)" strokeDasharray="4 4" strokeOpacity={0.5} />
          )}
          {p50 !== null && (
            <ReferenceLine y={p50} stroke="var(--subtle)" strokeDasharray="2 4" strokeOpacity={0.55} />
          )}
          {p80 !== null && (
            <ReferenceLine y={p80} stroke="var(--neg)" strokeDasharray="4 4" strokeOpacity={0.5} />
          )}
          <Tooltip
            cursor={{ stroke: "var(--line-strong)", strokeWidth: 1 }}
            content={({ active, payload }) => {
              if (!active || !payload || payload.length === 0) return null;
              const row = payload[0]?.payload as IndexValuationPoint | undefined;
              if (!row) return null;
              return (
                <TooltipCard
                  title={fmtDateIN(row.d)}
                  rows={[
                    { label: "P/E", value: row.pe === null ? "—" : fmtNum(row.pe, 2), color: "var(--brand)" },
                    { label: "P/B", value: row.pb === null ? "—" : fmtNum(row.pb, 2) },
                    {
                      label: "Div yield",
                      value: row.dy === null ? "—" : `${fmtNum(row.dy, 2)}%`,
                    },
                  ]}
                />
              );
            }}
          />
          <Line
            type="monotone"
            dataKey="pe"
            name="P/E"
            stroke="var(--brand)"
            strokeWidth={2.1}
            dot={false}
            connectNulls={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
