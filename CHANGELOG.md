# CHANGELOG

Dated log of what shipped. Newest first.

Format: `## YYYY-MM-DD` → **Added** / **Changed** / **Fixed** / **Security**.

---

## 2026-12-04 (Installable app - PWA)

### Added
- The CRM installs as an app: `public/manifest.webmanifest` (name, colours,
  opens full-screen at /dashboard), icons in `public/icons/` (192, 512,
  maskable 512, Apple 180), home-screen tags in `index.html`.
- `public/sw.js`: keeps the app's own files for a fast start on a poor
  signal. Never stores `/api/` responses - customer data stays on the server.
  Registered in the built app only.
- "Install app" button in the top bar when the browser offers to install.
- `npm run preview -- --host` serves the built app on the local network, with
  the same /api proxy, for trying it on a phone.
- Checked in Chrome: manifest loads with no errors, service worker active,
  no installability errors.

## 2026-12-04 (Phones, top bar title, compact follow-ups)

### Changed
- **Phones (under 760px):** the sidebar is a slide-out menu behind a ☰ button
  (closes on navigation or a tap outside); two stat cards across; charts fit
  the screen (12-month charts show every other label); list toolbars wrap;
  filters show Search plus a "Filters (n)" button; follow-ups show one card
  per lead with a tap-to-call phone. Checked at 390px wide: no sideways scroll
  on the dashboard, follow-ups, reports and every list.
- Top bar: the raw path is gone; the dashboard puts its title and greeting
  there (components/TopbarTitle).
- Dashboard cards: icon beside the label, the amount on its own line at full
  card width, so amounts are never cut off.
- Follow-ups: reschedule controls on one line; rows no longer wrap.

## 2026-12-04 (Website, ads and HQ connected)

### Added
- **Website leads queue** (`/website-leads`, Website menu): new enquiries from
  the website, ads and ad lead forms, oldest first; set the owner, mark
  Contacted with the next follow-up, or Lost with a reason. Careers applications
  have their own section (admins and managers).
- **Job Application** entity, API-only (`publicForm.hosted: false`): the
  website's copy of each careers application.
- `publicForm.apiFields` (fields accepted only through a website API key, never
  on the hosted form) and `onSubmit.paidSource` (an ad click or paid
  `utm_medium` gives the lead the **Ads** channel). Enquiry gained
  `website_form`, `interest`, `budget`, `utm_*`, `ad_click`, `landing_page`.
- **Google Ads lead forms**: `POST /api/capture/v1/google-leads` (the key goes
  in the body, a secret key with signing off). Deduped on Google's lead id.
- **Meta Instant Forms**: `GET/POST /api/capture/v1/meta`; signature checked
  over the raw body, the lead fetched from the Graph API, deduped on the
  leadgen id. Needs `META_APP_SECRET`, `META_VERIFY_TOKEN`, `META_PAGE_TOKEN`,
  `META_CAPTURE_KEY`.
- **Deals to HQ** (`HQ_DEALS_URL`, `HQ_API_KEY`): every create, edit and delete
  of an opportunity, and edits of its account or contact, go through the
  `hq_outbox` table (migration 005). Sent at once, retried 1 min to 12 h; a
  refusal stops with HQ's reason.
- `POST /api/capture/v1/ping`: checks a key, its origin and signature and names
  its target form; stores and logs nothing. Used by the website's API & Keys test.
- **Connections** page (Settings, admins): what arrived from the website,
  Google and Meta in 30 days, the HQ outbox, Retry now, Send all deals again.

### Fixed
- Website API page listed the API-only fields as "not accepted".

## 2026-12-04 (Invoices charts)

### Added
- List chart kind **`compare`**: two money fields side by side per month of a
  date (`field`, `compareField`, `dateField`, `months`), two hues with a legend
  and the second as a % of the first. Colours checked for colour-blind
  separation in light and dark.
- Any series chart but stageValue takes **`status`**: count records in those
  stages instead of the open ones.
- Invoices: **Billed vs collected** (last 6 months; sent, part paid and paid;
  incl. GST) and **Who owes us most** (balance due on sent and part-paid
  invoices, top 10 accounts, click to open). There is no payment date yet, so
  "collected" is counted in the month the invoice was raised.

## 2026-12-04 (Dashboard on one screen, cards open their records)

### Changed
- Dashboard: one **compact row per entity** - name and "Open →" on the left,
  cards in a fixed six-column grid (icon beside label and number, hint in the
  tooltip) - so every row fits on one screen at 100% zoom. The charts follow.
- Stat cards are clickable. On the dashboard a card opens its list with
  `?kpi=<index>`; on a list page it filters the list in place (click again, or
  "✕ Clear" on the "Showing:" chip, to go back). Rate cards open the won records.

### Added
- List / export take **`?kpi=<index>`**: the server applies that card's own
  rules (stage, status, period, follow-up due, overdue), so the list total is
  the card's number. Card rules now live in one place (`kpiScope`, `kpiWindow`).

## 2026-12-04 (Orders charts)

### Added
- Two more list chart kinds: **`monthly`** (a money field per month of a date,
  the last `months` months, open/active records only) and **`valueBy`** (a money
  field summed per `groupBy` - a filterable dropdown or a lookup - largest first,
  top `limit`). Lookup names follow the user's read access.
- Orders: **Order value by month** (last 12 months), **Order value by product /
  service** (click to filter the list) and **Top 10 accounts** (click to open the
  account). Cancelled orders are left out of all three.

