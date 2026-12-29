"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn, fmtNum, fmtPct } from "@/lib/format";
import type { LiveMapPayload, LiveMapRow } from "@/lib/map-portal";

type Timeframe = "1d" | "1w" | "1m";
type View = "map" | "table";

const TF: Array<{ key: Timeframe; label: string; field: "ret_1d" | "ret_1w" | "ret_1m"; clamp: number }> = [
  { key: "1d", label: "1D", field: "ret_1d", clamp: 3 },
  { key: "1w", label: "1W", field: "ret_1w", clamp: 6 },
  { key: "1m", label: "1M", field: "ret_1m", clamp: 12 },
];

/** Tile weight: sqrt of 20-day avg turnover (₹ cr) so mega-liquid names
 *  lead without swallowing the map. No market cap exists in the DB. */
function weight(row: LiveMapRow): number {
  return Math.max(0.6, Math.sqrt(row.at20_cr ?? 1));
}

function tileColor(ret: number | null, clamp: number): string {
  if (ret === null) return "hsl(220 8% 42%)";
  const t = Math.max(-1, Math.min(1, ret / clamp));
  const hue = t >= 0 ? 145 : 352;
  const sat = 18 + Math.abs(t) * 52;
  const light = 34 - Math.abs(t) * 8;
  return `hsl(${hue} ${sat}% ${light}%)`;
}

interface Rect { x: number; y: number; w: number; h: number }
interface Placed<T> { item: T; rect: Rect }

/** Squarified treemap layout (Bruls et al.) for weighted items in a rect. */
function squarify<T>(items: Array<{ item: T; w: number }>, rect: Rect): Array<Placed<T>> {
  const out: Array<Placed<T>> = [];
  const total = items.reduce((s, i) => s + i.w, 0);
  if (!items.length || total <= 0 || rect.w <= 0 || rect.h <= 0) return out;
  const scale = (rect.w * rect.h) / total;
  const scaled = items.map((i) => ({ item: i.item, area: i.w * scale }));

  let { x, y, w, h } = rect;
  let row: typeof scaled = [];

  const worst = (r: typeof scaled, side: number) => {
    const sum = r.reduce((s, i) => s + i.area, 0);
    if (!sum || !side) return Infinity;
    return Math.max(
      ...r.map((i) => Math.max((side * side * i.area) / (sum * sum), (sum * sum) / (side * side * i.area))),
    );
  };

  const layoutRow = () => {
    const sum = row.reduce((s, i) => s + i.area, 0);
    if (w >= h) {
      const rowW = sum / h;
      let cy = y;
      for (const i of row) {
        const ih = i.area / rowW;
        out.push({ item: i.item, rect: { x, y: cy, w: rowW, h: ih } });
        cy += ih;
      }
      x += rowW;
      w -= rowW;
    } else {
      const rowH = sum / w;
      let cx = x;
      for (const i of row) {
        const iw = i.area / rowH;
        out.push({ item: i.item, rect: { x: cx, y, w: iw, h: rowH } });
        cx += iw;
      }
      y += rowH;
      h -= rowH;
    }
    row = [];
  };

  for (const item of scaled) {
    const side = Math.min(w, h);
    if (row.length && worst([...row, item], side) > worst(row, side)) layoutRow();
    row.push(item);
  }
  if (row.length) layoutRow();
  return out;
}

interface SectorGroup {
  name: string;
  rows: LiveMapRow[];
  weight: number;
}

