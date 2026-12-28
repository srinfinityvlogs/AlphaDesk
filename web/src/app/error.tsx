"use client";

import { useEffect } from "react";
import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { ErrorState } from "@/components/ui/StateViews";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="py-6">
      <ErrorState
        title="This page could not be rendered"
        message={
          <>
            <p>
              A server query failed while building this page. The most common cause is Postgres not
              running or not initialized; otherwise the error below tells you what happened.
            </p>
            <pre className="mt-3 overflow-x-auto rounded-lg border border-line bg-surface-2 px-3 py-2 text-[11px] leading-relaxed text-muted">
              {error.message || "Unknown error"}
              {error.digest ? `\n\nDigest: ${error.digest}` : ""}
            </pre>
          </>
        }
      />
      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={reset}
          className="focus-ring inline-flex items-center gap-2 rounded-full bg-ink px-4 py-2 text-[12.5px] font-medium text-bg transition-opacity hover:opacity-90"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden />
          Try again
        </button>
        <Link
          href="/data-health"
          className="text-[12.5px] font-medium text-brand underline decoration-line underline-offset-2 hover:text-brand-strong"
        >
          Open Data Health
        </Link>
        <Link
          href="/"
          className="text-[12.5px] font-medium text-muted underline decoration-line underline-offset-2 hover:text-ink"
        >
          Back to Dashboard
        </Link>
      </div>
      <p className="mt-4 max-w-xl text-[11.5px] leading-relaxed text-subtle">
        If the database is local and was just started, check that <code>DATABASE_URL</code> in{" "}
        <code>web/.env.local</code> points to a running Postgres instance with the AlphaDesk schema
        initialized (<code>alphadesk init-db</code>).
      </p>
    </div>
  );
}
