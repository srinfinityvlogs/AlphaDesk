import { configuredDbStatus } from "@/lib/db";
import { getLiveMap } from "@/lib/map-portal-server";
import { fmtDateIN } from "@/lib/format";
import { PageHeader } from "@/components/ui/PageHeader";
import { DbDisconnected, EmptyState } from "@/components/ui/StateViews";
import { LiveMapView } from "@/components/live-map/LiveMapView";

export const dynamic = "force-dynamic";

export const metadata = { title: "F&O Live Map" };

export default async function LiveMapPage() {
  const db = configuredDbStatus();
  const header = (
    <PageHeader
      eyebrow="Market Map · F&O universe"
      title="The F&O market at a glance"
      description="Every F&O stock as a tile, grouped by sector. Tile size follows 20-day average traded value; colour follows the 1D / 1W / 1M return. End-of-day data — the map refreshes after each ingest."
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

  let data;
  try {
    data = await getLiveMap();
  } catch (err) {
    return (
      <>
        {header}
        <EmptyState
          title="Live Map data unavailable"
          message={err instanceof Error ? err.message : "The map query failed. Check Data Health."}
        />
      </>
    );
  }

  return (
    <>
      {header}
      {data.rows.length === 0 ? (
        <EmptyState
          title="No F&O stocks priced yet"
          message="No F&O symbols matched the latest indicator session. Run the daily ingest, then check Data Health."
        />
      ) : (
        <>
          <p className="mb-4 text-[13px] text-muted">
            {data.rows.length} F&O stocks
            {data.tradeDate && <> · session {fmtDateIN(data.tradeDate)}</>}
          </p>
          <LiveMapView data={data} />
        </>
      )}
    </>
  );
}
