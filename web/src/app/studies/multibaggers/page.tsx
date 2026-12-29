import Link from "next/link";
import { Database } from "lucide-react";
import { configuredDbStatus } from "@/lib/db";
import { fmtNum, fmtPct } from "@/lib/format";
import { fmtMultiple } from "@/lib/research";
import { getMultibaggers } from "@/lib/research-server";
import { getSymbolCagrs } from "@/lib/studies-server";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { DbDisconnected, EmptyState } from "@/components/ui/StateViews";
import { MultibaggersViewLazy as MultibaggersView } from "@/components/research/StudyViewsLazy";

export const dynamic = "force-dynamic";
export const metadata = { title: "Past Multibaggers · Studies" };

const TH =
  "whitespace-nowrap px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle";
const TD = "whitespace-nowrap px-3 py-2 text-[12px] tabular-nums text-ink";

export default async function MultibaggersStudyPage() {
  const db = configuredDbStatus();
  const header = (
    <PageHeader
      eyebrow="Studies · Past Multibaggers"
      title="Stocks that went up 5× or more"
      description="20-year episodes from the local price archive (same snapshot as Market Data → Multibaggers), plus the earnings engine behind the biggest ones: trailing sales/PAT CAGR from stored quarterly results. Survivorship-biased — only currently active stocks are in the archive."
      right={
        <Link href="/studies" className="text-[12px] font-medium text-brand hover:text-brand-strong">
          ← All studies
        </Link>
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

  const study = await getMultibaggers().catch(() => null);
  if (!study) {
    return (
      <>
        {header}
        <Panel>
          <EmptyState
            icon={Database}
            title="Multibaggers study has not been generated yet"
            message={
              <>
                Run <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px]">.venv/bin/alphadesk backfill-history</code>{" "}
                once, then <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px]">.venv/bin/alphadesk run-studies</code>{" "}
                on the Mac to persist the snapshot.
              </>
            }
          />
        </Panel>
      </>
    );
  }

  // Earnings engine behind the largest episodes (unique symbols, top 25 by multiple).
  const topEpisodes = [...study.rows].sort((a, b) => b.multiple - a.multiple);
  const seen = new Set<string>();
  const topUnique = topEpisodes.filter((r) => {
    if (seen.has(r.symbol)) return false;
    seen.add(r.symbol);
    return true;
  }).slice(0, 25);
  const cagrs = await getSymbolCagrs(topUnique.map((r) => r.symbol)).catch(() => []);
  const cagrBySymbol = new Map(cagrs.map((c) => [c.symbol, c]));
  const withCagr = topUnique.filter((r) => cagrBySymbol.get(r.symbol)?.sales_cagr_pct !== null && cagrBySymbol.get(r.symbol)?.sales_cagr_pct !== undefined);

  return (
    <>
      {header}
      <div className="space-y-5">
        <MultibaggersView
          summary={study.summary}
          rows={study.rows}
          caveats={study.meta?.caveats ?? ""}
          asOf={study.meta?.as_of_date ?? null}
        />
        <Panel>
          <PanelHeader
            eyebrow="Earnings engine"
            title="Sales & PAT CAGR behind the biggest episodes"
            subtitle="Trailing-twelve-month revenue/PAT CAGR over ~3 years from stored quarterly results (preferred basis per quarter). Price episodes can predate stored results, so this describes the recent earnings engine, not the whole episode."
          />
          {withCagr.length === 0 ? (
            <p className="px-5 py-4 text-xs text-muted">
              No stored quarterly history long enough to compute CAGR for the top episode symbols yet.
            </p>
          ) : (
            <div className="thin-scroll overflow-x-auto">
              <table className="w-full min-w-[820px] border-collapse">
                <thead>
                  <tr className="border-b border-line bg-surface-2">
                    <th className={TH}>Stock</th>
                    <th className={TH}>Sector</th>
                    <th className={`${TH} text-right`}>Episode multiple</th>
                    <th className={`${TH} text-right`}>Years</th>
                    <th className={`${TH} text-right`}>Sales CAGR</th>
                    <th className={`${TH} text-right`}>PAT CAGR</th>
                    <th className={`${TH} text-right`}>CAGR window</th>
                  </tr>
                </thead>
                <tbody>
                  {withCagr.map((r) => {
                    const c = cagrBySymbol.get(r.symbol);
                    return (
                      <tr key={r.symbol} className="border-b border-line/60 last:border-0 hover:bg-surface-2">
                        <td className="px-3 py-2">
                          <Link
                            href={`/stocks?symbol=${encodeURIComponent(r.symbol)}`}
                            className="focus-ring rounded text-[12.5px] font-semibold text-ink underline-offset-2 hover:text-brand hover:underline"
                          >
                            {r.symbol}
                          </Link>
                          <div className="max-w-[220px] truncate text-[10.5px] text-muted">{r.company_name}</div>
                        </td>
                        <td className={`${TD} text-muted`}>{r.sector || "—"}</td>
                        <td className={`${TD} text-right font-semibold`}>{fmtMultiple(r.multiple)}</td>
                        <td className={`${TD} text-right`}>{fmtNum(r.years, 1)}</td>
                        <td className={`${TD} text-right ${(c?.sales_cagr_pct ?? 0) > 0 ? "text-pos" : "text-neg"}`}>
                          {fmtPct(c?.sales_cagr_pct, 1)}
                        </td>
                        <td className={`${TD} text-right ${(c?.pat_cagr_pct ?? 0) > 0 ? "text-pos" : "text-neg"}`}>
                          {fmtPct(c?.pat_cagr_pct, 1)}
                        </td>
                        <td className={`${TD} text-right text-muted`}>
                          {c?.years ? `${fmtNum(c.years, 1)}y TTM` : "—"}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <p className="border-t border-line px-5 py-3 text-[11px] leading-relaxed text-muted">
            Methodology: an episode is a 5-year window in the 20-year archive where split-adjusted close rose ≥5×
            (≥10× flagged separately); overlapping windows are collapsed per stock. CAGR uses TTM sums ending at the
            latest stored quarter vs the TTM ending closest to 3 years earlier, only when both are positive.
          </p>
        </Panel>
      </div>
    </>
  );
}
