"use client";

import { useId, useRef, useState } from "react";
import { fmtDateShortIN, fmtNum } from "@/lib/format";

/**
 * Dependency-free SVG sparkline (was Recharts — a 58px sparkline does not
 * justify pulling the chart library into the dashboard's First Load JS).
 */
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
  const wrapRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);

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

  const W = 100;
  const padY = 4;
  const min = Math.min(...data.map((d) => d.close));
  const max = Math.max(...data.map((d) => d.close));
  const span = max - min || 1;
  const x = (i: number) => (i / (data.length - 1)) * W;
  const y = (v: number) => padY + (1 - (v - min) / span) * (height - padY * 2);
  const line = data.map((d, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(2)},${y(d.close).toFixed(2)}`).join(" ");
  const area = `${line} L${W},${height} L0,${height} Z`;
  const hoverPoint = hover !== null ? data[hover] : null;

  return (
    <div
      ref={wrapRef}
      style={{ height }}
      className="relative w-full"
      onMouseMove={(e) => {
        const rect = wrapRef.current?.getBoundingClientRect();
        if (!rect || rect.width === 0) return;
        const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
        setHover(Math.round(ratio * (data.length - 1)));
      }}
      onMouseLeave={() => setHover(null)}
    >
      <svg
        viewBox={`0 0 ${W} ${height}`}
        preserveAspectRatio="none"
        className="h-full w-full"
        role="img"
        aria-label={`Sparkline, ${fmtDateShortIN(data[0].date)} to ${fmtDateShortIN(data[data.length - 1].date)}`}
      >
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.26} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        <path d={area} fill={`url(#${gid})`} />
        <path d={line} fill="none" stroke={color} strokeWidth={1.7} vectorEffect="non-scaling-stroke" />
        {hover !== null && hoverPoint && (
          <>
            <line
              x1={x(hover)}
              x2={x(hover)}
              y1={0}
              y2={height}
              stroke="var(--line-strong)"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
            />
            <circle cx={x(hover)} cy={y(hoverPoint.close)} r={2.6} fill={color} />
          </>
        )}
      </svg>
      {hover !== null && hoverPoint && (
        <div
          className="pointer-events-none absolute -top-1 z-10 -translate-y-full rounded-lg border border-line bg-surface px-2.5 py-1.5 shadow-lg"
          style={{
            left: `${(hover / (data.length - 1)) * 100}%`,
            transform: `translate(-${hover > data.length / 2 ? 100 : 0}%, -100%)`,
          }}
        >
          <div className="text-[10px] font-medium text-subtle">{fmtDateShortIN(hoverPoint.date)}</div>
          <div className="flex items-center gap-1.5 text-[11px] tabular-nums text-ink">
            <span className="h-2 w-2 rounded-full" style={{ backgroundColor: color }} aria-hidden />
            Close {fmtNum(hoverPoint.close)}
          </div>
        </div>
      )}
    </div>
  );
}
