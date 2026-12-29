"use client";

import { useState } from "react";
import { BellPlus } from "lucide-react";
import {
  ALERT_CHANNELS,
  ALERT_TYPES,
  type AlertChannel,
  type AlertRow,
  type AlertType,
} from "@/lib/alerts";
import { BTN_PRIMARY, ERROR_BOX, INPUT_CLASS, INPUT_MONO_CLASS, LABEL_CLASS, SUCCESS_BOX } from "@/components/ui/form";

/**
 * Create-alert form, reused on /alerts, the stock page and (via link) the
 * watchlist. Posts to /api/alerts; evaluation/sending is the engine's
 * `alphadesk check-alerts` on stored EOD data.
 */
export function AlertCreateForm({
  initialSymbol = "",
  lockSymbol = false,
  onCreated,
}: {
  initialSymbol?: string;
  lockSymbol?: boolean;
  onCreated?: (item: AlertRow) => void;
}) {
  const [symbol, setSymbol] = useState(initialSymbol);
  const [alertType, setAlertType] = useState<AlertType>("price_above");
  const [threshold, setThreshold] = useState("");
  const [channel, setChannel] = useState<AlertChannel>("telegram");
  const [cooldownDays, setCooldownDays] = useState("1");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const hint = ALERT_TYPES.find((t) => t.value === alertType)?.hint;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch("/api/alerts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          symbol: symbol.trim().toUpperCase(),
          alertType,
          threshold: alertType === "dma_cross" ? Number(threshold || 50) : Number(threshold),
          channel,
          cooldownDays: Number(cooldownDays),
        }),
      });
      const body = (await res.json().catch(() => ({}))) as {
        error?: string;
        item?: AlertRow;
      };
      if (!res.ok || !body.item) throw new Error(body.error ?? "Could not create the alert.");
      setNotice(`Alert set for ${body.item.symbol}. It is checked after each EOD ingest.`);
      setThreshold("");
      onCreated?.(body.item);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create the alert.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
        <label className="block">
          <span className={LABEL_CLASS}>NSE symbol</span>
          <input
            value={symbol}
            onChange={(e) => setSymbol(e.target.value.toUpperCase())}
            placeholder="e.g. RELIANCE"
            maxLength={24}
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            disabled={busy || lockSymbol}
            required
            className={`${INPUT_MONO_CLASS} mt-1`}
          />
        </label>
        <label className="block">
          <span className={LABEL_CLASS}>Alert when</span>
          <select
            value={alertType}
            onChange={(e) => setAlertType(e.target.value as AlertType)}
            disabled={busy}
            className={`${INPUT_CLASS} mt-1`}
          >
            {ALERT_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={LABEL_CLASS}>Threshold</span>
          {alertType === "dma_cross" ? (
            <select
              value={threshold || "50"}
              onChange={(e) => setThreshold(e.target.value)}
              disabled={busy}
              className={`${INPUT_CLASS} mt-1`}
            >
              {[20, 50, 200].map((p) => (
                <option key={p} value={p}>
                  {p}-DMA
                </option>
              ))}
            </select>
          ) : (
            <input
              value={threshold}
              onChange={(e) => setThreshold(e.target.value)}
              placeholder={alertType === "results_date" ? "1" : alertType === "pct_move" ? "5" : "1500"}
              inputMode="decimal"
              disabled={busy}
              required
              className={`${INPUT_MONO_CLASS} mt-1`}
            />
          )}
        </label>
        <label className="block">
          <span className={LABEL_CLASS}>Channel</span>
          <select
            value={channel}
            onChange={(e) => setChannel(e.target.value as AlertChannel)}
            disabled={busy}
            className={`${INPUT_CLASS} mt-1`}
          >
            {ALERT_CHANNELS.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className={LABEL_CLASS}>Cooldown (days)</span>
          <input
            value={cooldownDays}
            onChange={(e) => setCooldownDays(e.target.value)}
            inputMode="numeric"
            disabled={busy}
            className={`${INPUT_MONO_CLASS} mt-1`}
          />
        </label>
        <div className="flex items-end">
          <button type="submit" disabled={busy} className={`${BTN_PRIMARY} w-full md:w-auto`}>
            <BellPlus className="h-3.5 w-3.5" aria-hidden />
            {busy ? "Setting…" : "Set alert"}
          </button>
        </div>
      </div>
      {hint && <p className="text-[11px] text-subtle">{hint}. Checked on stored EOD data, not live ticks.</p>}
      {error && (
        <div className={ERROR_BOX} role="alert">
          {error}
        </div>
      )}
      {notice && (
        <div className={SUCCESS_BOX} role="status">
          {notice}
        </div>
      )}
    </form>
  );
}
