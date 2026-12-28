"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Badge } from "@/components/ui/Badge";
import { cn, fmtDateIN, fmtNum } from "@/lib/format";
import {
  QUADRANT_META,
  clamp,
  quadrantTone,
  rrgChartLabel,
  sliceTrail,
  type RrgEntity,
  type TrailSlicePoint,
} from "@/lib/sectors";

export interface RrgView {
  cx: number;
  cy: number;
  span: number;
}

export interface RrgChartEntity extends RrgEntity {
  color: string;
  visible: boolean;
}

interface RrgChartProps {
  dates: string[];
  entities: RrgChartEntity[];
  asOfIdx: number;
  tail: number;
  autoSpan: number;
  selectedId: string | null;
  highlightId: string | null;
  showLabels: boolean;
  view: RrgView | null;
  onViewChange: (view: RrgView | null) => void;
  onSelect: (id: string | null) => void;
  onHighlight: (id: string | null) => void;
}

const VB = 720;
const X0 = 64;
const Y0 = 26;
const SIDE = 630;

export function limitRrgView(view: RrgView, autoSpan: number): RrgView {
  const span = clamp(view.span, autoSpan * 0.25, autoSpan * 4);
  const lim = autoSpan * 2;
  return {
    span,
    cx: clamp(view.cx, 100 - lim, 100 + lim),
    cy: clamp(view.cy, 100 - lim, 100 + lim),
  };
}

function pointerToViewBox(rect: DOMRect, clientX: number, clientY: number): { vx: number; vy: number } {
  return {
    vx: ((clientX - rect.left) / rect.width) * VB,
    vy: ((clientY - rect.top) / rect.height) * VB,
  };
}

interface HoverState {
  id: string;
  x: number;
  y: number;
  wrapW: number;
  wrapH: number;
}

