export default function Loading() {
  return (
    <div className="animate-pulse space-y-5 py-4" aria-label="Loading page" role="status">
      <div className="h-3 w-28 rounded bg-surface-muted" />
      <div className="h-10 w-72 max-w-full rounded-lg bg-surface-muted" />
      <div className="h-4 w-full max-w-xl rounded bg-surface-muted" />
      <div className="grid grid-cols-1 gap-4 pt-3 sm:grid-cols-2 xl:grid-cols-4">
        {Array.from({ length: 4 }).map((_, i) => (
          <div key={i} className="card h-44" />
        ))}
      </div>
      <div className="grid grid-cols-1 gap-5 pt-2 lg:grid-cols-[1.55fr_0.85fr]">
        <div className="card h-72" />
        <div className="card h-72" />
      </div>
      <span className="sr-only">Loading…</span>
    </div>
  );
}
