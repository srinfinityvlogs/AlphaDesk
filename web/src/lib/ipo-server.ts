import { cachedRead } from "@/lib/cache";

/**
 * IPO tracker data from InvestorGain's public JSON reports
 * (331 = GMP list, 333 = subscription). Undocumented endpoint — fetched
 * server-side, cached 600s, never cache-busted per request. GMP is
 * unofficial/indicative only (SEBI bars brokers from reporting it).
 */

export interface IpoRow {
  id: number;
  name: string;
  category: string | null;
  status: "live" | "upcoming" | "closed" | "listed";
  price: number | null;
  lot: number | null;
  size: string | null;
  gmpRs: number | null;
  gmpPct: number | null;
  estListing: number | null;
  open: string | null;
  close: string | null;
  listing: string | null;
  biddingDay: number | null;
  totalDays: number | null;
  subTotal: number | null;
  subQib: number | null;
  subNii: number | null;
  subRetail: number | null;
  subAsOf: string | null;
  listingPrice: number | null;
  listingGainPct: number | null;
  sourceUpdated: string | null;
}

export interface IpoPayload {
  fetchedAt: string;
  error: string | null;
  ipos: IpoRow[];
}

const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
  Origin: "https://www.investorgain.com",
  Referer: "https://www.investorgain.com/report/live-ipo-gmp/331/all/",
  Accept: "application/json",
};

type Raw = Record<string, unknown>;

function stripTags(s: unknown): string {
  return String(s ?? "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#8377;/g, "₹")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

function num(s: unknown): number | null {
  const m = stripTags(s).replace(/,/g, "").match(/-?[\d.]*\d/);
  return m ? Number(m[0]) : null;
}

function isoDate(s: unknown): string | null {
  const v = String(s ?? "").slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null;
}

function istToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

function weekdayCount(from: string, to: string): number {
  let n = 0;
  const d = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (d <= end) {
    const day = d.getUTCDay();
    if (day >= 1 && day <= 5) n += 1;
    d.setUTCDate(d.getUTCDate() + 1);
  }
  return n;
}

async function fetchReport(reportId: number): Promise<Raw[]> {
  const now = new Date();
  const ist = new Date(now.toLocaleString("en-US", { timeZone: "Asia/Kolkata" }));
  const month = ist.getMonth() + 1;
  const year = ist.getFullYear();
  const fyStart = month >= 4 ? year : year - 1;
  const fy = `${fyStart}-${String(fyStart + 1).slice(2)}`;
  const url = `https://webnodejs.investorgain.com/cloud/v2/report/data-read/${reportId}/1/${month}/${year}/${fy}/0/all`;
  const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`InvestorGain report ${reportId}: HTTP ${res.status}`);
  const json = (await res.json()) as { reportTableData?: Raw[] };
  return json.reportTableData ?? [];
}

async function fetchIposImpl(): Promise<IpoPayload> {
  const fetchedAt = new Date().toISOString();
  try {
    const [gmpRows, subRows] = await Promise.all([fetchReport(331), fetchReport(333)]);
    const subs = new Map(subRows.map((r) => [String(r["~id"]), r]));
    const today = istToday();
    const ipos: IpoRow[] = gmpRows.map((r) => {
      const code = String(r["~ipo_status1"] ?? "");
      const open = isoDate(r["~Srt_Open"]);
      const close = isoDate(r["~Srt_Close"]);
      const status: IpoRow["status"] =
        code === "O" || (open && close && open <= today && today <= close)
          ? "live"
          : code === "U" || (open && open > today)
            ? "upcoming"
            : code === "LP" || code === "LN"
              ? "listed"
              : "closed";
      const price = num(r["Price (₹)"]);
      const gmpPct = num(r["~gmp_percent_calc"]);
      const gmpRs =
        price !== null && gmpPct !== null ? Math.round(price * gmpPct) / 100 : null;
      const sub = subs.get(String(r["~id"]));
      const nameCell = stripTags(r["Name"]);
      const listingMatch = nameCell.match(/L@([\d,.]+)\s*\((-?[\d.]+)%\)/);
      return {
        id: Number(r["~id"] ?? 0),
        name: String(r["~ipo_name"] ?? nameCell),
        category: r["~IPO_Category"] ? String(r["~IPO_Category"]) : null,
        status,
        price,
        lot: num(r["Lot"]),
        size: stripTags(r["IPO Size"]) || null,
        gmpRs,
        gmpPct,
        estListing: price !== null && gmpRs !== null ? Math.round((price + gmpRs) * 100) / 100 : null,
        open,
        close,
        listing: isoDate(r["~Str_Listing"]),
        biddingDay:
          status === "live" && open
            ? weekdayCount(open, close && close < today ? close : today)
            : null,
        totalDays: open && close ? weekdayCount(open, close) : null,
        subTotal: sub ? num(sub["Total"]) : num(r["Sub"]),
        subQib: sub ? num(sub["QIB"]) : null,
        subNii: sub ? num(sub["NII"]) : null,
        subRetail: sub ? num(sub["RII"]) : null,
        subAsOf: sub ? stripTags(sub["Total"]).split(" ").slice(1).join(" ") || null : null,
        listingPrice: listingMatch ? Number(listingMatch[1].replace(/,/g, "")) : null,
        listingGainPct: listingMatch ? Number(listingMatch[2]) : null,
        sourceUpdated: stripTags(r["Updated-On"]) || null,
      };
    });
    const rank = { live: 0, upcoming: 1, closed: 2, listed: 3 } as const;
    ipos.sort(
      (a, b) =>
        rank[a.status] - rank[b.status] ||
        (a.close ?? "9999").localeCompare(b.close ?? "9999") ||
        (b.gmpPct ?? 0) - (a.gmpPct ?? 0),
    );
    return { fetchedAt, error: null, ipos };
  } catch (err) {
    return {
      fetchedAt,
      error: err instanceof Error ? err.message : "IPO source unavailable",
      ipos: [],
    };
  }
}

/** 600s cache: at most one upstream fetch per 10 minutes, shared by all viewers. */
export const getIpos = cachedRead("ipos", 600, fetchIposImpl);