export function RrgChart({
  dates,
  entities,
  asOfIdx,
  tail,
  autoSpan,
  selectedId,
  highlightId,
  showLabels,
  view,
  onViewChange,
  onSelect,
  onHighlight,
}: RrgChartProps) {
  const clipId = useId().replace(/:/g, "");
  const wrapRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [hover, setHover] = useState<HoverState | null>(null);
  const [dragging, setDragging] = useState(false);

  const autoView: RrgView = { cx: 100, cy: 100, span: autoSpan };
  const cur: RrgView = view ?? autoView;

  const currentViewRef = useRef(cur);
  currentViewRef.current = cur;
  const autoSpanRef = useRef(autoSpan);
  autoSpanRef.current = autoSpan;
  const onViewChangeRef = useRef(onViewChange);
  onViewChangeRef.current = onViewChange;

  const dragRef = useRef<{
    startX: number;
    startY: number;
    startView: RrgView;
    moved: boolean;
    pointerId: number;
  } | null>(null);
  const suppressClickRef = useRef(false);
  const hoverRef = useRef<HoverState | null>(null);
  hoverRef.current = hover;

  const sx = (v: number) => X0 + ((v - (cur.cx - cur.span)) / (2 * cur.span)) * SIDE;
  const sy = (v: number) => Y0 + ((cur.cy + cur.span - v) / (2 * cur.span)) * SIDE;

  const seriesList = useMemo(
    () =>
      entities
        .map((e) => ({ e, series: sliceTrail(e.trail, asOfIdx, tail) }))
        .filter((x) => x.series.length > 0),
    [entities, asOfIdx, tail],
  );

  const headsRef = useRef<
    Array<{ id: string; r: number; m: number; point: TrailSlicePoint; series: TrailSlicePoint[] }>
  >([]);
  headsRef.current = seriesList.map(({ e, series }) => {
    const head = series[series.length - 1];
    return { id: e.id, r: head.r, m: head.m, point: head, series };
  });

  // Wheel zoom needs a non-passive native listener so the page does not scroll while zooming.
  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const handler = (ev: WheelEvent) => {
      ev.preventDefault();
      const rect = el.getBoundingClientRect();
      const v = currentViewRef.current;
      const auto = autoSpanRef.current;
      const { vx, vy } = pointerToViewBox(rect, ev.clientX, ev.clientY);
      const r = v.cx - v.span + ((vx - X0) / SIDE) * 2 * v.span;
      const m = v.cy + v.span - ((vy - Y0) / SIDE) * 2 * v.span;
      const factor = Math.exp(clamp(ev.deltaY, -160, 160) * 0.0016);
      const newSpan = clamp(v.span * factor, auto * 0.25, auto * 4);
      if (Math.abs(newSpan - v.span) < 1e-6) return;
      const newCx = r - ((r - v.cx) * newSpan) / v.span;
      const newCy = m - ((m - v.cy) * newSpan) / v.span;
      onViewChangeRef.current(limitRrgView({ cx: newCx, cy: newCy, span: newSpan }, auto));
    };
    el.addEventListener("wheel", handler, { passive: false });
    return () => el.removeEventListener("wheel", handler);
  }, []);

  const handlePointerDown = (ev: React.PointerEvent<SVGSVGElement>) => {
    if (ev.button !== 0) return;
    dragRef.current = {
      startX: ev.clientX,
      startY: ev.clientY,
      startView: { ...currentViewRef.current },
      moved: false,
      pointerId: ev.pointerId,
    };
    setHover(null);
  };

  const handlePointerMove = (ev: React.PointerEvent<SVGSVGElement>) => {
    const el = svgRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const drag = dragRef.current;

    if (drag) {
      const dx = ev.clientX - drag.startX;
      const dy = ev.clientY - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) >= 4) {
        drag.moved = true;
        setDragging(true);
        // Capture only once a real drag begins so plain clicks still target markers/background.
        try {
          el.setPointerCapture(drag.pointerId);
        } catch {
          /* pointer capture is best-effort */
        }
      }
      if (drag.moved) {
        const plotPx = rect.width * (SIDE / VB);
        const unitsPerPx = (2 * drag.startView.span) / Math.max(1, plotPx);
        onViewChange(
          limitRrgView(
            {
              span: drag.startView.span,
              cx: drag.startView.cx - dx * unitsPerPx,
              cy: drag.startView.cy + dy * unitsPerPx,
            },
            autoSpanRef.current,
          ),
        );
        return;
      }
    }

    // Hover nearest head marker
    const px = ev.clientX - rect.left;
    const py = ev.clientY - rect.top;
    const vx = (px / rect.width) * VB;
    const vy = (py / rect.height) * VB;
    const v = currentViewRef.current;
    let best: { id: string; dist: number } | null = null;
    for (const h of headsRef.current) {
      const hx = X0 + ((h.r - (v.cx - v.span)) / (2 * v.span)) * SIDE;
      const hy = Y0 + ((v.cy + v.span - h.m) / (2 * v.span)) * SIDE;
      const d = Math.hypot(hx - vx, hy - vy);
      if (d <= 24 && (!best || d < best.dist)) best = { id: h.id, dist: d };
    }
    if (best) {
      const prev = hoverRef.current;
      if (!prev || prev.id !== best.id || Math.abs(prev.x - px) > 1 || Math.abs(prev.y - py) > 1) {
        setHover({ id: best.id, x: px, y: py, wrapW: rect.width, wrapH: rect.height });
      }
      onHighlight(best.id);
    } else if (hoverRef.current) {
      setHover(null);
      onHighlight(null);
    }
  };

  const endDrag = (ev: React.PointerEvent<SVGSVGElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (!drag) return;
    if (drag.moved) {
      try {
        ev.currentTarget.releasePointerCapture(drag.pointerId);
      } catch {
        /* ignore */
      }
      suppressClickRef.current = true;
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 40);
    }
    setDragging(false);
  };

  const handlePointerLeave = () => {
    if (!dragRef.current) {
      setHover(null);
      onHighlight(null);
    }
  };

  const handleSvgClick = () => {
    if (suppressClickRef.current) return;
    onSelect(null);
  };

  const handleHeadClick = (ev: React.MouseEvent, id: string) => {
    ev.stopPropagation();
    if (suppressClickRef.current) return;
    onSelect(selectedId === id ? null : id);
  };

  const emphasisId = selectedId ?? highlightId;
  const ordered = useMemo(() => {
    return [...seriesList].sort((a, b) => {
      const ae = a.e.id === emphasisId ? 1 : 0;
      const be = b.e.id === emphasisId ? 1 : 0;
      if (ae !== be) return ae - be;
      return a.e.id.localeCompare(b.e.id);
    });
  }, [seriesList, emphasisId]);

  // Grid lines and tick labels follow the panned/zoomed centre, not a fixed 100.
  const xTicks = [-1, -0.5, 0, 0.5, 1].map((t) => cur.cx + t * cur.span);
  const yTicks = [-1, -0.5, 0, 0.5, 1].map((t) => cur.cy + t * cur.span);
  const step = cur.span / 2;
  const tickDecimals = step >= 2 ? 0 : step >= 0.5 ? 1 : 2;

  const hoverEntry = hover ? headsRef.current.find((h) => h.id === hover.id) : undefined;
  const hoverEntity = hoverEntry ? entities.find((e) => e.id === hoverEntry.id) : undefined;
  const hoverHead = hoverEntry ? hoverEntry.point : null;
  const tooltipLeft = hover ? Math.max(6, Math.min(hover.x + 14, hover.wrapW - 216)) : 0;
  const tooltipTop = hover && hoverHead ? Math.max(4, Math.min(hover.y - 24, hover.wrapH - 150)) : 0;

  return (
    <div ref={wrapRef} className="relative mx-auto w-full max-w-[820px] select-none">
      <svg
        ref={svgRef}
        viewBox={`0 0 ${VB} ${VB}`}
        role="img"
        aria-label="Relative Rotation Graph: RS-Ratio versus RS-Momentum with quadrant trails"
        className={cn(
          "block h-auto w-full touch-pan-y rounded-xl",
          dragging ? "cursor-grabbing" : "cursor-grab",
        )}
        onClick={handleSvgClick}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onPointerLeave={handlePointerLeave}
        onDoubleClick={() => onViewChange(null)}
      >
        <defs>
          <clipPath id={clipId}>
            <rect x={X0} y={Y0} width={SIDE} height={SIDE} />
          </clipPath>
        </defs>

        {/* Plot background + quadrant tints */}
        <rect
          x={X0}
          y={Y0}
          width={SIDE}
          height={SIDE}
          fill="var(--surface-2)"
          stroke="var(--line)"
        />
        <rect
          x={sx(100)}
          y={Y0}
          width={Math.max(0, X0 + SIDE - sx(100))}
          height={Math.max(0, sy(100) - Y0)}
          fill={QUADRANT_META.Leading.color}
          fillOpacity={0.07}
          pointerEvents="none"
        />
        <rect
          x={sx(100)}
          y={sy(100)}
          width={Math.max(0, X0 + SIDE - sx(100))}
          height={Math.max(0, Y0 + SIDE - sy(100))}
          fill={QUADRANT_META.Weakening.color}
          fillOpacity={0.07}
          pointerEvents="none"
        />
        <rect
          x={X0}
          y={sy(100)}
          width={Math.max(0, sx(100) - X0)}
          height={Math.max(0, Y0 + SIDE - sy(100))}
          fill={QUADRANT_META.Lagging.color}
          fillOpacity={0.07}
          pointerEvents="none"
        />
        <rect
          x={X0}
          y={Y0}
          width={Math.max(0, sx(100) - X0)}
          height={Math.max(0, sy(100) - Y0)}
          fill={QUADRANT_META.Improving.color}
          fillOpacity={0.07}
          pointerEvents="none"
        />

        {/* Grid lines */}
        <g pointerEvents="none" clipPath={`url(#${clipId})`}>
          {xTicks.map((v, i) => (
            <line
              key={`gx-${i}`}
              x1={sx(v)}
              x2={sx(v)}
              y1={Y0}
              y2={Y0 + SIDE}
              stroke="var(--grid)"
              strokeDasharray="3 5"
            />
          ))}
          {yTicks.map((v, i) => (
            <line
              key={`gy-${i}`}
              x1={X0}
              x2={X0 + SIDE}
              y1={sy(v)}
              y2={sy(v)}
              stroke="var(--grid)"
              strokeDasharray="3 5"
            />
          ))}
        </g>

        {/* Quadrant labels */}
        <g pointerEvents="none" fontSize={11} fontWeight={700} letterSpacing="0.12em">
          <text x={X0 + SIDE - 12} y={Y0 + 22} textAnchor="end" fill={QUADRANT_META.Leading.color}>
            LEADING
          </text>
          <text x={X0 + SIDE - 12} y={Y0 + SIDE - 12} textAnchor="end" fill={QUADRANT_META.Weakening.color}>
            WEAKENING
          </text>
          <text x={X0 + 12} y={Y0 + SIDE - 12} fill={QUADRANT_META.Lagging.color}>
            LAGGING
          </text>
          <text x={X0 + 12} y={Y0 + 22} fill={QUADRANT_META.Improving.color}>
            IMPROVING
          </text>
        </g>

        {/* Trails */}
        <g clipPath={`url(#${clipId})`}>
          {ordered.map(({ e, series }) => {
            const isEmphasis = e.id === emphasisId;
            const dimmed = emphasisId !== null && !isEmphasis;
            const opacity = dimmed ? 0.12 : isEmphasis ? 1 : 0.82;
            const width = isEmphasis ? 3.2 : 2.1;
            const head = series[series.length - 1];
            const hx = sx(head.r);
            const hy = sy(head.m);
            const label = rrgChartLabel(e);
            const showLabel = showLabels || isEmphasis;
            return (
              <g key={e.id} opacity={opacity} data-entity={e.id}>
                {series.length >= 2 && (
                  <polyline
                    fill="none"
                    stroke={e.color}
                    strokeWidth={width}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    points={series.map((p) => `${sx(p.r).toFixed(1)},${sy(p.m).toFixed(1)}`).join(" ")}
                    pointerEvents="none"
                  />
                )}
                {series.length >= 2 &&
                  series.slice(0, -1).map((p, i) => {
                    // Subtle dots fading toward the tail start (only the last 5 intermediate points)
                    const age = series.length - 2 - i;
                    if (age > 4) return null;
                    return (
                      <circle
                        key={`dot-${i}`}
                        cx={sx(p.r)}
                        cy={sy(p.m)}
                        r={1.5}
                        fill={e.color}
                        fillOpacity={0.45}
                        pointerEvents="none"
                      />
                    );
                  })}
                <circle
                  cx={hx}
                  cy={hy}
                  r={isEmphasis ? 7 : 5.6}
                  fill={e.color}
                  stroke="var(--surface)"
                  strokeWidth={2}
                  onClick={(ev) => handleHeadClick(ev, e.id)}
                  onPointerEnter={() => onHighlight(e.id)}
                  style={{ cursor: "pointer" }}
                />
                {isEmphasis && (
                  <circle
                    cx={hx}
                    cy={hy}
                    r={12}
                    fill="none"
                    stroke={e.color}
                    strokeWidth={1.6}
                    strokeOpacity={0.55}
                    pointerEvents="none"
                  />
                )}
                {showLabel && (
                  <text
                    x={hx + (hx > X0 + SIDE - 120 ? -10 : 10)}
                    y={hy + (hy < Y0 + 22 ? 16 : -9)}
                    textAnchor={hx > X0 + SIDE - 120 ? "end" : "start"}
                    fontSize={12}
                    fontWeight={isEmphasis ? 700 : 600}
                    fill="var(--ink)"
                    stroke="var(--surface-2)"
                    strokeWidth={3.2}
                    paintOrder="stroke"
                    pointerEvents="none"
                  >
                    {label}
                  </text>
                )}
              </g>
            );
          })}
        </g>

        {/* Center axes */}
        <g pointerEvents="none">
          <line
            x1={sx(100)}
            x2={sx(100)}
            y1={Y0}
            y2={Y0 + SIDE}
            stroke="var(--line-strong)"
            strokeWidth={1.2}
          />
          <line
            x1={X0}
            x2={X0 + SIDE}
            y1={sy(100)}
            y2={sy(100)}
            stroke="var(--line-strong)"
            strokeWidth={1.2}
          />
        </g>

        {/* Ticks */}
        <g pointerEvents="none" fontSize={11} fill="var(--subtle)" className="tabular-nums">
          {xTicks.map((v, i) => (
            <text key={`tx-${i}`} x={sx(v)} y={Y0 + SIDE + 19} textAnchor="middle">
              {fmtNum(v, tickDecimals)}
            </text>
          ))}
          {yTicks.map((v, i) => (
            <text key={`ty-${i}`} x={X0 - 8} y={sy(v) + 4} textAnchor="end">
              {fmtNum(v, tickDecimals)}
            </text>
          ))}
          <text x={X0 + SIDE / 2} y={Y0 + SIDE + 46} textAnchor="middle" fontSize={11} fill="var(--muted)">
            RS-Ratio → (relative strength level vs 100)
          </text>
          <text
            transform={`translate(17 ${Y0 + SIDE / 2}) rotate(-90)`}
            textAnchor="middle"
            fontSize={11}
            fill="var(--muted)"
          >
            ← RS-Momentum (vs 100)
          </text>
        </g>

        {seriesList.length === 0 && (
          <text
            x={X0 + SIDE / 2}
            y={Y0 + SIDE / 2 - 12}
            textAnchor="middle"
            fontSize={13}
            fill="var(--muted)"
            pointerEvents="none"
          >
            No valid RRG points in this window yet
          </text>
        )}
      </svg>

      {/* Hover tooltip */}
      {hover && hoverEntity && hoverHead && (
        <div
          className="pointer-events-none absolute z-20 w-[204px] rounded-xl border border-line bg-surface p-3 text-[11px] shadow-lg"
          style={{ left: tooltipLeft, top: tooltipTop }}
        >
          <div className="flex items-center gap-1.5">
            <span
              className="h-2 w-2 shrink-0 rounded-full"
              style={{ backgroundColor: hoverEntity.color }}
              aria-hidden
            />
            <span className="truncate text-[12px] font-semibold text-ink">{hoverEntity.label}</span>
          </div>
          <div className="mt-0.5 text-[10px] text-subtle">
            {fmtDateIN(dates[hoverHead.idx])} · tail {hoverEntry?.series.length ?? 0} pt
            {(hoverEntry?.series.length ?? 0) === 1 ? "" : "s"}
          </div>
          <div className="mt-2 grid grid-cols-2 gap-1.5 tabular-nums">
            <div className="rounded-lg bg-surface-muted px-2 py-1.5">
              <div className="text-[9px] font-semibold uppercase tracking-[0.1em] text-subtle">
                RS-Ratio
              </div>
              <div className="text-[13px] font-semibold text-ink">{fmtNum(hoverHead.r, 2)}</div>
            </div>
            <div className="rounded-lg bg-surface-muted px-2 py-1.5">
              <div className="text-[9px] font-semibold uppercase tracking-[0.1em] text-subtle">
                RS-Mom
              </div>
              <div className="text-[13px] font-semibold text-ink">{fmtNum(hoverHead.m, 2)}</div>
            </div>
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <Badge tone={quadrantTone(hoverHead.q)} dot>
              {hoverHead.q ?? "Warm-up"}
            </Badge>
            {hoverEntity.note && (
              <span className="truncate text-[10px] text-subtle">{hoverEntity.note}</span>
            )}
          </div>
          {hoverEntry && hoverEntry.series.length >= 2 && (
            <div className="mt-1.5 text-[10px] tabular-nums text-muted">
              Tail change: ratio{" "}
              {`${hoverHead.r - hoverEntry.series[0].r >= 0 ? "+" : ""}${fmtNum(hoverHead.r - hoverEntry.series[0].r, 2)}`}{" "}
              · momentum{" "}
              {`${hoverHead.m - hoverEntry.series[0].m >= 0 ? "+" : ""}${fmtNum(hoverHead.m - hoverEntry.series[0].m, 2)}`}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
