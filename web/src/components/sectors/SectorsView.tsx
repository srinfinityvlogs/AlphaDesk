"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ArrowLeftRight, IndianRupee, LayoutGrid, Orbit, Table2 } from "lucide-react";
import type { IndicesValuationPayload, SectorBenchmarkSnapshot } from "@/lib/queries";
import { rrgDaysFor, type SectorCoverage, type SectorRrgPayload } from "@/lib/sectors";
import type { RevenueProfitPayload } from "@/lib/stocks-server";
import { cn } from "@/lib/format";
import { Panel } from "@/components/ui/Panel";
import { EmptyState } from "@/components/ui/StateViews";
import { SectorOverview } from "./SectorOverview";
import { SectorShift } from "./SectorShift";
import { RrgExplorer } from "./RrgExplorer";
import { IndicesTable } from "./IndicesTable";
import { RevenueProfit } from "./RevenueProfit";

export type SectorsTabKey = "overview" | "shift" | "rrg" | "indices" | "revenue";
type TabKey = SectorsTabKey;

const TABS_ORDER: TabKey[] = ["overview", "shift", "rrg", "indices", "revenue"];

const EMPTY_REVENUE: RevenueProfitPayload = {
  quarters: [],
  selected: null,
  minReported: 2,
  status: null,
  lastSuccessAt: null,
  sectorsAwaiting: [],
  computedAt: "",
};

interface TabDef {
  key: TabKey;
  label: string;
  hint: string;
  icon: typeof LayoutGrid;
  count?: string;
}

