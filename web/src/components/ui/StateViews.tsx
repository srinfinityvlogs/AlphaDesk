import type { ComponentType, ReactNode } from "react";
import { AlertTriangle, DatabaseZap, Info, Inbox, ShieldAlert } from "lucide-react";
import { cn } from "@/lib/format";
import type { DbCheckResult } from "@/lib/db";

export function Callout({
  tone = "neutral",
  title,
  children,
  icon,
  className,
}: {
  tone?: "neutral" | "brand" | "warn" | "info" | "danger";
  title?: ReactNode;
  children: ReactNode;
  icon?: ReactNode;
  className?: string;
}) {
  const tones: Record<string, string> = {
    neutral: "border-line bg-surface-2 text-muted",
    brand: "border-brand/25 bg-brand-soft text-ink",
    warn: "border-warn/25 bg-warn-soft text-ink",
    info: "border-info/25 bg-info-soft text-ink",
    danger: "border-neg/25 bg-neg-soft text-ink",
  };
  const iconTones: Record<string, string> = {
    neutral: "text-muted",
    brand: "text-brand",
    warn: "text-warn",
    info: "text-info",
    danger: "text-neg",
  };
  return (
    <div className={cn("flex gap-3 rounded-xl border px-4 py-3 text-xs leading-relaxed", tones[tone], className)}>
      <div className={cn("mt-0.5 shrink-0", iconTones[tone])}>
        {icon ?? (tone === "warn" || tone === "danger" ? <AlertTriangle className="h-4 w-4" /> : <Info className="h-4 w-4" />)}
      </div>
      <div className="min-w-0">
        {title && <div className="font-semibold text-ink">{title}</div>}
        <div className={cn(title ? "mt-0.5" : null, "text-muted")}>{children}</div>
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  message,
  icon: Icon = Inbox,
  action,
}: {
  title: string;
  message: ReactNode;
  icon?: ComponentType<{ className?: string }>;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full border border-line bg-surface-muted text-subtle">
        <Icon className="h-5 w-5" />
      </div>
      <h3 className="text-sm font-semibold text-ink">{title}</h3>
      <div className="mt-1 max-w-md text-xs leading-relaxed text-muted">{message}</div>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function ErrorState({
  title = "Something went wrong",
  message,
}: {
  title?: string;
  message: ReactNode;
}) {
  return (
    <div className="card border-neg/30 p-8">
      <div className="flex items-start gap-3">
        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-neg-soft text-neg">
          <ShieldAlert className="h-5 w-5" />
        </div>
        <div>
          <h2 className="text-base font-semibold text-ink">{title}</h2>
          <div className="mt-1 text-sm leading-relaxed text-muted">{message}</div>
        </div>
      </div>
    </div>
  );
}

export function DbDisconnected({ db, compact = false }: { db: DbCheckResult; compact?: boolean }) {
  return (
    <div className={cn("card overflow-hidden", compact ? "p-5" : "p-6 sm:p-8")}>
      <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-warn-soft text-warn">
          <DatabaseZap className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-[11px] font-semibold uppercase tracking-[0.16em] text-warn">
            {db.configured ? "Database unreachable" : "Database not configured"}
          </div>
          <h2 className="mt-1 font-serif text-2xl tracking-tight text-ink">
            {db.configured ? "AlphaDesk cannot reach Postgres" : "Connect Postgres to load market data"}
          </h2>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted">
            {db.configured
              ? "The web app has a DATABASE_URL, but the query failed. Check that the database is running, the credentials are valid, and the schema is initialized."
              : "AlphaDesk reads every dashboard number from PostgreSQL. Set DATABASE_URL in the project .env (engine) and web/.env.local (Next.js), then run the engine setup."}
          </p>
          {db.error && (
            <pre className="mt-3 max-w-2xl overflow-x-auto rounded-lg border border-line bg-surface-muted px-3 py-2 text-[11px] leading-relaxed text-muted">
              {db.error}
            </pre>
          )}
          {!compact && (
            <div className="mt-4 rounded-xl border border-line bg-surface-2 p-4">
              <div className="text-[11px] font-semibold uppercase tracking-[0.14em] text-subtle">
                Setup checklist
              </div>
              <ol className="mt-2 space-y-1.5 text-xs leading-relaxed text-muted">
                <li>
                  <span className="font-medium text-ink">1.</span> Put your Postgres / Neon connection string in{" "}
                  <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px] text-ink">.env</code> and{" "}
                  <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px] text-ink">web/.env.local</code> as{" "}
                  <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px] text-ink">DATABASE_URL</code>.
                </li>
                <li>
                  <span className="font-medium text-ink">2.</span> From <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px] text-ink">engine/</code> run{" "}
                  <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px] text-ink">.venv/bin/alphadesk init-db</code>, then{" "}
                  <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px] text-ink">seed-master</code> and{" "}
                  <code className="rounded bg-surface-muted px-1 py-0.5 text-[11px] text-ink">backfill --months 18</code>.
                </li>
                <li>
                  <span className="font-medium text-ink">3.</span> Restart the web app. This page refreshes on every request.
                </li>
              </ol>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
