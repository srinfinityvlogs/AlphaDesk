"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import dynamic from "next/dynamic";
import { Building2, Landmark, ShieldAlert, Users, Zap } from "lucide-react";
import type { FlowsPayload } from "@/lib/flows-server";
import type { CashPayload, DealsPayload, FpiSectorPayload, ShareholdingScreensPayload } from "@/lib/flows";
import { cn } from "@/lib/format";
// Recharts-heavy panel loads as a separate chunk, out of First Load JS.
const CashFlowsPanel = dynamic(
  () => import("./CashFlowsPanel").then((m) => m.CashFlowsPanel),
  {
    loading: () => (
      <div className="h-[420px] w-full animate-pulse rounded-xl bg-surface-muted/60" aria-hidden />
    ),
  },
);
import { FpiSectorsPanel } from "./FpiSectorsPanel";
import { DealsPanel } from "./DealsPanel";
import { ShareholdingScreensPanel } from "./ShareholdingScreensPanel";

export type FlowsTabKey = "cash" | "fpi" | "deals" | "stocks";

function TabLoading({ error, onRetry }: { error: string | null; onRetry: () => void }) {
  if (error) {
    return (
      <div className="card flex flex-col items-start gap-3 px-5 py-6">
        <p className="text-[12.5px] text-muted">This tab could not be loaded ({error}).</p>
        <button
          type="button"
          onClick={onRetry}
          className="focus-ring rounded-lg border border-line bg-surface px-3 py-1.5 text-[12px] font-medium text-ink transition-colors hover:border-line-strong"
        >
          Retry
        </button>
      </div>
    );
  }
  return <div className="h-[420px] w-full animate-pulse rounded-xl bg-surface-muted/60" aria-hidden />;
}

const TABS_ORDER: FlowsTabKey[] = ["cash", "fpi", "deals", "stocks"];