export function SectorsView({
  overview,
  indices,
  initialRrg,
  coverage,
  sectorStatus,
  indexStatus,
  indexHistoryStatus,
  initialTab = "overview",
  initialRevenue = null,
}: {
  overview: SectorBenchmarkSnapshot[];
  indices: IndicesValuationPayload | null;
  initialRrg: SectorRrgPayload | null;
  coverage: SectorCoverage | null;
  sectorStatus: string | null;
  indexStatus: string | null;
  indexHistoryStatus?: string | null;
  initialTab?: SectorsTabKey;
  initialRevenue?: RevenueProfitPayload | null;
}) {
  const [tab, setTab] = useState<TabKey>(initialTab);
  // Tabs other than the one opened first are fetched on first click instead
  // of being server-rendered into every page load.
  const [indicesData, setIndicesData] = useState<IndicesValuationPayload | null>(indices);
  const [rrgData, setRrgData] = useState<SectorRrgPayload | null>(initialRrg);
  const [revenueData, setRevenueData] = useState<RevenueProfitPayload | null>(initialRevenue);
  const [lazyError, setLazyError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    const needsFetch =
      (tab === "indices" && indicesData === null) ||
      (tab === "rrg" && rrgData === null) ||
      (tab === "revenue" && revenueData === null);
    if (!needsFetch || lazyError) return;
    const ctrl = new AbortController();
    const url =
      tab === "indices"
        ? "/api/sectors?part=indices"
        : tab === "rrg"
          ? `/api/sectors/rrg?mode=sector_indices&benchmark=NIFTY_500&timeframe=daily&days=${rrgDaysFor("daily")}`
          : "/api/sectors/revenue";
    fetch(url, { signal: ctrl.signal })
      .then(async (res) => {
        const json = (await res.json()) as Record<string, unknown> & { error?: string };
        if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
        return json;
      })
      .then((json) => {
        if (tab === "indices") {
          if (!json.indices) throw new Error("Indices data is unavailable");
          setIndicesData(json.indices as IndicesValuationPayload);
        } else if (tab === "rrg") setRrgData(json as unknown as SectorRrgPayload);
        else {
          if (!json.payload) throw new Error("Revenue & Profit data is unavailable");
          setRevenueData(json.payload as RevenueProfitPayload);
        }
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setLazyError(err instanceof Error ? err.message : "Could not load this tab");
      });
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, indicesData, rrgData, revenueData, retryTick]);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const tabListRef = useRef<HTMLDivElement | null>(null);

  // On narrow screens the tab strip scrolls horizontally; keep the active tab in view
  // (e.g. a deep link to ?tab=revenue) without moving the page itself. Measure with
  // bounding rects relative to the scroller so container padding is not miscounted.
  const revealTab = (key: TabKey) => {
    const list = tabListRef.current;
    const idx = TABS_ORDER.indexOf(key);
    const btn = idx >= 0 ? tabRefs.current[idx] : null;
    if (!list || !btn) return;
    const listRect = list.getBoundingClientRect();
    const btnRect = btn.getBoundingClientRect();
    const left = btnRect.left - listRect.left + list.scrollLeft;
    const right = left + btnRect.width;
    if (left < list.scrollLeft) list.scrollLeft = Math.max(0, left - 12);
    else if (right > list.scrollLeft + list.clientWidth) list.scrollLeft = right - list.clientWidth + 12;
  };

  useEffect(() => {
    revealTab(initialTab);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectTab = (key: TabKey) => {
    setLazyError(null);
    setTab(key);
    revealTab(key);
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    if (key === "overview") url.searchParams.delete("tab");
    else url.searchParams.set("tab", key);
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  };

  const sectorCount = overview[0]?.rows.length ?? 0;
  const indexCount = indicesData?.rows.length ?? 0;

  const tabs: TabDef[] = [
    {
      key: "overview",
      label: "Overview",
      hint: "Sector strength vs a benchmark",
      icon: LayoutGrid,
      count: sectorCount > 0 ? String(sectorCount) : undefined,
    },
    {
      key: "shift",
      label: "Sectoral Shift",
      hint: "7 / 15 / 30-session rank rotation, strong themes and My view comparison",
      icon: ArrowLeftRight,
      count: sectorCount > 0 ? String(sectorCount) : undefined,
    },
    {
      key: "rrg",
      label: "RRG",
      hint: "Relative Rotation Graph approximation",
      icon: Orbit,
    },
    {
      key: "indices",
      label: "Indices",
      hint: "NSE index levels, valuation, 7-year P/E bands and long-horizon returns",
      icon: Table2,
      count: indexCount > 0 ? String(indexCount) : undefined,
    },
    {
      key: "revenue",
      label: "Revenue & Profit",
      hint: "Sector revenue, margins and profit growth from stored quarterly results (fund_v1.0)",
      icon: IndianRupee,
      count: sectorCount > 0 ? String(sectorCount) : undefined,
    },
  ];

  const onTabKeyDown = (ev: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (ev.key !== "ArrowRight" && ev.key !== "ArrowLeft") return;
    ev.preventDefault();
    const dir = ev.key === "ArrowRight" ? 1 : -1;
    const next = (idx + dir + tabs.length) % tabs.length;
    selectTab(tabs[next].key);
    tabRefs.current[next]?.focus();
  };

  return (
    <div>
      <div className="mb-5 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div
          ref={tabListRef}
          role="tablist"
          aria-label="Sector intelligence sections"
          className="no-scrollbar flex max-w-full items-center gap-1 self-start overflow-x-auto rounded-full border border-line bg-surface p-1"
        >
          {tabs.map((t, idx) => {
            const active = tab === t.key;
            const Icon = t.icon;
            return (
              <button
                key={t.key}
                ref={(el) => {
                  tabRefs.current[idx] = el;
                }}
                type="button"
                role="tab"
                id={`sectors-tab-${t.key}`}
                aria-selected={active}
                aria-controls={`sectors-panel-${t.key}`}
                tabIndex={active ? 0 : -1}
                title={t.hint}
                onClick={() => selectTab(t.key)}
                onKeyDown={(ev) => onTabKeyDown(ev, idx)}
                className={cn(
                  "focus-ring inline-flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[12.5px] font-medium transition-colors",
                  active ? "bg-ink text-bg" : "text-muted hover:bg-surface-muted hover:text-ink",
                )}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden />
                {t.label}
                {t.count && (
                  <span
                    className={cn(
                      "rounded-full px-1.5 text-[10px] tabular-nums",
                      active ? "bg-bg/20 text-bg" : "bg-surface-muted text-subtle",
                    )}
                  >
                    {t.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <p className="text-[11px] leading-relaxed text-subtle sm:text-right">
          Every number is EOD and labelled Sourced or Calculated · formula{" "}
          <span className="font-medium text-muted">sector_v1.0</span> ·{" "}
          <span className="font-medium text-muted">fund_v1.0</span>
        </p>
      </div>

      <div
        role="tabpanel"
        id={`sectors-panel-${tab}`}
        aria-labelledby={`sectors-tab-${tab}`}
      >
        {tab === "overview" && (
          <SectorOverview snapshots={overview} coverage={coverage} status={sectorStatus} />
        )}
        {tab === "shift" && <SectorShift snapshots={overview} status={sectorStatus} />}
        {(tab === "rrg" || tab === "indices" || tab === "revenue") &&
        ((tab === "rrg" && rrgData === null) ||
          (tab === "indices" && indicesData === null) ||
          (tab === "revenue" && revenueData === null)) ? (
          <Panel>
            <EmptyState
              title={lazyError ? "This tab could not be loaded" : "Loading…"}
              message={
                lazyError ? (
                  <>
                    {lazyError}{" "}
                    <button
                      type="button"
                      className="font-medium text-brand underline underline-offset-2"
                      onClick={() => {
                        setLazyError(null);
                        setRetryTick((t) => t + 1);
                      }}
                    >
                      Retry
                    </button>
                  </>
                ) : (
                  "Fetching this tab's data."
                )
              }
            />
          </Panel>
        ) : (
          <>
            {tab === "rrg" && rrgData && <RrgExplorer initial={rrgData} />}
            {tab === "indices" && (
              <IndicesTable
                data={indicesData}
                status={indexStatus}
                historyStatus={indexHistoryStatus}
              />
            )}
            {tab === "revenue" && <RevenueProfit initial={revenueData ?? EMPTY_REVENUE} />}
          </>
        )}
      </div>
    </div>
  );
}
