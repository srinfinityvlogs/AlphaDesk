import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, Compass } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { Badge } from "@/components/ui/Badge";

export function PlannedPhase({
  title,
  phaseNumber,
  summary,
  planned,
  note,
  children,
}: {
  title: string;
  phaseNumber: number;
  summary: string;
  planned: string[];
  note?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <>
      <PageHeader
        eyebrow={`Roadmap · Phase ${phaseNumber}`}
        title={title}
        description={summary}
        right={
          <Badge tone="warn" dot>
            Planned — Phase {phaseNumber}
          </Badge>
        }
      />

      {children}

      <Panel className="p-6 sm:p-8">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-soft text-brand">
            <Compass className="h-5 w-5" aria-hidden />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle">
              Not built yet
            </div>
            <h2 className="mt-1 font-serif text-2xl tracking-tight text-ink">
              This page arrives in Phase {phaseNumber}
            </h2>
            <p className="mt-2 max-w-2xl text-[13px] leading-relaxed text-muted">
              AlphaDesk only ships pages whose data is wired, validated and freshness-labelled.
              There are no placeholder numbers or inactive buttons here — this route exists so the
              navigation is honest about what is live (Phases 1–4) versus planned.
            </p>
            <ul className="mt-4 grid grid-cols-1 gap-2 text-[12.5px] leading-relaxed text-muted sm:grid-cols-2">
              {planned.map((item) => (
                <li key={item} className="flex items-start gap-2">
                  <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand" aria-hidden />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
            {note && <div className="mt-4 text-[12px] leading-relaxed text-muted">{note}</div>}
            <div className="mt-5 flex flex-wrap gap-3 border-t border-line pt-4 text-[12px]">
              <Link
                href="/"
                className="inline-flex items-center gap-1 font-medium text-brand hover:text-brand-strong"
              >
                Go to Dashboard <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
              <Link
                href="/breadth"
                className="inline-flex items-center gap-1 font-medium text-brand hover:text-brand-strong"
              >
                Market Breadth <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
              <Link
                href="/methodology"
                className="inline-flex items-center gap-1 font-medium text-brand hover:text-brand-strong"
              >
                Methodology <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            </div>
          </div>
        </div>
      </Panel>
    </>
  );
}
