import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel, PanelHeader } from "@/components/ui/Panel";
import { Badge } from "@/components/ui/Badge";
import { STAGE_DEFINITIONS, freshnessMeta } from "@/lib/ui";

export const metadata = { title: "Methodology" };

const TH =
  "whitespace-nowrap px-3 py-2 text-left text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle";
const TD = "px-3 py-2 align-top text-[12px] leading-relaxed text-ink";

function Formula({ children }: { children: string }) {
  return (
    <code className="rounded-md border border-line bg-surface-muted px-1.5 py-0.5 font-mono text-[11px] text-ink">
      {children}
    </code>
  );
}

export default function MethodologyPage() {
  return (
    <>
      <PageHeader
        eyebrow="Reference"
        title="Methodology & formula versions"
        description="AlphaDesk separates what an exchange publishes (Sourced) from what AlphaDesk computes (Calculated). Every calculated field carries a formula version so a number can always be traced to a rule. Nothing here is investment advice."
        right={
          <div className="flex flex-wrap gap-1.5">
            <Badge tone="brand">breadth_v1.0</Badge>
            <Badge tone="brand">ind_v1.1</Badge>
            <Badge tone="brand">sector_v1.0</Badge>
            <Badge tone="brand">fund_v1.0</Badge>
            <Badge tone="brand">flow_v1.0</Badge>
            <Badge tone="brand">report_v1.0</Badge>
            <Badge tone="brand">study_v1.0</Badge>
            <Badge tone="brand">intraday_v1.0</Badge>
            <Badge tone="neutral">EOD + intraday breadth</Badge>
          </div>
        }
      />

      <div className="space-y-5">
        {/* Sourced vs Calculated */}
        <Panel>
          <PanelHeader
            eyebrow="Data contract"
            title="Sourced vs Calculated"
            subtitle="Each metric on the dashboard carries one of these two labels. Sourced values are shown as the exchange publishes them; Calculated values are deterministic functions of sourced values."
          />
          <div className="grid grid-cols-1 gap-0 md:grid-cols-2 md:divide-x md:divide-line">
            <div className="p-5">
              <div className="flex items-center gap-2">
                <Badge tone="info">Sourced</Badge>
                <span className="text-[11px] text-subtle">from NSE / Nifty Indices public pages</span>
              </div>
              <ul className="mt-3 space-y-1.5 text-[12px] leading-relaxed text-muted">
                <li>Equity master (symbol, ISIN, company name, series) — NSE EQUITY_L.</li>
                <li>Daily open, high, low, close, volume, traded value, trades, delivery qty and delivery % — NSE UDiFF Bhavcopy + full bhavcopy.</li>
                <li>Index OHLC history for 33 core indices — Nifty Indices historical data API (backfilled up to 6 years where available).</li>
                <li>Latest-day index close, points change, % change, P/E, P/B and dividend yield — NSE <Formula>ind_close_all</Formula> snapshot.</li>
                <li>Index constituents and industry labels — Nifty Indices constituent CSVs (industry labels for stock-sector composites currently come from the Nifty Total Market list).</li>
                <li>Corporate actions (splits and bonuses, ex-date, ratio) — NSE corporate actions API.</li>
                <li>Market-cap tiers — AMFI half-yearly list once manually imported (otherwise a clearly labelled NSE index proxy is used).</li>
                <li>Quarterly revenue, operating profit, net profit and EPS — Yahoo Finance quarterly statements (personal-use fallback) or your own CSV / Excel uploads with optional NSE/BSE filing timestamps; expected earnings dates — Yahoo Finance calendar.</li>
                <li>Daily FII/FPI and DII cash-market buy, sell and net — NSE <Formula>fiidiiTradeReact</Formula> (combined NSE + BSE + MSEI provisional). Optional Upstox Market Information API supplies NSE-only cash history as a separate <Formula>NSE_CASH</Formula> segment.</li>
                <li>Fortnightly FPI sector-wise net investment (equity, debt, hybrid, total) and assets under custody (AUC) across 23 sectors plus NSDL&apos;s “Others” and “Grand Total” rows — NSDL FPI sector pages, or your own CSV / Excel / saved-HTML upload.</li>
              </ul>
            </div>
            <div className="border-t border-line p-5 md:border-t-0">
              <div className="flex items-center gap-2">
                <Badge tone="brand">Calculated</Badge>
                <span className="text-[11px] text-subtle">by AlphaDesk, versioned</span>
              </div>
              <ul className="mt-3 space-y-1.5 text-[12px] leading-relaxed text-muted">
                <li>Adjusted close, 1-day and multi-horizon returns.</li>
                <li>Moving averages (20/50/200 DMA), RSI-14, 52-week high/low position.</li>
                <li>Cross-sectional relative-strength rank and 5-stage trend classification.</li>
                <li>Advances, declines, unchanged, advance/decline ratio.</li>
                <li>Share of stocks above 20/50/200 DMA, sharp-move counts, new highs/lows.</li>
                <li>Breadth label, cap-tier and sector breadth, 10-check trade regime (<Formula>breadth_v1.0</Formula>).</li>
                <li>Index points change and % change for historical sessions (close vs previous close).</li>
                <li>Equal-weight stock-sector composites, 15-session rank shift, an open Relative Rotation Graph approximation and index 1Y / 3Y / 5Y price returns (<Formula>sector_v1.0</Formula>).</li>
                <li>10 DMA, 10-day return, gap %, volume ratio, range %, loaded-history high distance, daily and weekly swing setups and weekly inside bars (<Formula>ind_v1.1</Formula>).</li>
                <li>Quarter labels, OPM, sales YoY, profit YoY and loss/turnaround flags, post-result move, rule-based earnings verdicts and sector revenue/profit aggregates with percentile ranks (<Formula>fund_v1.0</Formula>).</li>
                <li>Same-session FII + DII cash net, cash net-buying/selling streaks, per-sector FPI streak length and direction, trailing 12-fortnight cumulative net equity, turnarounds, heatmap colours and the empirical sector-flow vs sector-return backtest (<Formula>flow_v1.0</Formula>).</li>
              </ul>
            </div>
          </div>
        </Panel>

        {/* Price / indicator rules */}
        <Panel>
          <PanelHeader
            eyebrow="ind_v1.1"
            title="Prices, returns and stock indicators"
            subtitle="Computed per stock in trade-date order from stored EOD prices and verified corporate actions."
          />
          <div className="overflow-x-auto px-5 py-2">
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Metric</th>
                  <th className={TH}>Rule</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/70">
                <tr>
                  <td className={cnTd("font-medium")}>Universe</td>
                  <td className={TD}>
                    Active NSE mainboard stocks in series EQ, BE and BZ from the official equity
                    master. ETFs, REITs/InvITs (INF ISINs or names/patterns) and inactive scrips are
                    excluded from breadth and indicator aggregates. Stocks are never deleted when
                    they stop trading; they are marked inactive.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Adjusted close</td>
                  <td className={TD}>
                    <Formula>adj_close = close × adj_factor</Formula>, where the factor starts at 1
                    and multiplies by the split/bonus multiplier from each verified ex-date onward.
                    The same factor adjusts high and low for rolling extremes.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Corporate actions</td>
                  <td className={TD}>
                    Only NSE-verified actions are applied: a face-value split (from Rs X to Rs Y)
                    multiplies the factor by Y ÷ X; a bonus in ratio a:b multiplies it by b ÷ (a+b).
                    NCRPS and unrelated subjects are ignored.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>1-day return</td>
                  <td className={TD}>
                    <Formula>ret_1d = adj_close_t / adj_close_t−1 − 1</Formula> (in %). This avoids
                    the fake −80% crash NSE&apos;s unadjusted <Formula>PrvsClsgPric</Formula> would
                    show on a split ex-date. The exchange previous close is used only as a fallback
                    for a stock&apos;s very first stored row.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Multi-horizon returns</td>
                  <td className={TD}>
                    Percentage change of adjusted close over 5 sessions (1W), 10 sessions (thrust),
                    21 (1M), 63 (3M), 126 (6M), 189 (9M) and 252 (12M).
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Moving averages</td>
                  <td className={TD}>
                    Simple averages of adjusted close over 20, 50 and 200 sessions; the full window
                    is required, so values are blank until that many sessions exist. EMAs of spans
                    10/20/21/50 are stored for later phases.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>RSI-14</td>
                  <td className={TD}>
                    Wilder&apos;s smoothed RSI on adjusted close; flat windows return 50 when both
                    average gain and loss are zero.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>New highs / lows</td>
                  <td className={TD}>
                    Inclusive: a session is a new high when its adjusted high equals the rolling
                    maximum of adjusted highs over 21 (1M), 63 (3M), 126 (6M) or 252 (52W) sessions,
                    and a new low analogously on adjusted lows. A full window is required and the
                    rolling high must exceed the rolling low, so a flat or suspended stock is never
                    counted as both.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>RS rank</td>
                  <td className={TD}>
                    <Formula>rs_raw = 0.4·ret_3m + 0.2·ret_6m + 0.2·ret_9m + 0.2·ret_12m</Formula>,
                    ranked cross-sectionally per session to a 1–99 percentile (requires at least 20
                    stocks with a value). Components need up to 252 sessions, so the rank is only
                    meaningful once a 12-month history exists.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>5-stage trend</td>
                  <td className={TD}>
                    Requires valid 20, 50 and 200 DMA. Rules are applied in priority order below
                    (first match wins; remaining rows are Sideways):
                    <ul className="mt-2 space-y-1">
                      {STAGE_DEFINITIONS.map((s) => (
                        <li key={s.key} className="flex flex-wrap gap-x-2">
                          <span className="font-semibold text-ink">{s.name}:</span>
                          <span className="text-muted">{s.rule}</span>
                        </li>
                      ))}
                    </ul>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </Panel>

        {/* Breadth */}
        <Panel>
          <PanelHeader
            eyebrow="breadth_v1.0"
            title="Market breadth & trade regime"
            subtitle="Equal-weight aggregates across every active mainboard stock that has the required history on that session."
          />
          <div className="overflow-x-auto px-5 py-2">
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Metric</th>
                  <th className={TH}>Rule</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/70">
                <tr>
                  <td className={cnTd("font-medium")}>Advances / declines / unchanged</td>
                  <td className={TD}>
                    Count of stocks in the active mainboard universe with <Formula>ret_1d &gt; 0</Formula>,{" "}
                    <Formula>ret_1d &lt; 0</Formula> and <Formula>ret_1d = 0</Formula>.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Advance / decline ratio</td>
                  <td className={TD}>
                    <Formula>advances ÷ declines</Formula>. Shown as “—” (not a huge number) on
                    days when no stock declined.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Percent above 20 / 50 / 200 DMA</td>
                  <td className={TD}>
                    Stocks with <Formula>adj_close &gt; SMA</Formula> divided by stocks whose SMA
                    exists on that session (the eligible count is stored and shown). Blank, never
                    zero, while the eligible count is zero during warm-up.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Breadth label</td>
                  <td className={TD}>
                    Based on the share above 50 DMA: <Badge tone="neg">Weak</Badge> below 40% ·{" "}
                    <Badge tone="warn">Mixed</Badge> 40% to below 60% ·{" "}
                    <Badge tone="pos">Strong</Badge> 60% and above.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Sharp moves</td>
                  <td className={TD}>
                    Count of stocks with <Formula>ret_1d ≥ ±4.5%</Formula>,{" "}
                    <Formula>ret_1w ≥ ±20%</Formula> (5 sessions) and{" "}
                    <Formula>ret_10d ≥ ±20%</Formula>.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>New highs & lows</td>
                  <td className={TD}>
                    Sum of the per-stock inclusive 1M (21), 3M (63), 6M (126) and 52W (252) new-high
                    and new-low flags on that session.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>10-check regime — trend (5)</td>
                  <td className={TD}>
                    <ol className="list-decimal space-y-1 pl-4">
                      <li>Nifty Midcap 150 closes above its 20 DMA.</li>
                      <li>Nifty Midcap 150 20 DMA is rising versus 5 sessions earlier.</li>
                      <li>Nifty Smallcap 250 closes above its 20 DMA.</li>
                      <li>Nifty Smallcap 250 20 DMA is rising versus 5 sessions earlier.</li>
                      <li>
                        At least 50% of liquid relative-strength leaders are above 50 DMA — leaders
                        are stocks with <Formula>rs_rank ≥ 80</Formula> and 20-day median turnover ≥
                        ₹5 Cr (requires at least 10 such stocks).
                      </li>
                    </ol>
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>10-check regime — breadth (5)</td>
                  <td className={TD}>
                    <ol className="list-decimal space-y-1 pl-4">
                      <li>At least 50% of mainboard stocks close above 50 DMA.</li>
                      <li>
                        5-day +20% movers are at least 2× 5-day −20% movers (and at least one
                        exists).
                      </li>
                      <li>
                        10-day +20% movers are at least 2× 10-day −20% movers (and at least one
                        exists).
                      </li>
                      <li>1-month new highs are at least 1-month new lows.</li>
                      <li>Stocks up ≥4.5% on the day are at least stocks down ≥4.5%.</li>
                    </ol>
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Regime score & label</td>
                  <td className={TD}>
                    Each passed check scores 1; checks whose inputs are unavailable during warm-up
                    score 0 and are shown as n/a.
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
                      <span>
                        <span className="font-semibold text-pos">8–10</span> Size big (risk-on)
                      </span>
                      <span>
                        <span className="font-semibold text-warn">5–7</span> Play small (selective)
                      </span>
                      <span>
                        <span className="font-semibold text-neg">0–4</span> Stay in cash (defensive)
                      </span>
                    </div>
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Cap-tier breadth</td>
                  <td className={TD}>
                    Stocks grouped as Large, Mid, Small or Micro. When an official AMFI file has been
                    imported it is used; otherwise tiers are an NSE index proxy: Nifty 100 = Large,
                    Nifty Midcap 150 = Mid, Nifty Smallcap 250 = Small and everything else = Micro.
                    The source is stored per session and labelled on the page.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Sector breadth</td>
                  <td className={TD}>
                    Equal-weight aggregation of stocks sharing the NSE industry label, for groups
                    with at least five stocks: share above 50/200 DMA, advances, declines and average
                    1-day return.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </Panel>

        {/* Optional broker-API intraday breadth */}
        <Panel>
          <PanelHeader
            eyebrow="intraday_v1.0"
            title="Intraday breadth — broker quotes every 5 minutes"
            subtitle="An optional, separate dataset (intraday_breadth) that never feeds the EOD breadth, indicators or reports. It is populated by the scheduled instabox job on NSE trading days every 5 minutes during 09:15–15:30 IST with an Upstox Analytics Token configured."
            right={<Badge tone="neutral">Optional · aggregate only</Badge>}
          />
          <div className="overflow-x-auto px-5 py-2">
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Metric</th>
                  <th className={TH}>Rule</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/70">
                <tr>
                  <td className={cnTd("font-medium")}>Source &amp; universe</td>
                  <td className={TD}>
                    Upstox Market Quote v3 (<Formula>UPSTOX_MARKET_QUOTES</Formula>, class B, personal
                    use) polled in batches of 500 instrument keys (<Formula>NSE_EQ|ISIN</Formula>) for
                    active NSE mainboard stocks in series EQ, BE and BZ that carry an ISIN — ETFs and
                    REITs/InvITs are excluded (<Formula>NSE_MAIN</Formula>, 2,659 stocks on 29 Dec
                    2026). Quotes are matched strictly by instrument token, never by array position.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Sampling window &amp; guards</td>
                  <td className={TD}>
                    Every 5 minutes on NSE trading days, 09:15–15:30 IST; the slot is the floor
                    5-minute boundary and runs up to 15:34:59 map to the 15:30 slot. Non-trading days,
                    runs before 09:15 and runs without <Formula>--force</Formula> at/after 15:35 are
                    skipped without writing anything. <Formula>--force</Formula> after the close
                    stores the closing quotes in the 15:30 slot of the same trading day (holidays
                    still skipped). <Formula>--dry-run</Formula> reports what would be stored and
                    writes nothing.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Coverage &amp; warm-up</td>
                  <td className={TD}>
                    Covered = last price &gt; 0 and previous close &gt; 0. A sample is stored only
                    when coverage is at least 80% of the universe and at least 100 stocks have a
                    non-zero day range; fewer ranged stocks is a warm-up skip, low coverage is a
                    rejected sample, and a fetch failure records Update Failed. Flat/no-range stocks
                    still count in advances and declines but are excluded from range measures.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Definitions</td>
                  <td className={TD}>
                    Advances / declines / unchanged compare the last price with the previous close
                    (<Formula>prev_close_price</Formula>, not the day OHLC close).{" "}
                    <Formula>
                      range_pos = clamp((LTP − day_low) ÷ (day_high − day_low), 0, 1)
                    </Formula>
                    . Near high ≥ 0.80, near low ≤ 0.20, otherwise mid-range over ranged stocks.{" "}
                    <Formula>% near high</Formula> and <Formula>% near low</Formula> divide by ranged
                    stocks; <Formula>% advancing</Formula> divides by covered stocks;{" "}
                    <Formula>avg range position</Formula> and <Formula>avg change %</Formula> are
                    means over ranged and covered stocks respectively. Zero denominators are null
                    (“—”), never 0.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Storage &amp; freshness</td>
                  <td className={TD}>
                    One aggregate row per trade date, 5-minute slot and universe in{" "}
                    <Formula>intraday_breadth_snapshots</Formula> (idempotent upsert); no per-stock
                    ticks are stored, so a full year is roughly 18,750 rows (a few MB on the 1 GB
                    Neon tier). Freshness key <Formula>intraday_breadth</Formula>: missing token marks
                    it Unavailable without an ingestion-run row; a fetch failure or rejected sample
                    marks it Update Failed and keeps the last successful samples visible.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </Panel>

        {/* Sector intelligence */}
        <Panel>
          <PanelHeader
            eyebrow="sector_v1.0"
            title="Sector intelligence — strength, shift & RRG approximation"
            subtitle="Price- and index-based only. Stock sectors are equal-weight composites of mapped NSE mainboard stocks; no revenue, profit or flow data is used."
            right={<Badge tone="neutral">Not proprietary RRG®</Badge>}
          />
          <div className="overflow-x-auto px-5 py-2">
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Metric</th>
                  <th className={TH}>Rule</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/70">
                <tr>
                  <td className={cnTd("font-medium")}>Stock-sector composite</td>
                  <td className={TD}>
                    NSE industry sectors (22 in the NSE sector taxonomy) built from active mainboard
                    stocks that carry an industry label. Each sector is the equal-weight daily mean
                    return of its mapped members, chained from 100; suspended members are carried at
                    their last price (0% return). Stock-days flagged unverified{" "}
                    <Formula>ANOMALY_REVIEW</Formula> (≥35% move without a verified split/bonus) are
                    excluded from returns, breadth and the strongest-stock pick. Not cap-weighted.
                    Sectors with fewer than 5 mapped members are marked <Badge tone="warn">thin sample</Badge>.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Composite returns</td>
                  <td className={TD}>
                    <Formula>ret_1d</Formula> = composite return for the session (%).{" "}
                    <Formula>ret_4w</Formula> = 20-session composite return (%).{" "}
                    <Formula>pct_above_50dma</Formula> = share of members with a valid 50-session SMA
                    whose adjusted close is above it. Advances / declines / unchanged count traded
                    members. Strongest symbol = best 1-day traded member.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>RS-Ratio &amp; RS-Momentum</td>
                  <td className={TD}>
                    Open approximation, <span className="font-medium text-ink">not</span> the
                    proprietary RRG® formula. <Formula>RS = 100 × entity ÷ benchmark</Formula>;{" "}
                    <Formula>RS-Ratio = EMA(100 × RS ÷ SMA(RS))</Formula>;{" "}
                    <Formula>RS-Momentum = EMA(100 × RS-Ratio ÷ RS-Ratio[t−1])</Formula>. Daily uses a
                    50-session SMA + 15-session EMA; weekly uses the last common trading session of
                    each W-FRI week with a 10-week SMA + 3-week EMA. Warm-up rows are blank, never
                    back-filled. Benchmarks: Nifty Total Market, Nifty 500, Nifty 50, Nifty Midcap
                    150 and Nifty Smallcap 250.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>RRG quadrants</td>
                  <td className={TD}>
                    <Badge tone="pos">Leading</Badge> RS-Ratio ≥ 100 and momentum ≥ 100 ·{" "}
                    <Badge tone="warn">Weakening</Badge> ratio ≥ 100, momentum &lt; 100 ·{" "}
                    <Badge tone="neg">Lagging</Badge> ratio &lt; 100, momentum &lt; 100 ·{" "}
                    <Badge tone="info">Improving</Badge> ratio &lt; 100, momentum ≥ 100. EOD-only
                    points are not intraday signals.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Sector rank &amp; 7 / 15 / 30-session shift</td>
                  <td className={TD}>
                    <Formula>rank_pos</Formula> ranks the 22 stock sectors within the same session,
                    benchmark and timeframe by RS-Ratio (1 = strongest, ties share the best rank).{" "}
                    <Formula>rank_change_Nd = rank N daily sessions earlier − current rank</Formula>{" "}
                    for N = 7, 15 and 30 (positive = climbed the table). The Sectoral Shift tab shows
                    all three windows, a &ldquo;Strong themes upcoming&rdquo; list (sectors outside
                    the current top 5 with a 30-session rank gain of at least 2 places, ordered by
                    gain) and &ldquo;My view&rdquo;, which compares the latest rank with the nearest
                    stored session on or before any chosen date between the first stored session and
                    the snapshot. Windows stay blank during warm-up (fewer than N prior daily
                    sessions) and are never estimated. Weekly rows carry no rank shift.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Sector detail page</td>
                  <td className={TD}>
                    <code className="rounded bg-surface-muted px-1">/sectors?name=…</code> (also
                    accepts the sector code) shows one sector&apos;s snapshot, 7/15/30-session rank
                    trail, linked official Nifty sectoral index where stored, quarterly fundamentals
                    from <Formula>sector_fundamentals_quarterly</Formula>, top latest-quarter results
                    and up to 60 mapped members by 20-day average turnover. Each panel labels its
                    coverage; missing results or an unlinked index stay visible as such.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Index RRG universe</td>
                  <td className={TD}>
                    The 18 Nifty sectoral indices and 15 broad-market indices stored for RRG
                    (India VIX excluded) are rotated against each of the 5 benchmarks. 32 have long
                    OHLC history; the snapshot-only Nifty LargeMidcap 250 stays listed as "No trail
                    yet" until enough history accumulates. Index RRG uses the same stock trading
                    calendar as the composites, so dates line up across views.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Index returns &amp; valuation table</td>
                  <td className={TD}>
                    Levels, P/E, P/B and dividend yield are sourced from the latest stored{" "}
                    <Formula>ind_close_all</Formula> snapshot per index; the level shown can be a later
                    session when the Nifty Indices historical API has a more recent close for a core
                    index. <Formula>1Y return</Formula> is the absolute price return versus the close
                    nearest 1 year earlier (accepted within 345–385 days);{" "}
                    <Formula>3Y CAGR / 5Y CAGR</Formula> are annualised price returns versus closes
                    within ±45 / ±60 days of the horizon. Returns are blank when history is
                    insufficient and exclude dividends.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>
                    7-year P/E band &amp; index detail{" "}
                    <span className="font-normal text-subtle">(index_val_v1.0)</span>
                  </td>
                  <td className={TD}>
                    Weekly P/E samples come from the public NSE{" "}
                    <Formula>ind_close_all_DDMMYYYY.csv</Formula> archive (one sample per ISO week,
                    holiday weeks use the last available session) and are stored in{" "}
                    <Formula>index_valuation_history</Formula> for the trailing 7 years without
                    touching <Formula>index_daily</Formula>.{" "}
                    <Formula>P/E percentile</Formula> = share of the index&apos;s own weekly P/E
                    samples in the trailing 7 years ending at its latest valuation date that sit below
                    the latest P/E (ties count half). Bands: Cheap ≤ 20, Below usual 20–40, Usual
                    40–60, Above usual 60–80, Expensive &gt; 80. A band is shown only with at least
                    104 weekly samples (about 2 years); otherwise it reads “—”. The percentile is a
                    relative-richness reading against the index&apos;s own history, not a forecast.
                    Each index has a detail page at{" "}
                    <code className="rounded bg-surface-muted px-1">/indices/&lt;slug&gt;</code>{" "}
                    with its P/E history chart, band thresholds, returns, 52-week closing range and
                    stored constituents where available (broad indices only).
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </Panel>

        {/* Indices & corporate actions */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <Panel>
            <PanelHeader
              eyebrow="Indices"
              title="Benchmark & sectoral index history"
              subtitle="Two official sources are combined, because neither covers everything."
            />
            <div className="space-y-3 px-5 py-4 text-[12px] leading-relaxed text-muted">
              <p>
                <span className="font-medium text-ink">NSE daily all-indices snapshot</span>{" "}
                (<Formula>ind_close_all</Formula>) supplies close, points change, % change, P/E, P/B
                and dividend yield. The latest session is stored for every index it lists and is
                never overwritten by history backfills. Dated archive files (
                <Formula>ind_close_all_DDMMYYYY.csv</Formula>) are additionally sampled once per week
                back to 2020 into a separate{" "}
                <Formula>index_valuation_history</Formula> table solely to build the 7-year P/E band;
                these weekly samples never modify <Formula>index_daily</Formula>.
              </p>
              <p>
                <span className="font-medium text-ink">Nifty Indices historical API</span> supplies
                daily open, high, low and close for 33 core indices, backfilled up to 6 years where
                the API provides it: the primary benchmarks (Nifty 50, Nifty 500, Nifty Midcap 150,
                Nifty Smallcap 250, Nifty Total Market and other core broad indices) and 18 Nifty
                sectoral indices. It has{" "}
                <span className="font-medium text-ink">no P/E, P/B or dividend yield</span>, so those
                fields read “—” on historical dates. Points change and % change for history are
                calculated from consecutive closes. Snapshot-only indices keep just the sessions the
                NSE snapshot has covered, so long-horizon returns show “—” for them.</p>
              <p>
                A stock hitting a new high or low uses adjusted prices; index level highs and lows
                are the published index values. The “from 1Y high” figure on benchmark cards is the
                latest close versus the highest high of the trailing 252 sessions.
              </p>
            </div>
          </Panel>

          <Panel>
            <PanelHeader
              eyebrow="Integrity"
              title="Corporate actions & price anomalies"
              subtitle="A split or bonus must never look like a crash, and a genuine jump must never be silently smoothed away."
            />
            <div className="space-y-3 px-5 py-4 text-[12px] leading-relaxed text-muted">
              <p>
                NSE&apos;s Bhavcopy is <span className="font-medium text-ink">unadjusted</span>. Once a
                day, AlphaDesk reads NSE corporate actions and verifies splits and bonuses. Verified
                actions set the adjustment factor on and after the ex-date; before that, any
                <Formula>ANOMALY_REVIEW</Formula> row for the same stock and ex-date is removed.
              </p>
              <p>
                Any 1-day adjusted move of at least <span className="font-medium text-ink">±35%</span>{" "}
                without a matching verified action is recorded as an unverified{" "}
                <Formula>ANOMALY_REVIEW</Formula> and listed on{" "}
                <Link href="/data-health" className="text-brand underline decoration-line underline-offset-2 hover:text-brand-strong">
                  Data Health
                </Link>
                . The price stays as published; it is not adjusted. These usually correspond to
                demergers, schemes of arrangement or mergers.
              </p>
              <p>
                Delivery quantity and delivery percentage come from the full bhavcopy file merged on
                stock and date; traded value and trade count come from UDiFF. Duplicate or re-run
                days are written with idempotent upserts keyed on stock and trade date.
              </p>
            </div>
          </Panel>
        </div>

        {/* Freshness labels */}
        {/* Phase 3: ind_v1.1 additions */}
        <Panel>
          <PanelHeader
            eyebrow="ind_v1.1"
            title="Stock intelligence — screeners, swing setups and weekly bars"
            subtitle="Additive indicators computed in the same per-stock pass from the same adjusted OHLCV series. No new inputs are required."
          />
          <div className="overflow-x-auto px-5 py-2">
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Metric</th>
                  <th className={TH}>Rule</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/70">
                <tr>
                  <td className={cnTd("font-medium")}>10 DMA &amp; 10-day return</td>
                  <td className={TD}>
                    <Formula>sma_10</Formula> = simple average of adjusted close over 10 sessions;{" "}
                    <Formula>ret_10d = adj_close_t / adj_close_t−10 − 1</Formula> (in %).
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Gap %</td>
                  <td className={TD}>
                    <Formula>gap_pct = (adj_open_t / adj_close_t−1 − 1) × 100</Formula> — the
                    overnight move between the prior adjusted close and today&apos;s adjusted open.
                    Blank on the first stored session.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Volume ratio (20D)</td>
                  <td className={TD}>
                    <Formula>vol_ratio_20 = volume_t / mean(volume_t−20 … volume_t−1)</Formula>. At
                    least 10 prior sessions are required, so it is blank for a stock&apos;s first 10
                    sessions. The same rule is used on weekly bars with 10 prior weeks (minimum 5).
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Loaded-history high distance</td>
                  <td className={TD}>
                    <Formula>pct_from_ath = (adj_close_t / max(adj_high_1..t) − 1) × 100</Formula>,
                    requiring at least 20 sessions. The maximum is an <strong>expanding</strong>{" "}
                    maximum over AlphaDesk&apos;s loaded price history (which starts in June 2025) —
                    it is explicitly <strong>not</strong> a lifetime all-time high, and the UI labels
                    it “loaded-history high” everywhere.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Range % (10D / 30D / 60D)</td>
                  <td className={TD}>
                    <Formula>(rolling max adj_high − rolling min adj_low) ÷ rolling mean adj_close × 100</Formula>{" "}
                    over 10, 30 and 60 sessions; the full window is required. Used for tight bases,
                    tightening bases and the cup-with-handle proxy.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Daily trend gate</td>
                  <td className={TD}>
                    <Formula>adj_close &gt; sma_50 &gt; sma_200</Formula> (all three must exist).
                    Tight base, Pullback 10 EMA and Pullback 20 EMA additionally require this gate.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Daily swing setups</td>
                  <td className={TD}>
                    Evaluated on the latest session; a stock can carry several flags at once:
                    <ul className="mt-2 space-y-1 text-muted">
                      <li><span className="font-semibold text-ink">Tight base:</span> trend gate · 10D range ≤ 8% · 30D range ≤ 15% · within 8% of the 52W high.</li>
                      <li><span className="font-semibold text-ink">Pullback 10 EMA:</span> trend gate · low ≤ 1.01× EMA-10 · close ≥ 0.985× EMA-10 · within 15% of the 52W high.</li>
                      <li><span className="font-semibold text-ink">Pullback 20 EMA:</span> trend gate · low ≤ 1.01× EMA-20 · close ≥ 0.985× EMA-20 · within 20% of the 52W high.</li>
                      <li><span className="font-semibold text-ink">Breakout:</span> 5-stage trend = Breakout · volume ≥ 1.5× prior 20-session average.</li>
                      <li><span className="font-semibold text-ink">Episodic pivot:</span> (gap ≥ 4% or 1-day return ≥ 7%) · volume ≥ 2× prior 20-session average · close in the top 40% of the day&apos;s high–low range (close ≥ low + 0.6 × (high − low)) · close &gt; 50 DMA.</li>
                    </ul>
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Weekly bars (W-FRI)</td>
                  <td className={TD}>
                    Adjusted daily OHLCV resampled into Friday-anchored weeks: open = first open, high
                    = max, low = min, close = last close, volume = sum. The current partial week is
                    included and ends on the latest stored session. Weekly indicators: 10W and 30W
                    SMA, 10W and 20W EMA, prior 12-week high, prior 10-week average volume (minimum
                    5 weeks), 6-week range and an expanding high (minimum 26 weeks). Weekly trend gate:{" "}
                    <Formula>close &gt; SMA30W and SMA10W &gt; SMA30W</Formula>.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Weekly swing setups</td>
                  <td className={TD}>
                    Same five names, weekly rules: Tight base (6W range ≤ 12%, within 10% of loaded-history
                    weekly high) · Pullback 10W/20W EMA (low ≤ 1.02× EMA, close ≥ 0.98× EMA) ·
                    Breakout (close ≥ prior 12W high, volume ≥ 1.3× prior 10W average, week up) ·
                    Episodic pivot (week return ≥ +10%, volume ≥ 1.8× prior 10W average, close above
                    30W SMA). Weekly flags are attached to the session ending each week and
                    forward-filled into the following week, so every daily row carries the flag set of
                    its week; a week with no setup carries an empty set (never the previous week&apos;s
                    flags). <Formula>is_weekly_inside</Formula> = week high ≤ prior week high and week
                    low ≥ prior week low.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>How screeners run</td>
                  <td className={TD}>
                    Presets evaluate on the liquid baseline of active mainboard stocks with 20-session
                    median turnover ≥ ₹1 cr (AT20); the custom builder has no forced floor and offers
                    10 optional AND filters. Selected presets combine as a union. Results are sorted
                    by RS rank (then AT20, then symbol); the first 100 are shown by default with a
                    “Show all” link. Size uses the NSE index proxy (Large = Nifty 100, Mid = Midcap
                    150, Small = Smallcap 250) and recent IPOs use the listing date within 365 days.
                    Cup-with-handle is an explicitly labelled price-only proxy: trend intact, 3–20%
                    below the 52W high, 60D range ≤ 25% and 10D range ≤ 0.55× the 60D range. Saved
                    custom presets (<Formula>screener_presets</Formula>) store a name plus the 1–10
                    active custom filters (max 50 presets, names unique case-insensitively); applying
                    one reopens the Custom screen pre-filled and recomputes results from the latest
                    stored EOD session — results are never stored.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </Panel>

        {/* Phase 3: fund_v1.0 */}
        <Panel>
          <PanelHeader
            eyebrow="fund_v1.0"
            title="Quarterly results, earnings verdicts and sector revenue & profit"
            subtitle="There is no free official bulk source for Indian quarterly fundamentals. AlphaDesk stores only what you import or what the Yahoo Finance fallback returns for a specific stock-quarter, labels it Latest Available / partial, and never estimates a missing line."
          />
          <div className="overflow-x-auto px-5 py-2">
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Item</th>
                  <th className={TH}>Rule</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/70">
                <tr>
                  <td className={cnTd("font-medium")}>Sources &amp; precedence</td>
                  <td className={TD}>
                    Manual CSV / Excel uploads (<Formula>MANUAL_FINANCIALS_UPLOAD</Formula>, class C)
                    and the Yahoo Finance quarterly fallback (<Formula>YAHOO_FINANCE_QUARTERLY</Formula>,
                    class B, personal use). One row exists per stock + period end + basis; a manual
                    upload replaces the Yahoo row for the same stock-quarter-basis. The earnings and
                    sector views use one result per company and quarter, preferring{" "}
                    <strong>consolidated</strong> over standalone.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Yahoo fallback mapping</td>
                  <td className={TD}>
                    Revenue = <Formula>Total Revenue</Formula>, operating profit ={" "}
                    <Formula>Operating Income</Formula>, net profit = <Formula>Net Income</Formula>{" "}
                    (or Net Income Common Stockholders when absent), EPS = Diluted / Basic EPS; rupee
                    figures are converted to ₹ crore (÷ 10⁷) and rows with neither revenue nor net
                    profit are dropped. Yahoo never supplies a filing timestamp, so AlphaDesk never
                    sets <Formula>filed_at</Formula> from it; it records the filing date from Yahoo
                    earnings dates when one falls 3–80 days after the quarter end. Future expected
                    dates go to <Formula>corporate_events</Formula> as EARNINGS.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Quarter label</td>
                  <td className={TD}>
                    From the period end month: March → Q4, June → Q1, September → Q2, December → Q3;
                    the financial year is the calendar year + 1 when the month is ≥ 4 (e.g. period
                    ending 30 Sep 2026 → Q2 FY27). Other month ends keep the stored period end.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Derived result metrics</td>
                  <td className={TD}>
                    <Formula>OPM = op_profit_cr ÷ revenue_cr × 100</Formula>.{" "}
                    <Formula>sales_yoy = revenue_t / revenue_t−4 − 1</Formula> only when both revenues
                    are positive. <Formula>profit_yoy = net_profit_t / net_profit_t−4 − 1</Formula>{" "}
                    only when both profits are positive; otherwise a flag is stored:{" "}
                    <Formula>TURNAROUND</Formula> (loss → profit), <Formula>SWING_TO_LOSS</Formula>{" "}
                    (profit → loss), <Formula>LOSS_NARROWED</Formula>, <Formula>LOSS_WIDENED</Formula>.
                    The prior-year match is the same stock at period end − 1 year (nearest within ±10
                    days as a fallback, then the other basis), so only true like-for-like comparisons
                    are shown.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Post-result move</td>
                  <td className={TD}>
                    Calculated only when <Formula>filed_at</Formula> exists. If the filing timestamp
                    is at or before 15:30 IST on a trading day, that session is used; otherwise the
                    next trading session. Move = adjusted close of that session ÷ previous session&apos;s
                    adjusted close − 1. Yahoo rows have no timestamp, so their move stays “—”; rows
                    uploaded with a date only (no time) also stay “—”.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Earnings verdict tags</td>
                  <td className={TD}>
                    Rule-based, first match wins: <strong>Loss</strong> if net profit &lt; 0 ·{" "}
                    <strong>Turnaround</strong> if the profit flag is TURNAROUND · <strong>Strong</strong>{" "}
                    if profit YoY ≥ +20% · <strong>Steady</strong> if profit YoY is 0% to +20% ·{" "}
                    <strong>Weak</strong> if profit YoY &lt; 0%. No verdict is assigned when net profit
                    or the prior-year comparison is unavailable. These are deterministic labels on
                    reported numbers — <strong>not</strong> analyst beat/miss estimates, which need
                    consensus forecasts AlphaDesk does not have.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Sector revenue &amp; profit</td>
                  <td className={TD}>
                    For every active mapped mainboard sector and every quarter present in{" "}
                    <Formula>financial_results</Formula> a row is stored in{" "}
                    <Formula>sector_fundamentals_quarterly</Formula>, so “0 of N results in” is shown
                    honestly. <Formula>reported_count</Formula> = companies with a stored result that
                    quarter; <Formula>total_members</Formula> = active mapped mainboard members.
                    Totals are simple sums in ₹ crore; medians use only available values;{" "}
                    <Formula>profit_up_count</Formula> / <Formula>profit_down_count</Formula> count
                    companies by the sign of reported profit YoY. Ranks require{" "}
                    <Formula>reported_count ≥ 2</Formula>: each ranked sector receives a 1–99
                    percentile on median profit YoY (40%, clipped to ±200% before ranking), median
                    sales YoY (30%, clipped ±200%) and profit-up share (30%); missing components are
                    dropped and the weights renormalised. Rank 1 = strongest; separate profit-growth
                    and sales-growth ranks are also stored.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Freshness of fundamentals</td>
                  <td className={TD}>
                    <Formula>financial_results</Formula>, <Formula>corporate_events</Formula> and{" "}
                    <Formula>sector_fundamentals</Formula> are refreshed by every import and by{" "}
                    <Formula>alphadesk recompute-fundamentals</Formula>. Until a quarter covers the
                    universe they read Latest Available, with coverage counts (stocks covered, latest
                    quarter coverage %, awaiting sectors) stored in the freshness details.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </Panel>

        <Panel>
          <PanelHeader
            eyebrow="Freshness"
            title="Dataset freshness labels"
            subtitle="Every dataset has one status stored in dataset_freshness and shown as a badge across the app."
          />
          <div className="overflow-x-auto px-5 py-2">
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Label</th>
                  <th className={TH}>Meaning</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/70">
                {[
                  "current",
                  "latest available",
                  "delayed",
                  "historical",
                  "pending update",
                  "update failed",
                  "unavailable",
                ].map((key) => {
                  const meta = freshnessMeta(key);
                  return (
                    <tr key={key}>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <Badge tone={meta.tone} dot>
                          {meta.label}
                        </Badge>
                      </td>
                      <td className="px-3 py-2.5 text-[12px] leading-relaxed text-muted">{meta.hint}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>

        {/* Phase 4: flow_v1.0 */}
        <Panel>
          <PanelHeader
            eyebrow="flow_v1.0"
            title="Institutional flows: daily FII/DII cash & fortnightly NSDL FPI by sector"
            subtitle="Two separate datasets with different publishers, units of time and scope. They are stored in separate tables and never added together, so a daily cash figure can never be double-counted against a custodian-settled fortnight."
          />
          <div className="overflow-x-auto px-5 py-2">
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Metric</th>
                  <th className={TH}>Rule / source</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/70">
                <tr>
                  <td className={cnTd("font-medium")}>NSE FII/DII cash (Sourced)</td>
                  <td className={TD}>
                    <Formula>institutional_flows_daily</Formula> — one row per trade date, category
                    (FII / DII) and segment. <Formula>CASH_PROVISIONAL</Formula> is NSE&apos;s
                    combined NSE + BSE + MSEI provisional cash buy, sell and net (₹ crore), fetched
                    from <Formula>fiidiiTradeReact</Formula>. The free endpoint serves{" "}
                    <span className="font-medium text-ink">only the latest session</span>, so this
                    history builds up one session per sync. Optional Upstox data is stored under a
                    separate <Formula>NSE_CASH</Formula> segment (NSE cash only, latest ~30 trading
                    days per pull, from 1 Apr 2026) and never blended with the combined series.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>NSDL FPI by sector (Sourced)</td>
                  <td className={TD}>
                    <Formula>fpi_sector_flows</Formula> — one row per fortnight end, sector name and
                    row type (<Formula>SECTOR</Formula>, <Formula>OTHER</Formula>,{" "}
                    <Formula>TOTAL</Formula>), with net investment in equity, debt, hybrid and total
                    plus end-of-fortnight assets under custody in ₹ crore, as published in NSDL&apos;s
                    INR table. The period is driven by the header dates of the NSDL table (1st–15th
                    and 16th–end of month); <Formula>period_start</Formula> is the day after the
                    previous fortnight end. The 23-sector NSDL/BSE taxonomy starts with the
                    fortnight ended <span className="font-medium text-ink">30 Apr 2022</span>;
                    pre-2022 pages use legacy 31–34 / 42–49 sector taxonomies and are intentionally
                    rejected rather than mapped. Manual upload accepts tidy CSV / Excel or a saved
                    NSDL HTML page.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>FII + DII combined net (Calculated)</td>
                  <td className={TD}>
                    <Formula>combined_net = FII net + DII net</Formula> for the same trade date{" "}
                    <em>within the same segment</em>. It is an arithmetic sum of the two published
                    cash categories in that dataset only — never combined with NSDL FPI.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Cash streak (Calculated)</td>
                  <td className={TD}>
                    Walking back from the latest stored session: consecutive sessions with the same
                    sign of net cash (buy if &gt; 0, sell if &lt; 0); a zero breaks the run. Reports
                    length and the start date of the run. Needs at least one non-null session; with
                    a single stored session the streak is 1.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>FPI sector streak (Calculated)</td>
                  <td className={TD}>
                    Per sector, across stored fortnights in period-end order: consecutive fortnights
                    with the same sign of net equity flow (non-zero); a zero or sign change resets
                    the count to 1 in the new direction. Stored on each row as{" "}
                    <Formula>equity_streak_len</Formula> and <Formula>equity_streak_dir</Formula>{" "}
                    (+1 buy, −1 sell). Only <Formula>SECTOR</Formula> rows carry streaks.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Trailing 6-month cumulative (Calculated)</td>
                  <td className={TD}>
                    <Formula>cum_6m_net_equity_cr = Σ net equity over the trailing 12 stored fortnights</Formula>{" "}
                    ending at that period, computed <span className="font-medium text-ink">only when
                    a complete 12-fortnight window with non-null values exists</span>. Otherwise it
                    is NULL and the UI says how much history is needed — no partial sums are
                    shown as 6-month totals.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Turnaround / heatmap (Calculated)</td>
                  <td className={TD}>
                    A turnaround is a sector whose net equity flow changed sign (buy ↔ sell) versus
                    the immediately preceding stored fortnight. The heatmap shows the selected
                    fortnight and up to 11 before it (12 columns, 23 sectors); colour intensity is
                    scaled to the 95th percentile of |net equity flow| in that window, rose for net
                    selling and green for net buying. “Others” and “Grand Total” rows are excluded
                    from the heatmap and from streak / 6-month statistics.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Empirical backtest (Calculated)</td>
                  <td className={TD}>
                    <Formula>fpi_sector_backtest</Formula> — for every stored fortnight and mapped
                    sector, a <span className="font-medium text-ink">BUY</span> signal fires when net
                    equity flow ≥ +₹1,000 Cr and a <span className="font-medium text-ink">SELL</span>{" "}
                    when ≤ −₹1,000 Cr. The sector return is the price return of the mapped Nifty
                    sectoral index over the same NSDL fortnight window: close on or before{" "}
                    <Formula>period_end</Formula> ÷ close on or before{" "}
                    <Formula>period_start − 1 day</Formula> − 1. The benchmark for each fortnight is
                    the equal-weight average return of all mapped sector indices with a return in
                    that window (the same set for every sector, independent of flows).{" "}
                    <span className="font-medium text-ink">Same fortnight</span> is contemporaneous
                    and not tradeable because NSDL publishes after the fortnight closes;{" "}
                    <span className="font-medium text-ink">next fortnight</span> uses the following
                    stored fortnight. Excess = sector return − benchmark; a BUY hit is sector &gt;
                    benchmark, a SELL hit is sector &lt; benchmark. 12 of 23 sectors map to an
                    official Nifty sectoral index (Automobile &amp; Auto Components → NIFTY_AUTO,
                    Chemicals → NIFTY_CHEMICALS, Construction Materials → NIFTY_CEMENT, Consumer
                    Durables → NIFTY_CONSUMER_DURABLES, FMCG → NIFTY_FMCG, Financial Services →
                    NIFTY_FINANCIAL_SERVICES, Healthcare → NIFTY_HEALTHCARE_INDEX, IT → NIFTY_IT,
                    Media → NIFTY_MEDIA, Metals &amp; Mining → NIFTY_METAL, Oil Gas &amp; Consumable
                    Fuels → NIFTY_OIL_GAS, Realty → NIFTY_REALTY); the other 11 are excluded rather
                    than proxied. This is a historical correlation check on the data, not causation
                    or a strategy — flows are noisy, revised and published with a lag.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Freshness of flows</td>
                  <td className={TD}>
                    <Formula>institutional_flows</Formula> is Current when the latest stored session
                    matches the last completed session (20:00 IST cutoff on the stored market
                    calendar), Pending Update when it lags by ≤ 5 days, otherwise Delayed.{" "}
                    <Formula>fpi_sector_flows</Formula> is Latest Available once rows exist (the
                    data are inherently fortnightly and published with a lag), Update Failed if the
                    last sync failed, Unavailable if empty. Re-running{" "}
                    <Formula>alphadesk recompute-flows</Formula> recalculates all streaks, 12-fortnight
                    sums and the four backtest rows from stored data without touching the network.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </Panel>

        {/* Phase 5: report_v1.0 */}
        <Panel>
          <PanelHeader
            eyebrow="report_v1.0"
            title="Automated reports — deterministic editions & honesty rules"
            subtitle="Morning, preliminary and final editions are assembled by code from stored data. There is no language model in the loop, so the same stored inputs always produce the same edition."
          />
          <div className="overflow-x-auto px-5 py-2">
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Rule</th>
                  <th className={TH}>Definition</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/70">
                <tr>
                  <td className={cnTd("font-medium")}>Schedule &amp; holiday gate</td>
                  <td className={TD}>
                    All slot times are <Formula>Asia/Kolkata</Formula>. Morning is generated at{" "}
                    <Formula>08:30</Formula>, preliminary at <Formula>16:15</Formula> and final at{" "}
                    <Formula>20:00</Formula> IST on weekdays. Weekends and NSE holidays from{" "}
                    <Formula>market_calendar</Formula> are skipped cleanly — no empty issues are
                    stored. The morning edition&apos;s report date is the upcoming trading day and
                    its reference session is the prior completed session; post-market editions are
                    dated on the session they describe.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Morning pre-market (08:30)</td>
                  <td className={TD}>
                    Built only from stored data: prior-session index closes, breadth and regime,
                    sector metrics, FII/DII cash, the corporate calendar and the latest stored
                    Yahoo global snapshot, plus RSS headlines as link-outs. Stored gaps in the core
                    datasets (index EOD, breadth, cash flows, movers, sector metrics) are flagged{" "}
                    <Formula>required_for_final</Formula>. By-design unavailable items — GIFT Nifty,
                    intraday charts, deal values, dividend/buyback/IPO calendar details and
                    confirmed filings for the day — are listed as{" "}
                    <Badge tone="neutral">Unavailable</Badge> rather than estimated.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Preliminary (16:15)</td>
                  <td className={TD}>
                    If official NSE EOD for session T is already stored it is used directly.
                    Otherwise only the four headline indices (Nifty 50, Nifty Bank, India VIX,
                    Nifty 500) may be shown from Yahoo Finance preliminary quotes and are marked{" "}
                    <em>Yahoo prelim close</em>; breadth, sector metrics and flows stay{" "}
                    <Badge tone="warn">Pending Update</Badge>. The edition carries the{" "}
                    <Badge tone="info">Preliminary</Badge> status label.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Final (20:00)</td>
                  <td className={TD}>
                    Status is <Badge tone="pos">Final Verified</Badge> when every input marked{" "}
                    <Formula>required_for_final</Formula> is stored at generation time. If any is
                    missing the edition is still published as{" "}
                    <Badge tone="warn">Final Edition — Inputs Pending</Badge> with the missing
                    items listed inside, never silently patched.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Missing inputs</td>
                  <td className={TD}>
                    Every absent input is recorded with dataset, key, label, status (<Formula>Pending
                    Update</Formula> or <Formula>Unavailable</Formula>), a plain-English detail and
                    the sections it affects. Missing inputs are rendered in the relevant section
                    and summarised at the top of the reader.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Freshness of reports</td>
                  <td className={TD}>
                    The <Formula>reports</Formula> dataset is{" "}
                    <Badge tone="pos">Current</Badge> only when the latest edition has zero pending
                    inputs and zero required-for-final inputs missing; otherwise it is{" "}
                    <Badge tone="info">Latest Available</Badge>. Warnings count pending inputs plus
                    required missing inputs.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Immutable revisions</td>
                  <td className={TD}>
                    Each row is an immutable snapshot keyed uniquely by{" "}
                    <Formula>(report_type, report_date, revision)</Formula>. The content hash
                    ignores volatile <Formula>fetched_at</Formula> /{" "}
                    <Formula>generated_at</Formula> stamps: regenerating identical content is a
                    no-op; changed content inserts a new revision and marks older rows{" "}
                    <Formula>is_latest = false</Formula>. Old revisions stay readable.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>External inputs</td>
                  <td className={TD}>
                    Global indices, commodities and FX come from Yahoo Finance daily history. If a
                    fresh fetch fails, the latest stored ok snapshot within{" "}
                    <Formula>global_fallback_max_age_days = 4</Formula> is reused and clearly
                    flagged in the report. News headlines come from nine public RSS feeds as
                    external link-outs only (title, source, timestamp, URL); article text is never
                    reproduced.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Telegram delivery</td>
                  <td className={TD}>
                    Optional. A short edition summary is sent only when a new revision is actually
                    created and <Formula>TELEGRAM_BOT_TOKEN</Formula> and{" "}
                    <Formula>TELEGRAM_CHAT_ID</Formula> are configured. Regenerating identical
                    content sends nothing.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Scheduling infrastructure</td>
                  <td className={TD}>
                    GitHub Actions runs the three editions on UTC cron equivalents (03:00, 10:45
                    and 14:30 UTC) or on manual dispatch. NSE&apos;s edge blocks datacenter IPs, so
                    NSE EOD ingestion runs from a local connection; when a cloud-run edition finds
                    today&apos;s EOD absent it explicitly reports those inputs as Pending Update
                    instead of failing or inventing numbers.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </Panel>

        {/* Phase 6: study_v1.0 */}
        <Panel>
          <PanelHeader
            eyebrow="study_v1.0"
            title="Market Data — 20-year archive, Multibaggers, Comebacks, Data Points & Themes"
            subtitle="Every study is computed offline on the Mac by DuckDB over a local 20-year ZSTD Parquet archive and stored as compact snapshots in research_studies. The web app only reads snapshots. Every number on the Market Data pages is Calculated; prices originate from official Nifty Indices OHLC and Yahoo Finance daily closes."
          />
          <div className="overflow-x-auto px-5 py-2">
            <table className="w-full border-collapse">
              <thead>
                <tr className="border-b border-line">
                  <th className={TH}>Rule</th>
                  <th className={TH}>Definition</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/70">
                <tr>
                  <td className={cnTd("font-medium")}>Local archive</td>
                  <td className={TD}>
                    Equity frame: Yahoo Finance daily OHLC for the{" "}
                    <span className="font-medium text-ink">current active NSE mainboard list</span>{" "}
                    (~2,659 symbols, 20 years, ~6.95M rows; split/bonus-adjusted <Formula>Close</Formula>,
                    dividends excluded). Index frame: official Nifty Indices historical OHLC for 33
                    core indices (including <Formula>NIFTY_50</Formula>, <Formula>NIFTY_100</Formula>,{" "}
                    <Formula>NIFTY_500</Formula>, <Formula>NIFTY_SMALLCAP_250</Formula> and 15+ sectoral
                    indices; ~160k rows). Stored as ZSTD Parquet under{" "}
                    <Formula>data/parquet/</Formula> on the Mac and never uploaded to Postgres. A
                    manifest records the builds checksums, row counts, date range and DuckDB version.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Survivorship bias (unavoidable)</td>
                  <td className={TD}>
                    Delisted, merged and renamed companies are absent from the Yahoo archive.
                    Multibagger and Comeback counts are therefore{" "}
                    <span className="font-medium text-ink">upper-bound descriptions</span>, not
                    achievable returns. The bias is disclosed in every study summary, in the stored{" "}
                    <Formula>caveats_text</Formula>, on the Market Data page and in this document.
                    Freshness for <Formula>research_studies</Formula> always carries{" "}
                    <Formula>warning_count ≥ 1</Formula> for this reason.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Multibaggers</td>
                  <td className={TD}>
                    Base dates are the first trading day of each calendar month. A 5-year window
                    exits on the last close on/before the 5-year anniversary and qualifies at{" "}
                    <Formula>exit / base ≥ 5×</Formula> (10× tracked separately). Episodes are
                    non-overlapping per stock: after a qualifying window, base months up to and
                    including its exit date are skipped. <Formula>peak_multiple</Formula> is the
                    highest close inside the window ÷ base close; <Formula>years_to_5x</Formula> /{" "}
                    <Formula>years_to_10x</Formula> are measured from the base date. Baseline base
                    rate = qualifying windows ÷ all windows, with overlapping windows retained. Entry
                    traits (above 200-DMA, within 20% of 52-week high, positive prior 12-month return,
                    volume surge, 60-day volatility, prior drawdown) describe each episode&apos;s
                    starting point and are not causal signals. Benchmark: Nifty 500 over the same
                    window.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Comebacks</td>
                  <td className={TD}>
                    Per stock, walk the series with a running peak. A day is a deep-fall candidate
                    when <Formula>close ≤ peak × (1 − 90%)</Formula>. It qualifies when the future
                    high after that trough is at least <Formula>5×</Formula> the trough close{" "}
                    <em>and</em> a Stage 2 reclaim exists after the trough (defined in the stage
                    table above: close above a rising 50/200-DMA stack). Each stock contributes one
                    row — its highest rise multiple. <Formula>base_weeks</Formula> is trough to the
                    first Stage 2 reclaim; <Formula>old_peak_status</Formula> compares the recovery
                    high with the prior peak. Current Nifty 50/500 membership and current sector
                    labels are used for all history.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Data Points (DP-1 … DP-7)</td>
                  <td className={TD}>
                    Deterministic daily chart stories over the archive, each with a fixed rule and
                    an explicit availability gate:{" "}
                    <Formula>DP-1</Formula> Nifty 50 drawdown from running ATH (needs 60 sessions;
                    last ~750 sessions shown);{" "}
                    <Formula>DP-2</Formula> Nifty 50 YTD leaders/laggards across current members
                    with a print in the last 21 days (needs ≥10);{" "}
                    <Formula>DP-3</Formula> monthly seasonality of Nifty 50 since the archive start
                    (needs ≥5 years);{" "}
                    <Formula>DP-4</Formula> Nifty 500 vs 200-session SMA (needs ≥260 sessions);{" "}
                    <Formula>DP-5</Formula> Nifty Smallcap 250 / Nifty 100 ratio rebased to 100 over
                    ~5 years with percentile (needs ≥300 common sessions);{" "}
                    <Formula>DP-6</Formula> Nifty 50 calendar-year returns, current year flagged
                    partial (needs ≥5 years);{" "}
                    <Formula>DP-7</Formula> YTD price returns of official Nifty sectoral indices
                    (needs ≥8 indices). A card is omitted when its gate fails — never approximated.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Thematic baskets</td>
                  <td className={TD}>
                    Six editorial preset baskets (Defence &amp; Aerospace, Power &amp; Transmission,
                    IT &amp; Digital, EV &amp; Mobility, Pharma &amp; Healthcare, Consumer &amp;
                    Retail) plus custom baskets curated on the page. Constituents are equal-weighted
                    with no rebalancing; basket return for a period is the simple mean of available
                    constituents&apos; price returns, and <Formula>coverage</Formula> reports how many
                    contributed. Periods: YTD from 31 Dec of the prior year, then 1/3/5 years from
                    the nearest trading day on/before the same date. Missing symbols are shown as
                    unavailable, never filled. Custom baskets save immediately to{" "}
                    <Formula>theme_baskets</Formula> and show Pending Update until{" "}
                    <Formula>alphadesk run-studies</Formula> recomputes snapshots on the Mac.
                    Presets are editorial groupings, not NSE indices or recommendations.
                  </td>
                </tr>
                <tr>
                  <td className={cnTd("font-medium")}>Freshness &amp; public reporting</td>
                  <td className={TD}>
                    <Formula>research_studies</Formula> is seeded as a dataset whose status is{" "}
                    <span className="font-medium text-ink">Current</span> when the archive end is
                    within 10 days of the run, otherwise{" "}
                    <span className="font-medium text-ink">Historical</span>; a failed run sets{" "}
                    <span className="font-medium text-ink">Update Failed</span> without erasing the
                    last successful snapshots. Data Points are stored for the latest 10 sessions.
                    Nothing on Market Data is a forecast, a model output or a language-model
                    narration.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </Panel>

        {/* Warm-up & limitations */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <Panel className="p-5">
            <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle">
              Warm-up windows
            </div>
            <ul className="mt-3 space-y-2 text-[12px] leading-relaxed text-muted">
              <li>
                <span className="font-medium text-ink">10 sessions:</span> EMA-10, 10 DMA, 10-day
                return, 10D range and the volume ratio (vs prior 20-session average) become valid.
              </li>
              <li>
                <span className="font-medium text-ink">20 sessions:</span> 20 DMA participation,
                1-month new highs/lows, stock-sector 4-week returns, 20D range and the
                loaded-history high distance become valid.
              </li>
              <li>
                <span className="font-medium text-ink">Weekly bars:</span> 6-week range needs 6
                weeks, 10-week averages 10 weeks, the prior 12-week high 13 weeks, the weekly trend
                gate 30 weeks and the weekly loaded-history high 26 weeks. The current partial week
                is included.
              </li>
              <li>
                <span className="font-medium text-ink">50 sessions:</span> 50 DMA participation,
                breadth label and stock-sector % above 50 DMA become valid.
              </li>
              <li>
                <span className="font-medium text-ink">63 daily sessions / ~14 weeks:</span> RRG
                approximation points appear on the open 50+15 (daily) or 10+3 (weekly) windows; the
                15-session sector rank shift needs 15 prior daily sessions.
              </li>
              <li>
                <span className="font-medium text-ink">200 sessions:</span> 200 DMA participation and
                the 5-stage trend classification become valid.
              </li>
              <li>
                <span className="font-medium text-ink">252 sessions:</span> 52-week highs/lows,
                52-week high distance and the 12-month RS rank become fully valid; RS leader checks
                depend on them.
              </li>
              <li>
                <span className="font-medium text-ink">130 sessions:</span> the hot{" "}
                <Formula>stock_indicators_daily</Formula> table keeps only the trailing 130 sessions
                to fit the free 1 GB database. Breadth is still calculated and stored for every
                session of the backfill window.
              </li>
            </ul>
            <p className="mt-3 text-[11px] text-subtle">
              With the initial 18-month backfill every window is satisfied for recent sessions; the
              early months of the history are simply blank for the longer windows rather than being
              estimated.
            </p>
          </Panel>

          <Panel className="p-5">
            <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-subtle">
              Limitations &amp; what AlphaDesk is not
            </div>
            <ul className="mt-3 space-y-2 text-[12px] leading-relaxed text-muted">
              <li>
                <span className="font-medium text-ink">End-of-day core, scheduled intraday breadth.</span>{" "}
                Prices, indicators, EOD breadth, sectors, flows and reports are end-of-day: values
                update after the NSE Bhavcopy and index files are published (~18:30 IST) and the
                engine runs. The only intraday series is the broker-quote intraday breadth
                (<Formula>intraday_v1.0</Formula>) — 5-minute aggregate snapshots from 09:15 to 15:30
                IST, one row per slot, never per-stock ticks, streaming quotes or live price charts —
                and it exists only for slots where the scheduled job actually ran.
              </li>
              <li>
                <span className="font-medium text-ink">Sector price tabs are price-only;</span>{" "}
                the Revenue &amp; Profit tab reads stored quarterly results (fund_v1.0) and is
                partial because the Yahoo Finance fallback covers only part of the universe and often
                lacks revenue / operating profit for banks and NBFCs.
              </li>
              <li>
                <span className="font-medium text-ink">Flow history is asymmetric and honest about it.</span>{" "}
                The free NSE FII/DII cash endpoint serves only the latest session, so the combined
                provisional cash series starts on the first synced session (more history needs the
                optional Upstox token, stored separately, from 1 Apr 2026). NSDL FPI sector history
                is available from the 30 Apr 2022 fortnight under the 23-sector taxonomy; older
                legacy-taxonomy pages are excluded. Setup for the 12-fortnight trailing sum needs
                12 stored fortnights, and the backtest needs mapped Nifty sectoral index closes on
                or before the period boundaries — both are left blank until then rather than
                approximated from partial windows.
              </li>
              <li>
                <span className="font-medium text-ink">Fundamentals are partial &amp; Latest Available.</span>{" "}
                There is no free official bulk source for Indian quarterly results. Rows come from
                manual CSV / Excel uploads (any coverage, optional filing timestamps) or the Yahoo
                Finance fallback. Missing lines are shown as “—” and sector medians / ranks are
                computed only over companies that reported. Post-result moves exist only for rows
                with a filing timestamp. “Loaded-history high” means since June 2025 — not a lifetime
                all-time high.
              </li>
              <li>
                <span className="font-medium text-ink">Stock-sector coverage is partial.</span> Only
                active mainboard stocks carrying an NSE industry label enter the equal-weight
                sector composites; unmapped stocks are excluded and shown in the coverage note on
                the Sectors page. Sectors with fewer than 5 members are marked thin.
              </li>
              <li>
                <span className="font-medium text-ink">Index valuation history is weekly, not daily.</span>{" "}
                The free Nifty Indices historical API does not carry P/E, P/B or yield, so those
                ratios come from the latest NSE <Formula>ind_close_all</Formula> snapshot, while the
                7-year P/E band is built from once-weekly NSE archive files back to Jan 2020 (about
                365 samples per index). Bands need at least 104 weekly samples; indices with shorter
                archive coverage show “—”. P/B and dividend-yield history are not stored and no P/B
                band is shown.
              </li>
              <li>
                <span className="font-medium text-ink">RRG is an open approximation.</span> The
                Relative Rotation Graph on the Sectors page follows the published formulas above
                and is not the proprietary RRG® methodology.
              </li>
              <li>
                <span className="font-medium text-ink">Reports are EOD-only and non-AI.</span>{" "}
                Morning, preliminary and final editions are deterministic code output from stored
                tables plus a Yahoo global snapshot and RSS link-outs (the intraday breadth
                series is not an input). GIFT Nifty, intraday charts,
                deal values, detailed corporate calendars and confirmed same-day filings have no
                free stored source and are always shown as Unavailable. Preliminary index quotes
                from Yahoo Finance are not official NSE closes and are labelled as such.
              </li>
              <li>
                <span className="font-medium text-ink">Market Data studies are survivorship-biased history.</span>{" "}
                The 20-year Parquet archive contains only today&apos;s active NSE mainboard stocks
                (plus 33 official Nifty indices), so Multibaggers and Comebacks counts are
                illustrations of what survived, not an investable track record. Prices exclude
                dividends. Sector labels cover only index-mapped companies. Data Points follow
                fixed rules and drop a card when its inputs are missing. Custom thematic baskets
                remain Pending Update until the Mac study runner computes them.
              </li>
              <li>
                <span className="font-medium text-ink">Personal research only.</span> Data belongs
                to NSE / Nifty Indices / AMFI and is not redistributed. Nothing on this site is
                investment advice or a recommendation.
              </li>
              <li>
                <span className="font-medium text-ink">Upstox is optional</span> and requires the
                user&apos;s own <Formula>UPSTOX_ANALYTICS_TOKEN</Formula>; it is not configured by
                default and no paid feed is assumed. The NSE FII/DII cash figures are provisional
                and can be revised by the exchange; NSDL FPI data are published with a lag and can
                be restated.
              </li>
            </ul>
            <div className="mt-4 flex flex-wrap gap-3 border-t border-line pt-3 text-[12px]">
              <Link
                href="/data-sources"
                className="inline-flex items-center gap-1 font-medium text-brand hover:text-brand-strong"
              >
                Data Sources <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
              <Link
                href="/data-health"
                className="inline-flex items-center gap-1 font-medium text-brand hover:text-brand-strong"
              >
                Data Health <ArrowRight className="h-3.5 w-3.5" aria-hidden />
              </Link>
            </div>
          </Panel>
        </div>
      </div>
    </>
  );
}

function cnTd(extra: string) {
  return `whitespace-nowrap px-3 py-2.5 align-top text-[12px] leading-relaxed ${extra}`;
}
