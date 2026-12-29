import { query } from "./db";
import { normalizeWatchSymbol } from "./watchlist";
import {
  ALERTS_MAX,
  validateAlertInput,
  type AlertChannel,
  type AlertRow,
  type AlertType,
} from "./alerts";

/**
 * Server-only data access for personal alerts (`alerts`, Wave C2).
 * Personal data: always read live, never cached. Evaluation/sending is the
 * engine's job (`alphadesk check-alerts`); the web app only manages rows.
 */

export class AlertError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = "AlertError";
    this.status = status;
  }
}

const SELECT = `
  SELECT a.alert_id, a.symbol, s.company_name, a.alert_type,
         a.threshold::float8 AS threshold, a.channel, a.active, a.cooldown_days, a.note,
         dp.close::float8 AS close, dp.trade_date::text AS trade_date,
         to_char(a.last_triggered_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') AS last_triggered_at,
         a.last_message,
         to_char(a.created_at AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') AS created_at
  FROM alerts a
  LEFT JOIN stocks s ON s.stock_id = a.stock_id
  LEFT JOIN LATERAL (
    SELECT trade_date, close FROM daily_prices d
    WHERE d.stock_id = a.stock_id ORDER BY d.trade_date DESC LIMIT 1
  ) dp ON TRUE
`;

function toRow(r: AlertRow): AlertRow {
  return {
    ...r,
    alert_id: Number(r.alert_id),
    threshold: r.threshold !== null ? Number(r.threshold) : null,
    close: r.close !== null ? Number(r.close) : null,
    cooldown_days: Number(r.cooldown_days),
    active: Boolean(r.active),
  };
}

export async function getAlerts(): Promise<AlertRow[]> {
  const rows = await query<AlertRow>(
    `${SELECT} ORDER BY a.active DESC, a.symbol ASC, a.alert_id DESC`,
  );
  return rows.map(toRow);
}

async function getAlert(id: number): Promise<AlertRow | null> {
  const rows = await query<AlertRow>(`${SELECT} WHERE a.alert_id = $1 LIMIT 1`, [id]);
  return rows[0] ? toRow(rows[0]) : null;
}

export async function createAlert(input: {
  symbol: unknown;
  alertType: unknown;
  threshold: unknown;
  channel: unknown;
  cooldownDays: unknown;
  note: unknown;
}): Promise<AlertRow> {
  const symbol = normalizeWatchSymbol(input.symbol);
  if (!symbol) throw new AlertError("Enter a valid NSE symbol (e.g. RELIANCE).");
  const err = validateAlertInput(input.alertType, input.threshold);
  if (err) throw new AlertError(err);
  const channel = (["telegram", "email", "both"].includes(String(input.channel))
    ? input.channel
    : "telegram") as AlertChannel;
  const cooldownRaw = Number(input.cooldownDays ?? 1);
  const cooldown = Number.isFinite(cooldownRaw)
    ? Math.min(30, Math.max(1, Math.round(cooldownRaw)))
    : 1;
  const note =
    typeof input.note === "string" && input.note.trim()
      ? input.note.trim().slice(0, 280)
      : null;

  const stockRows = await query<{ stock_id: number; symbol: string }>(
    `SELECT stock_id, symbol FROM stocks WHERE UPPER(symbol) = UPPER($1) LIMIT 1`,
    [symbol],
  );
  const stock = stockRows[0];
  if (!stock) {
    throw new AlertError(`"${symbol}" is not in the stored NSE equity master. Check the symbol.`);
  }
  const countRows = await query<{ n: number }>(`SELECT COUNT(*)::int AS n FROM alerts`);
  if ((countRows[0]?.n ?? 0) >= ALERTS_MAX) {
    throw new AlertError(`Alert limit reached (${ALERTS_MAX}). Delete one first.`, 409);
  }
  const inserted = await query<{ alert_id: number }>(
    `INSERT INTO alerts (symbol, stock_id, alert_type, threshold, channel, active,
                         cooldown_days, note, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $5, TRUE, $6, $7, NOW(), NOW())
     RETURNING alert_id`,
    [
      stock.symbol,
      stock.stock_id,
      input.alertType as AlertType,
      Number(input.threshold),
      channel,
      cooldown,
      note,
    ],
  );
  const row = await getAlert(Number(inserted[0].alert_id));
  if (!row) throw new AlertError("Could not read the alert after creating it.", 500);
  return row;
}

export async function setAlertActive(id: number, active: boolean): Promise<AlertRow | null> {
  const updated = await query<{ alert_id: number }>(
    `UPDATE alerts SET active = $2, updated_at = NOW() WHERE alert_id = $1 RETURNING alert_id`,
    [id, active],
  );
  return updated[0] ? getAlert(id) : null;
}

export async function deleteAlert(id: number): Promise<boolean> {
  const removed = await query<{ alert_id: number }>(
    `DELETE FROM alerts WHERE alert_id = $1 RETURNING alert_id`,
    [id],
  );
  return Boolean(removed[0]);
}
