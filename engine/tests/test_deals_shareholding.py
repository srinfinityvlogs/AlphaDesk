"""Wave B: NSE bulk/block deals + Screener shareholding parsers and syncs.

Fixtures mirror the real payload shapes verified live on 2026-12-30:
historical deals CSV (quoted fields, padded headers, Indian grouping),
latest-day archive CSV (plain, NO RECORDS), Screener quarterly-shp table.
"""

from __future__ import annotations

from datetime import date, datetime, timezone

import pytest
from sqlalchemy import select

from alphadesk import pipeline
from alphadesk.collectors.nse_deals import DealParseError, parse_deals_csv
from alphadesk.collectors.screener_shareholding import (
    ShareholdingParseError,
    parse_shareholding_html,
)
from alphadesk.config import Settings
from alphadesk.db import build_engine, init_schema
from alphadesk.models import BulkBlockDeal, DatasetFreshness, ShareholdingQuarterly, Stock

HISTORICAL_CSV = (
    b'\xef\xbb\xbf"Date ","Symbol ","Security Name ","Client Name ","Buy / Sell ",'
    b'"Quantity Traded ","Trade Price / Wght. Avg. Price ","Remarks "\n'
    b'"22-DEC-2026","AARNAV","Aarnav Fashions Limited","ADITYA BALAR","SELL","2,23,430","37.50","-"\n'
    b'"29-DEC-2026","BAJAJHCARE","Bajaj Healthcare Limited","PLUTUS WEALTH MANAGEMENT LLP",'
    b'"BUY","2,03,072","535.27","-"\n'
)

ARCHIVE_CSV = (
    b"Date,Symbol,Security Name,Client Name,Buy/Sell,Quantity Traded,"
    b"Trade Price / Wght. Avg. Price,Remarks\n"
    b"29-DEC-2026,ACETEC,Acetech E-Commerce Ltd,ARIHANT CAPITAL MARKETS LIMITED,BUY,2400,82.55,-\n"
)

NO_RECORDS_CSV = (
    b"Date,Symbol,Security Name,Client Name,Buy/Sell,Quantity Traded,"
    b"Trade Price / Wght. Avg. Price\nNO RECORDS,,,,,,\n"
)

SCREENER_HTML = """
<section id="shareholding"><h2>Shareholding Pattern</h2>
<div id="quarterly-shp" class="tab-content">
<table class="data-table">
<thead><tr><th></th><th>Jun 2026</th><th>Sep 2026</th></tr></thead>
<tbody>
<tr><td class="text"><button>Promoters&nbsp;<span class="plus">+</span></button></td>
<td>50.48%</td><td>50.44%</td></tr>
<tr><td class="text">FIIs&nbsp;+</td><td>17.19%</td><td>16.67%</td></tr>
<tr><td class="text">DIIs&nbsp;+</td><td>21.10%</td><td>21.62%</td></tr>
<tr><td class="text">Government&nbsp;+</td><td>0.17%</td><td>0.17%</td></tr>
<tr><td class="text">Public&nbsp;+</td><td>11.06%</td><td>11.10%</td></tr>
</tbody></table></div>
<div id="yearly-shp"><table><tr><th></th><th>Mar 2026</th></tr>
<tr><td>Promoters</td><td>50.00%</td></tr></table></div>
</section>
"""


def test_parse_historical_deals_csv():
    rows = parse_deals_csv(HISTORICAL_CSV, "BULK")
    assert len(rows) == 2
    assert rows[0]["trade_date"] == date(2026, 12, 22)
    assert rows[0]["quantity"] == 223430
    assert rows[0]["side"] == "SELL"
    assert rows[0]["value_cr"] == pytest.approx(223430 * 37.5 / 1e7, abs=1e-4)
    assert rows[0]["pct_equity"] is None
    assert rows[1]["symbol"] == "BAJAJHCARE"


def test_parse_archive_and_no_records():
    rows = parse_deals_csv(ARCHIVE_CSV, "BLOCK")
    assert len(rows) == 1 and rows[0]["deal_type"] == "BLOCK"
    assert parse_deals_csv(NO_RECORDS_CSV, "BLOCK") == []
    with pytest.raises(DealParseError):
        parse_deals_csv(b"<html>blocked</html>", "BULK")


def test_parse_shareholding_html():
    rows = parse_shareholding_html(SCREENER_HTML)
    assert [r["period_end"] for r in rows] == [date(2026, 6, 30), date(2026, 9, 30)]
    latest = rows[-1]
    assert latest["promoter_pct"] == 50.44
    assert latest["fii_pct"] == 16.67
    assert latest["dii_pct"] == 21.62
    assert latest["mf_pct"] is None and latest["pledge_pct"] is None
    with pytest.raises(ShareholdingParseError):
        parse_shareholding_html("<html>no table</html>")


