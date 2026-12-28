import type { ReactNode } from "react";

export function PageHeader({
  eyebrow,
  title,
  description,
  right,
}: {
  eyebrow?: string;
  title: string;
  description?: ReactNode;
  right?: ReactNode;
}) {
  return (
    <header className="mb-7 flex flex-col gap-5 border-b border-line pb-7 md:flex-row md:items-end md:justify-between">
      <div className="min-w-0 max-w-3xl">
        {eyebrow && (
          <div className="mb-2 flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-brand">
            <span className="h-px w-5 bg-brand" aria-hidden />
            {eyebrow}
          </div>
        )}
        <h1 className="font-serif text-[38px] leading-[1.02] tracking-tight text-ink sm:text-[46px]">
          {title}
        </h1>
        {description && (
          <p className="mt-3 text-[14px] leading-relaxed text-muted">{description}</p>
        )}
      </div>
      {right && (
        <div className="flex shrink-0 flex-col items-start gap-2 md:items-end">{right}</div>
      )}
    </header>
  );
}
