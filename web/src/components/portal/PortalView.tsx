"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn, fmtDateShortIN, fmtNum, fmtPct } from "@/lib/format";
import type {
  PortalChartPayload,
  PortalSymbolRow,
  PortalUniverseKind,
  PortalUniverseOptions,
} from "@/lib/map-portal";

const RANGES = [
  { key: "3m", label: "3M", sessions: 63 },
  { key: "6m", label: "6M", sessions: 126 },
  { key: "1y", label: "1Y", sessions: 252 },
  { key: "all", label: "All", sessions: 100_000 },
] as const;
type RangeKey = (typeof RANGES)[number]["key"];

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

function pathFrom(
  values: Array<number | null>,
  x: (i: number) => number,
  y: (v: number) => number,
): string {
  let d = "";
  let pen = false;
  values.forEach((v, i) => {
    if (v === null || !Number.isFinite(v)) {
      pen = false;
      return;
    }
    d += `${pen ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
    pen = true;
  });
  return d;
}

/** Dependency-free SVG: adj-close line + 20/50/200 DMA + volume + RS-rank subplot. */
function PortalChart({ chart, range }: { chart: PortalChartPayload; range: RangeKey }) {
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const model = useMemo(() => {
    const closes = chart.bars.map((b) => b[1]);
    const dmas = { d20: sma(closes, 20), d50: sma(closes, 50), d200: sma(closes, 200) };
    const sessions = RANGES.find((r) => r.key === range)?.sessions ?? 252;
    const start = Math.max(0, chart.bars.length - sessions);
    const bars = chart.bars.slice(start);
    const slice = (a: Array<number | null>) => a.slice(start);
    const priceVals = bars.map((b) => b[1]);
    for (const d of [dmas.d20, dmas.d50, dmas.d200]) {
      for (const v of slice(d)) if (v !== null) priceVals.push(v);
    }
    const lo = Math.min(...priceVals);
    const hi = Math.max(...priceVals);
    const pad = (hi - lo) * 0.06 || hi * 0.02 || 1;
    const volMax = Math.max(...bars.map((b) => b[2]), 1);
    return {
      bars,
      closes: priceVals.slice(0, bars.length),
      d20: slice(dmas.d20),
      d50: slice(dmas.d50),
      d200: slice(dmas.d200),
      rs: bars.map((b) => b[3]),
      lo: lo - pad,
      hi: hi + pad,
      volMax,
    };
  }, [chart, range]);

  const W = 960;
  const H = 470;
  const L = 10;
  const R = 884;
  const PT = 14;
  const PB = 290;
  const VT = 306;
  const VB = 362;
  const RT = 378;
  const RB = 438;
  const n = model.bars.length;
  const x = (i: number) => L + (n <= 1 ? 0 : (i / (n - 1)) * (R - L));
  const yP = (v: number) => PT + (1 - (v - model.lo) / (model.hi - model.lo)) * (PB - PT);
  const yRs = (v: number) => RT + (1 - Math.max(0, Math.min(99, v)) / 99) * (RB - RT);
  const barW = Math.max(1, ((R - L) / Math.max(n, 1)) * 0.7);
  const up = n > 1 && model.bars[n - 1][1] >= model.bars[0][1];
  const hoverBar = hover !== null ? model.bars[hover] : null;

  if (!n) return <p className="py-16 text-center text-sm text-muted">No price history stored for {chart.symbol}.</p>;

  return (
    <div>
      <div className="mb-1 flex h-5 flex-wrap items-center gap-x-4 text-xs text-muted" aria-live="polite">
        {hoverBar ? (
          <>
            <span className="font-medium text-ink">{fmtDateShortIN(hoverBar[0])}</span>
            <span>Close ₹{fmtNum(hoverBar[1])}</span>
            <span>RS {fmtNum(hoverBar[3], 0)}</span>
          </>
        ) : (
          <>
            <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-brand" />20 DMA</span>
            <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-warn" />50 DMA</span>
            <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-plum" />200 DMA</span>
            <span>RS rank (0–99) below volume</span>
          </>
        )}
      </div>
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        className="w-full"
        role="img"
        aria-label={`${chart.symbol} price chart, ${range}`}
        onMouseMove={(e) => {
          const box = svgRef.current?.getBoundingClientRect();
          if (!box) return;
          const px = ((e.clientX - box.left) / box.width) * W;
          const i = Math.round(((px - L) / (R - L)) * (n - 1));
          setHover(Math.max(0, Math.min(n - 1, i)));
        }}
        onMouseLeave={() => setHover(null)}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((f) => {
          const v = model.lo + f * (model.hi - model.lo);
          const yy = yP(v);
          return (
            <g key={f}>
              <line x1={L} x2={R} y1={yy} y2={yy} stroke="var(--line)" strokeWidth="1" />
              <text x={R + 6} y={yy + 4} fontSize="11" fill="var(--subtle)">
                {fmtNum(v, v >= 1000 ? 0 : 1)}
              </text>
            </g>
        );
        })}
        {model.bars.map((b, i) => {
          const vh = (b[2] / model.volMax) * (VB - VT);
          const prev = i > 0 ? model.bars[i - 1][1] : b[1];
          return (
            <rect
              key={b[0]}
              x={x(i) - barW / 2}
              y={VB - vh}
              width={barW}
              height={vh}
              fill={b[1] >= prev ? "var(--pos)" : "var(--neg)"}
              opacity="0.45"
            />
          );
        })}
        <path d={pathFrom(model.d200, x, yP)} fill="none" stroke="var(--plum)" strokeWidth="1.4" />
        <path d={pathFrom(model.d50, x, yP)} fill="none" stroke="var(--warn)" strokeWidth="1.4" />
        <path d={pathFrom(model.d20, x, yP)} fill="none" stroke="var(--brand)" strokeWidth="1.2" opacity="0.85" />
        <path
          d={pathFrom(model.bars.map((b) => b[1]), x, yP)}
          fill="none"
          stroke={up ? "var(--pos)" : "var(--neg)"}
          strokeWidth="1.8"
        />
        <line x1={L} x2={R} y1={yRs(50)} y2={yRs(50)} stroke="var(--line)" strokeDasharray="3 3" />
        <path d={pathFrom(model.rs, x, yRs)} fill="none" stroke="var(--brand)" strokeWidth="1.4" />
        <text x={R + 6} y={yRs(99) + 4} fontSize="11" fill="var(--subtle)">RS 99</text>
        <text x={R + 6} y={yRs(0) + 4} fontSize="11" fill="var(--subtle)">0</text>
        {hover !== null && (
          <line x1={x(hover)} x2={x(hover)} y1={PT} y2={RB} stroke="var(--subtle)" strokeDasharray="2 3" />
        )}
        {[0, Math.floor((n - 1) / 2), n - 1].map((i) => (
          <text key={i} x={x(i)} y={H - 8} fontSize="11" fill="var(--subtle)" textAnchor="middle">
            {fmtDateShortIN(model.bars[i][0])}
          </text>
        ))}
      </svg>
    </div>
  );
}

interface UniverseSelection {
  kind: PortalUniverseKind;
  id: string;
  label: string;
}

export function PortalView({
  options,
  initialUniverse,
  initialSymbols,
  initialChart,
}: {
  options: PortalUniverseOptions;
  initialUniverse: UniverseSelection;
  initialSymbols: PortalSymbolRow[];
  initialChart: PortalChartPayload | null;
}) {
  const [selection, setSelection] = useState<UniverseSelection>(initialUniverse);
  const [symbols, setSymbols] = useState<PortalSymbolRow[]>(initialSymbols);
  const [index, setIndex] = useState(0);
  const [chart, setChart] = useState<PortalChartPayload | null>(initialChart);
  const [range, setRange] = useState<RangeKey>("1y");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [watchMsg, setWatchMsg] = useState<string | null>(null);
  const chartCache = useRef(new Map<string, PortalChartPayload>());
  if (initialChart && !chartCache.current.has(initialChart.symbol)) {
    chartCache.current.set(initialChart.symbol, initialChart);
  }

  const current = symbols[index] ?? null;

  const loadChart = useCallback(async (symbol: string) => {
    const cached = chartCache.current.get(symbol);
    if (cached) {
      setChart(cached);
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`/api/portal?part=chart&symbol=${encodeURIComponent(symbol)}`);
      const body = (await res.json()) as PortalChartPayload & { error?: string };
      if (!res.ok) throw new Error(body.error ?? `Chart request failed (${res.status})`);
      chartCache.current.set(symbol, body);
      setChart(body);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load chart.");
    } finally {
      setLoading(false);
    }
  }, []);

  // Load current symbol's chart; prefetch the next one for instant flipping.
  useEffect(() => {
    if (!current) return;
    if (chart?.symbol !== current.symbol) void loadChart(current.symbol);
    const next = symbols[index + 1];
    if (next && !chartCache.current.has(next.symbol)) {
      void fetch(`/api/portal?part=chart&symbol=${encodeURIComponent(next.symbol)}`)
        .then((r) => (r.ok ? r.json() : null))
        .then((body: PortalChartPayload | null) => {
          if (body) chartCache.current.set(body.symbol, body);
        })
        .catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [current?.symbol, index, symbols]);

  const step = useCallback(
    (delta: number) => {
      setWatchMsg(null);
      setIndex((i) => Math.max(0, Math.min(symbols.length - 1, i + delta)));
    },
    [symbols.length],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName)) return;
      if (e.key === "ArrowRight" || e.key === "j" || e.key === " ") {
        e.preventDefault();
        step(1);
      } else if (e.key === "ArrowLeft" || e.key === "k") {
        e.preventDefault();
        step(-1);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step]);

  const changeUniverse = async (value: string) => {
    const [kind, ...rest] = value.split(":");
    const id = rest.join(":");
    const pool =
      kind === "index" ? options.indices : kind === "sector" ? options.sectors : options.presets;
    const label =
      kind === "watchlist" ? "My watchlist" : (pool.find((o) => o.id === id)?.label ?? id);
    setSelection({ kind: kind as PortalUniverseKind, id, label });
    setIndex(0);
    setWatchMsg(null);
    setLoading(true);
    try {
      let rows: PortalSymbolRow[];
      if (kind === "watchlist") {
        const res = await fetch("/api/watchlist");
        const body = (await res.json()) as {
          items?: Array<Record<string, unknown>>;
          error?: string;
        };
        if (!res.ok) throw new Error(body.error ?? "Could not load watchlist.");
        rows = (body.items ?? []).map((it) => ({
          symbol: String(it.symbol),
          company_name: String(it.company_name ?? ""),
          sector_name: (it.sector_name as string | null) ?? null,
          close: typeof it.close === "number" ? it.close : null,
          ret_1d: typeof it.ret_1d === "number" ? it.ret_1d : null,
          rs_rank: typeof it.rs_rank === "number" ? it.rs_rank : null,
        }));
      } else {
        const res = await fetch(
          `/api/portal?part=universe&kind=${kind}&id=${encodeURIComponent(id)}`,
        );
        const body = (await res.json()) as { symbols?: PortalSymbolRow[]; error?: string };
        if (!res.ok) throw new Error(body.error ?? "Could not load universe.");
        rows = body.symbols ?? [];
      }
      setSymbols(rows);
      setError(rows.length ? null : "No symbols in this universe yet.");
    } catch (err) {
      setSymbols([]);
      setError(err instanceof Error ? err.message : "Could not load universe.");
    } finally {
      setLoading(false);
    }
  };

  const addToWatchlist = async () => {
    if (!current) return;
    setWatchMsg(null);
    try {
      const res = await fetch("/api/watchlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol: current.symbol }),
      });
      const body = (await res.json()) as { created?: boolean; error?: string };
      if (!res.ok) throw new Error(body.error ?? "Could not add to watchlist.");
      setWatchMsg(body.created ? `${current.symbol} added to watchlist.` : `${current.symbol} is already on your watchlist.`);
    } catch (err) {
      setWatchMsg(err instanceof Error ? err.message : "Could not add to watchlist.");
    }
  };

  const btn = (active: boolean) =>
    cn(
      "focus-ring rounded-full px-3 py-1.5 text-[13px] transition-colors",
      active ? "bg-ink font-medium text-bg" : "text-muted hover:bg-surface-muted hover:text-ink",
    );

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-[13px] text-muted">
          Universe
          <select
            className="focus-ring max-w-[280px] rounded-full border border-line bg-surface px-3 py-1.5 text-[13px] text-ink"
            value={`${selection.kind}:${selection.id}`}
            onChange={(e) => void changeUniverse(e.target.value)}
            aria-label="Chart universe"
          >
            <optgroup label="Indices">
              {options.indices.map((o) => (
                <option key={`index:${o.id}`} value={`index:${o.id}`}>
                  {o.label}{o.count !== null ? ` (${o.count})` : ""}
                </option>
              ))}
            </optgroup>
            <optgroup label="Sectors">
              {options.sectors.map((o) => (
                <option key={`sector:${o.id}`} value={`sector:${o.id}`}>
                  {o.label}{o.count !== null ? ` (${o.count})` : ""}
                </option>
              ))}
            </optgroup>
            <optgroup label="Screener presets">
              {options.presets.map((o) => (
                <option key={`preset:${o.id}`} value={`preset:${o.id}`}>
                  {o.label}
                </option>
              ))}
            </optgroup>
            <optgroup label="Personal">
              <option value="watchlist:mine">My watchlist</option>
            </optgroup>
          </select>
        </label>

        <div className="flex items-center gap-1 rounded-full border border-line p-1" role="group" aria-label="Chart range">
          {RANGES.map((r) => (
            <button key={r.key} type="button" className={btn(range === r.key)} onClick={() => setRange(r.key)} aria-pressed={range === r.key}>
              {r.label}
            </button>
          ))}
        </div>

        <div className="ml-auto flex items-center gap-2">
          <button type="button" className={cn(btn(false), "border border-line")} onClick={() => step(-1)} disabled={index <= 0} aria-label="Previous stock">
            ← Prev
          </button>
          <span className="min-w-16 text-center text-[13px] tabular-nums text-muted" aria-live="polite">
            {symbols.length ? `${index + 1} / ${symbols.length}` : "0 / 0"}
          </span>
          <button type="button" className={cn(btn(false), "border border-line")} onClick={() => step(1)} disabled={index >= symbols.length - 1} aria-label="Next stock">
            Next →
          </button>
        </div>
      </div>

      {error && (
        <p className="mb-4 rounded-lg border border-line bg-neg-soft px-4 py-3 text-sm text-neg" role="alert">
          {error}
        </p>
      )}

      {current && chart && chart.symbol === current.symbol ? (
        <div className="rounded-xl border border-line bg-surface p-4 sm:p-5">
          <div className="mb-3 flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <h2 className="font-mono text-2xl font-semibold tracking-tight text-ink">
              <Link href={`/stocks?symbol=${encodeURIComponent(chart.symbol)}`} className="hover:text-brand">
                {chart.symbol}
              </Link>
            </h2>
            <span className="text-sm text-muted">{chart.company_name}</span>
            {chart.sector_name && <span className="text-xs uppercase tracking-[0.1em] text-subtle">{chart.sector_name}</span>}
            <span className="ml-auto flex flex-wrap items-baseline gap-x-4 text-sm">
              <span className="text-lg font-semibold tabular-nums text-ink">₹{fmtNum(chart.close)}</span>
              <span className={cn("font-medium tabular-nums", (chart.ret_1d ?? 0) >= 0 ? "text-pos" : "text-neg")}>
                {fmtPct(chart.ret_1d)} 1D
              </span>
              <span className="tabular-nums text-muted">{fmtPct(chart.ret_1m)} 1M</span>
              <span className="tabular-nums text-muted">RS {fmtNum(chart.rs_rank, 0)}</span>
              <span className="tabular-nums text-muted">RSI {fmtNum(chart.rsi_14, 0)}</span>
              {chart.stage && <span className="text-muted">{chart.stage}</span>}
            </span>
          </div>

          <div className={cn(loading && "opacity-60 transition-opacity")}>
            <PortalChart chart={chart} range={range} />
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-line pt-3">
            <button
              type="button"
              className="focus-ring rounded-full bg-ink px-4 py-1.5 text-[13px] font-medium text-bg transition-opacity hover:opacity-85"
              onClick={() => void addToWatchlist()}
            >
              ☆ Add to watchlist
            </button>
            <Link
              href={`/stocks?symbol=${encodeURIComponent(chart.symbol)}`}
              className="focus-ring rounded-full border border-line px-4 py-1.5 text-[13px] text-muted transition-colors hover:bg-surface-muted hover:text-ink"
            >
              Full stock page
            </Link>
            {watchMsg && <span className="text-[13px] text-muted" aria-live="polite">{watchMsg}</span>}
            <span className="ml-auto hidden text-xs text-subtle sm:inline">
              Keys: ←/→ or j/k to flip · {selection.label} · sorted by RS rank
            </span>
          </div>
        </div>
      ) : (
        <div className="rounded-xl border border-line bg-surface px-4 py-20 text-center text-sm text-muted">
          {loading ? "Loading charts…" : "Pick a universe to start flipping charts."}
        </div>
      )}

      {symbols.length > 0 && (
        <div className="mt-4 flex flex-wrap gap-1.5" aria-label="Universe symbols">
          {symbols.slice(0, 60).map((s, i) => (
            <button
              key={s.symbol}
              type="button"
              onClick={() => {
                setWatchMsg(null);
                setIndex(i);
              }}
              aria-current={i === index ? "true" : undefined}
              className={cn(
                "focus-ring rounded-full border px-2.5 py-1 font-mono text-[11px] transition-colors",
                i === index
                  ? "border-ink bg-ink font-semibold text-bg"
                  : "border-line text-muted hover:bg-surface-muted hover:text-ink",
              )}
            >
              {s.symbol}
            </button>
          ))}
          {symbols.length > 60 && (
            <span className="px-2 py-1 text-[11px] text-subtle">+{symbols.length - 60} more via Next →</span>
          )}
        </div>
      )}
    </div>
  );
}
