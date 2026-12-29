/**
 * NSE F&O (futures & options) stock symbols — static snapshot.
 *
 * There is no F&O flag in the AlphaDesk database yet, so the Live Map
 * intersects this list with the active `stocks` table; symbols that no
 * longer exist (renamed/delisted) simply drop out, and newly added F&O
 * names only appear after this list is refreshed.
 *
 * REFRESH: NSE revises the F&O list periodically (additions/exclusions
 * with a few weeks' notice). Compare against the current NSE
 * "List of securities available for trading in equity derivatives"
 * (nseindia.com → Products → Equity Derivatives) roughly once a quarter
 * and update FNO_LIST_AS_OF. Snapshot compiled 2026-12-30 from the
 * prevailing NSE F&O universe (~210 names).
 */
export const FNO_LIST_AS_OF = "2026-12-30";

export const FNO_SYMBOLS: string[] = [
  "ABB", "ABCAPITAL", "ABFRL", "ACC", "ADANIENSOL", "ADANIENT", "ADANIGREEN",
  "ADANIPORTS", "ADANIPOWER", "ALKEM", "AMBER", "AMBUJACEM", "ANGELONE",
  "APLAPOLLO", "APOLLOHOSP", "APOLLOTYRE", "ASHOKLEY", "ASIANPAINT", "ASTRAL",
  "ATGL", "AUBANK", "AUROPHARMA", "AXISBANK", "BAJAJ-AUTO", "BAJAJFINSV",
  "BAJAJHLDNG", "BAJFINANCE", "BALKRISHNA", "BANDHANBNK", "BANKBARODA",
  "BANKINDIA", "BDL", "BEL", "BERGEPAINT", "BHARATFORG", "BHARTIARTL",
  "BHEL", "BIOCON", "BOSCHLTD", "BPCL", "BRITANNIA", "BSE", "CAMS",
  "CANBK", "CDSL", "CGPOWER", "CHOLAFIN", "CIPLA", "COALINDIA", "COFORGE",
  "COLPAL", "CONCOR", "CROMPTON", "CUMMINSIND", "CYIENT", "DABUR",
  "DALBHARAT", "DEEPAKNTR", "DELHIVERY", "DIVISLAB", "DIXON", "DLF",
  "DMART", "DRREDDY", "EICHERMOT", "ESCORTS", "EXIDEIND", "FEDERALBNK",
  "GAIL", "GLENMARK", "GMRAIRPORT", "GNFC", "GODREJCP", "GODREJPROP",
  "GRANULES", "GRASIM", "HAL", "HAVELLS", "HCLTECH", "HDFCAMC", "HDFCBANK",
  "HDFCLIFE", "HEROMOTOCO", "HFCL", "HINDALCO", "HINDCOPPER", "HINDPETRO",
  "HINDUNILVR", "HINDZINC", "HUDCO", "ICICIBANK", "ICICIGI", "ICICIPRULI",
  "IDEA", "IDFCFIRSTB", "IEX", "IGL", "INDHOTEL", "INDIANB", "INDIGO",
  "INDUSINDBK", "INDUSTOWER", "INFY", "IOC", "IPCALAB", "IRCTC", "IRFC",
  "ITC", "JINDALSTEL", "JIOFIN", "JSWENERGY", "JSWSTEEL", "JUBLFOOD",
  "KALYANKJIL", "KEI", "KOTAKBANK", "KPITTECH", "LAURUSLABS", "LICHSGFIN",
  "LICI", "LODHA", "LT", "LTF", "LTIM", "LUPIN", "M&M", "M&MFIN",
  "MANAPPURAM", "MANKIND", "MARICO", "MARUTI", "MAXHEALTH", "MAZDOCK",
  "MCX", "MFSL", "MGL", "MOTHERSON", "MPHASIS", "MRF", "MUTHOOTFIN",
  "NATIONALUM", "NAUKRI", "NAVINFLUOR", "NBCC", "NCC", "NESTLEIND",
  "NHPC", "NMDC", "NTPC", "NYKAA", "OBEROIRLTY", "OFSS", "OIL", "ONGC",
  "PAGEIND", "PAYTM", "PEL", "PERSISTENT", "PETRONET", "PFC", "PHOENIXLTD",
  "PIDILITIND", "PIIND", "PNB", "PNBHOUSING", "POLICYBZR", "POLYCAB",
  "POWERGRID", "POWERINDIA", "PREMIERENE", "PRESTIGE", "RBLBANK", "RECLTD",
  "RELIANCE", "RVNL", "SAIL", "SBICARD", "SBILIFE", "SBIN", "SHREECEM",
  "SHRIRAMFIN", "SIEMENS", "SJVN", "SOLARINDS", "SONACOMS", "SRF",
  "SUNPHARMA", "SUPREMEIND", "SUZLON", "SYNGENE", "TATACHEM", "TATACOMM",
  "TATACONSUM", "TATAELXSI", "TATAPOWER", "TATASTEEL", "TATATECH", "TCS",
  "TECHM", "TIINDIA", "TITAN", "TORNTPHARM", "TORNTPOWER", "TRENT",
  "TVSMOTOR", "ULTRACEMCO", "UNIONBANK", "UNITDSPR", "UPL", "VBL", "VEDL",
  "VOLTAS", "WIPRO", "YESBANK", "ZENTEC", "ETERNAL", "TMPV", "ZYDUSLIFE",
];

export const FNO_SYMBOL_SET = new Set(FNO_SYMBOLS);
