"use client";

import Link from "next/link";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ArrowDownRight,
  ArrowUpRight,
  BookOpen,
  Flame,
  ListFilter,
  SlidersHorizontal,
  Table2,
} from "lucide-react";
import {
  CUSTOM_FILTER_DEFS,
  PRESET_GROUP_ORDER,
  SCREENER_PRESETS,
  SIZE_OPTIONS,
  STAGE_OPTIONS,
  SWING_SETUPS,
  setupTone,
  type PresetGroup,
  type ScreenerPreset,
} from "@/lib/stocks";
import type {
  ScreenersPayload,
  SwingPayload,
  SwingRow,
  SwingTimeframe,
} from "@/lib/stocks-server";
import { cn, fmtDateIN, fmtNum, fmtPct } from "@/lib/format";
import { Badge } from "@/components/ui/Badge";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { Callout } from "@/components/ui/StateViews";
import type { ScreenerPresetRow } from "@/lib/screener-presets";
import { CapBadge, ScreenerResults, SetupBadges, StageBadge } from "./ScreenerResults";
import { SavedPresets } from "./SavedPresets";

export type ScreenersViewMode = "presets" | "custom" | "swing";

const WEEKLY_INSIDE_LABEL = "Weekly inside bar";

function toneText(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "text-subtle";
  return Number(v) > 0 ? "text-pos" : Number(v) < 0 ? "text-neg" : "text-muted";
}

function withDate(href: string, date: string | null): string {
  if (!date) return href;
  return href + (href.includes("?") ? "&" : "?") + `date=${date}`;
}

function ViewTabs({ view, date }: { view: ScreenersViewMode; date: string | null }) {
  const tabs: Array<{ key: ScreenersViewMode; label: string; href: string; icon: typeof Flame }> = [
    { key: "presets", label: "Preset screeners", href: withDate("/screeners", date), icon: Flame },
    { key: "custom", label: "Custom screen", href: withDate("/screeners?tab=custom", date), icon: SlidersHorizontal },
    { key: "swing", label: "Swing setups", href: withDate("/screeners?tab=swing", date), icon: Table2 },
  ];
  return (
    <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
      <nav
        aria-label="Screener views"
        className="no-scrollbar flex max-w-full items-center gap-1 self-start overflow-x-auto rounded-full border border-line bg-surface p-1"
      >
        {tabs.map((t) => {
          const active = view === t.key;
          const Icon = t.icon;
          return (
            <Link
              key={t.key}
              href={t.href}
              aria-current={active ? "page" : undefined}
              className={cn(
                "focus-ring inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px] font-medium transition-colors",
                active ? "bg-ink text-bg" : "text-muted hover:bg-surface-muted hover:text-ink",
              )}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden />
              {t.label}
            </Link>
          );
        })}
      </nav>
      <p className="text-[11px] leading-relaxed text-subtle">
        Calculated from stored EOD prices · <span className="font-medium text-muted">ind_v1.1</span>
      </p>
    </div>
  );
}

/* ---------------------------------------------------------------------------------------
 * As-of (backtest) date picker
 * ------------------------------------------------------------------------------------- */

