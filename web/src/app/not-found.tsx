import Link from "next/link";
import { Compass } from "lucide-react";

export default function NotFound() {
  return (
    <div className="flex flex-col items-center justify-center py-20 text-center">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-line bg-surface-muted text-subtle">
        <Compass className="h-6 w-6" aria-hidden />
      </div>
      <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-brand">
        Page not found
      </div>
      <h1 className="mt-2 font-serif text-4xl tracking-tight text-ink">Nothing lives here</h1>
      <p className="mt-3 max-w-md text-[13px] leading-relaxed text-muted">
        The address you opened does not match any page in AlphaDesk. The live pages are Dashboard,
        Market Breadth, Sectors, Stocks, Screeners, Earnings, Flows, Reports, Data Sources, Data
        Health and Methodology.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-2 text-[12.5px]">
        <Link
          href="/"
          className="rounded-full bg-ink px-4 py-2 font-medium text-bg transition-opacity hover:opacity-90"
        >
          Dashboard
        </Link>
        <Link
          href="/breadth"
          className="rounded-full border border-line px-4 py-2 font-medium text-muted transition-colors hover:bg-surface-muted hover:text-ink"
        >
          Market Breadth
        </Link>
        <Link
          href="/sectors"
          className="rounded-full border border-line px-4 py-2 font-medium text-muted transition-colors hover:bg-surface-muted hover:text-ink"
        >
          Sectors
        </Link>
        <Link
          href="/stocks"
          className="rounded-full border border-line px-4 py-2 font-medium text-muted transition-colors hover:bg-surface-muted hover:text-ink"
        >
          Stocks
        </Link>
        <Link
          href="/screeners"
          className="rounded-full border border-line px-4 py-2 font-medium text-muted transition-colors hover:bg-surface-muted hover:text-ink"
        >
          Screeners
        </Link>
        <Link
          href="/earnings"
          className="rounded-full border border-line px-4 py-2 font-medium text-muted transition-colors hover:bg-surface-muted hover:text-ink"
        >
          Earnings
        </Link>
        <Link
          href="/flows"
          className="rounded-full border border-line px-4 py-2 font-medium text-muted transition-colors hover:bg-surface-muted hover:text-ink"
        >
          Flows
        </Link>
        <Link
          href="/reports"
          className="rounded-full border border-line px-4 py-2 font-medium text-muted transition-colors hover:bg-surface-muted hover:text-ink"
        >
          Reports
        </Link>
        <Link
          href="/data-sources"
          className="rounded-full border border-line px-4 py-2 font-medium text-muted transition-colors hover:bg-surface-muted hover:text-ink"
        >
          Data Sources
        </Link>
      </div>
    </div>
  );
}
