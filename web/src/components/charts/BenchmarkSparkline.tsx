"use client";

import { useId } from "react";
import { Area, AreaChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fmtDateShortIN, fmtNum } from "@/lib/format";
import { TooltipCard } from "./ChartBits";

export function BenchmarkSparkline({
  data,
  positive,
  height = 58,
}: {
  data: Array<{ date: string; close: number }>;
  positive: boolean;
  height?: number;
}) {
  const uid = useId().replace(/[:]/g, "");
  const gid = `spark-${uid}`;
  const color = positive ? "var(--pos)" : "var(--neg)";

  if (!data || data.length < 2) {
    return (
      <div
        style={{ height }}
        className="flex items-center justify-center rounded-lg border border-dashed border-line text-[10px] text-subtle"
      >
        Sparkline needs 2+ sessions
      </div>
    );
  }

  return (
    <div style={{ height }} className="w-full">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 4, right: 2, bottom: 0, left: 2 }}>
          <defs>
            <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.26} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <XAxis dataKey="date" hide />
          <YAxis domain={["dataMin", "dataMax"]} hide />
          <Tooltip
            cursor={{ stroke: "var(--line-strong)", strokeWidth: 1 }}
            content={({ active, payload }) => {
              if (!active || !payload || payload.length === 0) return null;
              const row = payload[0]?.payload as { date?: string; close?: number } | undefined;
              if (!row?.date || row.close === undefined) return null;
              return (
                <TooltipCard
                  title={fmtDateShortIN(row.date)}
                  rows={[{ label: "Close", value: fmtNum(row.close), color }]}
                />
              );
            }}
          />
          <Area
            type="monotone"
            dataKey="close"
            stroke={color}
            strokeWidth={1.7}
            fill={`url(#${gid})`}
            isAnimationActive={false}
            dot={false}
            activeDot={{ r: 2.6, strokeWidth: 0, fill: color }}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