export function FlowsView({
  initialTab = "cash",
  cash: initialCash,
  fpi: initialFpi,
  deals: initialDeals = null,
  stocks: initialStocks = null,
  freshness,
  cashDays,
  fpiPeriods,
}: {
  initialTab?: FlowsTabKey;
  /** Only the initially opened tab's data is server-rendered; the other
   *  tab is fetched from /api/flows?part=… on first click. */
  cash: CashPayload | null;
  fpi: FpiSectorPayload | null;
  deals?: DealsPayload | null;
  stocks?: ShareholdingScreensPayload | null;
  freshness: FlowsPayload["freshness"];
  cashDays: number;
  fpiPeriods: number;
}) {
  const [tab, setTab] = useState<FlowsTabKey>(initialTab);
  const [cash, setCash] = useState<CashPayload | null>(initialCash);
  const [fpi, setFpi] = useState<FpiSectorPayload | null>(initialFpi);
  const [deals, setDeals] = useState<DealsPayload | null>(initialDeals);
  const [stocks, setStocks] = useState<ShareholdingScreensPayload | null>(initialStocks);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  useEffect(() => {
    const needCash = tab === "cash" && cash === null;
    const needFpi = tab === "fpi" && fpi === null;
    const needDeals = tab === "deals" && deals === null;
    const needStocks = tab === "stocks" && stocks === null;
    if (!needCash && !needFpi && !needDeals && !needStocks) return;
    const ctrl = new AbortController();
    setLoadError(null);
    fetch(`/api/flows?part=${tab}`, { signal: ctrl.signal })
      .then(async (res) => {
        const json = (await res.json()) as {
          cash?: CashPayload;
          fpi?: FpiSectorPayload;
          deals?: DealsPayload;
          stocks?: ShareholdingScreensPayload;
          error?: string;
        };
        if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
        if (needCash && json.cash) setCash(json.cash);
        if (needFpi && json.fpi) setFpi(json.fpi);
        if (needDeals && json.deals) setDeals(json.deals);
        if (needStocks && json.stocks) setStocks(json.stocks);
      })
      .catch((err: unknown) => {
        if (ctrl.signal.aborted) return;
        setLoadError(err instanceof Error ? err.message : "Could not load this tab.");
      });
    return () => ctrl.abort();
  }, [tab, cash, fpi, deals, stocks, retryTick]);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const tabListRef = useRef<HTMLDivElement | null>(null);

  const revealTab = (key: FlowsTabKey) => {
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

  const selectTab = (key: FlowsTabKey) => {
    setTab(key);
    revealTab(key);
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    url.searchParams.delete("tab");
    url.searchParams.delete("view");
    if (key === "fpi") url.searchParams.set("tab", key);
    if (key === "deals" || key === "stocks") url.searchParams.set("view", key);
    // Period only applies to the NSDL FPI tab; drop it when switching away.
    if (key !== "fpi") url.searchParams.delete("period");
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  };

  const onTabKeyDown = (ev: KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (ev.key !== "ArrowRight" && ev.key !== "ArrowLeft" && ev.key !== "Home" && ev.key !== "End") {
      return;
    }
    ev.preventDefault();
    const last = TABS_ORDER.length - 1;
    let next = idx;
    if (ev.key === "ArrowRight") next = idx === last ? 0 : idx + 1;
    if (ev.key === "ArrowLeft") next = idx === 0 ? last : idx - 1;
    if (ev.key === "Home") next = 0;
    if (ev.key === "End") next = last;
    const key = TABS_ORDER[next];
    selectTab(key);
    tabRefs.current[next]?.focus();
  };


  const tabs: Array<{
    key: FlowsTabKey;
    label: string;
    hint: string;
    icon: typeof Landmark;
    count?: string;
  }> = [
    {
      key: "cash",
      label: "FII / DII cash",
      hint: "Daily FII/FPI and DII cash-market buy, sell and net from NSE — latest session plus history you have synced",
      icon: Landmark,
      count: cashDays > 0 ? `${cashDays} session${cashDays === 1 ? "" : "s"}` : undefined,
    },
    {
      key: "fpi",
      label: "NSDL FPI by sector",
      hint: "Fortnightly FPI net investment and assets under custody by sector from NSDL, plus streaks, heatmap and an empirical backtest",
      icon: Building2,
      count: fpiPeriods > 0 ? `${fpiPeriods} fortnights` : undefined,
    },
    {
      key: "deals",
      label: "Bulk / block deals",
      hint: "Client-level NSE bulk and block deal disclosures with buy/sell, quantity, price and value",
      icon: Zap,
    },
    {
      key: "stocks",
      label: "Shareholding screens",
      hint: "Quarter-on-quarter FII, DII and promoter holding changes by stock",
      icon: Users,
    },
  ];

  return (
    <div>
      <div className="mb-5 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div
          ref={tabListRef}
          role="tablist"
          aria-label="Institutional flows sections"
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
                id={`flows-tab-${t.key}`}
                aria-selected={active}
                aria-controls={`flows-panel-${t.key}`}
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
          Two separate lenses on institutional money · formula{" "}
          <span className="font-medium text-muted">flow_v1.0</span> · EOD / post-fortnight
        </p>
      </div>

      <div className="card mb-6 flex items-start gap-3 px-4 py-3">
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden />
        <p className="text-[11.5px] leading-relaxed text-muted">
          <span className="font-medium text-ink">These two datasets measure different things and are never added together.</span>{" "}
          NSE&apos;s daily FII/FPI cash figure is exchange-reported, provisional, combined-segment
          cash-market turnover. NSDL&apos;s fortnightly sector table is custodian-settled net
          investment across equity, debt and hybrid instruments with a publication lag. A negative
          NSE FII cash day and a positive NSDL FPI fortnight can both be true at once.
        </p>
      </div>

      <div role="tabpanel" id={`flows-panel-${tab}`} aria-labelledby={`flows-tab-${tab}`}>
        {tab === "cash" ? (
          cash ? (
            <CashFlowsPanel cash={cash} freshness={freshness.institutional_flows} />
          ) : (
            <TabLoading error={loadError} onRetry={() => setRetryTick((t) => t + 1)} />
          )
        ) : tab === "fpi" ? (
          fpi ? (
            <FpiSectorsPanel fpi={fpi} freshness={freshness.fpi_sector_flows} />
          ) : (
            <TabLoading error={loadError} onRetry={() => setRetryTick((t) => t + 1)} />
          )
        ) : tab === "deals" ? (
          deals ? (
            <DealsPanel deals={deals} />
          ) : (
            <TabLoading error={loadError} onRetry={() => setRetryTick((t) => t + 1)} />
          )
        ) : stocks ? (
          <ShareholdingScreensPanel data={stocks} />
        ) : (
          <TabLoading error={loadError} onRetry={() => setRetryTick((t) => t + 1)} />
        )}
      </div>
    </div>
  );
}