function AsOfBar({
  asOf, requestedDate, latestDate, earliestDate, snapped, error, preserveQuery,
}: {
  asOf: string | null;
  requestedDate: string | null;
  latestDate: string | null;
  earliestDate: string | null;
  snapped: boolean;
  error: string | null;
  preserveQuery: string;
}) {
  const hidden = [...new URLSearchParams(preserveQuery).entries()];
  const isHistorical = Boolean(asOf && latestDate && asOf < latestDate);
  return (
    <div className="mb-4">
      <form method="get" action="/screeners" className="flex flex-wrap items-center gap-2">
        {hidden.map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
        <label className="flex items-center gap-2 text-[11.5px] font-medium text-muted">
          As-of date
          <input
            type="date" name="date" defaultValue={requestedDate ?? ""}
            min={earliestDate ?? undefined} max={latestDate ?? undefined}
            className="focus-ring rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[12.5px] text-ink"
            aria-label="Screen as of a past session"
          />
        </label>
        <button type="submit" className="focus-ring rounded-full bg-ink px-3.5 py-1.5 text-[12px] font-semibold text-bg hover:opacity-90">
          Run as of date
        </button>
        {requestedDate && (
          <Link
            href={preserveQuery ? `/screeners?${preserveQuery}` : "/screeners"}
            className="focus-ring rounded-full border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-muted hover:text-ink"
          >
            Clear · latest session
          </Link>
        )}
        <span className="text-[11px] text-subtle">
          Backtest any stored session{earliestDate ? ` from ${fmtDateIN(earliestDate)}` : ""} — presets, custom and swing all respect it.
        </span>
      </form>
      {error && (
        <p role="alert" className="mt-2 rounded-xl border border-warn/40 bg-warn/10 px-4 py-2.5 text-[12px] text-ink">
          {error}
        </p>
      )}
      {isHistorical && !error && (
        <p className="mt-2 rounded-xl border border-brand/30 bg-brand/10 px-4 py-2.5 text-[12px] text-ink">
          <span className="font-semibold">Historical screen — as of {asOf ? fmtDateIN(asOf) : ""}.</span>{" "}
          {snapped && requestedDate
            ? `${fmtDateIN(requestedDate)} was not a trading session, so the prior session is shown. `
            : ""}
          Indicators, prices and sparklines are that session&apos;s stored values; latest session is{" "}
          {latestDate ? fmtDateIN(latestDate) : "—"}. CSV exports carry the as-of date.
        </p>
      )}
    </div>
  );
}

/* ---------------------------------------------------------------------------------------
 * Presets
 * ------------------------------------------------------------------------------------- */

function presetHref(ids: string[], showAll: boolean, date: string | null = null): string {
  const q = new URLSearchParams();
  if (ids.length > 0) q.set("presets", ids.join(","));
  if (showAll) q.set("showAll", "1");
  if (date) q.set("date", date);
  const s = q.toString();
  return s ? `/screeners?${s}` : "/screeners";
}

function PresetsPanel({
  payload,
  savedPresets,
  savedPresetsAvailable,
}: {
  payload: ScreenersPayload;
  savedPresets: ScreenerPresetRow[];
  savedPresetsAvailable: boolean;
}) {
  const date = payload.requestedDate;
  const selected = payload.selectedPresets;
  const selectedSet = new Set(selected);
  const activePresets = SCREENER_PRESETS.filter((p) => selectedSet.has(p.id));
  const showMatched = activePresets.length > 1;

  const toggle = (id: string): string => {
    const next = selectedSet.has(id) ? selected.filter((x) => x !== id) : [...selected, id];
    return presetHref(next, false, date);
  };

  return (
    <div>
      <SavedPresets
        variant="strip"
        initialPresets={savedPresets}
        available={savedPresetsAvailable}
        sectors={payload.sectors}
      />
      <div className="mb-3 grid grid-cols-1 gap-3 lg:grid-cols-5">
        {PRESET_GROUP_ORDER.map((group) => {
          const items = SCREENER_PRESETS.filter((p) => p.group === group);
          return (
            <div key={group} className="card px-3.5 py-3">
              <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.14em] text-subtle">
                {group}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {items.map((p) => {
                  const on = selectedSet.has(p.id);
                  const count = payload.presetCounts[p.id] ?? 0;
                  return (
                    <Link
                      key={p.id}
                      href={toggle(p.id)}
                      scroll={false}
                      title={`${p.rule} — ${count} match${count === 1 ? "" : "es"} in the liquid universe`}
                      aria-pressed={on}
                      className={cn(
                        "focus-ring inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                        on
                          ? "border-brand bg-brand text-white"
                          : "border-line bg-surface text-muted hover:border-brand/40 hover:text-ink",
                      )}
                    >
                      {p.label}
                      <span
                        className={cn(
                          "rounded-full px-1.5 text-[10px] tabular-nums",
                          on ? "bg-white/20 text-white" : "bg-surface-muted text-subtle",
                        )}
                      >
                        {count}
                      </span>
                    </Link>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {activePresets.length === 0 ? (
        <Panel className="mb-4">
          <EmptyPresetPrompt />
        </Panel>
      ) : (
        <>
          <div className="mb-3 rounded-xl border border-line bg-surface-2 px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-subtle">
                {activePresets.length === 1 ? "Active rule" : `Union of ${activePresets.length} rules`}
              </span>
              <Link
                href={withDate("/screeners", date)}
                className="focus-ring rounded text-[11px] font-medium text-brand underline decoration-brand/30 underline-offset-2 hover:text-brand-strong"
              >
                Clear selection
              </Link>
            </div>
            <ul className="mt-1.5 space-y-1.5">
              {activePresets.map((p) => (
                <li key={p.id} className="flex flex-wrap items-baseline gap-x-2 text-[11.5px] leading-relaxed">
                  <span className="font-semibold text-ink">{p.label}</span>
                  <span className="text-muted">{p.rule}</span>
                </li>
              ))}
            </ul>
            {activePresets.length > 1 && (
              <p className="mt-2 text-[11px] text-subtle">
                Multiple presets are combined as a union — a stock appears if it matches any selected
                rule, and the Setup column lists how many rules it matched.
              </p>
            )}
          </div>

          <ScreenerResults
            rows={payload.rows}
            totalMatches={payload.totalMatches}
            truncated={payload.truncated}
            showAll={payload.showAll}
            showAllHref={presetHref(selected, true, date)}
            capHref={presetHref(selected, false, date)}
            showMatched={showMatched}
            tradeDate={payload.tradeDate}
            rowCap={payload.rowCap}
          />
        </>
      )}
    </div>
  );
}

function EmptyPresetPrompt() {
  return (
    <div className="px-5 py-8 text-center">
      <Flame className="mx-auto h-5 w-5 text-subtle" aria-hidden />
      <h3 className="mt-2 text-sm font-semibold text-ink">Pick a preset to start screening</h3>
      <p className="mx-auto mt-1 max-w-lg text-xs leading-relaxed text-muted">
        Each chip shows how many liquid stocks (20-session median turnover ≥ ₹1 cr) currently match.
        Click one or several — they combine as a union. Or switch to{" "}
        <Link href="/screeners?view=custom" className="font-medium text-brand underline decoration-brand/30 underline-offset-2">
          Custom screen
        </Link>{" "}
        to build your own filter, or{" "}
        <Link href="/screeners?view=swing" className="font-medium text-brand underline decoration-brand/30 underline-offset-2">
          Swing setups
        </Link>{" "}
        for the daily and weekly setup scanner.
      </p>
    </div>
  );
}

/* ---------------------------------------------------------------------------------------
 * Custom builder
 * ------------------------------------------------------------------------------------- */

const inputCls =
  "focus-ring w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-[12.5px] text-ink placeholder:text-subtle";

function CustomForm({ payload }: { payload: ScreenersPayload }) {
  const f = payload.filters;
  const hint = (key: string) => CUSTOM_FILTER_DEFS.find((d) => d.key === key)?.hint ?? "";
  const label = (key: string) => CUSTOM_FILTER_DEFS.find((d) => d.key === key)?.label ?? key;
  const [volumeUnit, setVolumeUnit] = useState<"shares" | "lakh">("shares");

  return (
    <form method="get" action="/screeners" className="card mb-4 px-4 py-4 sm:px-5">
      <input type="hidden" name="view" value="custom" />
      {payload.requestedDate && <input type="hidden" name="date" value={payload.requestedDate} />}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[13.5px] font-semibold tracking-tight text-ink">Build your own screen</h2>
          <p className="mt-0.5 text-[11.5px] leading-relaxed text-muted">
            All 10 filters are optional and combine with AND across the active mainboard universe —
            no turnover floor is forced here. Blank fields are ignored.
          </p>
        </div>
        <Badge tone={payload.activeFilterCount > 0 ? "brand" : "neutral"} dot>
          {payload.activeFilterCount} of 10 filters set
        </Badge>
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <label className="block">
          <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle" title={hint("rsMin")}>
            {label("rsMin")}
          </span>
          <input name="rsMin" type="number" inputMode="decimal" min={1} max={99} step={1} placeholder="e.g. 80" defaultValue={f.rsMin ?? ""} className={inputCls} />
        </label>
        <label className="block">
          <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle" title={hint("near52w")}>
            {label("near52w")}
          </span>
          <input name="near52w" type="number" inputMode="decimal" min={0} max={100} step={0.5} placeholder="e.g. 10" defaultValue={f.near52w ?? ""} className={inputCls} />
        </label>
        <label className="block">
          <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle" title={hint("nearAth")}>
            {label("nearAth")}
          </span>
          <input name="nearAth" type="number" inputMode="decimal" min={0} max={100} step={0.5} placeholder="e.g. 15 (loaded history)" defaultValue={f.nearAth ?? ""} className={inputCls} />
        </label>
        <label className="block">
          <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle" title={hint("sectorId")}>
            {label("sectorId")}
          </span>
          <select name="sector" defaultValue={f.sectorId ?? ""} className={inputCls}>
            <option value="">Any sector</option>
            {payload.sectors.map((s) => (
              <option key={s.sector_id} value={s.sector_id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle" title={hint("size")}>
            {label("size")}
          </span>
          <select name="size" defaultValue={f.size ?? ""} className={inputCls}>
            <option value="">Any size</option>
            {SIZE_OPTIONS.map((s) => (
              <option key={s} value={s}>
                {s} cap (index proxy)
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle" title={hint("minAt20")}>
            {label("minAt20")}
          </span>
          <input name="at20" type="number" inputMode="decimal" min={0} step={0.5} placeholder="e.g. 5" defaultValue={f.minAt20 ?? ""} className={inputCls} />
        </label>
        <label className="block">
          <span className="mb-1 flex items-center justify-between gap-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle">
            <span title={hint("minVolume")}>{label("minVolume")}</span>
          </span>
          <span className="flex gap-1">
            <input
              name="minVol"
              type="number"
              inputMode="decimal"
              min={0}
              step="any"
              placeholder={volumeUnit === "lakh" ? "e.g. 5" : "e.g. 500000"}
              defaultValue={f.minVolume ?? ""}
              className={inputCls}
              title="Filter is always in shares; the unit switch only changes your placeholder."
            />
            <select
              aria-label="Volume input helper unit"
              value={volumeUnit}
              onChange={(e) => setVolumeUnit(e.target.value as "shares" | "lakh")}
              className="focus-ring w-[78px] shrink-0 rounded-lg border border-line bg-surface px-1.5 py-1.5 text-[11px] text-muted"
            >
              <option value="shares">shares</option>
              <option value="lakh">lakh*</option>
            </select>
          </span>
        </label>
        <label className="block">
          <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle" title={hint("stage")}>
            {label("stage")}
          </span>
          <select name="stage" defaultValue={f.stage ?? ""} className={inputCls}>
            <option value="">Any stage</option>
            {STAGE_OPTIONS.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle" title={hint("rsiMin")}>
            {label("rsiMin")}
          </span>
          <input name="rsiMin" type="number" inputMode="decimal" min={0} max={100} step={1} placeholder="e.g. 40" defaultValue={f.rsiMin ?? ""} className={inputCls} />
        </label>
        <label className="block">
          <span className="mb-1 block text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle" title={hint("rsiMax")}>
            {label("rsiMax")}
          </span>
          <input name="rsiMax" type="number" inputMode="decimal" min={0} max={100} step={1} placeholder="e.g. 60" defaultValue={f.rsiMax ?? ""} className={inputCls} />
        </label>
      </div>
      <div className="mt-3.5 flex flex-wrap items-center gap-2">
        <button
          type="submit"
          className="focus-ring inline-flex items-center gap-1.5 rounded-full bg-ink px-4 py-1.5 text-[12px] font-semibold text-bg transition-opacity hover:opacity-90"
        >
          <ListFilter className="h-3.5 w-3.5" aria-hidden /> Apply filters
        </button>
        <Link
          href={withDate("/screeners?view=custom", payload.requestedDate)}
          className="focus-ring inline-flex items-center rounded-full border border-line bg-surface px-3.5 py-1.5 text-[12px] font-medium text-muted transition-colors hover:text-ink"
        >
          Clear all
        </Link>
        <span className="text-[11px] text-subtle">
          Daily volume is today&apos;s traded quantity in shares. *The unit switch is a placeholder
          helper only — enter the value in shares.
        </span>
      </div>
    </form>
  );
}

function CustomPanel({
  payload,
  savedPresets,
  savedPresetsAvailable,
}: {
  payload: ScreenersPayload;
  savedPresets: ScreenerPresetRow[];
  savedPresetsAvailable: boolean;
}) {
  const customQuery = new URLSearchParams({ view: "custom" });
  // Rebuild the filter query from the payload filters (already normalized/safe)
  if (payload.filters.rsMin !== null) customQuery.set("rsMin", String(payload.filters.rsMin));
  if (payload.filters.near52w !== null) customQuery.set("near52w", String(payload.filters.near52w));
  if (payload.filters.nearAth !== null) customQuery.set("nearAth", String(payload.filters.nearAth));
  if (payload.filters.sectorId !== null) customQuery.set("sector", String(payload.filters.sectorId));
  if (payload.filters.size) customQuery.set("size", payload.filters.size);
  if (payload.filters.minAt20 !== null) customQuery.set("at20", String(payload.filters.minAt20));
  if (payload.filters.minVolume !== null) customQuery.set("minVol", String(payload.filters.minVolume));
  if (payload.filters.stage) customQuery.set("stage", payload.filters.stage);
  if (payload.filters.rsiMin !== null) customQuery.set("rsiMin", String(payload.filters.rsiMin));
  if (payload.filters.rsiMax !== null) customQuery.set("rsiMax", String(payload.filters.rsiMax));
  if (payload.requestedDate) customQuery.set("date", payload.requestedDate);
  const showAllQ = new URLSearchParams(customQuery);
  showAllQ.set("showAll", "1");

  return (
    <div>
      <CustomForm payload={payload} />
      {payload.describedFilters.length > 0 ? (
        <div className="mb-3 flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="font-semibold uppercase tracking-[0.12em] text-subtle">Active:</span>
          {payload.describedFilters.map((d) => (
            <span key={`${d.label}-${d.value}`} className="rounded-full border border-line bg-surface px-2 py-0.5 text-muted">
              {d.label} <span className="font-semibold text-ink">{d.value}</span>
            </span>
          ))}
        </div>
      ) : null}
      <SavedPresets
        variant="full"
        initialPresets={savedPresets}
        available={savedPresetsAvailable}
        sectors={payload.sectors}
        currentFilters={payload.filters}
      />
      <ScreenerResults
        rows={payload.rows}
        totalMatches={payload.totalMatches}
        truncated={payload.truncated}
        showAll={payload.showAll}
        showAllHref={`/screeners?${showAllQ.toString()}`}
        capHref={`/screeners?${customQuery.toString()}`}
        showMatched={false}
        tradeDate={payload.tradeDate}
        rowCap={payload.rowCap}
      />
    </div>
  );
}

/* ---------------------------------------------------------------------------------------
 * Swing setups scanner
 * ------------------------------------------------------------------------------------- */

function swingHref(timeframe: SwingTimeframe, setup: string | null, date: string | null = null): string {
  const q = new URLSearchParams({ tab: "swing", timeframe });
  if (setup) q.set("setup", setup);
  if (date) q.set("date", date);
  return `/screeners?${q.toString()}`;
}

type SwingSortKey = "symbol" | "close" | "ret_1d" | "rs_rank" | "rsi_14" | "vol_ratio_20" | "pct_from_52wh" | "pivot" | "risk_pct" | "dist_to_pivot_pct";

function SwingTable({ payload }: { payload: SwingPayload }) {
  const isWeekly = payload.timeframe === "weekly";
  const [sortKey, setSortKey] = useState<SwingSortKey>("rs_rank");
  const [sortDir, setSortDir] = useState<1 | -1>(-1);
  const PAGE = 40;
  const [visible, setVisible] = useState(PAGE);
  useEffect(() => setVisible(PAGE), [payload.rows]);
  const sorted = useMemo(() => {
    const rows = [...payload.rows];
    rows.sort((a, b) => {
      if (sortKey === "symbol") return sortDir * a.symbol.localeCompare(b.symbol);
      const av = a[sortKey], bv = b[sortKey];
      if (av === null && bv === null) return a.symbol.localeCompare(b.symbol);
      if (av === null) return 1;
      if (bv === null) return -1;
      return sortDir * (av - bv) || a.symbol.localeCompare(b.symbol);
    });
    return rows;
  }, [payload.rows, sortKey, sortDir]);
  const visibleRows = sorted.slice(0, visible);
  const th = (label: string, key: SwingSortKey, title?: string) => (
    <th key={key} className="whitespace-nowrap px-3 py-2 text-right text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle" title={title}>
      <button
        type="button"
        aria-sort={sortKey === key ? (sortDir === -1 ? "descending" : "ascending") : undefined}
        onClick={() => {
          if (sortKey === key) setSortDir((d) => (d === -1 ? 1 : -1));
          else { setSortKey(key); setSortDir(key === "symbol" || key === "risk_pct" || key === "dist_to_pivot_pct" ? 1 : -1); }
        }}
        className="focus-ring rounded uppercase tracking-[0.1em] hover:text-ink"
      >
        {label}{sortKey === key ? (sortDir === -1 ? " ↓" : " ↑") : ""}
      </button>
    </th>
  );
  return (
    <div>
      <div className="card thin-scroll max-h-[74vh] overflow-auto">
        <table className="w-full min-w-[1240px] border-collapse">
          <thead className="sticky top-0 z-10 bg-surface">
            <tr className="border-b border-line">
              <th className="whitespace-nowrap px-4 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle">
                <button type="button" onClick={() => { setSortKey("symbol"); setSortDir((d) => (sortKey === "symbol" ? (d === -1 ? 1 : -1) : 1)); }} className="focus-ring rounded uppercase tracking-[0.1em] hover:text-ink">
                  Stock{sortKey === "symbol" ? (sortDir === -1 ? " ↓" : " ↑") : ""}
                </button>
              </th>
              <th className="whitespace-nowrap px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle">Sector</th>
              <th className="whitespace-nowrap px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle">Setup</th>
              {th("Price", "close")}
              {th("1D", "ret_1d")}
              {th("RS", "rs_rank")}
              {th("RSI", "rsi_14")}
              {th("Vol×20d", "vol_ratio_20")}
              {th("% 52W high", "pct_from_52wh")}
              {th("Pivot", "pivot", "20-session base high — the breakout/entry reference")}
              {th("Stop", "risk_pct", "Base low (10-session for pullbacks, else 20-session); click sorts by risk %")}
              {th("Risk %", "risk_pct", "(Pivot − stop) ÷ pivot")}
              {th("To pivot", "dist_to_pivot_pct", "(Pivot − close) ÷ close")}
              <th className="whitespace-nowrap px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle">Stage</th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((r: SwingRow) => (
              <tr key={r.stock_id} className="border-b border-line/60 last:border-0 hover:bg-surface-2">
                <td className="px-4 py-2">
                  <Link href={`/stocks?symbol=${encodeURIComponent(r.symbol)}`} className="focus-ring rounded text-[12.5px] font-semibold text-ink underline-offset-2 hover:text-brand hover:underline">
                    {r.symbol}
                  </Link>
                  <div className="max-w-[180px] truncate text-[10.5px] text-muted" title={r.company_name}>{r.company_name}</div>
                </td>
                <td className="max-w-[140px] truncate px-3 py-2 text-[11.5px] text-muted" title={r.sector_name ?? undefined}>{r.sector_name ?? "—"}</td>
                <td className="px-3 py-2">
                  <SetupBadges flags={r.setups} max={3} />
                  {isWeekly && r.is_weekly_inside && (
                    <div className="mt-1"><Badge tone="plum" title="This week's range sits inside the prior week's range">Inside bar</Badge></div>
                  )}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right text-[12px] font-medium tabular-nums text-ink">₹{fmtNum(r.close, 2)}</td>
                <td className={cn("whitespace-nowrap px-3 py-2 text-right text-[12px] tabular-nums", toneText(r.ret_1d))}>
                  <span className="inline-flex items-center gap-0.5">
                    {r.ret_1d !== null && r.ret_1d > 0 && <ArrowUpRight className="h-3 w-3" aria-hidden />}
                    {r.ret_1d !== null && r.ret_1d < 0 && <ArrowDownRight className="h-3 w-3" aria-hidden />}
                    {fmtPct(r.ret_1d, 2)}
                  </span>
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right text-[12px] tabular-nums text-ink">{r.rs_rank !== null ? fmtNum(r.rs_rank, 1) : "—"}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right text-[12px] tabular-nums text-ink">{r.rsi_14 !== null ? fmtNum(r.rsi_14, 1) : "—"}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right text-[12px] tabular-nums text-ink">{r.vol_ratio_20 !== null ? `${fmtNum(r.vol_ratio_20, 2)}×` : "—"}</td>
                <td className={cn("whitespace-nowrap px-3 py-2 text-right text-[12px] tabular-nums", toneText(r.pct_from_52wh))}>{fmtPct(r.pct_from_52wh, 1)}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right text-[12px] font-medium tabular-nums text-ink">{r.pivot !== null ? `₹${fmtNum(r.pivot, 2)}` : "—"}</td>
                <td className="whitespace-nowrap px-3 py-2 text-right text-[12px] tabular-nums text-muted">{r.stop !== null ? `₹${fmtNum(r.stop, 2)}` : "—"}</td>
                <td className={cn("whitespace-nowrap px-3 py-2 text-right text-[12px] tabular-nums", r.risk_pct !== null && r.risk_pct <= 8 ? "font-semibold text-pos" : "text-ink")}>
                  {r.risk_pct !== null ? fmtPct(r.risk_pct, 1) : "—"}
                </td>
                <td className="whitespace-nowrap px-3 py-2 text-right text-[12px] tabular-nums text-ink">{r.dist_to_pivot_pct !== null ? fmtPct(r.dist_to_pivot_pct, 1) : "—"}</td>
                <td className="px-3 py-2"><StageBadge stage={r.stage} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {visible < sorted.length && (
        <div className="mt-3 flex items-center gap-2">
          <button type="button" onClick={() => setVisible((v) => v + PAGE)} className="focus-ring rounded-full border border-line bg-surface px-3 py-1.5 text-[11.5px] font-medium text-muted hover:text-ink">
            Show {Math.min(PAGE, sorted.length - visible)} more rows
          </button>
          <button type="button" onClick={() => setVisible(sorted.length)} className="focus-ring rounded-full border border-line bg-surface px-3 py-1.5 text-[11.5px] font-medium text-muted hover:text-ink">
            Show all {sorted.length} rows
          </button>
          <span className="text-[11px] text-subtle">Rendering {visible} of {sorted.length} flagged stocks.</span>
        </div>
      )}
      <p className="mt-3 text-[11px] leading-relaxed text-subtle">
        Pivot = 20-session base high (entry reference); stop = base low (10-session for pullbacks,
        20-session otherwise); risk % = (pivot − stop) ÷ pivot. Levels are split/bonus-adjusted and
        shown in today&apos;s raw-price terms. Framing only — not a recommendation; size positions
        from your own risk budget.
      </p>
    </div>
  );
}

function SwingPanel({ payload }: { payload: SwingPayload }) {
  const tf = payload.timeframe;
  const isWeekly = tf === "weekly";
  const activeSetup = payload.setupFilter;

  return (
    <div>
      <div className="card mb-4 px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-[13.5px] font-semibold tracking-tight text-ink">
              Swing setup scanner
              <span className="ml-2 align-middle text-[11px] font-normal text-subtle">
                liquid universe · 20-session median turnover ≥ ₹5 cr · {fmtNum(payload.liquidCount, 0)} stocks
              </span>
            </h2>
            <p className="mt-1 max-w-2xl text-[11.5px] leading-relaxed text-muted">
              {isWeekly
                ? "Weekly bars are Friday-anchored resamples of split/bonus-adjusted daily prices; the current week is included up to the latest session. Setups on the latest week are carried on that week's daily rows."
                : "Daily setups use the raw trading day's adjusted high, low, close and volume. Multiple setups can hold on the same day."}
            </p>
          </div>
          <div
            role="group"
            aria-label="Timeframe"
            className="flex shrink-0 items-center gap-0.5 rounded-full border border-line bg-surface p-0.5"
          >
            {(["daily", "weekly"] as SwingTimeframe[]).map((t) => (
              <Link
                key={t}
                href={swingHref(t, null, payload.requestedDate)}
                aria-pressed={tf === t}
                className={cn(
                  "focus-ring rounded-full px-3 py-1 text-[11.5px] font-medium capitalize transition-colors",
                  tf === t ? "bg-ink text-bg" : "text-muted hover:text-ink",
                )}
              >
                {t} setups
              </Link>
            ))}
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-line pt-3">
          <Link
            href={swingHref(tf, null, payload.requestedDate)}
            className={cn(
              "focus-ring rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-colors",
              !activeSetup
                ? "border-ink bg-ink text-bg"
                : "border-line bg-surface text-muted hover:text-ink",
            )}
          >
            All flagged <span className="tabular-nums opacity-75">{fmtNum(payload.totalFlaggedUnfiltered, 0)}</span>
          </Link>
          {payload.setupCounts.map((s) => {
            const on = activeSetup === s.name;
            return (
              <Link
                key={s.name}
                href={swingHref(tf, on ? null : s.name, payload.requestedDate)}
                className={cn(
                  "focus-ring rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                  on ? "border-brand bg-brand text-white" : "border-line bg-surface text-muted hover:text-ink",
                )}
              >
                {s.name} <span className="tabular-nums opacity-75">{fmtNum(s.count, 0)}</span>
              </Link>
            );
          })}
        </div>
      </div>

      {payload.flaggedCount === 0 ? (
        <div className="card px-6 py-10 text-center">
          <h3 className="text-sm font-semibold text-ink">
            No {isWeekly ? "weekly" : "daily"} setups currently hold
            {activeSetup ? ` for “${activeSetup}”` : ""}
          </h3>
          <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-muted">
            The rules are strict on purpose — an empty scanner is an honest &ldquo;nothing qualifies
            today&rdquo; rather than a relaxed threshold.{" "}
            {activeSetup && (
              <Link href={swingHref(tf, null, payload.requestedDate)} className="font-medium text-brand underline decoration-brand/30 underline-offset-2">
                Show all flagged stocks
              </Link>
            )}
          </p>
        </div>
      ) : (
        <SwingTable payload={payload} />
      )}

      <details className="card mt-4 px-4 py-3 sm:px-5">
        <summary className="focus-ring flex cursor-pointer list-none items-center gap-2 rounded text-[12px] font-semibold text-ink">
          <BookOpen className="h-4 w-4 text-brand" aria-hidden />
          How the {isWeekly ? "weekly" : "daily"} setups are defined
          <span className="font-normal text-subtle">(ind_v1.1 · transparent rules, no black box)</span>
        </summary>
        <div className="mt-3 overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-[11.5px]">
            <thead>
              <tr className="border-b border-line">
                <th className="px-2 py-1.5 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle">Setup</th>
                <th className={cn("px-2 py-1.5 text-left text-[10px] font-semibold uppercase tracking-[0.1em]", !isWeekly ? "text-ink" : "text-subtle")}>Daily rule</th>
                <th className={cn("px-2 py-1.5 text-left text-[10px] font-semibold uppercase tracking-[0.1em]", isWeekly ? "text-ink" : "text-subtle")}>Weekly rule</th>
              </tr>
            </thead>
            <tbody>
              {SWING_SETUPS.map((s) => (
                <tr key={s.name} className="border-b border-line/60 last:border-0 align-top">
                  <td className="whitespace-nowrap px-2 py-2">
                    <Badge tone={setupTone(s.name)}>{s.name}</Badge>
                  </td>
                  <td className={cn("px-2 py-2 leading-relaxed", !isWeekly ? "text-ink" : "text-muted")}>{s.daily}</td>
                  <td className={cn("px-2 py-2 leading-relaxed", isWeekly ? "text-ink" : "text-muted")}>{s.weekly}</td>
                </tr>
              ))}
              <tr className="align-top">
                <td className="whitespace-nowrap px-2 py-2">
                  <Badge tone="plum">Weekly inside bar</Badge>
                </td>
                <td className="px-2 py-2 text-muted">—</td>
                <td className={cn("px-2 py-2 leading-relaxed", isWeekly ? "text-ink" : "text-muted")}>
                  Current week&apos;s high ≤ prior week&apos;s high and low ≥ prior week&apos;s low
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[10.5px] leading-relaxed text-subtle">
          Trend gates — daily: close &gt; 50 DMA &gt; 200 DMA; weekly: close &gt; 30-week SMA and 10-week
          SMA &gt; 30-week SMA. VCP / tight base, Pullback 20/50 DMA and Pivot / breakout are
          derived classifications computed from the same stored indicators (contraction ratios,
          DMA tags, 52W-high proximity); pivot/stop levels come from the 10/20-session base.
          Volume ratio = today&apos;s (or this week&apos;s) volume ÷ the mean of
          the prior 20 sessions (prior 10 weeks). Range % = (rolling high − rolling low) ÷ rolling mean
          close × 100. Loaded-history high means the highest adjusted price since AlphaDesk&apos;s data
          begins (Jun 2025), not a lifetime high.
        </p>
      </details>
    </div>
  );
}

/* ---------------------------------------------------------------------------------------
 * Root
 * ------------------------------------------------------------------------------------- */

export function ScreenersView({
  view,
  screeners,
  swing,
  savedPresets = [],
  savedPresetsAvailable = true,
  asOfError = null,
  preserveQuery = "",
}: {
  view: ScreenersViewMode;
  screeners: ScreenersPayload | null;
  swing: SwingPayload | null;
  savedPresets?: ScreenerPresetRow[];
  savedPresetsAvailable?: boolean;
  asOfError?: string | null;
  preserveQuery?: string;
}) {
  const info = screeners ?? swing;
  return (
    <div>
      <ViewTabs view={view} date={info?.requestedDate ?? null} />
      <AsOfBar
        asOf={info?.asOf ?? null}
        requestedDate={info?.requestedDate ?? null}
        latestDate={info?.latestDate ?? null}
        earliestDate={info?.earliestDate ?? null}
        snapped={info?.asOfSnapped ?? false}
        error={asOfError}
        preserveQuery={preserveQuery}
      />
      {view === "presets" && screeners && (
        <PresetsPanel
          payload={screeners}
          savedPresets={savedPresets}
          savedPresetsAvailable={savedPresetsAvailable}
        />
      )}
      {view === "custom" && screeners && (
        <CustomPanel
          payload={screeners}
          savedPresets={savedPresets}
          savedPresetsAvailable={savedPresetsAvailable}
        />
      )}
      {view === "swing" && swing && <SwingPanel payload={swing} />}
      {view !== "swing" && screeners && (
        <Callout tone="info" className="mt-5" title="What this screen is — and is not">
          Rules run on stored NSE Bhavcopy end-of-day prices and the deterministic{" "}
          <span className="font-medium text-ink">ind_v1.1</span> indicators for{" "}
          {screeners.tradeDate ? fmtDateIN(screeners.tradeDate) : "the latest session"}. Presets use a
          liquidity baseline of 20-session median turnover ≥ ₹1 cr ({fmtNum(screeners.meta.liquid_count, 0)}{" "}
          stocks of {fmtNum(screeners.meta.scanned_count, 0)} priced active mainboard scrips). No
          forward returns, backtests or recommendations are implied.{" "}
          <span className="text-muted">
            Company size is an NSE index proxy (Large = Nifty 100, Mid = Midcap 150, Small = Smallcap
            250) and shows “—” outside those lists; sector labels come from the NSE index-proxy
            sector map.
          </span>
        </Callout>
      )}
    </div>
  );
}
