import Link from "next/link";
import { ArrowRight, ExternalLink } from "lucide-react";
import { configuredDbStatus } from "@/lib/db";
import { getDataSources } from "@/lib/queries";
import { cn, fmtDateIN, fmtIstStamp, fmtNum } from "@/lib/format";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { Badge } from "@/components/ui/Badge";
import { FreshnessBadge } from "@/components/ui/FreshnessBadge";
import { DbDisconnected, EmptyState } from "@/components/ui/StateViews";

export const dynamic = "force-dynamic";

export const metadata = { title: "Data Sources" };

const CLASS_LEGEND: Array<{ code: string; meaning: string }> = [
  { code: "A", meaning: "Official and freely accessible" },
  { code: "B", meaning: "Free data with usage, rate-limit, anti-bot, or personal-use limitations" },
  { code: "C", meaning: "Requires manual downloading or uploading (at least initially / fallback)" },
  { code: "D", meaning: "Requires a paid data provider" },
  { code: "E", meaning: "Calculated internally from other legitimate datasets" },
];

const TH =
  "whitespace-nowrap px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle";
const TD = "whitespace-nowrap px-3 py-2 text-[12px] tabular-nums text-ink";

function ClassBadges({ value }: { value: string }) {
  const codes = value
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);
  return (
    <>
      {codes.map((c) => (
        <Badge key={c} tone={c === "E" ? "brand" : c === "C" || c === "D" ? "warn" : "info"}>
          Class {c}
        </Badge>
      ))}
    </>
  );
}

