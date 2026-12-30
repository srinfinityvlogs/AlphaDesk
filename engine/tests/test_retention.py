from datetime import date, datetime, timedelta, timezone

from sqlalchemy import create_engine, text
from sqlalchemy.orm import Session

from alphadesk.models import Base, BulkBlockDeal, IngestionRun, Stock, StockIndicatorDaily
from alphadesk.ops.retention import prune_database, vacuum_tables


def _seed(engine):
    Base.metadata.create_all(engine)
    base = date(2026, 12, 30)
    now = datetime(2026, 12, 30, tzinfo=timezone.utc)
    with Session(engine) as s:
        s.add(Stock(stock_id=1, symbol="TEST", company_name="Test Ltd", updated_at=now))
        for i in range(300):  # 300 sessions of indicators
            s.add(StockIndicatorDaily(stock_id=1, trade_date=base - timedelta(days=i),
                                      adj_close=100.0, formula_version="v1"))
        for i in range(10):  # deals spread over ~2 years
            s.add(BulkBlockDeal(trade_date=base - timedelta(days=i * 80), deal_type="BULK",
                                symbol="TEST", client_name="X", side="BUY", quantity=1,
                                price=1.0, value_cr=0.0, updated_at=now))
        s.add(IngestionRun(job_name="daily",
                           started_at=datetime(2025, 1, 1, tzinfo=timezone.utc),
                           status="SUCCESS"))
        s.commit()


def test_prune_dry_run_and_real():
    engine = create_engine("sqlite://")
    _seed(engine)
    dry = prune_database(engine, today=date(2026, 12, 30), dry_run=True)
    assert dry["deleted"]["stock_indicators_daily"] == 50  # keep 250 sessions
    assert dry["deleted"]["bulk_block_deals"] == 5        # keep 365 days
    assert dry["deleted"]["ingestion_runs"] == 1
    with engine.connect() as conn:
        assert conn.execute(text("SELECT COUNT(*) FROM stock_indicators_daily")).scalar_one() == 300

    real = prune_database(engine, today=date(2026, 12, 30))
    assert real["total_deleted"] == dry["total_deleted"]
    with engine.connect() as conn:
        assert conn.execute(text("SELECT COUNT(*) FROM stock_indicators_daily")).scalar_one() == 250
        assert conn.execute(text("SELECT COUNT(*) FROM bulk_block_deals")).scalar_one() == 5


def test_vacuum_noop_on_sqlite():
    assert vacuum_tables(create_engine("sqlite://")) == []
