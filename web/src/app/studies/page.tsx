import Link from "next/link";
import { ArrowRight, BookOpen } from "lucide-react";
import { configuredDbStatus } from "@/lib/db";
import { getComebacks, getMultibaggers } from "@/lib/research-server";
import { getGrowthLeaders } from "@/lib/studies-server";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { DbDisconnected } from "@/components/ui/StateViews";

export const dynamic = "force-dynamic";
export const metadata = { title: "Studies" };

export default async function StudiesPage() {
  const db = configuredDbStatus();
  const header = (
    <PageHeader
      eyebrow="Studies · study_v1.0 + fund_v1.0"
      title="What history says, without the story-telling"
      description="Historical studies computed from your own stored data: 20-year multibagger and comeback episodes from the local price archive, and current growth leadership from reported results. Survivorship bias is disclosed on every page — the archive holds only currently active stocks."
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

  const [multibaggers, comebacks, growth] = await Promise.all([
    getMultibaggers().catch(() => null),
    getComebacks().catch(() => null),
    getGrowthLeaders().catch(() => null),
  ]);

  const cards = [
    {
      href: "/studies/multibaggers",
      title: "Past Multibaggers",
      blurb: "Every 5×/10× episode in 20 years of prices — how long they took, the drawdowns on the way, entry traits, and the sales/PAT CAGR behind the biggest recent ones.",
      stat: multibaggers
        ? `${multibaggers.summary.episodes_5x.toLocaleString("en-IN")} episodes · ${multibaggers.summary.unique_stocks_5x.toLocaleString("en-IN")} stocks`
        : "Not generated yet — run alphadesk run-studies",
    },
    {
      href: "/studies/comebacks",
      title: "Fell 90%, Came Back",
      blurb: "Stocks that fell ≥90% from a peak and then rose ≥5× from the trough — base-building time, reclaim behaviour, and how many ever saw the old peak again.",
      stat: comebacks
        ? `${comebacks.summary.comebacks.toLocaleString("en-IN")} comebacks · median rise ${comebacks.summary.median_rise_multiple?.toFixed(1) ?? "—"}×`
        : "Not generated yet — run alphadesk run-studies",
    },
    {
      href: "/studies/growth-leaders",
      title: "Next Growth Leaders",
      blurb: "Where growth is now: sector growth ranking from the latest reported quarter plus the fastest-growing profitable companies, with RS context.",
      stat: growth?.period_end
        ? `${growth.fy_label ?? growth.period_end} · ${growth.growers.length} growers ranked`
        : "No sector fundamentals stored yet",
    },
    {
      href: "/market-data",
      title: "Market Data studies",
      blurb: "Daily data-point chart stories and thematic baskets — the original study home, including these same multibagger/comeback snapshots as tabs.",
      stat: "Data Points · Themes · archive status",
    },
  ];

  return (
    <>
      {header}
      <div className="grid gap-3 md:grid-cols-2">
        {cards.map((c) => (
          <Link
            key={c.href}
            href={c.href}
            className="focus-ring group rounded-2xl border border-line bg-surface p-5 transition-colors hover:border-line-strong hover:bg-surface-2"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[15px] font-semibold tracking-tight text-ink">{c.title}</h2>
              <ArrowRight className="h-4 w-4 text-subtle transition-transform group-hover:translate-x-0.5" aria-hidden />
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-muted">{c.blurb}</p>
            <p className="mt-3 text-[11px] font-medium tabular-nums text-brand">{c.stat}</p>
          </Link>
        ))}
      </div>
      <Panel className="mt-5 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-3xl text-[11.5px] leading-relaxed text-muted">
            <strong className="font-medium text-ink">Read these as base rates, not predictions.</strong> Delisted and
            merged companies are absent from the archive, dividends and costs are excluded, and sector labels use
            current classification for all history. Full definitions are on each study page and in Methodology.
          </p>
          <Link href="/methodology" className="inline-flex items-center gap-1 text-[12px] font-medium text-brand hover:text-brand-strong">
            <BookOpen className="h-3.5 w-3.5" aria-hidden /> Methodology
          </Link>
        </div>
      </Panel>
    </>
  );
}
