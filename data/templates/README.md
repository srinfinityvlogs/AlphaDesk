# Manual Quarterly Results Upload

AlphaDesk is personal-use and has no licensed bulk quarterly-fundamentals feed. You can load
quarterly results yourself as a `.csv`, `.xlsx` or `.xlsm` file with these columns:

| Column | Required | Notes |
| --- | --- | --- |
| `symbol` | Yes | NSE symbol as stored in AlphaDesk (e.g. `RELIANCE`, `TCS`). Case-insensitive. |
| `period_end` | Yes | Quarter end date: `YYYY-MM-DD`, `DD-MM-YYYY`, `DD-Mon-YYYY` or a real Excel date. |
| `basis` | No | `CONSOLIDATED` (default) or `STANDALONE`. Both can be supplied for one quarter; charts and sector aggregates prefer Consolidated. |
| `revenue_cr` | One numeric column | Revenue from operations, ₹ crore. Must be > 0 (use a blank cell if not reported). |
| `op_profit_cr` | One numeric column | Operating profit / EBIT, ₹ crore. |
| `net_profit_cr` | One numeric column | Net profit / PAT, ₹ crore (negative for a loss). |
| `eps` | One numeric column | Diluted / basic EPS, ₹ per share. |
| `filed_at` | Optional | Exact filing/announcement timestamp (ISO 8601, e.g. `2026-10-16T18:45:00+05:30`). Naive timestamps are treated as IST. Needed for the post-result move. |
| `filed_date` | Optional | Date only, when you know the date but not the time. Shown on the Earnings page; the post-result move is left blank without `filed_at`. |

Numbers may contain `,`, `₹`, `%`, `cr` or be wrapped in parentheses for negatives. Blank, `NA`,
`-` and `NM` cells are treated as not reported.

## How derived fields are calculated

- **OPM %** = `op_profit_cr ÷ revenue_cr × 100`.
- **Sales YoY %** = `(revenue_cr ÷ same quarter last year revenue_cr − 1) × 100` (both > 0).
- **Profit YoY %** = `(net_profit_cr ÷ same quarter last year net_profit_cr − 1) × 100` when both are
  positive. Loss cases never show a misleading percentage; `profit_turn_flag` is `TURNAROUND`
  (loss → profit), `SWING_TO_LOSS` (profit → loss), `LOSS_NARROWED` or `LOSS_WIDENED` and Profit
  YoY displays `NM`.
- **Post-result move %** — only when `filed_at` is supplied:
  - filed on a trading day at or before 15:30 IST → that session's close vs prior session's
    adjusted close;
  - filed after 15:30 IST or on a non-trading day → the next trading session's close vs its prior
    session's adjusted close;
  - if that session is not loaded yet, the move is blank / "Pending Update".
- **FY label** — Indian fiscal year: Jun = Q1, Sep = Q2, Dec = Q3, Mar = Q4 (e.g. 30 Sep 2026 =
  Q2 FY27).
- **Match to last year** — same stock, `period_end` one year earlier; the same basis is preferred,
  otherwise the other basis is used if that is all that exists.

Uploading the same `symbol + period_end + basis` again updates the row (no duplicates).

## Import

```bash
cd engine
.venv/bin/alphadesk import-results ../data/templates/financial_results_template.csv
```

The import validates rows, rejects unknown symbols / unparseable numbers with row numbers, then
recomputes YoY, OPM, post-result moves and the Sector Revenue & Profit aggregates. Every run is
recorded in `ingestion_runs`. The `EXAMPLE1` / `EXAMPLE2` rows in the template are placeholders —
replace them with real reported numbers.

## Fallback: Yahoo Finance

For a partial, best-effort starting point (no filing timestamps, no post-result move, some
companies/banks missing revenue or profit, unofficial third-party data):

```bash
.venv/bin/alphadesk import-results-yahoo --limit 600 --min-at20 5 --pause 0.25 --skip-existing
.venv/bin/alphadesk recompute-fundamentals
```

Manual uploads always override Yahoo rows for the same company + quarter + basis.

---

# Manual FPI Sector Upload (Phase 4 fallback)

If the scripted NSDL download cannot be used (NSDL changes its pages, or you prefer a manual file),
you can import either a **saved NSDL fortnightly HTML page** or a **tidy `.csv` / `.xlsx` / `.xls`**
table. Start from `data/templates/fpi_sector_template.csv` and replace **both** `YYYY-MM-DD`
placeholders in each row with the real fortnight end and start dates (for example `2026-12-15` and
`2026-12-01`). The template intentionally fails validation until you do.

| Column | Required | Notes |
| --- | --- | --- |
| `sector_name` | Yes | NSDL/BSE 23-sector name (e.g. `Financial Services`), or `Others`, or `Grand Total`. Aliases such as `Sector` / `Sectors` are accepted for the column header. |
| `period_end` | Yes | Fortnight end date (`YYYY-MM-DD`, `DD-MM-YYYY`, `DD-Mon-YYYY`; Excel dates also accepted). |
| `period_start` | Yes on first import | Fortnight start date. It may be omitted **only** when the preceding fortnight is already stored, in which case AlphaDesk derives it as the previous stored `period_end` + 1 day. Re-importing an existing period keeps the stored `period_start`. |
| `net_equity_cr` | One numeric column | Net FPI investment in equity, ₹ crore (negative for selling). |
| `net_debt_cr`, `net_hybrid_cr`, `net_total_cr` | Optional | Other net-investment columns, ₹ crore. |
| `auc_equity_cr`, `auc_debt_cr`, `auc_hybrid_cr`, `auc_total_cr` | Optional | Assets under custody, ₹ crore. |

- Column aliases without `_cr` are accepted (`net_equity`, `net_debt`, `auc_total`, …); numbers may
  contain `,`, `₹` or be wrapped in parentheses for negatives.
- Rows are grouped by `period_end`. A tidy file should normally carry all 25 rows per fortnight
  (23 sectors + `Others` + `Grand Total`); a partial file (for example the 4-row template) imports
  what you supply. A **saved NSDL HTML page** (`.html`/`.htm`) must contain the strict 23-sector
  NSDL/BSE layout with the fortnight dates in its heading.
- Importing a fortnight replaces its stored rows, tags them `MANUAL_FPI_UPLOAD`, and recomputes the
  `flow_v1.0` derivatives (streaks, trailing 12-fortnight cumulative, backtest) and freshness.
  Re-importing an existing period keeps the stored `period_start`.

```bash
cd engine
.venv/bin/alphadesk import-fpi-sectors ../data/templates/fpi_sector_template.csv
.venv/bin/alphadesk import-fpi-sectors ~/Downloads/saved-nsdl-fortnight.html
```

Manual entry is only as accurate as the file supplied. NSE FII/DII cash and NSDL FPI remain separate
datasets and are never added together.
