import { configuredDbStatus } from "@/lib/db";
import { getFreshnessMap } from "@/lib/queries";
import { parseAsOfDate, parseCustomFilters, parsePresetIds } from "@/lib/stocks";
import { todayIst } from "@/lib/stocks-server";
import { runScreeners, runSwingScan, type SwingTimeframe } from "@/lib/stocks-server";
import { listSavedPresets } from "@/lib/screener-presets-server";
import type { ScreenerPresetRow } from "@/lib/screener-presets";
import { fmtDateIN, fmtIstStamp } from "@/lib/format";
import { PageHeader } from "@/components/ui/PageHeader";
import { FreshnessBadge } from "@/components/ui/FreshnessBadge";
import { DbDisconnected, EmptyState } from "@/components/ui/StateViews";
import { Panel } from "@/components/ui/Panel";
import { ScreenersView, type ScreenersViewMode } from "@/components/screeners/ScreenersView";

export const dynamic = "force-dynamic";

export const metadata = { title: "Screeners" };

type SP = Record<string, string | string[] | undefined>;

function one(v: string | string[] | undefined): string | undefined {
  if (Array.isArray(v)) return v[0];
  return v;
}

export default async function ScreenersPage({ searchParams }: { searchParams: Promise<SP> }) {
  const sp = await searchParams;
  const db = configuredDbStatus();

  const header = (
    <PageHeader
      eyebrow="Stock Intelligence · ind_v1.1"
      title="Find the setups that fit your rules."
      description="21 transparent preset screeners, a 10-filter custom builder with your own saved presets, and the daily / weekly swing setup scanner — all calculated from stored NSE end-of-day prices. Every rule is printed under the screen, and an empty result stays empty."
      right={
        <>
          <FreshnessBadge status={null} />
          <span className="text-[11px] text-subtle">Loading market data…</span>
        </>
      }
    />
  );

  if (!db.connected) {
    return (
      <>
        {header}
        <DbDisconnected db={db} />
      </>
    );
  }

  const asOfParsed = parseAsOfDate(one(sp.date), todayIst());
  const asOf = asOfParsed.date;
  const viewRaw = (one(sp.view) ?? one(sp.tab) ?? "").trim();
  const view: ScreenersViewMode = viewRaw === "custom" ? "custom" : viewRaw === "swing" ? "swing" : "presets";

  try {
    // Freshness, saved presets and the screen itself are independent:
    // run them in parallel instead of as a waterfall.
    const runView = () => {
      if (view === "swing") {
        const timeframe: SwingTimeframe = one(sp.timeframe) === "weekly" ? "weekly" : "daily";
        return runSwingScan(timeframe, one(sp.setup) ?? null, asOf);
      }
      if (view === "custom") {
        const filters = parseCustomFilters({
          rsMin: one(sp.rsMin),
          near52w: one(sp.near52w),
          nearAth: one(sp.nearAth),
          sector: one(sp.sector),
          size: one(sp.size),
          at20: one(sp.at20),
          minVol: one(sp.minVol),
          stage: one(sp.stage),
          rsiMin: one(sp.rsiMin),
          rsiMax: one(sp.rsiMax),
        });
        return runScreeners({ view: "custom", filters, showAll: one(sp.showAll) === "1", asOf });
      }
      return runScreeners({
        view: "presets",
        presetIds: parsePresetIds(one(sp.presets)),
        showAll: one(sp.showAll) === "1",
        asOf,
      });
    };

    const [freshness, saved, result] = await Promise.all([
      getFreshnessMap(),
      view !== "swing"
        ? listSavedPresets()
        : Promise.resolve({ presets: [] as ScreenerPresetRow[], available: true }),
      runView(),
    ]);
    const fresh = freshness.daily_prices ?? null;
    const savedPresets = saved.presets;
    const savedPresetsAvailable = saved.available;
    const screeners = view === "swing" ? null : (result as Awaited<ReturnType<typeof runScreeners>>);
    const swing = view === "swing" ? (result as Awaited<ReturnType<typeof runSwingScan>>) : null;

    const tradeDate = screeners?.tradeDate ?? swing?.tradeDate ?? null;

    return (
      <>
        <PageHeader
          eyebrow="Stock Intelligence · ind_v1.1"
          title="Find the setups that fit your rules."
          description={
            <>
              Transparent screens over the liquid NSE mainboard universe — 21 presets, a 10-filter
              custom builder that can save your own presets, and daily / weekly swing setups,
              calculated from the stored end-of-day session of{" "}
              <span className="font-medium text-ink">
                {tradeDate ? fmtDateIN(tradeDate) : "the latest session"}
              </span>
              . Nothing here is a recommendation, and an empty result stays empty.
            </>
          }
          right={
            <>
              <div className="flex items-center gap-2">
                <FreshnessBadge status={fresh?.status} />
                <span className="text-[11px] text-subtle">
                  {fresh?.last_success_at
                    ? `Prices updated ${fmtIstStamp(fresh.last_success_at)}`
                    : "Price freshness not recorded"}
                </span>
              </div>
              <span className="text-[10.5px] text-subtle">
                EOD only · formulas ind_v1.1 · universe: active mainboard scrips
              </span>
            </>
          }
        />
        {screeners && screeners.meta.scanned_count === 0 ? (
          <Panel>
            <EmptyState
              title="No indicators computed yet"
              message={
                <>
                  Run{" "}
                  <code className="rounded bg-surface-muted px-1">alphadesk recompute</code> after
                  the daily EOD pipeline has loaded prices. Screeners read only stored indicators
                  and never invent values.
                </>
              }
            />
          </Panel>
        ) : (
          <ScreenersView
            view={view}
            asOfError={asOfParsed.error}
            preserveQuery={new URLSearchParams(
              Object.entries(sp).flatMap(([k, v]) =>
                k === "date" || v === undefined ? [] : [[k, Array.isArray(v) ? v[0] : v] as [string, string]],
              ),
            ).toString()}
            screeners={screeners}
            swing={swing}
            savedPresets={savedPresets}
            savedPresetsAvailable={savedPresetsAvailable}
          />
        )}
      </>
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Screener query failed";
    return (
      <>
        {header}
        <Panel>
          <EmptyState
            title="Screener data could not be loaded"
            message={
              <>
                The database answered but the screener query failed ({message}). Check{" "}
                <a href="/data-health" className="text-brand underline underline-offset-2">
                  Data Health
                </a>{" "}
                or retry after the next EOD recompute.
              </>
            }
          />
        </Panel>
      </>
    );
  }
}
