#!/usr/bin/env python3
"""
flask_export.py - Turn the live Flask Pipeline Manager (Flask, SQLite) data into CSV
files the new CRM can import.

    python tools/flask_export.py --db path/to/flask.db --out ./export

It writes two files:
    opportunities.csv   from the `pipelines` table
    orders.csv          from the `order_details` table

then you import each one on its list page (Opportunities, Orders) with the Import
button. The first column of each file, `legacy_id`, is the old record's id: importing
the same file twice will not create duplicates.

SAFE BY DESIGN
  - The database is opened READ-ONLY. This script cannot change the live data.
  - Work on a COPY of flask.db anyway, taken while the app is idle.
  - Only rows with record_status = 'Active' are exported.

NOT COPIED (do these by hand or ask for them to be built)
  - Custom fields and their values, comments, documents, saved views, audit log.
  - Owners are written as names. Create a user with the same name (or use their
    email in the file) in the new CRM first, or the import marks those rows as errors.
"""

import argparse
import csv
import sqlite3
import sys
from pathlib import Path

STAGES = {
    "Enquiry": "enquiry",
    "Qualified": "qualified",
    "Proposal Submitted": "proposal_submitted",
    "Negotiation": "negotiation",
    "Verbal Commit / Awaiting PO": "verbal_commit",
    "Closed Won": "closed_won",
    "Closed Lost": "closed_lost",
    "On Hold": "on_hold",
}

# new field name -> old column
#
# account_manager, next_action_owner and relationship_by are not carried over:
# they were free-text names in Flask and are user links here. Set them in the
# CRM after import (owner_id is already matched to a user by the importer).
OPPORTUNITY = [
    ("legacy_id", "opportunity_id"),
    ("full_name", "opportunity_name"),
    ("account_name", "account_name"),
    ("status", "sales_stage"),
    ("value", "value"),
    ("probability", "stage_probability"),
    ("industry_vertical", "industry_vertical"),
    ("service_line", "service_line"),
    ("sub_service", "sub_service"),
    ("revenue_type", "revenue_type"),
    ("mrr", "mrr"),
    ("margin", "margin"),
    ("source", "source_channel"),
    ("partner_name", "partner_name"),
    ("owner_id", "owner"),
    ("priority", "priority"),
    ("enquiry_date", "enquiry_date"),
    ("proposal_date", "proposal_date"),
    ("expected_closure_date", "expected_closure_date"),
    ("actual_close_date", "actual_close_date"),
    ("next_follow_up", "next_followup_date"),
    ("next_action", "next_action"),
    ("notes", "notes"),
]

ORDER = [
    ("legacy_id", "id"),
    ("full_name", "client"),
    ("order_date", "order_date"),
    ("value", "value"),
    ("margin", "margin"),
    ("owner_id", "sales_by"),
    ("service", "service"),
    ("sub_service", "sub_service"),
    ("revenue_type", "revenue_type"),
    ("source", "source_of_lead"),
    ("remarks", "remarks"),
]


def cell(value):
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value).strip()


def export(conn, table, mapping, path):
    cols = ", ".join(old for _, old in mapping)
    rows = conn.execute(
        f"SELECT {cols} FROM {table} WHERE COALESCE(record_status, 'Active') = 'Active' ORDER BY id"
    ).fetchall()

    unknown_stages = set()
    with open(path, "w", newline="", encoding="utf-8-sig") as handle:
        writer = csv.writer(handle)
        writer.writerow([new for new, _ in mapping])
        for row in rows:
            out = []
            for (new, old), value in zip(mapping, row):
                text = cell(value)
                if new == "status":
                    slug = STAGES.get(text)
                    if slug is None:
                        unknown_stages.add(text)
                    text = slug or text
                out.append(text)
            writer.writerow(out)
    return len(rows), unknown_stages


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--db", required=True, help="path to the Flask app's SQLite file (flask.db)")
    parser.add_argument("--out", default="export", help="folder to write the CSV files into")
    args = parser.parse_args()

    db = Path(args.db)
    if not db.is_file():
        sys.exit(f"No such file: {db}")
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    # mode=ro: this script can never write to the source database.
    conn = sqlite3.connect(f"file:{db.as_posix()}?mode=ro", uri=True)
    try:
        n_opp, bad_stages = export(conn, "pipelines", OPPORTUNITY, out / "opportunities.csv")
        n_ord, _ = export(conn, "order_details", ORDER, out / "orders.csv")
        owners = sorted(
            {
                r[0]
                for sql in (
                    "SELECT owner FROM pipelines",
                    "SELECT sales_by FROM order_details",
                )
                for r in conn.execute(sql)
                if r[0]
            }
        )
    finally:
        conn.close()

    print(f"opportunities.csv: {n_opp} rows")
    print(f"orders.csv:        {n_ord} rows")
    print(f"written to {out.resolve()}")
    print(f"\nOwners to create as users in the new CRM first ({len(owners)}): {', '.join(owners)}")
    if bad_stages:
        print(f"\nWARNING: unknown stages (rows will be flagged on import): {sorted(bad_stages)}")


if __name__ == "__main__":
    main()
