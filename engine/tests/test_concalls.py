"""Wave B3 con-calls: NSE announcement parsing, merging, extractive summary, sync.

Fixtures are modelled on real NSE corporate-announcements rows observed
2026-12-29 (desc / attchmntText / voiceSummary / attchmntFile / sort_date).
"""

from __future__ import annotations

import json
from datetime import date, datetime, timezone

import pytest
from sqlalchemy import create_engine, select
from sqlalchemy.orm import Session

from alphadesk.collectors.nse_concalls import (
    classify_announcement,
    extractive_summary,
    merge_filings,
    parse_announcements,
    parse_call_date,
    parse_call_time,
    parse_quarter,
    summarize_existing_concalls,
    sync_concalls,
)
from alphadesk.db import init_schema
from alphadesk.models import Concall, Stock

DESC = "Analysts/Institutional Investor Meet/Con. Call Updates"

SCHEDULE = {
    "symbol": "UTI", "desc": DESC, "sort_date": "2026-12-29 15:59:24",
    "attchmntText": "UTI Asset Management Company Limited has informed the Exchange about Schedule of meet",
    "voiceSummary": "The earnings conference call for the quarter and nine months ended "
                    "31 December 2026 has been scheduled on Friday, the 22nd January, 2027 at 1600 hrs IST.",
    "attchmntFile": "https://nsearchives.nseindia.in/corporate/UTI_schedule.pdf",
}
TRANSCRIPT = {
    "symbol": "AJAXENGG", "desc": DESC, "sort_date": "2026-12-29 11:53:04",
    "attchmntText": "Ajax Engineering Limited has informed the Exchange about Transcript",
    "voiceSummary": "Transcript of the earnings call conducted on December 22, 2026, in relation to "
                    "the unaudited financial results for the quarter and half year ended September 30, 2026.",
    "attchmntFile": "https://nsearchives.nseindia.in/corporate/AJAX_transcript.pdf",
}
RECORDING = {
    "symbol": "AJAXENGG", "desc": DESC, "sort_date": "2026-12-24 10:00:00",
    "attchmntText": "Ajax Engineering Limited has informed the Exchange about the Link of Recording.",
    "voiceSummary": "Audio recording of the earnings conference call held on 22 December 2026.",
    "attchmntFile": "https://nsearchives.nseindia.in/corporate/AJAX_recording.pdf",
}
PRESENTATION = {
    "symbol": "AJAXENGG", "desc": "Investor Presentation", "sort_date": "2026-12-22 09:00:00",
    "attchmntText": "Ajax Engineering Limited has informed the Exchange about Investor Presentation "
                    "on Q2 FY27 results for the quarter ended 30 September 2026",
    "voiceSummary": "Investor presentation for Q2 and H1FY27.",
    "attchmntFile": "https://nsearchives.nseindia.in/corporate/AJAX_presentation.pdf",
}
OUTCOME = {
    "symbol": "SKYWAYS", "desc": DESC, "sort_date": "2026-12-28 18:14:26",
    "attchmntText": "Skyways Air Services Limited has informed the Exchange about Outcome of "
                    "Group Meeting with Research Analysts / Institutional Investors",
    "voiceSummary": "No unpublished price sensitive information was shared.",
    "attchmntFile": "https://nsearchives.nseindia.in/corporate/SKYWAYS_outcome.pdf",
}
UNRELATED = {
    "symbol": "AZAD", "desc": "Trading Window", "sort_date": "2026-12-29 23:11:42",
    "attchmntText": "Azad Engineering Limited has informed the Exchange regarding Trading Window closure",
    "voiceSummary": "Trading window closed from January 1, 2027.",
    "attchmntFile": "https://nsearchives.nseindia.in/corporate/AZAD_tw.pdf",
}


def test_classify():
    assert classify_announcement(SCHEDULE) == "schedule"
    assert classify_announcement(TRANSCRIPT) == "transcript"
    assert classify_announcement(RECORDING) == "recording"
    assert classify_announcement(PRESENTATION) == "presentation"
    assert classify_announcement(OUTCOME) is None
    assert classify_announcement(UNRELATED) is None