## 2026-12-04 (Opportunities charts)

### Added
- List `charts` take a **`kind`**: `share` (default, as before), `stageValue` (a
  money field summed per open stage, pipeline order) and `upcoming` (a money field
  on open records per month of a date, this month plus `months - 1`, and a
  "Date passed" column for open ones whose date is already behind). A `share`
  chart with `stage: lost` counts lost records only. All checked at startup.
- GET `/:entity/reports/chart/:index` returns a stageValue / upcoming chart's
  numbers, in the caller's row scope.
- Opportunities: **Pipeline value by stage** (click a stage to filter the list),
  **Expected closures** (next 6 months), **Why deals are lost** (click a reason:
  the Lost tab filtered to it). Reason lost is now a filterable dropdown.

## 2026-12-03 (Enquiries charts)

### Added
- **`spark: true`** on a `kpis` card adds six weekly mini columns (oldest left,
  this week solid) under the number. Enquiries' "New this month" uses it.
- **Entity `charts`** config: `[{ field, title }]`, filterable dropdowns only
  (checked at startup). Draws ranked bars under the stat cards - count, share and
  converted % per option, hover for open / won / lost, click a bar to filter the
  list, "Show as table" for exact figures, "Hide charts" remembered per browser.
  Enquiries gets **Enquiries by channel**.

## 2026-12-03 (Intake rules - INTAKE_PLAN.md phase A)

### Added
- **`requiredWhen`** field option: required only while another field holds one of
  the listed values. Enforced by the server validator, checked by the config
  loader (unknown trigger field or value fails at startup), mirrored in the form.
- Enquiries: **follow-up date required** on open stages (contacted, qualified,
  proposal), **Lost reason** required on Lost, **Referred by** required when the
  channel is Referral. The gym, restaurant and real-estate types point the same
  rules at their own stages.
- Channel list gains Field visit, Exhibition and Campaign; the field is labelled
  **Channel** and is filterable.
- Pipeline board: dropping a card on a stage that needs a date or reason opens a
  small form for just those fields instead of failing.

### Changed
- The record form checks only the fields an edit changes, like the server, so an
  old record missing a newer required field can still be saved (UX review item 9).
- Demo seed gives contacted leads a follow-up date and referrals a referrer.

## 2026-12-03 (One intake form, product/service filters and charts)

### Changed
- **One Enquiries list** replaces the separate gym, restaurant and real-estate
  lead lists. `_metadata.yaml` `hiddenEntities` keeps those configs loaded (old
  records stay intact) but out of the menu, dashboard, follow-ups and Reports.
- The enquiry form asks **Enquiry for** (Product / Service), then **Which product /
  service** - a linked dropdown that only offers the chosen type's options.
  Products: Billing CRM, Sales CRM, Finance Management Software, Gym CRM (FitNex),
  Real Estate CRM (PlotNex). Services: Website Development, Digital Marketing,
  Meta & Google Ads, AI Development. The same pair is on opportunities and orders,
  and convert / Closed Won carry it forward.
- **Scheduling hidden** (appointments, staff, departments): not used for
  Visionnex's sales; data kept, one line in `hiddenEntities` to bring it back.
- **Forms, Broadcasts and Integrations removed from the menu** until they have a
  backend: their screens run on in-browser sample data, so nothing built or sent
  there is saved. The working Website API keys page now has its own Settings link.

### Security
- A hidden entity's public form is closed (404). The gym, restaurant and
  real-estate forms no longer accept submissions into lists nobody sees.

### Added
- **Dashboard charts** from `config/dashboard.yaml` (`GET /dashboard/charts`):
  sales funnel (each step a stat-card count, as a share of enquiries), order
  value by month for 12 months (financial-year start marked), and payments due by
  age (not yet due, 1-30, 31-60, 61-90, 90+ days) as a segmented bar on a
  validated one-hue ramp. Each has hover detail and a table view; charts over a
  list the viewer cannot open are left out.
- **Stat cards** on every list and the dashboard: icon, label, number, hint and a
  coloured edge, set per entity in YAML (`kpis`: count / sum / rate, by stage,
  status, period this month or financial year, follow-up due, overdue by a date
  field) and worked out by `GET /:entity/reports/kpis` in the user's row scope.
- **Tabs** above each list with closed stages: Open / Converted (won) / Lost / All
  (`?stage_group=`). Lists open on Open.
- **Labelled filter panel** with Clear filters, and a **Next step** banner on
  Enquiries: how many are still New, and the oldest one to call first.
- **Dashboard** rebuilt as one section of stat cards per list, in sidebar order.
- Enquiry stage "Won" is now labelled **Converted** (value unchanged).
- **Automatic invoices.** A new order (including one a deal creates on Closed
  Won) raises one draft invoice: same account, amount = order value, 18% GST,
  due in 15 days. It shows under the order and the account as well as Invoices.
- **Invoice numbers** fill themselves when left empty: INV-2026-0001, ... per
  year (`autoNumber`); deleted numbers are never reused.
- **18% GST checkbox** beside the GST amount (`besideField`). GST, total incl.
  GST and balance due are calculated fields, worked out by the server and shown
  live in the form.
- Calculated fields (`formula`) are now actually computed on every create and
  update (they were parsed but never run, so lead score was always empty).
  Formulas are checked at boot. The form uses a copy of the formula engine
  (`frontend/src/shared/formulaEngine.ts`); a test fails if the copies differ.
