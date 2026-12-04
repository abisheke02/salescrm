# Moving from the Flask CRM (the Flask Pipeline Manager) to this CRM

Status: the data copy is built and has been dry-run against a copy of the dev database
(21 opportunities and 61 orders, all valid once the owners exist). It has **not** been
run against the live database, and nothing here switches the live system over.

## What is copied, and what is not

| Copied | Not copied |
|---|---|
| Opportunities (Pipeline), Active rows | Custom fields and their values |
| Orders, Active rows | Comments, documents, saved views |
| Owners, by name | The old audit log |
| The old id, kept as "Legacy ID" | Dashboard widgets, branding, calculated fields |

Anything not copied stays available in the Flask app, which keeps running.

## Steps

1. **Create the users first.** In the new CRM, Settings, Users: one account per owner
   name in the Flask data (the export script prints the list). A name must match the
   user's name or email exactly (not case-sensitive). Two users with the same name are
   refused; use the email in the file instead.
2. **Take a copy of the live `flask.db`** while the app is idle. Never point the script at
   the live file.
3. **Export:** `python tools/flask_export.py --db flask-copy.db --out export`. The database
   is opened read-only. This writes `export/opportunities.csv` and `export/orders.csv`.
4. **Import each file** on its list page (Opportunities, Orders) with the Import button.
   Map the columns (the headings already match), look at the review step, fix anything
   marked as an error, then import. The review step saves nothing.
5. **Check the counts** against the Flask app: rows per stage, total pipeline value, total
   order value. They should match to the rupee.
6. **Run both side by side** for about two weeks, entering new work in one place only.
7. **Switch** the team over, and keep the Flask app read-only for 30 days.

## Re-running

The old id is stored as Legacy ID, and a row whose Legacy ID already exists is skipped as
a duplicate. You can re-export and re-import later to pick up new rows without creating
copies. It does not update rows that already exist.

## Known differences

- Flask picklists are editable from a screen; here the option lists live in
  `backend/src/config/entities/*.yaml`. A value in Flask that is not in the list
  is flagged on import. Add it to the file or fix it in the CSV.
- Stages are the same eight, with "Verbal Commit / Awaiting PO" stored as `verbal_commit`.
- A Flask "user" maps to the new "agent" role and sees only their own opportunities.
  Reporting lines (`reports_to`) are not carried over.
- Flask's weighted value (value times probability) is not calculated here yet.