export function LiveMapView({ data }: { data: LiveMapPayload }) {
  const [tf, setTf] = useState<Timeframe>("1d");
  const [view, setView] = useState<View>("map");
  const [hover, setHover] = useState<{ row: LiveMapRow; x: number; y: number } | null>(null);
  const [sortKey, setSortKey] = useState<"ret" | "rs" | "at20">("ret");
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [width, setWidth] = useState(1100);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const tfDef = TF.find((t) => t.key === tf) ?? TF[0];
  const height = width < 640 ? 980 : 720;

  const groups = useMemo<SectorGroup[]>(() => {
    const by = new Map<string, LiveMapRow[]>();
    for (const r of data.rows) {
      const name = r.sector_name ?? "Unmapped";
      (by.get(name) ?? by.set(name, []).get(name)!).push(r);
    }
    return [...by.entries()]
      .map(([name, rows]) => ({
        name,
        rows: [...rows].sort((a, b) => weight(b) - weight(a)),
        weight: rows.reduce((s, r) => s + weight(r), 0),
      }))
      .sort((a, b) => b.weight - a.weight);
  }, [data.rows]);

  const placedSectors = useMemo(
    () => squarify(groups.map((g) => ({ item: g, w: g.weight })), { x: 0, y: 0, w: width, h: height }),
    [groups, width, height],
  );

  const stats = useMemo(() => {
    const rets = data.rows.map((r) => r[tfDef.field]).filter((v): v is number => v !== null);
    const adv = rets.filter((v) => v > 0).length;
    const dec = rets.filter((v) => v < 0).length;
    const avg = rets.length ? rets.reduce((s, v) => s + v, 0) / rets.length : null;
    return { adv, dec, avg };
  }, [data.rows, tfDef.field]);

  const tableRows = useMemo(() => {
    const key = sortKey === "ret" ? tfDef.field : sortKey === "rs" ? "rs_rank" : "at20_cr";
    return [...data.rows].sort((a, b) => (b[key] ?? -Infinity) - (a[key] ?? -Infinity));
  }, [data.rows, sortKey, tfDef.field]);

  const btn = (active: boolean) =>
    cn(
      "focus-ring rounded-full px-3 py-1.5 text-[13px] transition-colors",
      active ? "bg-ink font-medium text-bg" : "text-muted hover:bg-surface-muted hover:text-ink",
    );

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1 rounded-full border border-line p-1" role="group" aria-label="Timeframe">
          {TF.map((t) => (
            <button key={t.key} type="button" className={btn(tf === t.key)} onClick={() => setTf(t.key)} aria-pressed={tf === t.key}>
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1 rounded-full border border-line p-1" role="group" aria-label="View">
          <button type="button" className={btn(view === "map")} onClick={() => setView("map")} aria-pressed={view === "map"}>
            Heatmap
          </button>
          <button type="button" className={btn(view === "table")} onClick={() => setView("table")} aria-pressed={view === "table"}>
            Table
          </button>
        </div>
        <p className="ml-auto text-[13px] text-muted">
          <span className="font-medium text-pos">{stats.adv} advancing</span>
          {" · "}
          <span className="font-medium text-neg">{stats.dec} declining</span>
          {stats.avg !== null && <> · avg {fmtPct(stats.avg)}</>}
        </p>
      </div>

      {view === "map" ? (
        <div
          ref={wrapRef}
          className="relative overflow-hidden rounded-xl border border-line bg-surface-muted"
          style={{ height }}
          onMouseLeave={() => setHover(null)}
        >
          {placedSectors.map(({ item: g, rect }) => {
            const labelH = rect.h > 70 && rect.w > 90 ? 18 : 0;
            const tiles = squarify(
              g.rows.map((r) => ({ item: r, w: weight(r) })),
              { x: rect.x + 1, y: rect.y + labelH + 1, w: rect.w - 2, h: rect.h - labelH - 2 },
            );
            return (
              <div key={g.name}>
                {labelH > 0 && (
                  <div
                    className="absolute truncate px-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-muted"
                    style={{ left: rect.x, top: rect.y + 3, width: rect.w }}
                  >
                    {g.name}
                  </div>
                )}
                {tiles.map(({ item: r, rect: t }) => {
                  const ret = r[tfDef.field];
                  const showSymbol = t.w > 44 && t.h > 26;
                  const showRet = t.w > 52 && t.h > 42;
                  return (
                    <Link
                      key={r.symbol}
                      href={`/stocks?symbol=${encodeURIComponent(r.symbol)}`}
                      className="absolute flex flex-col items-center justify-center overflow-hidden text-center text-white transition-[filter] hover:brightness-125 focus-visible:z-10 focus-visible:outline-2"
                      style={{
                        left: t.x,
                        top: t.y,
                        width: Math.max(0, t.w - 1),
                        height: Math.max(0, t.h - 1),
                        background: tileColor(ret, tfDef.clamp),
                      }}
                      aria-label={`${r.symbol} ${fmtPct(ret)}`}
                      onMouseMove={(e) => {
                        const box = wrapRef.current?.getBoundingClientRect();
                        if (box) setHover({ row: r, x: e.clientX - box.left, y: e.clientY - box.top });
                      }}
                    >
                      {showSymbol && (
                        <span className="max-w-full truncate px-1 font-mono text-[11px] font-semibold leading-tight">
                          {r.symbol}
                        </span>
                      )}
                      {showRet && <span className="text-[11px] leading-tight opacity-90">{fmtPct(ret, 1)}</span>}
                    </Link>
                  );
                })}
              </div>
            );
          })}
          {hover && (
            <div
              className="pointer-events-none absolute z-20 w-56 rounded-lg border border-line bg-surface p-3 shadow-lg"
              style={{
                left: Math.min(hover.x + 14, Math.max(0, width - 232)),
                top: Math.min(hover.y + 14, height - 150),
              }}
            >
              <p className="font-mono text-[13px] font-semibold text-ink">{hover.row.symbol}</p>
              <p className="truncate text-xs text-muted">{hover.row.company_name}</p>
              <dl className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
                <dt className="text-subtle">Close</dt>
                <dd className="text-right font-medium text-ink">₹{fmtNum(hover.row.close)}</dd>
                <dt className="text-subtle">{tfDef.label} change</dt>
                <dd className="text-right font-medium text-ink">{fmtPct(hover.row[tfDef.field])}</dd>
                <dt className="text-subtle">RS rank</dt>
                <dd className="text-right font-medium text-ink">{fmtNum(hover.row.rs_rank, 0)}</dd>
                <dt className="text-subtle">Sector</dt>
                <dd className="truncate text-right font-medium text-ink">{hover.row.sector_name ?? "—"}</dd>
                <dt className="text-subtle">Avg turnover</dt>
                <dd className="text-right font-medium text-ink">₹{fmtNum(hover.row.at20_cr, 0)} cr</dd>
              </dl>
            </div>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line">
          <table className="w-full min-w-[760px] text-[13px]">
            <thead>
              <tr className="border-b border-line bg-surface-muted text-left text-[11px] uppercase tracking-[0.1em] text-subtle">
                <th className="px-4 py-2.5 font-semibold">Symbol</th>
                <th className="px-4 py-2.5 font-semibold">Sector</th>
                <th className="px-4 py-2.5 text-right font-semibold">Close</th>
                <th className="px-4 py-2.5 text-right font-semibold">
                  <button type="button" className="focus-ring uppercase tracking-[0.1em]" onClick={() => setSortKey("ret")}>
                    {tfDef.label} %
                  </button>
                </th>
                <th className="px-4 py-2.5 text-right font-semibold">
                  <button type="button" className="focus-ring uppercase tracking-[0.1em]" onClick={() => setSortKey("rs")}>
                    RS
                  </button>
                </th>
                <th className="px-4 py-2.5 text-right font-semibold">RSI</th>
                <th className="px-4 py-2.5 text-right font-semibold">From 52w high</th>
                <th className="px-4 py-2.5 text-right font-semibold">
                  <button type="button" className="focus-ring uppercase tracking-[0.1em]" onClick={() => setSortKey("at20")}>
                    Avg turnover ₹cr
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              {tableRows.map((r) => (
                <tr key={r.symbol} className="border-b border-line/60 last:border-0 hover:bg-surface-muted/60">
                  <td className="px-4 py-2">
                    <Link href={`/stocks?symbol=${encodeURIComponent(r.symbol)}`} className="font-mono font-semibold text-ink hover:text-brand">
                      {r.symbol}
                    </Link>
                    <span className="ml-2 hidden text-xs text-muted lg:inline">{r.company_name}</span>
                  </td>
                  <td className="px-4 py-2 text-muted">{r.sector_name ?? "—"}</td>
                  <td className="px-4 py-2 text-right tabular-nums text-ink">₹{fmtNum(r.close)}</td>
                  <td className={cn("px-4 py-2 text-right font-medium tabular-nums", (r[tfDef.field] ?? 0) >= 0 ? "text-pos" : "text-neg")}>
                    {fmtPct(r[tfDef.field])}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums text-ink">{fmtNum(r.rs_rank, 0)}</td>
                  <td className="px-4 py-2 text-right tabular-nums text-ink">{fmtNum(r.rsi_14, 0)}</td>
                  <td className="px-4 py-2 text-right tabular-nums text-muted">{fmtPct(r.pct_from_52wh, 1)}</td>
                  <td className="px-4 py-2 text-right tabular-nums text-ink">{fmtNum(r.at20_cr, 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <p className="mt-3 text-xs leading-relaxed text-subtle">
        Tile size ∝ √20-day average traded value (no market-cap field in the database yet); colour ={" "}
        {tfDef.label} return, saturated at ±{tfDef.clamp}%. F&amp;O list snapshot {data.fnoListAsOf}
        {data.missing.length > 0 && (
          <> · {data.missing.length} listed symbol{data.missing.length === 1 ? "" : "s"} not in the active universe ({data.missing.slice(0, 8).join(", ")}{data.missing.length > 8 ? ", …" : ""})</>
        )}
        . Click a tile for the stock page.
      </p>
    </div>
  );
}
