"""Official AMFI half-yearly market capitalization Excel/CSV importer."""

from __future__ import annotations

from datetime import date
from pathlib import Path

import pandas as pd
from sqlalchemy import select
from sqlalchemy.engine import Connection

from alphadesk.models import Stock

CATEGORY_NORMALIZATION = {
    "large cap": "Large",
    "large": "Large",
    "mid cap": "Mid",
    "mid": "Mid",
    "small cap": "Small",
    "small": "Small",
}


def import_amfi_file(conn: Connection, file_path: Path, as_of: date) -> dict[str, int]:
    """Import AMFI categorization Excel (.xlsx) or CSV matching primarily by ISIN."""
    if file_path.suffix.lower() in (".xlsx", ".xls"):
        df = pd.read_excel(file_path, header=None)
        # Locate header row containing 'ISIN'
        header_idx = None
        for idx, row in df.iterrows():
            joined = " ".join(str(x).upper() for x in row.values if pd.notna(x))
            if "ISIN" in joined and ("CATEGOR" in joined or "CAP" in joined):
                header_idx = idx
                break
        if header_idx is None:
            raise ValueError("Could not detect header row containing 'ISIN' and 'Category' in AMFI file")
        df.columns = [str(c).strip() for c in df.iloc[header_idx]]
        df = df.iloc[header_idx + 1 :].reset_index(drop=True)
    else:
        df = pd.read_csv(file_path)
        df.columns = [str(c).strip() for c in df.columns]

    isin_col = next((c for c in df.columns if "ISIN" in c.upper()), None)
    cat_col = next((c for c in df.columns if "CATEGOR" in c.upper() or "CAP" in c.upper() and "SEBI" in c.upper()), None)
    if cat_col is None:
        cat_col = next((c for c in df.columns if "CLASS" in c.upper() or "LARGE" in c.upper() or "CAP" in c.upper()), None)
    if not isin_col or not cat_col:
        raise ValueError(f"AMFI columns not found. Detected columns: {list(df.columns)}")

    isin_to_id = {
        r.isin: r.stock_id
        for r in conn.execute(select(Stock.stock_id, Stock.isin).where(Stock.isin.is_not(None))).all()
    }

    matched = 0
    rows_in = 0
    for _, row in df.iterrows():
        isin = str(row[isin_col]).strip() if pd.notna(row[isin_col]) else ""
        raw_cat = str(row[cat_col]).strip().lower() if pd.notna(row[cat_col]) else ""
        if not isin or not raw_cat:
            continue
        rows_in += 1
        cat = CATEGORY_NORMALIZATION.get(raw_cat)
        if not cat:
            for key, val in CATEGORY_NORMALIZATION.items():
                if key in raw_cat:
                    cat = val
                    break
        sid = isin_to_id.get(isin)
        if sid is None or cat is None:
            continue
        conn.execute(
            Stock.__table__.update()
            .where(Stock.stock_id == sid)
            .values(amfi_category=cat, cap_source="AMFI", amfi_as_of=as_of)
        )
        matched += 1

    return {"rows_in": rows_in, "rows_matched": matched}