- FieldMap `@today+N` (e.g. a due date 15 days on).
- **Columns** button on every list: a checklist of all fields; the ticked ones
  become the table's columns on Save. Kept per user and per list in the browser;
  "Default" returns to the config's `showInList` set. The name column always shows.
- `optionsBy` on a select field: a linked dropdown, checked on the server ("X does
  not belong to Y"), re-checked when only the parent changes.
- `filterable` on a select field: a dropdown in the list filters (`?f.<field>=`,
  also honoured by CSV export) and a breakdown in Reports.
- `GET /api/:entity/reports/breakdown?field=&from=&to=&f.*=`: total, open, won and
  lost per option, in the user's row scope.
- Reports: "by product / service" (or industry, label, priority) as ranked bars
  with count and share %, a Product vs Service split bar, period and type filters,
  hover detail, a table view, and a click-through to the filtered list.

## 2026-12-03 (Accounts, contacts, convert, notes, auto-orders)

Closes the biggest gaps found in a review of another CRM: the
B2B sales flow lead → account + contact + deal → order. Every piece is an
engine feature switched on by config, so any client bundle can use it.

### Added
- **Account**, **Contact** and **Invoice** entities. Accounts have a
  group parent, GSTIN, address and an Indian state list; invoices track amount,
  GST, paid so far and due date.
- **Linked records.** Lookup fields now work end to end: the server checks a link
  points at a live record of the right type that the user may see, list and
  detail responses carry each link's name (`links`), and a list can be filtered
  by link (`?link.account=<id>`). Names of records outside the user's scope are
  never sent.
- **Related lists** `GET /api/:entity/:id/related`: every record of any type that
  links here (an account's contacts, deals, orders, invoices), with a pre-linked
  "+ Add" on the record page.
- **Calls, meetings, emails and notes** `GET|POST /api/:entity/:id/notes`, on any
  entity with `notes.enabled`. Append-only. A note's next follow-up is copied to
  the record, and `notes.autoStatus` moves a New lead to Contacted when a call,
  meeting or email is logged. New `notes` table (migration 004).
- **Convert** `POST /api/:entity/:id/convert`, from the entity's `convert` config:
  a lead becomes an account (if it has a company), a contact and an opportunity,
  linked together. All or nothing: a failure removes what was made. Refused twice.
- **Stage hooks** (`onStage`): an opportunity reaching Closed Won creates its order
  once, even for an agent who cannot create orders by hand. If the order cannot be
  made the deal is still saved and the reason is in its history.
- Field maps for convert and hooks: field names, `=literal`, `@self`, `@alias`,
  `@today` and `a|b` fallbacks, all checked at boot.
- Opportunity: account and contact links, label (hot/warm/cold), currency, city,
  inside sales, reason lost. Lead: company, designation, city, service interest,
  expected value, label.
- Frontend: searchable picker for link fields, money input, Convert button, notes
  panel, related tables, pre-filled create form from "+ Add".
- Sidebar groups Sales and Orders & billing; `only:` lists keep their YAML order.

### Changed
- Visionnex dropdowns replace the old Flask ones on Opportunity and Order: services
  (CRM, Billing Software, Finance Management, Digital Marketing, Website
  Development, Meta & Google Ads, AI Development), sub services, industries and
  sources.
- Account manager, next action owner and relationship-by are user fields, not free
  text, so one person has one name everywhere (UX review item 8).
- Editing only checks the fields the edit changes. A record saved before a field
  became required, or holding a retired dropdown value, stays editable (UX review item 9).

### Fixed
- Dates showed a day early in India: Postgres `date` columns were turned into a
  midnight-IST instant and sent as the previous day in UTC. Dates now stay
  `YYYY-MM-DD`. `@today` uses the business time zone (`APP_TIMEZONE`, default
  Asia/Kolkata).
- Money fields rendered as "Unknown field type" text boxes.

---

## 2026-10-29 (Opportunities, Orders, CSV import and export)

Closes the gaps between this CRM and the live Flask Pipeline Manager (Flask), so the
team's data can move here later.

### Added
- **Opportunity** entity: the Flask Pipeline as a B2B deal. Eight stages (Enquiry,
  Qualified, Proposal Submitted, Negotiation, Verbal Commit, Closed Won, Closed
  Lost, On Hold), service line, industry, revenue type, value, margin, expected
  closure, owner. Stages are not enforced, as in Flask, so a card can move anywhere.
- **Order** entity: the Flask Orders ledger. Managers write, an agent reads their
  own, and orders stay out of the lead dashboard.
- **CSV import**, two phases: `POST /api/:entity/import/plan` writes nothing and says
  what would happen to every row (create, duplicate, error, blocked);
  `.../import/commit` creates the approved rows through the normal create path, so
  a forged plan gains nothing. Reads Indian dates (dd-mm-yyyy), rupee amounts and
  stage labels. Up to 1000 rows per import.
- **CSV export** `GET /api/:entity/export` with the current filters, scoped to the
  signed-in user, formula cells neutralised, audited. Template download too.
- The import and export buttons now run on the real API (were mock).

- **Calendar view** on Appointments (by date and time), Opportunities (expected
  closing), Orders (order date) and every lead type (next follow-up). A month grid,
  coloured by stage, click a record to open it. Configured per entity with
  `views.calendar.dateField`, checked at boot. The server returns only the month's
  records: lists accept `date_field`, `from` and `to`, scoped to the signed-in user.
  Child lead types now inherit `views` from their parent.
- **Move from the Flask CRM:** `tools/flask_export.py` writes `opportunities.csv` and
  `orders.csv` from a copy of the old SQLite file (read-only), and the importer takes
  them. Owner columns are matched by user name or email. A **Legacy ID** field on
  Opportunity and Order makes the import safe to re-run. Guide:
  `docs/MIGRATION_FROM_FLASK.md`. A dry run of the dev data (21 opportunities, 61
  orders) was valid apart from the owners not yet existing as users.

### Security
- An import cannot be used to find out who is in the CRM: a duplicate phone only
  names the existing record if the importer may see it. A contact who unsubscribed
  is never re-added.

### Fixed
- An entity with its own `source` options (Opportunity) failed its next edit,
  because the engine filled the source column with `manual`. It is now left empty
  unless the entity has no `source` field.

---

## 2026-10-28 (Website lead capture)

### Added
- **`POST /api/capture/v1/leads`**: a client's own website sends a lead with an
  `X-Api-Key`. Checks in order: per-IP limit, key valid, origin allowlist
  (publishable keys), per-key limit, HMAC signature (secret keys, optional),
  then the field allowlist and the normal validator. Unknown or server-controlled
  fields (`status`, `owner_id`, `source`) are refused by name, never dropped.
- Two key kinds: **publishable** (`pk_live_`, browser, needs an origin allowlist)
  and **secret** (`sk_live_`, server side, optional signature over
  `timestamp.body`, 5 minute window, replays refused).
- Keys are stored as SHA-256 hashes; the plaintext (and signing secret) is shown
  once at creation. Revocation applies on the next request.
- `Idempotency-Key` header makes a retry safe. A phone already on file looks like
  a success and creates nothing, so the API never reveals who is in the CRM.
- **Delivery log** of every attempt, accepted or refused, with the reason.
- Browser preflight is answered only for an origin on some active key's list.
- Admin API `GET/POST /api/admin/capture/keys`, `POST .../keys/:id/revoke`,
  `POST .../keys/:id/test`, `GET .../deliveries`. Create and revoke are audited.
- The "Website lead capture" screen now runs on the real API (was mock data).
- Migration `003_lead_capture.sql` (`api_keys`, `capture_deliveries`).

### Known limits
- Rate limits and signature-replay memory are per process. Move them to a shared
  store before running two servers.
- Rotating `JWT_SECRET` invalidates every signing secret (the keys keep working).
- The delivery log has no retention rule yet.

---

## 2026-10-28 (User management)

### Added
- **Users screen** (`/user-management`, Settings, admin only) and
  `GET/POST /api/admin/users`, `PATCH /api/admin/users/:id`,
  `POST /api/admin/users/:id/reset-password`. Add a user, change a role,
  deactivate or reactivate, reset a password. A password the server generates is
  returned once and never stored or audited.
- An admin cannot change their own role or deactivate themselves.
- Each change is written to the audit log (never with a password in it).

### Security
- **A deactivated user, or one whose role changed, lost nothing until their token
  expired (up to 8 hours).** The session check now re-reads the user from the
  database on every request, so the change applies on the next click.

---

## 2026-10-28 (Scheduling: appointments, staff, departments)

### Added
- Three config-driven entities, no new code paths: **Appointment**, **Staff**
  and **Department**, in a new Scheduling sidebar group. Appointments move
  scheduled -> confirmed -> completed / cancelled / no-show and a finished one
  cannot be reopened. Agents can book and see the shared schedule; only managers
  add staff and departments; only admins delete.
- The customer phone on an appointment is `contact_phone`, not the promoted
  `phone` column, because that column is unique per entity and one customer books
  many times.
- Sidebar `entities` items accept `only` / `except`; an unknown key stops boot.
- `dashboard: false` on an entity keeps it off the lead Dashboard and Follow-ups
  (set on appointment, staff, department and campaign).

### Fixed
- **Editing a Campaign always failed** ("Field phone is not accepted on
  campaign"). Update re-validated promoted columns the entity does not declare.
  Any entity without phone, source or owner was affected.

---

## 2026-10-28 (Sign-in message)

### Fixed
- A wrong password on the sign-in page said "Your session has expired". Any 401
  was treated as an expired session, including the one from the sign-in call
  itself. It now shows the server's "Invalid email or password".

---

## 2026-10-28 (Public forms backend)

### Added
- **Public lead forms are real.** `GET/POST /api/public/forms/:entity`, outside
  auth. A stranger can write only `publicForm.writableFields`; anything else is
  a 400 naming the fields. Source, status and owner are set by the server.
- Rate limit per IP and form (`rateLimitPerMinute`, 429 with Retry-After), a
  16kb body cap, and a honeypot (`website_url`) that answers a bot with a normal
  success and stores nothing.
- No enumeration: a phone number already on file gets the same success as a new
  one, and only one lead is stored (also covers a double-click on Submit).
- **Lead routing is now used.** With `route: true` the lead goes to the next
  active agent, round-robin. The pointer is advanced under a row lock
  (`routing_state`, migration 002). No agents available: the lead is stored
  unassigned, never dropped.
- Submissions are audited as actor "public form", with the routing reason.

### Changed
- The public form page calls the real API instead of the mock.

### Not done yet
- Minimum time-on-form, a CORS allowlist for forms embedded on client sites,
  `notifyOnSubmit`, workflows. The rate limiter is in-process: fine for one
  server, needs a shared store before a second instance. Set `trust proxy`
  behind a reverse proxy or every visitor shares one bucket.

---

## 2026-10-23 (Role-based sidebar)

### Added
- **Follow-ups** (`/followups`). `GET /api/followups` lists open leads due within
  7 days, overdue included, across every lead type the role can read, soonest
  first and in the caller's row scope. Closed leads, undated leads and leads
  more than a week out are left out. The page offers +1d / +3d / +7d, a date
  picker and Clear, all through the normal record update (so RBAC and the audit
  log apply).
- **Dashboard** (`/dashboard`, now the landing page). `GET /api/dashboard`
  returns open, due-today, overdue, new-this-week, won and lost counts per lead
  type plus totals, all in the caller's row scope (an agent sees their own).
  Overdue and due-today count open records only.
- `config/navigation.yaml` defines the sidebar: groups, links and the roles that
  see them. Validated at boot (unknown item type, link without roles or with a
  relative path all stop startup).
- `GET /api/navigation` returns the sidebar resolved for the signed-in role.
  Default deny: a role not named on a link does not get it.

### Changed
- Sidebar groups are now Home, Sales, Marketing, Performance and Settings. The
  live public form links moved under Marketing. Billing and Help are left out
  until those screens exist.
- The sidebar is rendered from that response instead of being hardcoded in
  `App.tsx`. The "Entities" group is now "Sales", and the per-entity version
  badges and "v0.1 scaffold" label are gone.
- Agents no longer see Forms, Broadcasts, Integrations or Admin links. This is
  display only; the routes behind them are still enforced by RBAC.

---

## 2026-09-15 (Reports page crash)

### Fixed
- **`/reports` crashed with "Uncaught Object".** The entity list came from the
  real API (which includes `campaign`) while the counts came from the mock
  (which does not). The mock threw synchronously for the unknown entity, so the
  error escaped `.then()` and hit React Router's error boundary.
- The page now shows an error banner instead of dying if a report fails.
- The mock wraps every method so a throw becomes a rejected promise; no other
  page can crash the same way while modules are still on the mock.
- Added a favicon (the 404 in the console).

### Added
- `GET /api/:entity/reports/pipeline` and `/reports/sources`. They are counted
  in SQL with the same row scope as the list, so an agent's report covers only
  their own leads. Records in a stage the config no longer has are counted as
  `_other`, not dropped. 8 integration tests, including "report total equals
  list total for every role".

## 2026-09-14 (stack live end to end: database, API, sign-in)

### Added
- **The frontend talks to the real backend.** Entities, schema, record CRUD,
  users and record history go over HTTP; Vite proxies `/api` so the browser
  stays on one origin. Modules with no backend yet stay on the mock and are
  marked in `services/api.ts`.
- **Real sign-in** (`LoginPage`, `services/session.ts`, `RequireAuth`). The
  "Acting as" dropdown is gone - it let anyone pick admin from a menu.
- `GET /api/users` (id, name, role, active only) and
  `GET /api/:entity/:id/history`, scoped through `crud.get` so a record you
  cannot see also has no readable history.
- A user-owned PostgreSQL 17 cluster at `D:\pgdata`, port 5440, created with
  `initdb` because the system servers' `postgres` password was unrecoverable.

### Fixed - found by the first run against a real database
- **Concurrent migrations collided.** Two migrators both saw `001_init.sql` as
  pending; two app instances booting together would do the same. Now guarded by
  a Postgres advisory lock, with `migrate.test.ts` running three at once.
- **Parallel test files truncated each other's data** on the shared test
  database, surfacing as foreign key violations. Test files now run one at a
  time.
- **No admin account existed.** The first admin was seeded only when the users
  table was empty, and the demo seed ran first, so the system had a manager and
  two agents but nobody who could delete a record or change an integration. The
  rule is now "ensure an admin exists", and it refuses to silently promote a
  non-admin who already holds the seed email. Regression test:
  `seedAdmin.test.ts`.
- `.env` values that are empty are now treated as unset, so `X || default`
  fallbacks behave.

### Tests
229 passing across 12 files: 185 unit, 44 integration against real SQL.

---

## 2026-09-14 (multi-user scenario, CSV import/export, UI pass)

### Added — working
- **Two-agent scenario in the seed data**: Karthik owns 8 leads, Divya 20, 4
  unassigned, 32 total. `frontend/scripts/checkScope.ts` verifies it in 19
  checks; `backend/tests/integration/multiUser.test.ts` does the same against
  real SQL.
- **CSV import** — four steps, and nothing is written until the last one:
  upload/paste → map columns → review what WOULD happen → import. Duplicate
  detection on normalized phone, per-row validation errors, and unsubscribed
  contacts blocked. Ignored columns are named twice, never silently dropped.
- **CSV export** — whatever the current filters show, scoped to the caller.
  Headers are field names so an export can be edited and re-imported.
- **Appearance**: light/dark mode, six brand themes, density toggle, all
  persisted. Status colours deliberately do NOT change with the brand theme.
- **Gradient sidebar**, one gradient per brand theme.
- **Toasts** — create, save, delete, stage moves and exports were all silent
  before. Errors stay up more than twice as long as successes.
- **Mobile**: under 760px the lead table becomes cards and the sidebar collapses.
- `src/env.ts` + `npm run db:check`.

### Fixed — three scope leaks and two bugs
- **The audit log leaked.** `listAudit()` returned the WHOLE log and the record
  page filtered it in the browser, handing an agent the names on every record
  they cannot see. Now scoped server-side; a non-manager may ask for one
  record's history and only for a record in scope.
- **Broadcast endpoints leaked.** Audience preview, delivery rows and the
  consent list had no role check, so an agent could read names and numbers
  across all owners. Admin/manager only now.
- **Agents lost the leads they created.** Creating with Owner blank produced a
  lead owned by nobody, which vanished from the creator's own list. Fixed on
  both sides: `applyCreatorScope` in the backend, matching rule in the mock.
- **`crud.create` never applied config defaults**, so a create that omitted
  `status` or `source` failed validation as "required" even though the config
  said what they should be. Added `applyDefaults`.
- **Record ids collided under bulk insert** — `Date.now()` inside an import loop
  produced duplicates. Now a counter.

### Changed
- Password minimum is configurable (`MIN_PASSWORD_LENGTH`) for local
  development, with a **hard floor of 12 in production** that the variable can
  only raise. Pinned by tests.
- Local dev credentials set at the user's request. The value lives only in
  `backend/.env`, which is gitignored. Note that an `@` in a password must be
  percent-encoded as `%40` inside a connection URL, or it splits the host.

### Found and fixed: the backend could not read .env at all
No dotenv, no `--env-file`. `npm run dev`, `migrate` and the integration tests
would all have reported "DATABASE_URL is not set" with it sitting right there.
`src/env.ts` now loads it, and a real environment variable still wins over the
file.

---

## 2026-09-09 (formula engine, lead routing, consent, integration tests)

171 unit tests passing, up from 82. Plus 23 integration tests that run the
moment a database is available.

### Added — working, tested
- **Formula engine** (`services/formulaEngine.ts`) — hand-written tokenizer,
  recursive-descent parser and AST walker. Backs rule-based lead scoring.
  **No eval, no Function, no vm.** Formulas are authored in the admin UI, which
  makes them user input that runs on the server — the one place a lazy `eval`
  turns a config screen into remote code execution. 36 tests, including
  explicit proof that `require("fs")`, `process.env`, `constructor.constructor`,
  bracket access, backticks and statement separators are all refused, and that
  a function value in a record is never invoked.
- **Lead routing** (`services/leadRouting.ts`) — round-robin, priority,
  by_field, unassigned. Pure and testable; the caller persists the pointer.
  24 tests covering wrap-around, stale pointers, capped owners, single owner,
  and the case that must not lose a lead: **nobody available returns null with
  a reason, never throws**.
- **Consent** (`services/consent.ts`) — per-channel opt-in, permanent
  unsubscribe, audience resolution, STOP-keyword detection, import rules.
  38 tests. Notably: unsubscribe is checked FIRST and outranks a contradictory
  opt-in flag; `isStopKeyword` matches the whole message, so "stop by the gym
  tomorrow" does not unsubscribe a customer; an import grants no consent unless
  it states a basis.

### Added — integration tests (23, skipped without a database)
`tests/integration/crud.test.ts` covers the SQL that unit tests cannot:
jsonb round-trip, E.164 normalization on save, illegal transitions through the
real update path, soft delete, partial unique index (a deleted phone can be
reused; the same phone on a different entity is fine), audit rows for
create/update/delete, pagination totals, and an injection attempt in the sort
field falling back safely.

The headline one: **an agent's list is filtered AND its total count is filtered**
— a correct row list with a leaky count still tells an agent how many records
exist that they cannot see.

They skip with an explicit message when `TEST_DATABASE_URL` is unset, so the
suite stays green on a machine without a database while making the gap visible.

---

## 2026-09-09 (backend core — first executable code)

The backend stops being specifications. Toolchain, config engine, validation,
transitions, RBAC, auth, CRUD, migrations and **82 passing unit tests**.

### Added — working, tested
- **Toolchain**: TypeScript, Express, pg, vitest. `npm test`, `npm run migrate`,
  `npm run dev`.
- **Config loader** (`config/index.ts`) — loads and validates the YAML bundle,
  resolves `extends`, rejects a bundle at boot rather than half-working. Catches
  circular inheritance, unknown lookup targets, transition rules naming stages
  that do not exist, public-form fields that do not exist, and an
  `engine_version` newer than the engine.
- **Validation** (`services/validation.ts`) — THE validator, one copy for every
  write path. Unknown fields rejected not dropped; cross-field rules; currency
  objects unwrapped; E.164 phone normalization.
- **Transitions** (`services/transitions.ts`) — enforced server-side, errors
  name both stages and list what IS allowed. Creating directly into a terminal
  stage is refused.
- **RBAC** (`middleware/rbac.ts`) — all three layers. Row filters compile to
  parameterized WHERE fragments; hidden fields stripped from row *and* jsonb
  payload; hidden/readonly rejected on write.
- **Auth** (`services/auth.ts`, `api/auth.ts`) — the gap flagged earlier.
  bcrypt, JWT, login that does not leak which of email/password was wrong.
- **CRUD** (`services/crud.ts`) and generic record routes.
- **Schema** (`001_init.sql`) — one `records` table with promoted columns +
  JSONB, append-only `audit_log`, per-entity phone uniqueness.

### Fixed — a real bug the new loader found
`gym-lead`, `restaurant-lead` and `real-estate-lead` each replace the parent's
pipeline but **inherited `general-lead`'s `status` options**, so the select
offered stages their pipelines do not have (`qualified`, `proposal`, `won`).
Live in the running frontend: creating a gym lead offered non-existent stages.
Fixed in all three YAMLs and mirrored into the frontend mock.

This is precisely why boot-time cross-reference validation earns its place — the
mock never validated, so the bug shipped invisibly.

### Security
- **No default passwords anywhere.** First admin gets a random password printed
  once at first boot.
- **JWT_SECRET has no fallback** — the server refuses to start without it, and
  refuses the `.env.example` placeholder. A hardcoded fallback lets anyone mint
  an admin token.
- Login is timing-equalised: a bcrypt comparison runs even for an unknown email.
- `requireAuth` is applied at the router, so a new route cannot forget it.

### Test coverage (82 tests, all passing)
`configLoader` 13 · `validation` 20 · `transitions` 17 · `rbac` 19 · `auth` 13

---

## 2026-09-09 (broadcasts — bulk WhatsApp + email)

Answered a recurring client ask ("send this message to 1000 contacts", "send
bulk emails") as a **separate module over the same contacts**, not a separate
product and not part of the lead pipeline. Pipeline is one person over time; a
broadcast is many people at once.

### Added — working
- **Broadcasts page** (`/broadcasts`): list with per-broadcast delivery stats,
  composer, and a per-recipient delivery report.
- **Audience resolution that tells the truth.** Shows `matched` vs `can be
  sent`, and itemises the gap — no consent, unsubscribed, missing channel,
  invalid format. "1,000 selected" is a lie if only 640 opted in.
- **Sending-capacity cards** — WhatsApp tier remaining in the rolling 24h
  window, quality rating, email domain authentication.
- **Pre-send blocker checks**: unapproved/rejected template, exhausted tier,
  low quality rating, unauthenticated sending domain. Blockers list *what to
  fix*, not just "cannot send".
- **Multi-window estimate** — an audience larger than the remaining tier says
  "this will span N days" instead of silently failing.
- **Consent model** with per-channel opt-in and permanent unsubscribe;
  consent fields added to `general-lead` (v3).

### Added — specs
- `api/broadcasts.ts` — routes, Meta's sending rules, background-job design.
- `services/consent.ts` — consent storage and the precedence rules.

### The rules this encodes (Meta's, not ours)
- Outside the 24-hour window only **pre-approved templates** may be sent.
- A number's **messaging tier** caps unique recipients per rolling 24h.
- **Opt-in is required** before messaging.
- Blocks and reports drop the **quality rating**, which can cut the tier or get
  the number restricted — that is the client's business phone number.
- **An unsubscribe is permanent** and outranks any opt-in flag. Verified: opt-in
  true + unsubscribed = excluded, on both channels.

Thresholds change; the backend must read tier and quality from the Graph API at
send time rather than hardcoding them.

---

## 2026-09-08 (ported from the VisionNex HQ build)

Reviewed `D:\vision` — a running FastAPI + React config-driven engine with the
same architecture this plan describes. Took the parts that apply to a lead CRM;
left the ERP, HR and subscription domains alone.

### Added — working
- **Stage transition enforcement.** `pipeline.transitions.enforce` +
  `allowedNext` on all five entities. Enforced in the write path, so the kanban,
  the edit form, the importer and the capture API all inherit it. Kanban dims
  and refuses illegal columns; the edit form offers only legal next stages;
  terminal stages show a banner explaining why nothing is offered.
- **Field-level permissions.** `permissions.fieldPermissions` per role:
  `hidden` fields are stripped from the response server-side, `readonly` fields
  are rejected on write.
- **Row-level filters.** `permissions.filters` — generic filter clauses rather
  than a hardcoded `scope` keyword, so a new scope rule is config, not code.
- **Campaign entity** with lookup attribution from every lead type, so spend can
  be judged per campaign rather than per bare source enum.

### Added — config and specs
- `config/_metadata.yaml` — bundle identity + `engine_version` boot gate.
- `config/views.yaml` — named saved views (overdue follow-ups, my leads,
  unassigned, trials this week) plus the relative-date filter operator set.
- `config/workflows.yaml` — record_created / field_change / **scheduled** cron
  triggers with `{{record.field}}` templating and `role:` recipients.
- `config/_disabled_entities/` — park rather than delete.
- `api/diagnostics.ts` — self-test endpoint spec.
- `services/formulaEngine.ts` — calculated fields, backing rule-based lead
  scoring without a separate scoring engine.
- Field flags: `searchable`, `calculated` + `formula`, `lookup`.

### Documented
- The verification loop (TEST_PLAN 5.2b) — restart, diagnostics, real records,
  hand-check, delete.
- Seed-user pattern for SECURITY.md 4.1: `password_env`, never a password in a
  committed file.
- Currency as `{amount, currency}` objects — a shape that silently broke four
  aggregation paths in the reference build.

### Deliberately not taken
Billing/invoicing (BRN, cutoff, holds), HR/people entities, student/employer
placement, product/subscription management, Render deployment config, and the
AI/semantic-search/vision-template features. All out of scope for a lead CRM —
pulling them in turns a focused product into an ERP nobody asked for.

---

## 2026-09-08 (website lead capture API)

### Added
- **Website lead capture** (`/integrations/website`) — the third lead-capture
  path: the client keeps their own site and form, and it POSTs JSON to our
  endpoint. Page covers endpoint URL, API keys, the payload contract generated
  from the entity config, copy-paste snippets (cURL / browser JS / Node / PHP),
  a live test request, and a delivery log.
- Publishable vs secret API keys, with per-key target entity, origin allowlist,
  rate limit and optional HMAC requirement. Create and revoke from the UI.
- Delivery log with realistic rejections (unknown field, validation, origin,
  rate limit, revoked key) and expandable payloads.
- Backend specs: `api/leadCapture.ts`, `services/apiKeys.ts`.
- Provider manifest `config/integrations/website-api.yaml`.

### Security
- Publishable keys are create-only on one entity, require an origin allowlist at
  creation, and are rate limited — a key in browser JavaScript is public by
  construction, so it gets the narrowest possible powers.
- Secret keys are server-side only and can require an HMAC signature over the
  raw body with a timestamp window against replay.
- Keys are stored hashed; the plaintext is shown exactly once at creation and
  the dialog says so. A lost key is rotated, not recovered.
- Unknown fields are rejected with a 400 **naming them**, never dropped —
  silently swallowing `utm_source` is how a client believes data is being
  captured when it is not.
- `source`, `status` and `owner_id` are server-controlled and can never be sent
  by a caller. The test-request panel has a checkbox to send `owner_id`
  deliberately so the rejection can be seen rather than assumed.

---

## 2026-09-08 (integrations + forms)

### Added
- **Integrations** page (`/integrations`): provider catalog grouped by category,
  connection status, connection details drawer with masked credentials,
  copyable webhook URL, scopes, token expiry, test-connection and disconnect.
- **Forms** page (`/forms`) in two tabs:
  - *Hosted forms* — our own, built from a template or from scratch, with a
    field builder, reorder, label/help overrides, settings, live preview
    through the real DynamicForm, and an embed snippet.
  - *Meta Instant Forms* — imported read-only from Lead Ads, with a field
    mapping editor (Meta field → CRM field).
- Six form templates across fitness, food, real estate and general.
- Backend specs: `api/integrations.ts`, `api/whatsapp/leadAds.ts`,
  `services/leadSourceRegistry.ts`, `models/Integration.ts`,
  `models/FormDefinition.ts`.
- Provider manifests as config: `config/integrations/meta-whatsapp.yaml`,
  `config/integrations/meta-lead-ads.yaml`.
- `types/integrations.ts` covering providers, connections, field mappings,
  external forms, form definitions and templates.

### Security
- Secrets are masked everywhere in the UI; a masked value posted back means
  "unchanged" and is never written literally — otherwise the first save after
  opening the page would overwrite a live credential with dots.
- Integrations are admin/manager only; write is admin only. An agent cannot
  read a connection row at all, masked or not.
- Form builder can only offer fields in the entity's
  `publicForm.writableFields`. Blocked fields are listed with the reason, and
  the save endpoint rejects them independently — hiding them in the UI alone
  would not be a control.
- Meta lead field mappings are restricted to the same writable set: an external
  submission is untrusted exactly like a public form.
- Database-level uniqueness on (external_form_id, crm_field) is specified so two
  Meta fields cannot silently overwrite each other into one CRM field.

### Notes
- Meta Instant Forms **cannot be created or edited from the CRM** — the
  Marketing API does not expose form authoring. They are built in Ads Manager;
  we own the mapping only. The UI states this rather than implying otherwise.

---

## 2026-09-08 (later)

### Added
- Frontend toolchain in `frontend/`: Vite 6, React 18, TypeScript 5.6,
  react-router-dom 6. `npm run dev` serves on http://localhost:5173.
- Working config-driven UI: generic `EntityListPage` (list + kanban),
  `RecordDetailPage`, `DynamicForm`, admin config viewer, reports, and the
  public form route at `/f/:entityKey`.
- Real `types/` definitions mirroring the entity config contract.
- `mocks/` - in-memory stand-in for the Phase 1 API (entity configs, sandbox
  seed data, validation, RBAC scope, audit log) so the frontend runs before the
  backend exists. Delete once the real API is up; `services/api.ts` switches via
  `USE_MOCK`.

### Changed
- `tsconfig.json` no longer references a composite `tsconfig.node.json`
  (TS6310: a referenced project may not disable emit).

### Security
- Mock API enforces the real controls rather than being permissive: unknown
  entity key rejected before lookup, server-side validation authoritative over
  the form, RBAC scope `own` applied as a filter inside the API, public schema
  limited to `publicForm.writableFields`, out-of-scope records return 404 not
  403.
- Seed data is fake throughout, using the unallocated +91 90000 0xxxx block so a
  dev-side WhatsApp send cannot reach a real person (SECURITY.md 4.3).

---

## 2026-09-08

### Added
- Initial repository scaffold from the VisionNex CRM End-to-End Development,
  Security & Testing Plan: full config-driven directory structure for
  `frontend/`, `backend/`, `tests/`, `docs/`.
- Standing reference docs: `SESSION_HANDOFF.md`, `IMPLEMENTATION_PLAN.md`,
  `SECURITY.md`, `TEST_PLAN.md`, `CHANGELOG.md`.
- Four entity configs: `gym-lead`, `restaurant-lead`, `real-estate-lead`,
  `general-lead`.
- Specification stubs for every backend api/service/model/middleware module and
  every frontend component/page/feature module.

### Security
- `.gitignore` covering `*.env`, `*.db`, `*.sqlite`, `node_modules/`, `dist/`,
  `logs/` and local data folders, per SECURITY.md 4.1.
- `.env.example` committed with placeholders only — no real credentials.
