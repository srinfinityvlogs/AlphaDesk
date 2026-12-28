import { Badge } from "@/components/ui/Badge";
import { freshnessMeta } from "@/lib/ui";

export function FreshnessBadge({
  status,
  className,
  showHint = false,
}: {
  status: string | null | undefined;
  className?: string;
  showHint?: boolean;
}) {
  const meta = freshnessMeta(status);
  return (
    <span
      className={className}
      title={showHint ? meta.hint : `Freshness: ${meta.label} — ${meta.hint}`}
    >
      <Badge tone={meta.tone} dot>
        {meta.label}
      </Badge>
    </span>
  );
}
