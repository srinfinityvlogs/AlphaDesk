export interface NavItem {
  label: string;
  href: string;
  active: boolean;
  phase?: string;
}

export const NAV_ITEMS: NavItem[] = [
  { label: "Dashboard", href: "/", active: true },
  { label: "Market Breadth", href: "/breadth", active: true },
  { label: "Sectors", href: "/sectors", active: true },
  { label: "Stocks", href: "/stocks", active: true },
  { label: "Live Map", href: "/live-map", active: true },
  { label: "Chart Portal", href: "/portal", active: true },
  { label: "Watchlist", href: "/watchlist", active: true },
  { label: "Journal", href: "/journal", active: true },
  { label: "Alerts", href: "/alerts", active: true },
  { label: "Screeners", href: "/screeners", active: true },
  { label: "Earnings", href: "/earnings", active: true },
  { label: "IPOs", href: "/ipos", active: true },
  { label: "News", href: "/news", active: true },
  { label: "Flows", href: "/flows", active: true },
  { label: "Reports", href: "/reports", active: true },
  { label: "Market Data", href: "/market-data", active: true },
  { label: "Studies", href: "/studies", active: true },
  { label: "Data Sources", href: "/data-sources", active: true },
  { label: "Data Health", href: "/data-health", active: true },
];