def test_parse_dates_times_quarters():
    assert parse_call_date(SCHEDULE["voiceSummary"], date(2026, 12, 29), "schedule") == date(2027, 1, 22)
    assert parse_call_date(TRANSCRIPT["voiceSummary"], date(2026, 12, 29), "transcript") == date(2026, 12, 22)
    assert parse_call_date("no dates here", date(2026, 12, 29), "schedule") == date(2026, 12, 29)
    assert parse_call_time("scheduled at 4:00 p.m. IST") == "16:00 IST"
    assert parse_call_time("at 1600 hrs IST") is None  # no colon form not guessed
    assert parse_quarter("Q2 FY27 results") == "Q2 FY27"
    assert parse_quarter("quarter and half year ended September 30, 2026") == "Q2 FY27"
    assert parse_quarter("nine months ended 31 December 2026") == "Q3 FY27"
    assert parse_quarter("nothing") is None


def test_merge_filings_one_row_per_call():
    filings = parse_announcements([SCHEDULE, TRANSCRIPT, RECORDING, PRESENTATION, OUTCOME, UNRELATED])
    merged = merge_filings(filings)
    assert ("UTI", date(2027, 1, 22)) in merged
    ajax = merged[("AJAXENGG", date(2026, 12, 22))]
    assert ajax["transcript_url"].endswith("AJAX_transcript.pdf")
    assert ajax["recording_url"].endswith("AJAX_recording.pdf")
    # Presentation filed 22 Dec with no explicit call date lands on its own
    # filing-date row; the sync merge keeps it separate rather than guessing.
    pres = merged[("AJAXENGG", date(2026, 12, 22))]
    assert pres["quarter"] == "Q2 FY27"


TRANSCRIPT_TEXT = """
Good morning ladies and gentlemen and welcome to the earnings call. Thank you for joining us today.
We expect revenue growth of 18 to 20 percent for the full year FY27, ahead of our earlier guidance.
Our EBITDA margin expanded to 21.4 percent in the quarter, driven by operating leverage and pricing actions.
We have guided for capex of Rs 450 crore this year towards the new plant and capacity expansion in Gujarat.
The order book stands at Rs 6,200 crore with order inflow of Rs 1,900 crore in the quarter, giving strong visibility.
Raw material pressure remains a key risk and headwind for margins in the second half, though we expect it to ease.
Demand from infrastructure customers stayed strong, and we target double-digit volume growth next year as well.
""" * 3


def test_extractive_summary_sections_and_label():
    s = extractive_summary(TRANSCRIPT_TEXT)
    assert s is not None
    assert s["method"] == "extractive"
    assert "not AI-generated" in s["note"]
    for section in ("guidance", "capex", "margins", "order_book", "risks"):
        assert s["sections"].get(section), section
    assert 1 <= len(s["key_quotes"]) <= 5
    assert extractive_summary("too short") is None


class FakeClient:
    """PoliteHttpClient stand-in: announcements JSON + transcript PDF bytes."""

    def __init__(self, rows, pdf_bytes=b"not-a-pdf"):
        self.rows = rows
        self.pdf_bytes = pdf_bytes
        self.fetched = []

    def prime_session(self, url):
        pass

    def fetch_cached(self, url, cache_rel_path, **kw):
        self.fetched.append(url)
        if "corporate-announcements" in url:
            return json.dumps(self.rows).encode(), False
        return self.pdf_bytes, False


@pytest.fixture()
def engine(tmp_path):
    eng = create_engine(f"sqlite:///{tmp_path}/t.db")
    init_schema(eng, force=True)
    with Session(eng) as s:
        s.add_all([
            Stock(symbol="AJAXENGG", company_name="Ajax Engineering Limited",
                  updated_at=datetime.now(timezone.utc)),
            Stock(symbol="UTI", company_name="UTI Asset Management",
                  updated_at=datetime.now(timezone.utc)),
        ])
        s.commit()
    return eng


