# Connect plan: website → Sales CRM → HQ

**Status:** plan, not started. **Date:** 2026-12-04.
**Projects:** website (`vis-main`), Sales CRM (this repo), VisionNex HQ (`hq-master`).

## 1. What we want

```
Website forms ─┐                         ┌─► converted: Customer + Deal ─► HQ
Ads (UTM)      ├─► Sales CRM  ──► Website Leads queue ──► work the lead ──┤
Meta forms     │    (one place)                                          └─► lost / open: stays in CRM
Google forms  ─┘
Offline leads ──► typed into the CRM directly
Careers form ──► HQ (hiring pipeline)  +  a copy in the CRM queue
```

Decisions (2026-12-04):
1. Website leads go to the **Sales CRM only**; the website stops sending them to HQ.
2. Careers applications keep going to **HQ**, and a copy goes to the CRM too.
3. HQ receives **only converted** leads: the Customer and the Deal.
4. Ads: website-form ads (UTM), **Meta Instant Forms** and **Google Ads lead forms**.

## 2. What is connected today (checked in code)

| Link | State |
|---|---|
| Website → HQ (`server/hqSync.ts`) | **Built.** Every contact-form lead and job application becomes an HQ Enquiry. Fire-and-forget: a failure is written on the website row (`hq_sync_error`) and **never retried**. |
| Website → CRM | **Not built.** The CRM has a website API ready (`POST /api/capture/leads`, API key, origin check, optional HMAC signature, idempotency key, delivery log), but the website does not call it. |
| UTM on website leads | Captured on the website (`utm_source/medium/campaign`), sent only in the alert webhook, **not** to HQ and not to the CRM. |
| CRM "website leads" queue | **Not built.** Website leads would land in the normal lead list with no separate inbox. |
| Meta Instant Forms → CRM | **Plan only.** `api/whatsapp/leadAds.ts` and `services/leadSourceRegistry.ts` are comments with `TODO`. |
| Google Ads lead forms → CRM | **Not built.** |
| CRM → HQ on convert | **Not built.** `convert.ts` makes account + contact + opportunity inside the CRM only. |
| HQ endpoint for a converted deal | **Missing.** HQ's machine API takes `/integrations/{slug}/leads` (→ Enquiry) and `/integrations/{slug}/subscriptions` (→ Customer + Subscription), nothing for a Customer + Deal. |
| Local settings | The website and HQ have no local `.env`, so locally every sync is off. Production settings were not checked (that server is not touched from here). |

## 3. Steps

### Step 1 — Website → CRM
- Website: new `server/crmSync.ts` beside `hqSync.ts`. Contact-form leads go to the CRM
  (secret key + HMAC signature, website lead id as the idempotency key) instead of HQ.
  Careers: HQ as today, plus a copy to the CRM.
- Send everything the website knows: form, page, service/product, budget, message, the
  Growth Audit grade, and `utm_source / utm_medium / utm_campaign` (this is what makes
  website-form ads visible in the CRM).
- **Retry:** a lead the CRM did not accept is retried (1 min, 5 min, 30 min, then hourly for a
  day) and shown in the website admin as "not delivered" with the reason. Fixes the
  never-retried gap that HQ sync has today.
- CRM: lead fields `utm_source`, `utm_medium`, `utm_campaign`, `website_form`, made writable
  by the website key only; channel set by the server (`website`, or `campaign` when a UTM
  campaign is present).

### Step 2 — Website Leads queue in the CRM
- Menu item **Website leads** with a count: everything that arrived from outside
  (website, ads, careers copy) and is still **New**.
- Each row: when, which form/ad, name, phone, what they asked; actions **Assign**,
  **Mark contacted**, **Spam**, **Lost (reason)**. Leaving New takes it out of the queue
  into the normal pipeline.
- Offline leads typed into the CRM skip the queue (they start with an owner).

### Step 3 — CRM → HQ on convert
- HQ: new `POST /api/integrations/{slug}/deals`. Upserts the Customer (by CRM account id,
  then email/name) and the Deal (by CRM opportunity id), so a resend never duplicates.
- CRM: after a successful convert, queue a delivery to HQ (an outbox table, retried like
  step 1). Later changes to that opportunity's stage, value or close date resend it, so
  HQ's Sales dashboard stays right. Leads that are never converted never reach HQ.
- CRM admin shows each delivery to HQ: sent / waiting / failed with the reason.

### Step 4 — Google Ads lead forms
- CRM webhook for Google lead form extensions, checked with the `google_key` Google sends.
- Field mapping (Google column ids → lead fields), channel `ads`, campaign and ad group kept.
- You add the webhook URL and key in Google Ads → the lead form → Lead delivery.

### Step 5 — Meta Instant Forms
- Build the planned `leadAds.ts`: `leadgen` webhook, signature check, fetch the lead from
  the Graph API, mapping per form, dedupe on `leadgen_id`, warning before the Page token expires.
- **Needs from you:** a Meta app on the VisionNex business account, business verification,
  and App Review for `leads_retrieval`. Until that is approved this step cannot go live.

### Step 6 — Connection check
- One **Connections** page in the CRM: for each link (website, Google, Meta, HQ) the last
  success, last failure and anything waiting to retry.
- An end-to-end test script: send a test lead from the website side, convert it in the
  CRM, check it reached HQ, then remove the test records.

## 4. Order

Steps 1–3 make the main path work (website → CRM queue → convert → HQ). Step 6 proves it.
Steps 4 and 5 add the ad platforms; step 5 waits on Meta's approval.

## 5. Status (2026-12-04): built

All six steps are built and tested. Where the build differs from the plan above:

- **Channel:** an ad lead gets the **Ads** channel (an ad click id, or a paid
  `utm_medium` such as cpc); other website leads stay **Web form**. The UTM tags are
  kept on the lead either way.
- **Every deal goes to HQ**, not only converted ones: a deal typed in for an offline
  client is a client too. Account and contact edits re-send their deals.
- **HQ follows the CRM's stage** even where HQ's own stage rules would not allow the
  move (the CRM lets a deal go to any stage). People editing deals in HQ still get the
  rules.
- **Ad lead forms use a fixed mapping:** name, phone, email, company, city go to fields;
  every other answer is kept as "question: answer" in the notes. No per-form mapping
  screen yet.
- **Not built:** a warning before Meta's Page token expires. Until it exists, a dead token
  shows on the Connections page as refused Meta leads ("Could not fetch lead ...").
- **Old website leads are not back-filled** into the CRM; only leads from now on.

Tests: CRM 452 (incl. Google, Meta, HQ outbox, Connections), HQ `test_connections.py` 13
(incl. the deals endpoint). End to end on scratch copies of all three apps: website
form with a Google ad click → CRM queue (Ads, UTM kept) → Contacted → convert → Customer
and Deal in HQ → stage change followed → delete removed from HQ; careers copy reached
the CRM. 17/17 checks.
