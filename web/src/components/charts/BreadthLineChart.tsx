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
import { fmtDateIN, fmtDateShortIN, fmtNum } from "@/lib/format";
import { TooltipCard } from "./ChartBits";

export interface BreadthPoint {
  date: string;
  p20: number | null;
  p50: number | null;
  p200: number | null;
  n20: number;
  n50: number;
  n200: number;
}

export function BreadthLineChart({ data, height = 300 }: { data: BreadthPoint[]; height?: number }) {
  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={data} margin={{ top: 10, right: 12, bottom: 2, left: 0 }}>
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
            domain={[0, 100]}
            ticks={[0, 20, 40, 60, 80, 100]}
            tickFormatter={(v) => `${v}%`}
            tickLine={false}
            axisLine={false}
            width={44}
            tick={{ fill: "var(--subtle)", fontSize: 11 }}
          />
          <ReferenceLine y={40} stroke="var(--neg)" strokeDasharray="4 4" strokeOpacity={0.45} />
          <ReferenceLine y={60} stroke="var(--pos)" strokeDasharray="4 4" strokeOpacity={0.45} />
          <Tooltip
            cursor={{ stroke: "var(--line-strong)", strokeWidth: 1 }}
            content={({ active, payload }) => {
              if (!active || !payload || payload.length === 0) return null;
              const row = payload[0]?.payload as BreadthPoint | undefined;
              if (!row) return null;
              const fmtPoint = (v: number | null, n: number) =>
                v === null || n === 0 ? "n/a (warm-up)" : `${fmtNum(v, 1)}% · n=${fmtNum(n, 0)}`;
              return (
                <TooltipCard
                  title={fmtDateIN(row.date)}
                  rows={[
                    { label: "Above 20 DMA", value: fmtPoint(row.p20, row.n20), color: "var(--info)" },
                    { label: "Above 50 DMA", value: fmtPoint(row.p50, row.n50), color: "var(--brand)" },
                    { label: "Above 200 DMA", value: fmtPoint(row.p200, row.n200), color: "var(--plum)" },
                  ]}
                />
              );
            }}
          />
          <Line
            type="monotone"
            dataKey="p20"
            name="Above 20 DMA"
            stroke="var(--info)"
            strokeWidth={1.6}
            dot={false}
            connectNulls={false}
            isAnimationActive={false}
          />
          <Line
            type="monotone"
            dataKey="p50"
            name="Above 50 DMA"
            stroke="var(--brand)"
            strokeWidth={2.3}
            dot={false}
            connectNulls={false}
            isAnimationActive={false}
          />
          <Line
            type="monotone"
            dataKey="p200"
            name="Above 200 DMA"
            stroke="var(--plum)"
            strokeWidth={1.8}
            dot={false}
            connectNulls={false}
            isAnimationActive={false}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