def test_sync_concalls_upserts_and_is_idempotent(engine):
    client = FakeClient([SCHEDULE, TRANSCRIPT, RECORDING, PRESENTATION, OUTCOME, UNRELATED])
    with engine.begin() as conn:
        res = sync_concalls(conn, client, date(2026, 11, 15), date(2026, 12, 29))
    assert res["filings_matched"] == 4
    assert res["calls_upserted"] == 2  # UTI upcoming + AJAXENGG held
    with Session(engine) as s:
        rows = s.execute(select(Concall).order_by(Concall.call_date)).scalars().all()
        assert [r.call_date for r in rows] == [date(2026, 12, 22), date(2027, 1, 22)]
        ajax = rows[0]
        assert ajax.transcript_url and ajax.recording_url and ajax.presentation_url
        assert ajax.quarter == "Q2 FY27"
        assert ajax.summary_json is None  # unparseable PDF -> links only, no crash
    # Second run: same window, no duplicates.
    with engine.begin() as conn:
        sync_concalls(conn, client, date(2026, 11, 15), date(2026, 12, 29))
    with Session(engine) as s:
        assert len(s.execute(select(Concall)).scalars().all()) == 2


def test_sync_unknown_symbol_skipped(engine):
    row = dict(TRANSCRIPT, symbol="NOTLISTED")
    with engine.begin() as conn:
        res = sync_concalls(conn, FakeClient([row]), date(2026, 12, 1), date(2026, 12, 29))
    assert res["skipped_unknown_symbol"] == 1
    assert res["calls_upserted"] == 0


def test_sync_concalls_uses_injected_summariser(engine):
    client = FakeClient([TRANSCRIPT])

    def fake_summariser(text, ctx):
        assert ctx["symbol"] == "AJAXENGG"
        assert ctx["quarter"] == "Q2 FY27"
        return {
            "method": "llm",
            "version": "llm_v1",
            "sections": {"guidance": ["AI guidance point"]},
            "key_quotes": ["AI key point"],
            "note": "AI-generated summary",
        }

    with engine.begin() as conn:
        res = sync_concalls(
            conn, client, date(2026, 12, 1), date(2026, 12, 29),
            summariser=fake_summariser,
        )
    assert res["summaries_created"] == 1
    assert res["summaries_upgraded"] == 0
    with Session(engine) as s:
        row = s.execute(
            select(Concall).where(Concall.call_date == date(2026, 12, 22))
        ).scalar_one()
        assert row.summary_json["method"] == "llm"
        assert row.summary_json["sections"]["guidance"] == ["AI guidance point"]


def test_sync_concalls_upgrades_extractive_only_with_llm(engine):
    client = FakeClient([TRANSCRIPT])

    def extractive(text, ctx):
        return {
            "method": "extractive", "version": "extractive_v1",
            "sections": {"guidance": ["old quote"]}, "key_quotes": [],
        }

    with engine.begin() as conn:
        sync_concalls(conn, client, date(2026, 12, 1), date(2026, 12, 29),
                      summariser=extractive)
    calls = []

    def llm(text, ctx):
        calls.append(1)
        return {
            "method": "llm", "version": "llm_v1",
            "sections": {"guidance": ["new AI point"]}, "key_quotes": ["point"],
        }

    # Without upgrade_extractive an existing summary is left alone.
    with engine.begin() as conn:
        res = sync_concalls(conn, client, date(2026, 12, 1), date(2026, 12, 29),
                            summariser=llm)
    assert res["summaries_created"] == 0 and res["summaries_upgraded"] == 0
    assert not calls

    # A failed LLM (fallback returns extractive) never overwrites the existing summary.
    with engine.begin() as conn:
        res = sync_concalls(conn, client, date(2026, 12, 1), date(2026, 12, 29),
                            summariser=extractive, upgrade_extractive=True)
    assert res["summaries_created"] == 0 and res["summaries_upgraded"] == 0

    # A successful LLM summary upgrades it.
    with engine.begin() as conn:
        res = sync_concalls(conn, client, date(2026, 12, 1), date(2026, 12, 29),
                            summariser=llm, upgrade_extractive=True)
    assert res["summaries_created"] == 0 and res["summaries_upgraded"] == 1
    with Session(engine) as s:
        row = s.execute(
            select(Concall).where(Concall.call_date == date(2026, 12, 22))
        ).scalar_one()
        assert row.summary_json["method"] == "llm"
        assert row.summary_json["sections"]["guidance"] == ["new AI point"]


