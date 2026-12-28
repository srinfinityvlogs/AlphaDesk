"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Eye,
  EyeOff,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  Tag,
  X,
} from "lucide-react";
import { Badge } from "@/components/ui/Badge";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { Callout } from "@/components/ui/StateViews";
import { RrgChart, limitRrgView, type RrgChartEntity, type RrgView } from "./RrgChart";
import { cn, fmtDateIN, fmtNum } from "@/lib/format";
import {
  RRG_BENCHMARK_OPTIONS,
  RRG_MODE_OPTIONS,
  classifyQuadrant,
  clamp,
  computeAutoSpan,
  quadrantOf,
  quadrantTone,
  rrgColor,
  rrgDaysFor,
  rrgDefaultTail,
  rrgMaxTail,
  sliceTrail,
  type Quadrant,
  type RrgEntity,
  type RrgMode,
  type RrgTimeframe,
  type SectorRrgPayload,
} from "@/lib/sectors";

const TH =
  "whitespace-nowrap px-2.5 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle";
const TD = "whitespace-nowrap px-2.5 py-2 text-[11.5px] tabular-nums text-ink";

function keyOf(mode: string, benchmark: string, timeframe: string): string {
  return `${mode}|${benchmark}|${timeframe}`;
}

function SegGroup<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
}: {
  options: Array<{ value: T; label: string; title?: string }>;
  value: T;
  onChange: (v: T) => void;
  ariaLabel: string;
}) {
  return (
    <div
      role="group"
      aria-label={ariaLabel}
      className="inline-flex flex-wrap rounded-full border border-line bg-surface-2 p-0.5"
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          title={o.title}
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn(
            "focus-ring rounded-full px-3 py-1 text-[12px] font-medium transition-colors",
            value === o.value
              ? "bg-ink text-bg"
              : "text-muted hover:bg-surface-muted hover:text-ink",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

interface TableRow {
  entity: RrgChartEntity;
  head: { idx: number; r: number; m: number; q: Quadrant | null } | null;
  points: number;
  deltaRatio: number | null;
  deltaMom: number | null;
}

function headAt(entity: RrgEntity, asOf: number): { idx: number; r: number; m: number; q: Quadrant | null } | null {
  const end = Math.min(asOf, entity.trail.length - 1);
  for (let i = end; i >= 0; i--) {
    const p = entity.trail[i];
    if (p) return { idx: i, r: p.r, m: p.m, q: quadrantOf(p.q) ?? classifyQuadrant(p.r, p.m) };
  }
  return null;
}

export function RrgExplorer({ initial }: { initial: SectorRrgPayload }) {
  const [mode, setMode] = useState<RrgMode>(initial.mode);
  const [benchmark, setBenchmark] = useState<string>(initial.benchmark);
  const [timeframe, setTimeframe] = useState<RrgTimeframe>(initial.timeframe);
  const [reloadTick, setReloadTick] = useState(0);

  const [payload, setPayload] = useState<SectorRrgPayload>(initial);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [asOfIdx, setAsOfIdx] = useState(() => Math.max(0, initial.dates.length - 1));
  const [tail, setTail] = useState(() => rrgDefaultTail(initial.timeframe));
  const [playing, setPlaying] = useState(false);
  const [hidden, setHidden] = useState<Set<string>>(() => new Set());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [view, setView] = useState<RrgView | null>(null);
  const [showLabels, setShowLabels] = useState(false);
  const [query, setQuery] = useState("");

  const cacheRef = useRef<Map<string, SectorRrgPayload>>(new Map());
  const initialKey = keyOf(initial.mode, initial.benchmark, initial.timeframe);
  useEffect(() => {
    cacheRef.current.set(initialKey, initial);
  }, [initial, initialKey]);

  const resetLocal = useCallback((next: SectorRrgPayload) => {
    setSelectedId(null);
    setHighlightId(null);
    setHidden(new Set<string>());
    setView(null);
    setQuery("");
    setShowLabels(false);
    setTail(rrgDefaultTail(next.timeframe));
    setAsOfIdx(Math.max(0, next.dates.length - 1));
    setPlaying(false);
  }, []);

  // Load RRG payload whenever mode / benchmark / timeframe changes (cached per triple).
  useEffect(() => {
    const key = keyOf(mode, benchmark, timeframe);
    const cached = reloadTick === 0 ? cacheRef.current.get(key) : undefined;
    if (cached) {
      setPayload(cached);
      setError(null);
      setLoading(false);
      resetLocal(cached);
      return;
    }
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    setPlaying(false);
    const params = new URLSearchParams({
      mode,
      benchmark,
      timeframe,
      days: String(rrgDaysFor(timeframe)),
    });
    fetch(`/api/sectors/rrg?${params.toString()}`, { signal: ctrl.signal, cache: "no-store" })
      .then(async (res) => {
        const json = (await res.json()) as SectorRrgPayload & { error?: string };
        if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
        return json;
      })
      .then((data) => {
        cacheRef.current.set(key, data);
        setPayload(data);
        setLoading(false);
        resetLocal(data);
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(err instanceof Error ? err.message : "Could not load RRG data");
        setLoading(false);
      });
    return () => ctrl.abort();
  }, [mode, benchmark, timeframe, reloadTick, resetLocal]);

  const dates = payload.dates;
  const lastIdx = Math.max(0, dates.length - 1);
  const safeAsOf = Math.min(asOfIdx, lastIdx);

  const entities = useMemo<RrgChartEntity[]>(
    () =>
      payload.entities.map((e, i) => ({
        ...e,
        color: rrgColor(i),
        visible: !hidden.has(e.id),
      })),
    [payload.entities, hidden],
  );
  const autoSpan = useMemo(() => computeAutoSpan(payload.entities), [payload.entities]);
  const firstValidGlobal = useMemo(
    () =>
      entities.reduce(
        (min, e) => (e.firstIdx >= 0 ? Math.min(min, e.firstIdx) : min),
        lastIdx,
      ),
    [entities, lastIdx],
  );
  const minScrub = Math.max(0, Math.min(firstValidGlobal, lastIdx));
  const maxTail = Math.max(3, Math.min(rrgMaxTail(payload.timeframe), Math.max(6, lastIdx + 1)));
  const safeTail = clamp(tail, 3, maxTail);
  const atEnd = safeAsOf >= lastIdx;

  // Play / pause animation through the scrubber.
  useEffect(() => {
    if (!playing) return;
    if (safeAsOf >= lastIdx) {
      setPlaying(false);
      return;
    }
    const ms = payload.timeframe === "weekly" ? 430 : 170;
    const id = window.setInterval(() => {
      setAsOfIdx((prev) => Math.min(lastIdx, prev + 1));
    }, ms);
    return () => window.clearInterval(id);
  }, [playing, atEnd, lastIdx, payload.timeframe, safeAsOf]);

  const tableRows = useMemo<TableRow[]>(() => {
    const q = query.trim().toLowerCase();
    const rows: TableRow[] = entities.map((entity) => {
      const head = headAt(entity, safeAsOf);
      const series = sliceTrail(entity.trail, safeAsOf, safeTail);
      return {
        entity,
        head,
        points: series.length,
        deltaRatio: head && series.length >= 2 ? head.r - series[0].r : null,
        deltaMom: head && series.length >= 2 ? head.m - series[0].m : null,
      };
    });
    const filtered = q
      ? rows.filter((r) =>
          `${r.entity.label} ${r.entity.code} ${r.entity.note ?? ""}`.toLowerCase().includes(q),
        )
      : rows;
    return filtered.sort((a, b) => {
      const ar = a.head?.r ?? -Infinity;
      const br = b.head?.r ?? -Infinity;
      if (ar !== br) return br - ar;
      return a.entity.label.localeCompare(b.entity.label);
    });
  }, [entities, safeAsOf, safeTail, query]);

  const visibleCount = entities.filter((e) => e.visible).length;
  const visibleTrailCount = entities.filter((e) => e.visible && e.firstIdx >= 0).length;
  const modeOption = RRG_MODE_OPTIONS.find((m) => m.value === mode);
  const chartEntities = entities.filter((e) => e.visible);
  const currentView: RrgView = view ?? { cx: 100, cy: 100, span: autoSpan };

  const changeMode = (v: RrgMode) => {
    setReloadTick(0);
    setMode(v);
  };
  const changeBenchmark = (v: string) => {
    setReloadTick(0);
    setBenchmark(v);
  };
  const changeTimeframe = (v: RrgTimeframe) => {
    setReloadTick(0);
    setTimeframe(v);
  };

  const togglePlay = () => {
    if (playing) {
      setPlaying(false);
      return;
    }
    if (safeAsOf >= lastIdx) setAsOfIdx(minScrub);
    setPlaying(true);
  };

  const toggleHidden = (id: string) => {
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const zoom = (factor: number) => {
    const next = limitRrgView(
      { cx: currentView.cx, cy: currentView.cy, span: currentView.span * factor },
      autoSpan,
    );
    setView(next);
  };

  const asOfDate = dates[safeAsOf] ?? null;
  const firstValidDisplay = entities.reduce<number | null>(
    (min, e) => (e.firstIdx >= 0 ? (min === null ? e.firstIdx : Math.min(min, e.firstIdx)) : min),
    null,
  );
  const warmupDates = firstValidDisplay !== null ? firstValidDisplay : 0;

  return (
    <Panel>
      <PanelHeader
        eyebrow="Calculated · sector_v1.0 · open approximation"
        title="Relative Rotation Graph"
        subtitle="Plot each sector or index by relative-strength level (RS-Ratio, x) and the pace of change in that strength (RS-Momentum, y), with trailing tails over the chosen window."
        right={<Badge tone="neutral">Not proprietary RRG®</Badge>}
      />

      {/* Controls */}
      <div className="space-y-3 border-b border-line px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
          <SegGroup
            ariaLabel="RRG universe"
            options={RRG_MODE_OPTIONS.map((m) => ({
              value: m.value,
              label: m.label,
              title: m.hint,
            }))}
            value={mode}
            onChange={changeMode}
          />
          <label className="flex items-center gap-2 text-[11px] font-medium text-muted">
            Benchmark
            <select
              aria-label="RRG benchmark"
              value={benchmark}
              onChange={(e) => changeBenchmark(e.target.value)}
              className="focus-ring rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 text-[12px] font-medium text-ink"
            >
              {RRG_BENCHMARK_OPTIONS.map((b) => (
                <option key={b.symbol} value={b.symbol}>
                  {b.label}
                </option>
              ))}
            </select>
          </label>
          <SegGroup
            ariaLabel="RRG timeframe"
            options={[
              { value: "daily", label: "Daily" },
              { value: "weekly", label: "Weekly" },
            ]}
            value={timeframe}
            onChange={changeTimeframe}
          />
          <span className="ml-auto text-[11px] tabular-nums text-subtle">
            {asOfDate ? (
              <>
                As of <span className="font-semibold text-ink">{fmtDateIN(asOfDate)}</span>
              </>
            ) : (
              "No dates"
            )}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-x-6 gap-y-3 md:grid-cols-[minmax(0,210px)_minmax(0,1fr)]">
          <label className="block">
            <span className="flex items-center justify-between text-[11px] text-muted">
              <span>Tail length</span>
              <span className="tabular-nums font-medium text-ink">
                {safeTail} {timeframe === "daily" ? "sessions" : "weeks"}
              </span>
            </span>
            <input
              type="range"
              aria-label="Tail length"
              min={3}
              max={maxTail}
              step={1}
              value={safeTail}
              onChange={(e) => setTail(Number(e.target.value))}
              className="mt-1.5 h-1.5 w-full cursor-pointer"
              style={{ accentColor: "var(--brand)" }}
            />
          </label>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={togglePlay}
              aria-label={playing ? "Pause trail animation" : "Play trail animation"}
              title={playing ? "Pause" : "Play through the window"}
              className="focus-ring inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line bg-surface-2 text-ink transition-colors hover:bg-surface-muted"
            >
              {playing ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            </button>
            <label className="min-w-0 flex-1">
              <span className="flex items-center justify-between text-[11px] text-muted">
                <span>Scrub timeline</span>
                <span className="tabular-nums text-subtle">
                  step {safeAsOf - warmupDates + 1} / {Math.max(1, lastIdx - warmupDates + 1)}
                </span>
              </span>
              <input
                type="range"
                aria-label="Scrub timeline"
                min={minScrub}
                max={lastIdx}
                step={1}
                value={safeAsOf}
                onChange={(e) => {
                  setPlaying(false);
                  setAsOfIdx(Number(e.target.value));
                }}
                className="mt-1.5 h-1.5 w-full cursor-pointer"
                style={{ accentColor: "var(--brand)" }}
              />
            </label>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 2xl:grid-cols-[minmax(0,1fr)_560px]">
        {/* Chart column */}
        <div className="min-w-0 px-4 pb-5 pt-4 sm:px-5">
          <div className="mb-2.5 flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-muted">
              {modeOption?.label ?? mode} vs <span className="font-medium text-ink">{payload.benchmarkName}</span>{" "}
              · {timeframe === "daily" ? "daily" : "weekly"} · {visibleCount}/{entities.length} shown
              {visibleTrailCount < visibleCount
                ? ` · ${visibleTrailCount} with trails (rest awaiting history)`
                : ""}
            </span>
            <div className="ml-auto flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                aria-pressed={showLabels}
                onClick={() => setShowLabels((v) => !v)}
                title="Show a label next to every marker instead of only the highlighted one"
                className={cn(
                  "focus-ring inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors",
                  showLabels
                    ? "border-brand/30 bg-brand-soft text-brand"
                    : "border-line bg-surface-2 text-muted hover:text-ink",
                )}
              >
                <Tag className="h-3.5 w-3.5" aria-hidden />
                Labels
              </button>
              <div className="inline-flex overflow-hidden rounded-lg border border-line bg-surface-2">
                <button
                  type="button"
                  onClick={() => zoom(1.25)}
                  aria-label="Zoom out"
                  title="Zoom out"
                  className="focus-ring px-2 py-1.5 text-muted transition-colors hover:bg-surface-muted hover:text-ink"
                >
                  <Minus className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => zoom(0.8)}
                  aria-label="Zoom in"
                  title="Zoom in"
                  className="focus-ring border-l border-line px-2 py-1.5 text-muted transition-colors hover:bg-surface-muted hover:text-ink"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setView(null)}
                  disabled={view === null}
                  aria-label="Reset chart view"
                  title={view === null ? "View is already fitted" : "Reset zoom & pan (or double-click chart)"}
                  className="focus-ring border-l border-line px-2 py-1.5 text-muted transition-colors hover:bg-surface-muted hover:text-ink disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>

          {error ? (
            <Callout tone="warn" title="Could not load this RRG view">
              <p>{error}</p>
              <button
                type="button"
                onClick={() => setReloadTick((t) => t + 1)}
                className="focus-ring mt-2 rounded-lg border border-line bg-surface px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-surface-muted"
              >
                Try again
              </button>
            </Callout>
          ) : dates.length === 0 || entities.length === 0 ? (
            <Callout tone="info" title="No RRG history for this view">
              No stored RRG rows exist for this universe, benchmark and timeframe yet. Run{" "}
              <code className="rounded bg-surface-muted px-1">alphadesk recompute-sectors</code> after
              index history exists.
            </Callout>
          ) : (
            <div className={cn("relative transition-opacity", loading && "pointer-events-none opacity-40")}>
              <RrgChart
                dates={dates}
                entities={chartEntities}
                asOfIdx={safeAsOf}
                tail={safeTail}
                autoSpan={autoSpan}
                selectedId={selectedId}
                highlightId={highlightId}
                showLabels={showLabels}
                view={view}
                onViewChange={setView}
                onSelect={setSelectedId}
                onHighlight={setHighlightId}
              />
              {loading && (
                <div className="absolute inset-0 flex items-center justify-center">
                  <span className="rounded-full border border-line bg-surface px-3 py-1.5 text-[11px] font-medium text-muted shadow-card">
                    Loading trails…
                  </span>
                </div>
              )}
            </div>
          )}

          <p className="mt-2.5 text-[10.5px] leading-relaxed text-subtle">
            Drag to pan · scroll or +/− to zoom · double-click to reset · hover a marker for exact
            values · click a marker or name to isolate it. A point appears once the moving-average
            warm-up completes ({timeframe === "daily" ? "50-session SMA + 15-session EMA, ~80 sessions" : "10-week SMA + 3-week EMA, ~16 weeks"});
            scrub and tail stop at the first valid step.
          </p>
        </div>

        {/* Entity table */}
        <div className="flex min-w-0 flex-col border-t border-line 2xl:border-l 2xl:border-t-0">
          <div className="space-y-2.5 border-b border-line px-4 py-3.5">
            <div className="flex items-center justify-between gap-2">
              <div>
                <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-subtle">
                  Entities · ranked by RS-Ratio
                </div>
                <div className="mt-0.5 text-[11px] text-muted">
                  {tableRows.length} of {entities.length}
                  {hidden.size > 0 && (
                    <button
                      type="button"
                      onClick={() => setHidden(new Set())}
                      className="focus-ring ml-2 rounded text-brand underline decoration-brand/40 underline-offset-2 hover:text-brand-strong"
                    >
                      show all trails
                    </button>
                  )}
                </div>
              </div>
              {selectedId && (
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  className="focus-ring rounded-lg border border-line bg-surface-2 px-2 py-1 text-[10.5px] font-medium text-muted hover:text-ink"
                >
                  Clear isolate
                </button>
              )}
            </div>
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-subtle"
                aria-hidden
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search entity…"
                aria-label="Search RRG entities"
                className="focus-ring w-full rounded-lg border border-line bg-surface-2 py-1.5 pl-8 pr-8 text-[12px] text-ink placeholder:text-subtle"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  aria-label="Clear search"
                  className="focus-ring absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-subtle hover:text-ink"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="thin-scroll max-h-[560px] min-h-[260px] flex-1 overflow-auto">
            <table className="w-full border-collapse">
              <thead className="sticky top-0 z-10 bg-surface-2">
                <tr className="border-b border-line">
                  <th className={cn(TH, "w-full")}>Entity</th>
                  <th className={cn(TH, "text-right")}>RS-Ratio</th>
                  <th className={cn(TH, "text-right")}>RS-Mom</th>
                  <th className={cn(TH, "hidden sm:table-cell")}>Quadrant</th>
                  <th className={cn(TH, "hidden text-right sm:table-cell")} title="Change in RS-Ratio across the visible tail">
                    Δ tail
                  </th>
                  <th className={cn(TH, "text-right")}>
                    <span className="sr-only">Show or hide trail</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {tableRows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-[12px] text-muted">
                      {query ? `No entity matches “${query}”.` : "No entities in this view."}
                    </td>
                  </tr>
                )}
                {tableRows.map(({ entity, head, deltaRatio }) => {
                  const isSelected = selectedId === entity.id;
                  const label = entity.label;
                  return (
                    <tr
                      key={entity.id}
                      onMouseEnter={() => setHighlightId(entity.id)}
                      onMouseLeave={() => setHighlightId((cur) => (cur === entity.id ? null : cur))}
                      className={cn(
                        "border-b border-line/70 transition-colors last:border-0",
                        isSelected ? "bg-brand-soft/60" : "hover:bg-surface-2",
                        !entity.visible && "opacity-55",
                      )}
                    >
                      <td className="w-full max-w-0 px-2.5 py-2">
                        <button
                          type="button"
                          onClick={() => setSelectedId(isSelected ? null : entity.id)}
                          title={`${label}${entity.note ? ` · linked index ${entity.note}` : ""} — click to ${isSelected ? "clear isolate" : "isolate on chart"}`}
                          className="focus-ring flex w-full items-center gap-2 rounded text-left"
                        >
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: entity.color }}
                            aria-hidden
                          />
                          <span className="min-w-0">
                            <span className="block truncate text-[12px] font-medium text-ink">
                              {label}
                            </span>
                            <span className="block truncate text-[10px] text-subtle">
                              {entity.category === "STOCK_SECTOR"
                                ? entity.note
                                  ? `Index proxy: ${entity.note}`
                                  : "Equal-weight stock composite"
                                : entity.code}
                            </span>
                          </span>
                        </button>
                        <div className="mt-1 pl-[18px] sm:hidden">
                          {head?.q ? (
                            <Badge tone={quadrantTone(head.q)} dot>
                              {head.q}
                            </Badge>
                          ) : head === null && entity.firstIdx < 0 ? (
                            <span className="text-[10.5px] text-subtle">No trail yet</span>
                          ) : (
                            <span className="text-[10.5px] text-subtle">Warm-up</span>
                          )}
                        </div>
                      </td>
                      <td className={cn(TD, "text-right font-medium")}>
                        {head ? fmtNum(head.r, 2) : "—"}
                      </td>
                      <td className={cn(TD, "text-right")}>{head ? fmtNum(head.m, 2) : "—"}</td>
                      <td className="hidden px-2.5 py-2 sm:table-cell">
                        {head?.q ? (
                          <Badge tone={quadrantTone(head.q)} dot>
                            {head.q}
                          </Badge>
                        ) : head === null && entity.firstIdx < 0 ? (
                          <span
                            className="text-[11px] text-subtle"
                            title="Not enough stored price history to complete the RRG warm-up for this entity yet"
                          >
                            No trail yet
                          </span>
                        ) : (
                          <span
                            className="text-[11px] text-subtle"
                            title="Not enough history up to the selected date to complete the RRG warm-up"
                          >
                            Warm-up
                          </span>
                        )}
                      </td>
                      <td
                        className={cn(
                          TD,
                          "hidden text-right sm:table-cell",
                          deltaRatio === null
                            ? "text-subtle"
                            : deltaRatio > 0
                              ? "text-pos"
                              : deltaRatio < 0
                                ? "text-neg"
                                : "text-muted",
                        )}
                      >
                        {deltaRatio === null
                          ? "—"
                          : `${deltaRatio > 0 ? "+" : ""}${fmtNum(deltaRatio, 2)}`}
                      </td>
                      <td className="px-2 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => toggleHidden(entity.id)}
                          aria-label={entity.visible ? `Hide ${label} trail` : `Show ${label} trail`}
                          aria-pressed={!entity.visible}
                          title={entity.visible ? "Hide trail on chart" : "Show trail on chart"}
                          className="focus-ring rounded-md p-1.5 text-subtle transition-colors hover:bg-surface-muted hover:text-ink"
                        >
                          {entity.visible ? (
                            <Eye className="h-3.5 w-3.5" />
                          ) : (
                            <EyeOff className="h-3.5 w-3.5" />
                          )}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="border-t border-line px-4 py-3 text-[10.5px] leading-relaxed text-subtle">
            {payload.timeframe === "weekly"
              ? "Weekly points use the last trading session of each week. "
              : "Daily points use every trading session. "}
            {payload.mode === "stock_sectors"
              ? "Stock sectors are equal-weight composites of mapped NSE mainboard constituents; RS compares the composite with the chosen index benchmark."
              : "RS compares the official Nifty index close with the chosen benchmark."}
          </div>
        </div>
      </div>

      <div className="border-t border-line px-4 py-4 sm:px-5">
        <Callout tone="info" title="How this RRG approximation is calculated">
          <p>
            <code className="rounded bg-surface px-1">RS = 100 × entity ÷ benchmark</code> ·{" "}
            <code className="rounded bg-surface px-1">RS-Ratio = EMA(100 × RS ÷ SMA(RS))</code> ·{" "}
            <code className="rounded bg-surface px-1">RS-Momentum = EMA(100 × RS-Ratio ÷ RS-Ratio[t−1])</code>
            . Daily uses a 50-session SMA and 15-session EMA; Weekly uses 10 weeks and 3 weeks.
            Quadrants: Leading ≥100 / ≥100, Weakening ≥100 / &lt;100, Lagging &lt;100 / &lt;100,
            Improving &lt;100 / ≥100. Rotation is usually read clockwise: Improving → Leading →
            Weakening → Lagging. This is an open price-relative approximation, not the proprietary
            RRG® formula, and EOD-only values are not intraday signals.
          </p>
        </Callout>
      </div>
    </Panel>
  );
}
