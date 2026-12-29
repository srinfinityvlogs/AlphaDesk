import { configuredDbStatus } from "@/lib/db";
import {
  getPortalChart,
  getPortalUniverse,
  getPortalUniverseOptions,
} from "@/lib/map-portal-server";
import type { PortalUniverseKind } from "@/lib/map-portal";
import { PageHeader } from "@/components/ui/PageHeader";
import { DbDisconnected, EmptyState } from "@/components/ui/StateViews";
import { PortalView } from "@/components/portal/PortalView";

export const dynamic = "force-dynamic";

export const metadata = { title: "Chart Portal" };

export default async function PortalPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const db = configuredDbStatus();
  const header = (
    <PageHeader
      eyebrow="Chart Portal · flip workspace"
      title="Flip through charts, fast"
      description="Pick a universe — index, sector, screener preset or your watchlist — then flip stock by stock with the arrow keys or j/k. Price, 20/50/200 DMA, volume and RS rank on every chart; star the ones worth keeping."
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

  try {
    const options = await getPortalUniverseOptions();

    // Default universe: NIFTY 50 constituents if present, else the largest
    // index, else the RS-leaders preset. Deep links: ?kind=sector&id=IT
    const kindParam = (one(sp.kind) ?? "") as PortalUniverseKind;
    const idParam = (one(sp.id) ?? "").trim();
    const pools = { index: options.indices, sector: options.sectors, preset: options.presets };
    let initial = pools.index.find((o) => o.id === "NIFTY_50") ?? pools.index[0] ?? pools.preset[0];
    if (kindParam in pools && idParam) {
      initial = pools[kindParam as keyof typeof pools].find((o) => o.id === idParam) ?? initial;
    }
    if (!initial) {
      return (
        <>
          {header}
          <EmptyState
            title="No chart universes yet"
            message="Index constituents and sector mappings are empty. Run the daily ingest, then check Data Health."
          />
        </>
      );
    }

    const symbols = await getPortalUniverse(initial.kind, initial.id);
    const symbolParam = (one(sp.symbol) ?? "").trim().toUpperCase();
    const startIdx = Math.max(
      0,
      symbols.findIndex((s) => s.symbol === symbolParam),
    );
    const ordered =
      startIdx > 0
        ? [symbols[startIdx], ...symbols.slice(0, startIdx), ...symbols.slice(startIdx + 1)]
        : symbols;
    const chart = ordered.length ? await getPortalChart(ordered[0].symbol) : null;

    return (
      <>
        {header}
        <PortalView
          options={options}
          initialUniverse={{ kind: initial.kind, id: initial.id, label: initial.label }}
          initialSymbols={ordered}
          initialChart={chart}
        />
      </>
    );
  } catch (err) {
    return (
      <>
        {header}
        <EmptyState
          title="Chart Portal unavailable"
          message={err instanceof Error ? err.message : "The portal query failed. Check Data Health."}
        />
      </>
    );
  }
}