@pytest.fixture()
def engine(tmp_path):
    eng = build_engine(f"sqlite:///{tmp_path}/test.db")
    init_schema(eng, force=True)
    with eng.begin() as conn:
        pipeline.seed_reference_tables(conn)
        conn.execute(
            Stock.__table__.insert(),
            [
                {"symbol": "BAJAJHCARE", "company_name": "Bajaj Healthcare", "series": "EQ",
                 "is_active": True, "is_etf_or_reit": False,
                 "updated_at": datetime.now(timezone.utc)},
                {"symbol": "RELIANCE", "company_name": "Reliance Industries", "series": "EQ",
                 "is_active": True, "is_etf_or_reit": False,
                 "updated_at": datetime.now(timezone.utc)},
            ],
        )
    return eng


def test_run_sync_deals_upserts_and_freshness(engine, monkeypatch):
    def fake_range(client, cfg, deal_type, start, end, refresh=False):
        return parse_deals_csv(HISTORICAL_CSV, deal_type) if deal_type == "BULK" else []

    monkeypatch.setattr(pipeline, "fetch_deals_range", fake_range)
    settings = Settings(database_url="sqlite://")
    res = pipeline.run_sync_deals(engine, settings, days=7, run_date=date(2026, 12, 30))
    assert res["rows_in"] == 2 and res["bulk"] == 2 and res["error"] is None
    assert res["unmatched_symbols"] == 1  # AARNAV not in master, kept with raw symbol
    with engine.connect() as conn:
        rows = conn.execute(select(BulkBlockDeal)).all()
        assert len(rows) == 2
        assert {r.symbol for r in rows} == {"AARNAV", "BAJAJHCARE"}
        fresh = conn.execute(
            select(DatasetFreshness).where(DatasetFreshness.dataset_key == "bulk_block_deals")
        ).one()
        assert fresh.status == "Latest Available"
        assert fresh.latest_data_date == date(2026, 12, 29)
    # Idempotent re-run: same prints upsert, no duplicates.
    pipeline.run_sync_deals(engine, settings, days=7, run_date=date(2026, 12, 30))
    with engine.connect() as conn:
        assert len(conn.execute(select(BulkBlockDeal)).all()) == 2


def test_run_sync_deals_archive_fallback(engine, monkeypatch):
    def boom(client, cfg, deal_type, start, end, refresh=False):
        raise RuntimeError("HTTP 403 blocked")

    def fake_archive(client, cfg, deal_type, on_date, refresh=False):
        return parse_deals_csv(ARCHIVE_CSV, deal_type) if deal_type == "BULK" else []

    monkeypatch.setattr(pipeline, "fetch_deals_range", boom)
    monkeypatch.setattr(pipeline, "fetch_latest_deals_archive", fake_archive)
    res = pipeline.run_sync_deals(engine, Settings(database_url="sqlite://"),
                                  days=7, run_date=date(2026, 12, 30))
    assert res["used_archive_fallback"] is True
    assert res["rows_in"] == 1 and res["error"] is None


def test_run_sync_shareholding_resumable(engine, monkeypatch):
    calls: list[str] = []

    def fake_fetch(client, cfg, symbol, on_date, refresh=False):
        calls.append(symbol)
        return parse_shareholding_html(SCREENER_HTML)

    monkeypatch.setattr(pipeline, "fetch_shareholding", fake_fetch)
    settings = Settings(database_url="sqlite://")
    res = pipeline.run_sync_shareholding(
        engine, settings, symbols=["RELIANCE"], pause_s=0, run_date=date(2026, 12, 30)
    )
    assert res["fetched"] == 1 and res["rows_upserted"] == 2
    with engine.connect() as conn:
        rows = conn.execute(select(ShareholdingQuarterly)).all()
        assert len(rows) == 2
        fresh = conn.execute(
            select(DatasetFreshness).where(DatasetFreshness.dataset_key == "shareholding")
        ).one()
        assert fresh.latest_data_date == date(2026, 9, 30)
    # Latest completed quarter at 2026-12-30 is Sep 2026: re-run skips.
    res2 = pipeline.run_sync_shareholding(
        engine, settings, symbols=["RELIANCE"], pause_s=0, run_date=date(2026, 12, 30)
    )
    assert res2["skipped_current"] == 1 and res2["fetched"] == 0
    assert calls == ["RELIANCE"]
    # Force refetches.
    res3 = pipeline.run_sync_shareholding(
        engine, settings, symbols=["RELIANCE", "NOPE"], pause_s=0, force=True,
        run_date=date(2026, 12, 30),
    )
    assert res3["fetched"] == 1 and res3["unknown_symbols"] == ["NOPE"]


def test_latest_completed_quarter_end():
    f = pipeline._latest_completed_quarter_end
    assert f(date(2026, 12, 30)) == date(2026, 9, 30)
    assert f(date(2026, 12, 31)) == date(2026, 12, 31)
    assert f(date(2027, 1, 15)) == date(2026, 12, 31)
    assert f(date(2027, 4, 1)) == date(2027, 3, 31)
