"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  LabelList,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { TooltipCard } from "./ChartBits";

export interface HighsLowsItem {
  label: string;
  highs: number;
  lows: number;
}

export function HighsLowsChart({ items }: { items: HighsLowsItem[] }) {
  const data = items.map((i) => ({
    label: i.label,
    highs: i.highs,
    lows: -i.lows,
    lowsAbs: i.lows,
    net: i.highs - i.lows,
  }));
  const rawMax = Math.max(1, ...items.flatMap((i) => [i.highs, i.lows]));
  const mag = Math.pow(10, Math.floor(Math.log10(rawMax)));
  const step = rawMax / mag <= 2 ? 0.25 : rawMax / mag <= 5 ? 0.5 : 1;
  const bound = Math.ceil((rawMax * 1.18) / (mag * step)) * (mag * step);

  return (
    <div className="h-[236px] w-full">
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 18, right: 8, bottom: 4, left: 4 }}>
          <CartesianGrid vertical={false} stroke="var(--grid)" strokeDasharray="3 3" />
          <XAxis
            dataKey="label"
            tickLine={false}
            axisLine={{ stroke: "var(--line)" }}
            tick={{ fill: "var(--muted)", fontSize: 11 }}
            dy={4}
          />
          <YAxis
            domain={[-bound, bound]}
            tickCount={5}
            allowDecimals={false}
            tickLine={false}
            axisLine={false}
            width={34}
            tickFormatter={(v) => Math.abs(Number(v)).toLocaleString("en-IN")}
            tick={{ fill: "var(--subtle)", fontSize: 10 }}
          />
          <ReferenceLine y={0} stroke="var(--line-strong)" />
          <Tooltip
            cursor={{ fill: "var(--surface-muted)", opacity: 0.5 }}
            content={({ active, payload }) => {
              if (!active || !payload || payload.length === 0) return null;
              const row = payload[0]?.payload as
                | { label?: string; highs?: number; lowsAbs?: number; net?: number }
                | undefined;
              if (!row || row.label === undefined) return null;
              return (
                <TooltipCard
                  title={`${row.label} · new highs vs lows`}
                  rows={[
                    { label: "New highs", value: String(row.highs ?? 0), color: "var(--pos)" },
                    { label: "New lows", value: String(row.lowsAbs ?? 0), color: "var(--neg)" },
                    { label: "Net", value: `${(row.net ?? 0) > 0 ? "+" : ""}${row.net ?? 0}` },
                  ]}
                />
              );
            }}
          />
          <Bar dataKey="highs" name="New highs" fill="var(--pos)" radius={[5, 5, 0, 0]} barSize={26} isAnimationActive={false}>
            <LabelList
              dataKey="highs"
              position="top"
              fill="var(--muted)"
              fontSize={11}
              formatter={(value: unknown) => String(Math.abs(Number(value)))}
            />
          </Bar>
          <Bar dataKey="lows" name="New lows" fill="var(--neg)" radius={[0, 0, 5, 5]} barSize={26} isAnimationActive={false}>
            <LabelList
              dataKey="lows"
              position="bottom"
              fill="var(--muted)"
              fontSize={11}
              formatter={(value: unknown) => String(Math.abs(Number(value)))}
            />
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}
