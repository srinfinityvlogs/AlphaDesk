import type { ReactNode } from "react";
import { cn } from "@/lib/format";

export function Panel({
  className,
  children,
  id,
}: {
  className?: string;
  children: ReactNode;
  id?: string;
}) {
  return (
    <section id={id} className={cn("card", className)}>
      {children}
    </section>
  );
}

export function PanelHeader({
  title,
  eyebrow,
  subtitle,
  right,
  className,
}: {
  title: ReactNode;
  eyebrow?: string;
  subtitle?: ReactNode;
  right?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-start justify-between gap-3 border-b border-line px-5 py-4",
        className,
      )}
    >
      <div className="min-w-0">
        {eyebrow && (
          <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle">
            {eyebrow}
          </div>
        )}
        <h2 className="mt-0.5 text-[15px] font-semibold tracking-tight text-ink">{title}</h2>
        {subtitle && (
          <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted">{subtitle}</p>
        )}
      </div>
      {right && <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">{right}</div>}
    </div>
  );
}

export function Eyebrow({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle",
        className,
      )}
    >
      {children}
    </div>
  );
}
