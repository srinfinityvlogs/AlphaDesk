"use client";

import { useState } from "react";
import Link from "next/link";
import { Bell, BellOff, Trash2 } from "lucide-react";
import { describeAlert, type AlertRow } from "@/lib/alerts";
import { fmtNum } from "@/lib/format";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { StatTile } from "@/components/ui/StatTile";
import { BTN_ICON, BTN_ICON_DANGER, ERROR_BOX } from "@/components/ui/form";
import { AlertCreateForm } from "./AlertCreateForm";

export function AlertsWorkspace({
  initialItems,
  initialSymbol = "",
}: {
  initialItems: AlertRow[];
  initialSymbol?: string;
}) {
  const [items, setItems] = useState(initialItems);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const active = items.filter((a) => a.active).length;

  async function toggle(item: AlertRow) {
    setBusyId(item.alert_id);
    setError(null);
    try {
      const res = await fetch(`/api/alerts/${item.alert_id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ active: !item.active }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string; item?: AlertRow };
      if (!res.ok || !body.item) throw new Error(body.error ?? "Could not update the alert.");
      setItems((prev) => prev.map((a) => (a.alert_id === item.alert_id ? body.item! : a)));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the alert.");
    } finally {
      setBusyId(null);
    }
  }

  async function remove(item: AlertRow) {
    setBusyId(item.alert_id);
    setError(null);
    try {
      const res = await fetch(`/api/alerts/${item.alert_id}`, { method: "DELETE" });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? "Could not delete the alert.");
      setItems((prev) => prev.filter((a) => a.alert_id !== item.alert_id));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete the alert.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-2.5 xl:grid-cols-4">
        <StatTile label="Active alerts" value={fmtNum(active, 0)} tone={active > 0 ? "brand" : "neutral"}
          sub="Checked by alphadesk check-alerts after EOD ingest" />
        <StatTile label="Paused" value={fmtNum(items.length - active, 0)} tone="neutral"
          sub="Kept, but never evaluated or sent" />
        <StatTile label="Symbols covered" value={fmtNum(new Set(items.map((a) => a.symbol)).size, 0)}
          tone="neutral" sub="Multiple alerts per symbol are fine" />
        <StatTile label="Channels" value="Telegram · Email" tone="neutral"
          sub="Email needs SMTP_* env on the engine machine" />
      </div>

      <Panel>
        <PanelHeader
          eyebrow="Personal workspace · alerts"
          title="Set an alert"
          subtitle="Price, 1-day move, DMA cross or upcoming results — evaluated on the latest stored EOD session and pushed to Telegram/email. Same alert never fires twice in a day."
        />
        <div className="px-5 py-4">
          <AlertCreateForm
            initialSymbol={initialSymbol}
            onCreated={(item) => setItems((prev) => [item, ...prev])}
          />
        </div>
      </Panel>

      <Panel>
        <PanelHeader
          eyebrow="Personal workspace · alerts"
          title="Your alerts"
          subtitle="Pause or delete anytime. Last triggered shows the most recent delivered alert."
        />
        {error && (
          <div className="px-5 pt-4">
            <div className={ERROR_BOX} role="alert">{error}</div>
          </div>
        )}
        {items.length === 0 ? (
          <p className="px-5 py-6 text-[13px] text-muted">
            No alerts yet. Set one above, or from any stock page or your watchlist.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-[13px]">
              <thead>
                <tr className="border-b border-line text-[10px] uppercase tracking-[0.12em] text-subtle">
                  <th className="px-5 py-2.5 font-semibold">Symbol</th>
                  <th className="px-3 py-2.5 font-semibold">Condition</th>
                  <th className="px-3 py-2.5 font-semibold">Latest close</th>
                  <th className="px-3 py-2.5 font-semibold">Channel</th>
                  <th className="px-3 py-2.5 font-semibold">Last triggered</th>
                  <th className="px-5 py-2.5 text-right font-semibold">Actions</th>
                </tr>
              </thead>
              <tbody>
                {items.map((a) => (
                  <tr key={a.alert_id} className={`border-b border-line/60 ${a.active ? "" : "opacity-55"}`}>
                    <td className="px-5 py-3">
                      <Link
                        href={`/stocks?symbol=${encodeURIComponent(a.symbol)}`}
                        className="focus-ring font-mono text-[12.5px] font-semibold text-brand hover:text-brand-strong"
                      >
                        {a.symbol}
                      </Link>
                      {a.company_name && (
                        <div className="max-w-[220px] truncate text-[11px] text-subtle">{a.company_name}</div>
                      )}
                    </td>
                    <td className="px-3 py-3 text-ink">
                      {describeAlert(a)}
                      <div className="text-[11px] text-subtle">
                        cooldown {a.cooldown_days}d{a.note ? ` · ${a.note}` : ""}
                      </div>
                    </td>
                    <td className="px-3 py-3 tabular-nums text-muted">
                      {a.close !== null ? `₹${fmtNum(a.close, 2)}` : "—"}
                      {a.trade_date && <div className="text-[11px] text-subtle">{a.trade_date}</div>}
                    </td>
                    <td className="px-3 py-3 capitalize text-muted">{a.channel}</td>
                    <td className="px-3 py-3 text-muted">
                      {a.last_triggered_at ?? "Never"}
                      {a.last_message && (
                        <div className="max-w-[280px] truncate text-[11px] text-subtle" title={a.last_message}>
                          {a.last_message}
                        </div>
                      )}
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex justify-end gap-1.5">
                        <button
                          type="button"
                          onClick={() => toggle(a)}
                          disabled={busyId === a.alert_id}
                          aria-label={a.active ? `Pause alert for ${a.symbol}` : `Resume alert for ${a.symbol}`}
                          title={a.active ? "Pause" : "Resume"}
                          className={BTN_ICON}
                        >
                          {a.active ? <BellOff className="h-3.5 w-3.5" aria-hidden /> : <Bell className="h-3.5 w-3.5" aria-hidden />}
                        </button>
                        <button
                          type="button"
                          onClick={() => remove(a)}
                          disabled={busyId === a.alert_id}
                          aria-label={`Delete alert for ${a.symbol}`}
                          title="Delete"
                          className={BTN_ICON_DANGER}
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
