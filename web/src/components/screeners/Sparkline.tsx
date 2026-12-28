"use client";

import { useId } from "react";
import { cn } from "@/lib/format";

/**
 * Tiny SVG sparkline of the last 60 split/bonus-adjusted closes (ind_v1.1).
 * Green when the period ends higher than it started, red otherwise.
 */
export function Sparkline({
  values,
  width = 84,
  height = 28,
  className,
  strokeWidth = 1.4,
  showArea = true,
}: {
  values: number[];
  width?: number;
  height?: number;
  className?: string;
  strokeWidth?: number;
  showArea?: boolean;
}) {
  const uid = useId().replace(/[:]/g, "");
  if (!values || values.length < 2) {
    return (
      <span
        className={cn("inline-block rounded border border-dashed border-line", className)}
        style={{ width, height }}
        title="Needs at least 2 sessions"
        aria-hidden
      />
    );
  }
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const pad = strokeWidth + 0.8;
  const w = width;
  const h = height;
  const pts = values.map((v, i) => {
    const x = pad + (i / (values.length - 1)) * (w - pad * 2);
    const y = pad + (1 - (v - min) / span) * (h - pad * 2);
    return [Number(x.toFixed(2)), Number(y.toFixed(2))] as const;
  });
  const line = pts.map(([x, y], i) => `${i === 0 ? "M" : "L"}${x},${y}`).join(" ");
  const up = values[values.length - 1] >= values[0];
  const color = up ? "var(--pos)" : "var(--neg)";
  const area = `${line} L${pts[pts.length - 1][0]},${h} L${pts[0][0]},${h} Z`;
  const first = values[0];
  const last = values[values.length - 1];
  const pct = first > 0 ? ((last / first - 1) * 100).toFixed(1) : null;

  return (
    <svg
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      className={cn("block shrink-0 overflow-visible", className)}
      role="img"
      aria-label={`60-session adjusted price sparkline, ${up ? "up" : "down"}${pct !== null ? ` ${pct}%` : ""}`}
    >
      <title>{`60-session adjusted trend: ${up ? "+" : ""}${pct ?? "—"}% (${values.length} sessions)`}</title>
      {showArea && (
        <>
          <defs>
            <linearGradient id={`spk-${uid}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity="0.22" />
              <stop offset="100%" stopColor={color} stopOpacity="0" />
            </linearGradient>
          </defs>
          <path d={area} fill={`url(#spk-${uid})`} stroke="none" />
        </>
      )}
      <path d={line} fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
