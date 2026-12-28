"use client";

import { useMemo, useRef, useState, type MouseEvent } from "react";
import { CHART_RANGES } from "@/lib/stocks";
import type { StockOhlcBar } from "@/lib/stocks-server";
import { cn, fmtDateIN, fmtInt, fmtNum } from "@/lib/format";

/* Layout constants (viewBox units) */
const W = 960;
const H = 430;
const PLOT_L = 10;
const PLOT_R = 882;
const PRICE_T = 14;
const PRICE_B = 300;
const VOL_T = 322;
const VOL_B = 396;
const AXIS_Y = 418;

function sma(values: number[], period: number): Array<number | null> {
  const out: Array<number | null> = new Array(values.length).fill(null);
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

function fmtAxisDate(iso: string, long: boolean): string {
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: long ? "2-digit" : undefined,
    timeZone: "UTC",
  }).format(d);
}

const MA_STYLES = [
  { key: "sma20", label: "20 DMA", period: 20, color: "var(--brand)" },
  { key: "sma50", label: "50 DMA", period: 50, color: "var(--warn)" },
  { key: "sma200", label: "200 DMA", period: 200, color: "var(--plum)" },
] as const;

export function PriceChart({
  bars,
  symbol,
  initialRange = "1y",
}: {
  bars: StockOhlcBar[];
  symbol: string;
  initialRange?: string;
}) {
  const [range, setRange] = useState(initialRange);
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const full = useMemo(() => {
    const closes = bars.map((b) => b.c);
    return {
      sma20: sma(closes, 20),
      sma50: sma(closes, 50),
      sma200: sma(closes, 200),
    };
  }, [bars]);

  const rangeDef = CHART_RANGES.find((r) => r.key === range) ?? CHART_RANGES[2];
  const startIdx = Math.max(0, bars.length - rangeDef.sessions);
  const view = bars.slice(startIdx);
  const n = view.length;

  if (n < 2) {
    return (
      <div className="flex h-[240px] items-center justify-center rounded-lg border border-dashed border-line bg-surface-2 px-6 text-center text-xs text-muted">
        Not enough stored sessions to draw a chart for {symbol} — at least 2 trading days are
        needed, and the series appears once prices are loaded.
      </div>
    );
  }

  const step = (PLOT_R - PLOT_L) / n;
  const bodyW = Math.max(1, Math.min(9, step * 0.62));
  const xCenter = (i: number) => PLOT_L + (i + 0.5) * step;

  // Visible MAs
  const maSeries = MA_STYLES.map((m) => ({
    ...m,
    values: full[m.key].slice(startIdx),
  }));

  // Y domain
  let lo = Infinity;
  let hi = -Infinity;
  for (const b of view) {
    if (b.l < lo) lo = b.l;
    if (b.h > hi) hi = b.h;
  }
  for (const m of maSeries) {
    for (const v of m.values) {
      if (v === null) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  const pad = (hi - lo || hi * 0.02 || 1) * 0.06;
  const yMin = lo - pad;
  const yMax = hi + pad;
  const y = (v: number) => PRICE_T + (1 - (v - yMin) / (yMax - yMin)) * (PRICE_B - PRICE_T);

  // Price grid
  const gridTicks = 5;
  const priceTicks = Array.from({ length: gridTicks }, (_, k) => yMin + ((k + 0.5) / gridTicks) * (yMax - yMin));

  // Date ticks
  const longDates = n > 126;
  const tickCount = Math.min(6, n);
  const dateTickIdx = Array.from({ length: tickCount }, (_, k) =>
    Math.round((k / (tickCount - 1 || 1)) * (n - 1)),
  );

  // Volume
  const maxVol = Math.max(...view.map((b) => b.v), 1);
  const volY = (v: number) => VOL_B - (v / maxVol) * (VOL_B - VOL_T);

  const pathFor = (values: Array<number | null>): string => {
    let d = "";
    let pen = false;
    values.forEach((v, i) => {
      if (v === null || !Number.isFinite(v)) {
        pen = false;
        return;
      }
      const yy = y(v);
      if (yy < PRICE_T - 40 || yy > PRICE_B + 40) {
        pen = false;
        return;
      }
      d += `${pen ? "L" : "M"}${xCenter(i).toFixed(1)},${yy.toFixed(1)} `;
      pen = true;
    });
    return d.trim();
  };

  const hoverIdx = hover !== null && hover >= 0 && hover < n ? hover : null;
  const focus = hoverIdx !== null ? hoverIdx : n - 1;
  const fb = view[focus];
  const prev = focus > 0 ? view[focus - 1] : null;
  const focusChange = prev && prev.c > 0 ? (fb.c / prev.c - 1) * 100 : null;
  const maAtFocus = maSeries.map((m) => ({ ...m, value: m.values[focus] }));

  const onMove = (ev: MouseEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const x = ((ev.clientX - rect.left) / rect.width) * W;
    const idx = Math.floor((x - PLOT_L) / step);
    if (idx < 0 || idx >= n) {
      setHover(null);
      return;
    }
    setHover(idx);
  };

  return (
    <div>
      {/* Range + legend */}
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
          {MA_STYLES.map((m) => (
            <span key={m.key} className="inline-flex items-center gap-1.5">
              <span className="inline-block h-[3px] w-4 rounded-full" style={{ background: m.color }} aria-hidden />
              {m.label}
            </span>
          ))}
          <span className="text-subtle">· split/bonus-adjusted prices</span>
        </div>
        <div role="group" aria-label="Chart range" className="flex items-center gap-0.5 rounded-full border border-line bg-surface p-0.5">
          {CHART_RANGES.map((r) => (
            <button
              key={r.key}
              type="button"
              onClick={() => {
                setRange(r.key);
                setHover(null);
              }}
              aria-pressed={range === r.key}
              className={cn(
                "focus-ring rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors",
                range === r.key ? "bg-ink text-bg" : "text-muted hover:text-ink",
              )}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      {/* OHLC readout */}
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-line bg-surface-2 px-3 py-2 text-[11.5px]">
        <span className="font-semibold tabular-nums text-ink">{fmtDateIN(fb.d)}</span>
        {(
          [
            ["O", fmtNum(fb.o, 2)],
            ["H", fmtNum(fb.h, 2)],
            ["L", fmtNum(fb.l, 2)],
            ["C", fmtNum(fb.c, 2)],
          ] as const
        ).map(([k, v]) => (
          <span key={k} className="text-muted">
            <span className="mr-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-subtle">{k}</span>
            <span className="tabular-nums text-ink">{v}</span>
          </span>
        ))}
        {focusChange !== null && (
          <span className={cn("font-medium tabular-nums", focusChange > 0 ? "text-pos" : focusChange < 0 ? "text-neg" : "text-muted")}>
            {focusChange > 0 ? "+" : ""}
            {focusChange.toFixed(2)}%
          </span>
        )}
        <span className="text-muted">
          <span className="mr-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-subtle">Vol</span>
          <span className="tabular-nums text-ink">{fmtInt(fb.v)}</span>
        </span>
        {maAtFocus.map((m) =>
          m.value !== null ? (
            <span key={m.key} className="hidden text-muted sm:inline" style={{ color: m.color }}>
              {m.label} <span className="tabular-nums">{fmtNum(m.value, 2)}</span>
            </span>
          ) : null,
        )}
        <span className="ml-auto text-[10px] text-subtle">
          {view.length} sessions · since {fmtDateIN(view[0].d)}
        </span>
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="block h-auto w-full cursor-crosshair select-none"
        role="img"
        aria-label={`${symbol} ${rangeDef.label} candlestick chart with 20, 50 and 200-day moving averages and volume, ${view.length} sessions from ${view[0].d} to ${view[n - 1].d}`}
        onMouseMove={onMove}
        onMouseLeave={() => setHover(null)}
      >
        {/* Price grid */}
        {priceTicks.map((t, i) => (
          <g key={i}>
            <line x1={PLOT_L} x2={PLOT_R} y1={y(t)} y2={y(t)} stroke="var(--border)" strokeWidth={1} strokeDasharray={i === 0 ? undefined : "3 4"} />
            <text x={PLOT_R + 6} y={y(t) + 3.5} fontSize={10.5} fill="var(--subtle)" className="tabular-nums">
              {fmtNum(t, t >= 1000 ? 0 : 2)}
            </text>
          </g>
        ))}

        {/* Volume pane background */}
        <line x1={PLOT_L} x2={PLOT_R} y1={VOL_T - 6} y2={VOL_T - 6} stroke="var(--border)" strokeWidth={1} />
        <text x={PLOT_L} y={VOL_T + 6} fontSize={9.5} fill="var(--subtle)" fontWeight={600} letterSpacing="0.08em">
          VOLUME
        </text>

        {/* Volume bars */}
        {view.map((b, i) => {
          const up = b.c >= b.o;
          const top = volY(b.v);
          return (
            <rect
              key={`v-${b.d}`}
              x={xCenter(i) - bodyW / 2}
              y={top}
              width={bodyW}
              height={Math.max(0.5, VOL_B - top)}
              fill={up ? "var(--pos)" : "var(--neg)"}
              opacity={0.38}
            />
          );
        })}

        {/* Candles */}
        {view.map((b, i) => {
          const up = b.c >= b.o;
          const color = up ? "var(--pos)" : "var(--neg)";
          const cx = xCenter(i);
          const yOpen = y(b.o);
          const yClose = y(b.c);
          const top = Math.min(yOpen, yClose);
          const h = Math.max(1, Math.abs(yClose - yOpen));
          return (
            <g key={`c-${b.d}`}>
              <line x1={cx} x2={cx} y1={y(b.h)} y2={y(b.l)} stroke={color} strokeWidth={Math.min(1.4, Math.max(0.8, step * 0.16))} />
              <rect x={cx - bodyW / 2} y={top} width={bodyW} height={h} fill={color} />
            </g>
          );
        })}

        {/* Moving averages */}
        {maSeries.map((m) => {
          const d = pathFor(m.values);
          if (!d) return null;
          return <path key={m.key} d={d} fill="none" stroke={m.color} strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />;
        })}

        {/* Date axis */}
        {dateTickIdx.map((idx, k) => (
          <text
            key={`d-${idx}-${k}`}
            x={Math.min(PLOT_R - 2, Math.max(PLOT_L + 22, xCenter(idx)))}
            y={AXIS_Y}
            fontSize={10.5}
            fill="var(--subtle)"
            textAnchor={k === 0 ? "start" : k === dateTickIdx.length - 1 ? "end" : "middle"}
          >
            {fmtAxisDate(view[idx].d, longDates)}
          </text>
        ))}

        {/* Hover crosshair */}
        {hoverIdx !== null && (
          <>
            <line x1={xCenter(hoverIdx)} x2={xCenter(hoverIdx)} y1={PRICE_T} y2={VOL_B} stroke="var(--subtle)" strokeWidth={1} strokeDasharray="3 3" />
            <line x1={PLOT_L} x2={PLOT_R} y1={y(fb.c)} y2={y(fb.c)} stroke="var(--subtle)" strokeWidth={1} strokeDasharray="3 3" opacity={0.7} />
            <rect x={PLOT_R + 2} y={y(fb.c) - 9} width={PLOT_R + 74 - (PLOT_R + 2)} height={18} rx={3} fill="var(--ink)" />
            <text x={PLOT_R + 8} y={y(fb.c) + 3.5} fontSize={10.5} fill="var(--bg)" className="tabular-nums" fontWeight={600}>
              {fmtNum(fb.c, 2)}
            </text>
          </>
        )}

        {/* Transparent hit area */}
        <rect x={PLOT_L} y={PRICE_T} width={PLOT_R - PLOT_L} height={VOL_B - PRICE_T} fill="transparent" />
      </svg>
    </div>
  );
}
