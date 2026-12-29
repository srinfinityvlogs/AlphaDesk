"use client";

import { useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  BookOpen,
  CheckCircle2,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { cn, fmtDateIN, fmtNum, fmtPct } from "@/lib/format";
import {
  JOURNAL_MAX_QUANTITY,
  JOURNAL_NOTE_MAX,
  JOURNAL_SETUP_MAX,
  JOURNAL_SETUP_SUGGESTIONS,
  computeJournalMetrics,
  fmtSignedInr,
  journalStatus,
  summarizeJournal,
  type JournalDirection,
  type JournalRow,
} from "@/lib/journal";
import { JournalAnalytics } from "@/components/journal/JournalAnalytics";
import { Badge } from "@/components/ui/Badge";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { StatTile } from "@/components/ui/StatTile";
import { Callout, EmptyState } from "@/components/ui/StateViews";
import {
  BTN_ICON,
  BTN_ICON_DANGER,
  BTN_PRIMARY,
  BTN_SECONDARY,
  ERROR_BOX,
  INPUT_CLASS,
  INPUT_MONO_CLASS,
  LABEL_CLASS,
  SUCCESS_BOX,
} from "@/components/ui/form";

const TH =
  "whitespace-nowrap px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle";
const TD = "whitespace-nowrap px-3 py-2 text-[12px] tabular-nums text-ink";

function todayIstClient(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

function sortEntries(rows: JournalRow[]): JournalRow[] {
  return [...rows].sort((a, b) => {
    if (a.entry_date !== b.entry_date) return a.entry_date < b.entry_date ? 1 : -1;
    return b.entry_id - a.entry_id;
  });
}

function toneText(v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(Number(v))) return "text-subtle";
  return Number(v) > 0 ? "text-pos" : Number(v) < 0 ? "text-neg" : "text-muted";
}

/* --------------------------------------------------------------------------------------- */
/* Entry form (create + edit)                                                               */
/* --------------------------------------------------------------------------------------- */

function EntryForm({
  initial,
  defaultSymbol,
  onSaved,
  onClose,
}: {
  initial: JournalRow | null;
  defaultSymbol?: string;
  onSaved: (entry: JournalRow, created: boolean) => void;
  onClose: (() => void) | null;
}) {
  const today = todayIstClient();
  const [symbol, setSymbol] = useState(initial?.symbol ?? defaultSymbol ?? "");
  const [direction, setDirection] = useState<JournalDirection>(initial?.direction ?? "LONG");
  const [entryDate, setEntryDate] = useState(initial?.entry_date ?? today);
  const [entryPrice, setEntryPrice] = useState(initial ? String(initial.entry_price) : "");
  const [quantity, setQuantity] = useState(initial ? String(initial.quantity) : "");
  const [exitDate, setExitDate] = useState(initial?.exit_date ?? "");
  const [exitPrice, setExitPrice] = useState(
    initial?.exit_price !== null && initial?.exit_price !== undefined ? String(initial.exit_price) : "",
  );
  const [stopPrice, setStopPrice] = useState(
    initial?.stop_price !== null && initial?.stop_price !== undefined ? String(initial.stop_price) : "",
  );
  const [targetPrice, setTargetPrice] = useState(
    initial?.target_price !== null && initial?.target_price !== undefined
      ? String(initial.target_price)
      : "",
  );
  const [setup, setSetup] = useState(initial?.setup ?? "");
  const [notes, setNotes] = useState(initial?.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const payload = {
      symbol: symbol.trim().toUpperCase(),
      direction,
      entry_date: entryDate,
      entry_price: entryPrice.trim(),
      quantity: quantity.trim(),
      exit_date: exitDate.trim() || null,
      exit_price: exitPrice.trim() || null,
      stop_price: stopPrice.trim() || null,
      target_price: targetPrice.trim() || null,
      setup: setup.trim() || null,
      notes: notes.trim() || null,
    };
    try {
      const res = await fetch(initial ? `/api/journal/${initial.entry_id}` : "/api/journal", {
        method: initial ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; entry?: JournalRow };
      if (!res.ok || !body.entry) throw new Error(body.error ?? "Could not save the journal entry.");
      onSaved(body.entry, !initial);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save the journal entry.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4 px-5 py-4" noValidate>
      <datalist id="journal-setup-suggestions">
        {JOURNAL_SETUP_SUGGESTIONS.map((s) => (
          <option key={s} value={s} />
        ))}
      </datalist>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block">
          <span className={LABEL_CLASS}>NSE symbol *</span>
          <input
            value={symbol}
            onChange={(e) => setSymbol(e.target.value.toUpperCase())}
            placeholder="e.g. RELIANCE"
            maxLength={24}
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            required
            disabled={busy}
            className={`${INPUT_MONO_CLASS} mt-1`}
          />
        </label>
        <div>
          <span className={LABEL_CLASS}>Direction *</span>
          <div
            className="mt-1 inline-flex rounded-lg border border-line bg-surface p-0.5"
            role="group"
            aria-label="Direction"
          >
            {(["LONG", "SHORT"] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setDirection(d)}
                aria-pressed={direction === d}
                disabled={busy}
                className={cn(
                  "focus-ring rounded-md px-3 py-1.5 text-[12px] font-semibold transition-colors disabled:opacity-60",
                  direction === d
                    ? d === "LONG"
                      ? "bg-pos-soft text-pos"
                      : "bg-plum-soft text-plum"
                    : "text-muted hover:text-ink",
                )}
              >
                {d === "LONG" ? "Long" : "Short"}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-[10.5px] leading-snug text-subtle">Long = bought first, short = sold first.</p>
        </div>
        <label className="block">
          <span className={LABEL_CLASS}>Setup (optional)</span>
          <input
            value={setup}
            onChange={(e) => setSetup(e.target.value)}
            placeholder="e.g. Breakout"
            list="journal-setup-suggestions"
            maxLength={JOURNAL_SETUP_MAX}
            disabled={busy}
            className={`${INPUT_CLASS} mt-1`}
          />
        </label>
        <label className="block">
          <span className={LABEL_CLASS}>Entry date *</span>
          <input
            type="date"
            value={entryDate}
            onChange={(e) => setEntryDate(e.target.value)}
            max={today}
            required
            disabled={busy}
            className={`${INPUT_CLASS} mt-1`}
          />
        </label>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <label className="block">
          <span className={LABEL_CLASS}>Entry price (₹) *</span>
          <input
            type="number"
            inputMode="decimal"
            min="0.01"
            step="any"
            value={entryPrice}
            onChange={(e) => setEntryPrice(e.target.value)}
            placeholder="0.00"
            required
            disabled={busy}
            className={`${INPUT_CLASS} mt-1 tabular-nums`}
          />
        </label>
        <label className="block">
          <span className={LABEL_CLASS}>Quantity *</span>
          <input
            type="number"
            inputMode="numeric"
            min="1"
            max={JOURNAL_MAX_QUANTITY}
            step="1"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            placeholder="Shares"
            required
            disabled={busy}
            className={`${INPUT_CLASS} mt-1 tabular-nums`}
          />
        </label>
        <label className="block">
          <span className={LABEL_CLASS}>Stop price (₹)</span>
          <input
            type="number"
            inputMode="decimal"
            min="0.01"
            step="any"
            value={stopPrice}
            onChange={(e) => setStopPrice(e.target.value)}
            placeholder="Optional"
            disabled={busy}
            className={`${INPUT_CLASS} mt-1 tabular-nums`}
          />
        </label>
        <label className="block">
          <span className={LABEL_CLASS}>Target price (₹)</span>
          <input
            type="number"
            inputMode="decimal"
            min="0.01"
            step="any"
            value={targetPrice}
            onChange={(e) => setTargetPrice(e.target.value)}
            placeholder="Optional"
            disabled={busy}
            className={`${INPUT_CLASS} mt-1 tabular-nums`}
          />
        </label>
        <label className="block">
          <span className={LABEL_CLASS}>Exit date</span>
          <input
            type="date"
            value={exitDate}
            onChange={(e) => setExitDate(e.target.value)}
            max={today}
            disabled={busy}
            className={`${INPUT_CLASS} mt-1`}
          />
        </label>
        <label className="block">
          <span className={LABEL_CLASS}>Exit price (₹)</span>
          <input
            type="number"
            inputMode="decimal"
            min="0.01"
            step="any"
            value={exitPrice}
            onChange={(e) => setExitPrice(e.target.value)}
            placeholder="Blank = open"
            disabled={busy}
            className={`${INPUT_CLASS} mt-1 tabular-nums`}
          />
        </label>
      </div>

      <label className="block">
        <span className={LABEL_CLASS}>Notes (optional)</span>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={3}
          maxLength={JOURNAL_NOTE_MAX}
          disabled={busy}
          placeholder="What was the thesis, the trigger, and what would prove it wrong?"
          className={`${INPUT_CLASS} mt-1 leading-relaxed`}
        />
        <span className="mt-1 block text-[10.5px] text-subtle">
          {notes.trim().length}/{JOURNAL_NOTE_MAX} characters · Leave exit date and exit price blank to keep the trade open.
        </span>
      </label>

      {error && (
        <div className={ERROR_BOX} role="alert">
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2.5">
        <button type="submit" disabled={busy} className={BTN_PRIMARY}>
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
          {busy ? "Saving…" : initial ? "Save changes" : "Add journal entry"}
        </button>
        {onClose && (
          <button type="button" onClick={onClose} disabled={busy} className={BTN_SECONDARY}>
            <X className="h-3.5 w-3.5" aria-hidden />
            Cancel
          </button>
        )}
        <span className="text-[11px] text-subtle">
          P&amp;L is calculated on read: closed trades use your exit fields; open trades are marked at the latest
          stored NSE close.
        </span>
      </div>
    </form>
  );
}

/* --------------------------------------------------------------------------------------- */
/* Workspace                                                                                */
/* --------------------------------------------------------------------------------------- */

const FILTERS: Array<{ key: "ALL" | "OPEN" | "CLOSED"; label: string }> = [
  { key: "ALL", label: "All" },
  { key: "OPEN", label: "Open" },
  { key: "CLOSED", label: "Closed" },
];

export function JournalWorkspace({
  initialEntries,
  defaultSymbol,
  initialFormOpen = false,
}: {
  initialEntries: JournalRow[];
  defaultSymbol?: string;
  initialFormOpen?: boolean;
}) {
  const [entries, setEntries] = useState<JournalRow[]>(initialEntries);
  const [formOpen, setFormOpen] = useState(initialFormOpen || initialEntries.length === 0);
  const [editing, setEditing] = useState<JournalRow | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [filter, setFilter] = useState<"ALL" | "OPEN" | "CLOSED">("ALL");
  // The trade log always starts unfiltered; ?symbol= only prefills the new-entry form.
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const formAnchor = useRef<HTMLDivElement | null>(null);

  const summary = useMemo(() => summarizeJournal(entries), [entries]);
  const counts = useMemo(() => {
    let open = 0;
    let closed = 0;
    for (const e of entries) {
      if (journalStatus(e) === "CLOSED") closed += 1;
      else open += 1;
    }
    return { all: entries.length, open, closed };
  }, [entries]);

  const filtered = useMemo(() => {
    const term = search.trim().toUpperCase();
    return entries.filter((e) => {
      const st = journalStatus(e);
      if (filter !== "ALL" && st !== filter) return false;
      if (term && !e.symbol.includes(term)) return false;
      return true;
    });
  }, [entries, filter, search]);

  function openCreate() {
    setEditing(null);
    setFormKey((k) => k + 1);
    setFormOpen(true);
    setNotice(null);
    window.requestAnimationFrame(() => formAnchor.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  function openEdit(entry: JournalRow) {
    setEditing(entry);
    setFormKey((k) => k + 1);
    setFormOpen(true);
    setNotice(null);
    window.requestAnimationFrame(() => formAnchor.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  }

  function closeForm() {
    setFormOpen(false);
    setEditing(null);
    setFormKey((k) => k + 1);
  }

  function handleSaved(entry: JournalRow, created: boolean) {
    setEntries((prev) =>
      sortEntries(created ? [entry, ...prev] : prev.map((p) => (p.entry_id === entry.entry_id ? entry : p))),
    );
    setNotice(
      created
        ? `Added ${entry.symbol} (${entry.direction === "LONG" ? "Long" : "Short"}) to the journal.`
        : `Updated the ${entry.symbol} entry.`,
    );
    setActionError(null);
    setFormOpen(false);
    setEditing(null);
    setFormKey((k) => k + 1);
  }

  async function deleteEntry(entry: JournalRow) {
    if (!window.confirm(`Delete the ${entry.symbol} journal entry from ${fmtDateIN(entry.entry_date)}?`)) return;
    setDeletingId(entry.entry_id);
    setActionError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/journal/${entry.entry_id}`, { method: "DELETE" });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Could not delete the journal entry.");
      setEntries((prev) => prev.filter((p) => p.entry_id !== entry.entry_id));
      if (editing?.entry_id === entry.entry_id) closeForm();
      setNotice(`Deleted the ${entry.symbol} entry.`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Could not delete the journal entry.");
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-5">
        <StatTile
          label="Journal entries"
          value={fmtNum(summary.total, 0)}
          tone={summary.total > 0 ? "brand" : "neutral"}
          sub={`${summary.open} open · ${summary.closed} closed`}
        />
        <StatTile
          label="Realized P&L"
          value={
            summary.realizedPnl === null ? (
              "—"
            ) : (
              <span className={toneText(summary.realizedPnl)}>{fmtSignedInr(summary.realizedPnl)}</span>
            )
          }
          tone="neutral"
          sub="Closed entries · Calculated from entry, exit and quantity"
        />
        <StatTile
          label="Unrealized P&L"
          value={
            summary.unrealizedPnl === null ? (
              "—"
            ) : (
              <span className={toneText(summary.unrealizedPnl)}>{fmtSignedInr(summary.unrealizedPnl)}</span>
            )
          }
          tone="neutral"
          sub={
            summary.openUnpriced > 0
              ? `Open entries marked at latest stored close · ${summary.openUnpriced} without a stored close`
              : "Open entries marked at latest stored close (not live)"
          }
        />
        <StatTile
          label="Win rate (closed)"
          value={summary.winRate !== null ? `${(summary.winRate * 100).toFixed(1)}%` : "—"}
          tone={summary.winRate === null ? "neutral" : summary.winRate >= 0.5 ? "pos" : "warn"}
          sub={
            summary.closed > 0
              ? `${summary.wins} win${summary.wins === 1 ? "" : "s"} · ${summary.losses} loss${summary.losses === 1 ? "" : "es"} (flat trades excluded)`
              : "Close a trade to see win rate"
          }
        />
        <StatTile
          label="Process captured"
          value={fmtNum(entries.filter((e) => e.notes !== null && e.notes.length > 0).length, 0)}
          tone="neutral"
          sub="Entries with written notes — thesis and invalidation"
        />
      </div>

      <JournalAnalytics entries={entries} />

      <div ref={formAnchor} className="scroll-mt-24">
        <Panel>
          <PanelHeader
            eyebrow="Personal workspace · journal_entries"
            title={editing ? `Edit ${editing.symbol} entry` : "Log a trade"}
            subtitle="Manual journal — no broker connection, no orders, no live prices. Everything stays in your Neon database and is included in local backups."
            right={
              formOpen && !editing ? (
                <button type="button" onClick={closeForm} className={BTN_SECONDARY}>
                  <X className="h-3.5 w-3.5" aria-hidden />
                  Close form
                </button>
              ) : !formOpen ? (
                <button type="button" onClick={openCreate} className={BTN_PRIMARY}>
                  <Plus className="h-3.5 w-3.5" aria-hidden />
                  New journal entry
                </button>
              ) : null
            }
          />
          {formOpen ? (
            <EntryForm
              key={`${editing ? `edit-${editing.entry_id}` : "new"}-${formKey}`}
              initial={editing}
              defaultSymbol={defaultSymbol}
              onSaved={handleSaved}
              onClose={editing || entries.length > 0 ? closeForm : null}
            />
          ) : (
            <div className="px-5 py-4 text-xs text-muted">
              Write down the entry, risk plan and outcome while it is fresh. Press{" "}
              <span className="font-medium text-ink">New journal entry</span> to add a trade.
            </div>
          )}
        </Panel>
      </div>

      {notice && (
        <div className={SUCCESS_BOX} role="status">
          {notice}
        </div>
      )}
      {actionError && (
        <div className={ERROR_BOX} role="alert">
          {actionError}
        </div>
      )}

      <Panel>
        <PanelHeader
          eyebrow="Journal"
          title="Trade log"
          subtitle="Closed P&L is realized from your exit fields. Open P&L is unrealized, marked at the latest stored NSE close (EOD, never live). R = P&L per share ÷ planned risk per share |entry − stop|."
          right={
            <div className="flex flex-wrap items-center gap-1.5">
              <Link
                href="/watchlist"
                className="focus-ring inline-flex items-center gap-1 rounded-md text-[12px] font-medium text-brand transition-colors hover:text-brand-strong"
              >
                Watchlist
              </Link>
              <Link
                href="/data-health"
                className="focus-ring inline-flex items-center gap-1 rounded-md text-[12px] font-medium text-brand transition-colors hover:text-brand-strong"
              >
                Data Health
              </Link>
            </div>
          }
        />

        {entries.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-3">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter entries by status">
              {FILTERS.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setFilter(f.key)}
                  aria-pressed={filter === f.key}
                  className={cn(
                    "focus-ring rounded-full border px-2.5 py-1 text-[11.5px] font-medium transition-colors",
                    filter === f.key
                      ? "border-ink bg-ink text-bg"
                      : "border-line bg-surface text-muted hover:text-ink",
                  )}
                >
                  {f.label} · {counts[f.key.toLowerCase() as "all" | "open" | "closed"]}
                </button>
              ))}
            </div>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value.toUpperCase())}
              placeholder="Filter by symbol…"
              maxLength={24}
              autoComplete="off"
              spellCheck={false}
              aria-label="Filter entries by symbol"
              className="w-full max-w-[200px] rounded-lg border border-line bg-surface px-2.5 py-1.5 font-mono text-[12px] text-ink outline-none placeholder:font-sans placeholder:text-subtle focus:border-brand/50"
            />
          </div>
        )}

        {entries.length === 0 ? (
          <EmptyState
            icon={BookOpen}
            title="No journal entries yet"
            message={
              <>
                Use the form above to record your first trade idea: symbol, direction, entry, quantity, optional
                stop and target, and notes. Marking an exit later turns it into a closed trade with realized P&amp;L.
                Nothing is imported from a broker — you stay in control of every row.
              </>
            }
          />
        ) : filtered.length === 0 ? (
          <div className="px-5 py-6 text-xs text-muted">
            No entries match the current filter.{" "}
            <button
              type="button"
              onClick={() => {
                setFilter("ALL");
                setSearch("");
              }}
              className="focus-ring rounded font-medium text-brand underline decoration-brand/30 underline-offset-2"
            >
              Clear filter
            </button>
          </div>
        ) : (
          <div className="thin-scroll overflow-x-auto px-5 py-2">
            <table className="w-full min-w-[1180px] border-collapse">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Entry</th>
                  <th className={TH}>Stock</th>
                  <th className={TH}>Dir</th>
                  <th className={cn(TH, "text-right")}>Entry / qty</th>
                  <th className={cn(TH, "text-right")}>Stop · Target</th>
                  <th className={cn(TH, "text-right")}>Exit or last close</th>
                  <th className={TH}>Status</th>
                  <th className={cn(TH, "text-right")}>P&amp;L (₹)</th>
                  <th className={cn(TH, "text-right")}>P&amp;L %</th>
                  <th className={cn(TH, "text-right")}>R</th>
                  <th className={TH}>Notes</th>
                  <th className={cn(TH, "text-right")}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((entry) => {
                  const m = computeJournalMetrics(entry);
                  const closed = m.status === "CLOSED";
                  const rr = m.risk_reward;
                  return (
                    <tr
                      key={entry.entry_id}
                      className={cn(
                        "border-b border-line/70 align-top last:border-0 hover:bg-surface-muted/40",
                        editing?.entry_id === entry.entry_id && "bg-brand-soft/40",
                      )}
                    >
                      <td className={cn(TD, "text-[11.5px] text-muted")}>{fmtDateIN(entry.entry_date)}</td>
                      <td className="px-3 py-2">
                        <div className="flex flex-col">
                          <Link
                            href={`/stocks?symbol=${encodeURIComponent(entry.symbol)}`}
                            className="focus-ring w-fit rounded font-mono text-[12.5px] font-semibold text-ink hover:text-brand"
                          >
                            {entry.symbol}
                          </Link>
                          <span
                            className="max-w-[170px] truncate text-[10.5px] text-muted"
                            title={entry.company_name ?? entry.symbol}
                          >
                            {entry.company_name ?? "—"}
                          </span>
                          {entry.setup && (
                            <span className="mt-0.5 w-fit rounded-md border border-line bg-surface-2 px-1.5 py-0.5 text-[10px] font-medium text-muted">
                              {entry.setup}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        <Badge tone={entry.direction === "LONG" ? "brand" : "plum"}>
                          {entry.direction === "LONG" ? "Long" : "Short"}
                        </Badge>
                      </td>
                      <td className={cn(TD, "text-right")}>
                        <div className="font-medium">₹{fmtNum(entry.entry_price, 2)}</div>
                        <div className="text-[10.5px] text-subtle">{fmtNum(entry.quantity, 0)} sh</div>
                      </td>
                      <td className={cn(TD, "text-right")}>
                        <div className="text-[11.5px] text-muted">
                          S {entry.stop_price !== null ? `₹${fmtNum(entry.stop_price, 2)}` : "—"}
                        </div>
                        <div className="text-[11.5px] text-muted">
                          T {entry.target_price !== null ? `₹${fmtNum(entry.target_price, 2)}` : "—"}
                        </div>
                        {rr !== null && <div className="text-[10.5px] text-subtle">RR {rr.toFixed(2)}× planned</div>}
                      </td>
                      <td className={cn(TD, "text-right")}>
                        {closed ? (
                          <>
                            <div className="font-medium">₹{fmtNum(entry.exit_price, 2)}</div>
                            <div className="text-[10.5px] text-subtle">{fmtDateIN(entry.exit_date)}</div>
                          </>
                        ) : entry.last_close !== null ? (
                          <>
                            <div className="text-[11.5px] text-muted">Last ₹{fmtNum(entry.last_close, 2)}</div>
                            <div className="text-[10.5px] text-subtle">
                              {entry.last_close_date ? fmtDateIN(entry.last_close_date) : "—"}
                            </div>
                          </>
                        ) : (
                          <div className="text-[11.5px] text-subtle">No stored close</div>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-col items-start gap-1">
                          <Badge tone={closed ? "pos" : "info"} dot>
                            {closed ? "Closed" : "Open"}
                          </Badge>
                          <span className="text-[10px] text-subtle">
                            {m.basis === "realized" ? "realized" : m.basis === "unrealized" ? "unrealized" : "open"}
                          </span>
                        </div>
                      </td>
                      <td className={cn(TD, "text-right font-semibold", toneText(m.pnl_abs))}>
                        {fmtSignedInr(m.pnl_abs)}
                      </td>
                      <td className={cn(TD, "text-right font-medium", toneText(m.pnl_pct))}>
                        {fmtPct(m.pnl_pct, 2)}
                      </td>
                      <td className={cn(TD, "text-right font-medium", toneText(m.r_multiple))}>
                        {m.r_multiple === null
                          ? "—"
                          : `${m.r_multiple > 0 ? "+" : ""}${m.r_multiple.toFixed(2)}R`}
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={cn(
                            "line-clamp-2 block max-w-[190px] text-[11px] leading-snug text-muted",
                            !entry.notes && "text-subtle",
                          )}
                          title={entry.notes ?? undefined}
                        >
                          {entry.notes ?? "—"}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEdit(entry)}
                            className={BTN_ICON}
                            title={`Edit ${entry.symbol} entry`}
                            aria-label={`Edit ${entry.symbol} entry`}
                          >
                            <Pencil className="h-3 w-3" aria-hidden />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteEntry(entry)}
                            disabled={deletingId === entry.entry_id}
                            className={BTN_ICON_DANGER}
                            title={`Delete ${entry.symbol} entry`}
                            aria-label={`Delete ${entry.symbol} entry`}
                          >
                            {deletingId === entry.entry_id ? (
                              <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden />
                            ) : (
                              <Trash2 className="h-3.5 w-3.5" aria-hidden />
                            )}
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        <div className="border-t border-line px-5 py-3 text-[11px] leading-relaxed text-subtle">
          <span className="font-medium text-muted">Sourced:</span> every field you typed (symbol validated against the
          stored NSE equity master) and the latest stored EOD close from{" "}
          <code className="rounded bg-surface-muted px-1 text-[10.5px]">daily_prices</code>.{" "}
          <span className="font-medium text-muted">Calculated:</span> realized / unrealized P&amp;L, return %, planned
          reward-risk and R-multiple. Dividends, brokerage, taxes and slippage are not included. Personal record — not
          investment advice and not a trade recommendation.
        </div>
      </Panel>

      <Callout tone="neutral" title="Why is the journal optional?">
        AlphaDesk works without it. If you keep a notebook elsewhere, skip this page — nothing else depends on it.
        When you do log trades here, watchlists and journal rows live in your Neon database and are captured by{" "}
        <code className="rounded bg-surface-muted px-1 text-[10.5px] text-ink">alphadesk backup</code>.
      </Callout>
    </div>
  );
}
