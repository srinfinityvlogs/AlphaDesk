export interface ConcallSummary {
  method: "extractive" | "llm" | string;
  version?: string;
  sections?: Record<string, string[]>;
  key_quotes?: string[];
  note?: string;
  generated_at?: string;
}

export interface ConcallRow {
  symbol: string;
  company_name: string;
  sector_name: string | null;
  call_date: string;
  call_time: string | null;
  quarter: string | null;
  title: string | null;
  transcript_url: string | null;
  presentation_url: string | null;
  recording_url: string | null;
  has_summary: boolean;
  /** "llm" for AI-generated summaries, "extractive" for keyword quotes, null if none. */
  summary_method: string | null;
}

export interface ConcallsPayload {
  tableReady: boolean;
  upcoming: ConcallRow[];
  past: ConcallRow[];
  /** Calls that have a summary (AI or extractive), regardless of how old (latest 300). */
  withSummary: ConcallRow[];
  computedAt: string;
}

export interface ConcallDetail extends ConcallRow {
  summary: ConcallSummary | null;
  results: Array<{
    period_end: string;
    fy_label: string;
    revenue_cr: number | null;
    net_profit_cr: number | null;
    opm_pct: number | null;
    eps: number | null;
    sales_yoy_pct: number | null;
    profit_yoy_pct: number | null;
  }>;
  otherCalls: ConcallRow[];
}

export const SECTION_LABELS: Record<string, string> = {
  guidance: "Guidance & outlook",
  capex: "Capex & expansion",
  margins: "Margins & pricing",
  order_book: "Order book & demand",
  risks: "Risks & headwinds",
};