def test_sync_concalls_max_summaries_cap(engine):
    # Two transcript-bearing calls in the window, cap = 1 -> only one summarised.
    other = dict(TRANSCRIPT, symbol="UTI", attchmntText="UTI transcript",
                 voiceSummary="Transcript of the earnings call conducted on December 22, 2026.",
                 attchmntFile="https://nsearchives.nseindia.in/corporate/UTI_transcript.pdf")
    client = FakeClient([TRANSCRIPT, other])

    def fake_summariser(text, ctx):
        return {"method": "llm", "version": "llm_v1",
                "sections": {"guidance": ["point"]}, "key_quotes": []}

    with engine.begin() as conn:
        res = sync_concalls(conn, client, date(2026, 12, 1), date(2026, 12, 29),
                            summariser=fake_summariser, max_summaries=1)
    assert res["summaries_created"] == 1


def test_summarize_existing_concalls_backfills_and_upgrades(engine):
    client = FakeClient([TRANSCRIPT])
    with engine.begin() as conn:
        sync_concalls(conn, client, date(2026, 12, 1), date(2026, 12, 29),
                      summarise=False)

    def extractive(text, ctx):
        return {"method": "extractive", "version": "extractive_v1",
                "sections": {"guidance": ["old quote"]}, "key_quotes": []}

    def llm(text, ctx):
        return {"method": "llm", "version": "llm_v1",
                "sections": {"guidance": ["new AI point"]}, "key_quotes": []}

    with engine.begin() as conn:
        res = summarize_existing_concalls(
            conn, client, summariser=extractive, limit=40)
    assert res["transcripts_with_url"] == 1
    assert res["summaries_created"] == 1 and res["summaries_upgraded"] == 0

    with engine.begin() as conn:
        res = summarize_existing_concalls(
            conn, client, summariser=llm, limit=40, upgrade_extractive=True)
    assert res["summaries_created"] == 0 and res["summaries_upgraded"] == 1

    with Session(engine) as s:
        row = s.execute(
            select(Concall).where(Concall.call_date == date(2026, 12, 22))
        ).scalar_one()
        assert row.summary_json["method"] == "llm"
        assert row.summary_json["sections"]["guidance"] == ["new AI point"]


def test_summarize_existing_concalls_skips_key_points_only_summary(engine):
    client = FakeClient([TRANSCRIPT])
    with engine.begin() as conn:
        sync_concalls(conn, client, date(2026, 12, 1), date(2026, 12, 29),
                      summarise=False)
    with Session(engine) as s:
        row = s.execute(
            select(Concall).where(Concall.call_date == date(2026, 12, 22))
        ).scalar_one()
        row.summary_json = {
            "method": "llm", "version": "llm_v1",
            "sections": {}, "key_quotes": ["point"],
        }
        s.commit()
    calls = []
    with engine.begin() as conn:
        res = summarize_existing_concalls(
            conn, client, summariser=lambda t, c: calls.append(1),
            limit=40, upgrade_extractive=True,
        )
    assert res["attempted"] == 0 and not calls


def test_summarize_existing_concalls_none_result_not_stored(engine):
    client = FakeClient([TRANSCRIPT])
    with engine.begin() as conn:
        sync_concalls(conn, client, date(2026, 12, 1), date(2026, 12, 29),
                      summarise=False)
    with engine.begin() as conn:
        res = summarize_existing_concalls(
            conn, client, summariser=lambda text, ctx: None, limit=40)
    assert res["attempted"] == 1
    assert res["summaries_created"] == 0 and res["summaries_upgraded"] == 0
    assert res["failed"] == 0
    with Session(engine) as s:
        row = s.execute(
            select(Concall).where(Concall.call_date == date(2026, 12, 22))
        ).scalar_one()
        assert not isinstance(row.summary_json, dict)