export default async function DataSourcesPage() {
  const db = configuredDbStatus();
  if (!db.connected) {
    return (
      <>
        <PageHeader
          eyebrow="Reference"
          title="Data Sources"
          description="Every dataset in AlphaDesk cites its real origin, access method, classification (A–E) and terms of use."
        />
        <DbDisconnected db={db} />
      </>
    );
  }

  const data = await getDataSources().catch((err: unknown): Error => (err instanceof Error ? err : new Error(String(err))));
  if (data instanceof Error) {
    return (
      <>
        <PageHeader
          eyebrow="Reference"
          title="Data Sources"
          description="Every dataset in AlphaDesk cites its real origin, access method, classification (A–E) and terms of use."
        />
        <DbDisconnected db={{ configured: true, connected: false, error: data.message }} />
      </>
    );
  }
  const { sources, datasets } = data;

  return (
    <>
      <PageHeader
        eyebrow="Reference"
        title="Data Sources"
        description="Every dataset in AlphaDesk cites its real origin, access method, classification (A–E) and terms of use. Nothing here is scraped from a paid terminal or resold; data is pulled from official NSE and Nifty Indices public pages for one person's research, best effort."
        right={
          <Link
            href="/methodology"
            className="inline-flex items-center gap-1 text-[12px] font-medium text-brand transition-colors hover:text-brand-strong"
          >
            Formulas &amp; methodology <ArrowRight className="h-3.5 w-3.5" aria-hidden />
          </Link>
        }
      />

      <section className="mb-7">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle">
            Registered sources
          </h2>
          <span className="text-[11px] text-subtle">
            {sources.length} source{sources.length === 1 ? "" : "s"}
          </span>
        </div>

        {sources.length === 0 ? (
          <Panel>
            <EmptyState
              title="No sources registered"
              message="Run `alphadesk init-db` to seed the source registry."
            />
          </Panel>
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {sources.map((s) => {
              const isHttp = /^https?:\/\//.test(s.base_url);
              return (
                <Panel key={s.source_id} className="flex flex-col p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h3 className="text-[14px] font-semibold leading-snug tracking-tight text-ink">
                        {s.name}
                      </h3>
                      <div className="mt-1 font-mono text-[10.5px] text-subtle">{s.code}</div>
                    </div>
                    <div className="flex shrink-0 flex-wrap justify-end gap-1.5">
                      <ClassBadges value={s.classification} />
                    </div>
                  </div>

                  <div className="mt-3 rounded-lg border border-line bg-surface-2 px-3 py-2">
                    {isHttp ? (
                      <a
                        href={s.base_url}
                        target="_blank"
                        rel="noreferrer noopener"
                        className="focus-ring inline-flex max-w-full items-center gap-1.5 rounded text-[11px] text-muted underline decoration-line underline-offset-2 transition-colors hover:text-ink"
                      >
                        <span className="truncate">{s.base_url}</span>
                        <ExternalLink className="h-3 w-3 shrink-0" aria-hidden />
                      </a>
                    ) : (
                      <span className="block truncate font-mono text-[11px] text-muted">
                        {s.base_url}
                      </span>
                    )}
                  </div>

                  <dl className="mt-3 grid grid-cols-[84px_1fr] gap-x-3 gap-y-1.5 text-[11.5px] leading-relaxed">
                    <dt className="text-subtle">Cadence</dt>
                    <dd className="text-ink">{s.expected_schedule}</dd>
                    <dt className="text-subtle">Terms</dt>
                    <dd className="text-muted">{s.terms_note ?? "—"}</dd>
                  </dl>

                  <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-line pt-3">
                    <Badge tone="neutral" dot>
                      Registered
                    </Badge>
                    {s.personal_only ? (
                      <Badge tone="warn" title="Permitted for personal research use only — not for redistribution">
                        Personal use only
                      </Badge>
                    ) : (
                      <Badge tone="brand" title="Derived inside AlphaDesk from the listed sources">
                        Internal calculation
                      </Badge>
                    )}
                  </div>
                </Panel>
              );
            })}
          </div>
        )}
      </section>

      <Panel className="mb-7">
        <PanelHeader
          eyebrow="Lineage"
          title="Datasets & freshness"
          subtitle="Each stored dataset, where it comes from and when it last updated. Freshness labels are the same ones shown on every dashboard card."
          right={
            <Link
              href="/data-health"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-brand transition-colors hover:text-brand-strong"
            >
              Open Data Health <ArrowRight className="h-3.5 w-3.5" aria-hidden />
            </Link>
          }
        />
        <div className="thin-scroll overflow-x-auto px-5 py-2">
          {datasets.length === 0 ? (
            <EmptyState title="No datasets tracked yet" message="Run the engine setup and ingestion first." />
          ) : (
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Dataset</th>
                  <th className={TH}>Source</th>
                  <th className={TH}>Class</th>
                  <th className={TH}>Cadence</th>
                  <th className={TH}>Latest data</th>
                  <th className={TH}>Last success</th>
                  <th className={cn(TH, "text-right")}>Rows</th>
                  <th className={cn(TH, "text-right")}>Warnings</th>
                  <th className={TH}>Freshness</th>
                </tr>
              </thead>
              <tbody>
                {datasets.map((d) => (
                  <tr key={d.dataset_key} className="border-b border-line/70 last:border-0">
                    <td className="px-3 py-2.5">
                      <div className="text-[12.5px] font-medium text-ink">{d.display_name}</div>
                      <div className="font-mono text-[10px] text-subtle">{d.dataset_key}</div>
                    </td>
                    <td className="px-3 py-2.5 text-[11.5px] text-muted">{d.source_name ?? "—"}</td>
                    <td className="px-3 py-2.5">
                      {d.classification ? <ClassBadges value={d.classification} /> : <span className="text-subtle">—</span>}
                    </td>
                    <td className="px-3 py-2.5 text-[11.5px] text-muted">{d.expected_cadence}</td>
                    <td className={TD}>{d.latest_data_date ? fmtDateIN(d.latest_data_date) : "—"}</td>
                    <td className={cn(TD, "text-[11px]")}>
                      {d.last_success_at ? fmtIstStamp(d.last_success_at) : "—"}
                    </td>
                    <td className={cn(TD, "text-right")}>{fmtNum(d.row_count, 0)}</td>
                    <td
                      className={cn(
                        TD,
                        "text-right",
                        d.warning_count > 0 ? "font-semibold text-warn" : "text-subtle",
                      )}
                    >
                      {fmtNum(d.warning_count, 0)}
                    </td>
                    <td className="px-3 py-2.5">
                      <FreshnessBadge status={d.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </Panel>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <Panel className="p-5">
          <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle">
            Classification legend
          </div>
          <ul className="mt-3 space-y-2.5">
            {CLASS_LEGEND.map((c) => (
              <li key={c.code} className="flex items-start gap-3 text-[12px] leading-relaxed">
                <span className="mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-line bg-surface-muted text-[11px] font-semibold text-ink">
                  {c.code}
                </span>
                <span className="text-muted">{c.meaning}</span>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel className="p-5">
          <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle">
            Terms &amp; access notes
          </div>
          <ul className="mt-3 space-y-2.5 text-[12px] leading-relaxed text-muted">
            <li>
              <span className="font-medium text-ink">Personal research use only.</span> NSE and Nifty
              Indices pages are fetched politely (rate-limited, cached raw responses) from a local
              residential connection because NSE&apos;s Akamai edge blocks cloud IPs. Data is never
              redistributed.
            </li>
            <li>
              <span className="font-medium text-ink">NSE index P/E, P/B and dividend yield</span> are
              hosted only as latest-day snapshots (ind_close_all). Historical sessions from the
              Nifty Indices historical API carry OHLC only (33 core indices, backfilled up to 6
              years), so valuation ratios show “—” on older dates and no 7-year P/E bands are
              computed from a handful of stored valuation sessions.
            </li>
            <li>
              <span className="font-medium text-ink">Sector composites</span> are equal-weight,
              price-only aggregates of active mainboard stocks that carry an NSE industry label from
              the Nifty Total Market constituents file. Unmapped active stocks are excluded and the
              coverage count is shown on the Sectors page. The RRG view is an open approximation
              (documented in Methodology), not the proprietary RRG® methodology.
            </li>
            <li>
              <span className="font-medium text-ink">Official market-cap tiers</span> come from the
              AMFI half-yearly list, which is a manual upload (Class C). Until it is imported, cap
              tiers use the Nifty 100 / Midcap 150 / Smallcap 250 membership proxy and are labelled
              as such.
            </li>
            <li>
              <span className="font-medium text-ink">Quarterly fundamentals</span> have no free
              official bulk source. Rows come from manual CSV / Excel uploads (Class C, with an
              optional filing timestamp) or from the Yahoo Finance quarterly fallback
              (<code className="rounded bg-surface-muted px-1 text-[11px]">yfinance</code>, Class B,
              personal use only — it is an unofficial interface to Yahoo Finance data and may be rate
              limited or incomplete). Coverage is partial and labelled Latest Available; nothing is
              estimated or back-filled from memory. Future expected earnings dates are the Yahoo
              calendar&apos;s estimates and can move.
            </li>
            <li>
              <span className="font-medium text-ink">20-year market-data studies use a local archive.</span>{" "}
              The 33 core Nifty indices come from the official Nifty Indices historical API
              (Class A). Current active NSE mainboard price history comes from Yahoo Finance via{" "}
              <code className="rounded bg-surface-muted px-1 text-[11px]">yfinance</code> (Class B,
              personal use only, split/bonus-adjusted closes, no dividends). The archive is a local
              ZSTD Parquet store on the Mac read by DuckDB; it is never uploaded to Postgres. Only
              compact study snapshots (<code className="rounded bg-surface-muted px-1 text-[11px]">study_v1.0</code>)
              are stored. Because delisted, merged and renamed companies are absent, every
              Multibaggers / Comebacks count is survivorship-biased and labelled as such.
            </li>
            <li>
              <span className="font-medium text-ink">Automated reports are deterministic and
              link out rather than copy.</span>{" "}
              Morning, preliminary and final editions are assembled by AlphaDesk&apos;s own report
              engine (<code className="rounded bg-surface-muted px-1 text-[11px]">report_v1.0</code>)
              from stored Postgres tables plus two Class B external inputs: a Yahoo Finance snapshot
              of global indices, commodities and FX (daily closes via{" "}
              <code className="rounded bg-surface-muted px-1 text-[11px]">yfinance</code>, personal
              use only, with a clearly flagged reuse of the latest stored snapshot up to 4 days old
              if a fetch fails) and public RSS feeds (RBI, SEBI, Business Standard, Mint and CNBC).
              Headlines are shown as title, source, time and an external link only — article text
              is never reproduced. Optional Telegram delivery is off unless you set your own bot
              token and chat id. No language model is involved.
            </li>
            <li>
              <span className="font-medium text-ink">Institutional flows are two separate datasets.</span>{" "}
              NSE&apos;s free <code className="rounded bg-surface-muted px-1 text-[11px]">fiidiiTradeReact</code>{" "}
              endpoint serves only the latest session&apos;s combined provisional FII/FPI and DII
              cash figures, so that daily history accumulates one session per sync. The optional
              Upstox connector (NSE cash only, from 1 Apr 2026) needs your own{" "}
              <code className="rounded bg-surface-muted px-1 text-[11px]">UPSTOX_ANALYTICS_TOKEN</code>,
              is not configured by default, and is stored as a separate <code>NSE_CASH</code>{" "}
              segment. NSDL&apos;s fortnightly sector-wise FPI tables are parsed from its static
              pages under the 23-sector taxonomy that begins with the fortnight ended 30 Apr 2022
              (pre-2022 legacy taxonomies are excluded); a manual CSV / Excel / saved-HTML upload is
              the supported fallback when the download is blocked. NSE cash flows and NSDL FPI
              sector flows are never added together. Paid feeds are never assumed.
            </li>
          </ul>
        </Panel>
      </div>
    </>
  );
}
