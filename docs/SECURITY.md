# SECURITY.md

Standing security reference for this repo — Section 4 of the End-to-End Plan.
Applies the standards from the VisionNex Intern Security Package and the Repo
Hygiene Checklist (Master Dev Reference, Section 16).

Every item here is checked before **every** production deploy. Not aspirational.

---

## 4.1 Credential & secrets handling

| Control | Requirement |
|---|---|
| `.env` files | Real credentials live in `.env`, never committed. `.env.example` is committed with **placeholders only** — no exceptions. This is the exact mistake already found and flagged in the Moneylix repo |
| No hardcoded seed credentials | No admin/demo accounts with fixed, human-readable passwords anywhere in source. Seeds generate a random password and print it once, or read it from env |
| `.gitignore` coverage | `*.env`, `*.db`, `*.sqlite`, `node_modules/`, `dist/`, `logs/`, and any local data folders |
| Credential rotation | New dev-only credentials per contributor. Rotate **all** credentials when an intern's access ends or after any security incident |

**Before every commit:** `git diff --cached` and confirm no secret is staged. If
a credential ever lands in history, rotate it first — deleting the commit is not
sufficient, the value is already exposed.

### Seed users — the pattern to copy

The VisionNex HQ build (`D:\vision`) gets this right and is worth copying
directly: `config/active/seed_users.yaml` lists seed accounts but stores **no
password**. Each entry names an environment variable instead:

```yaml
seed_users:
  - username: admin
    email: admin@example.in
    role: admin
    password_env: ADMIN_PASSWORD     # value lives in .env, never in the file
```

So the committed file describes *who* exists, never *how to log in as them*.
Its `.env` is gitignored and confirmed untracked.

The one thing **not** to copy: that file documents a `admin123` fallback for
local dev. A documented default password tends to survive into staging, and
then into a demo someone puts on the internet. Ours generates a random password
on first boot and prints it once — there is no default to leak.

Seeding matters more here than usual because the deployment target gives no
shell access, so the first admin must be created automatically on first boot of
an empty database.

## 4.2 Access control — least privilege

| Level | Scope |
|---|---|
| L0 — No access | Production database, client data, billing, admin panels. **Interns never get this** |
| L1 — Read only | Docs, architecture, design specs. All interns from Day 1 |
| L2 — Dev sandbox | Dev environment, test/fake-data database, feature branches. After Week 1 |
| L3 — Contributor | Push to feature branches, PRs, staging access. After Week 2–3 probation |

Access grants are recorded with a date and the level granted, so an offboarding
rotation knows exactly what to revoke.

## 4.3 Sandboxed development

A dedicated sandbox database with realistic **fake** data — fake business names,
fake leads, plausible-but-not-real phone numbers — backs all development and
testing.

- Real client data from the 5 existing clients **never** touches dev or sandbox.
- The sandbox is resettable on demand (`npm run sandbox:reset`).
- Phone numbers in fixtures use reserved/non-routable ranges so a stray WhatsApp
  send in dev cannot reach a real person.

## 4.4 Application-level security checklist

| Control | Requirement |
|---|---|
| Input validation | Every API endpoint validates input **server-side**, not just client-side. Schema-validated against the entity config |
| SQL injection prevention | Parameterized queries / ORM only. Never raw string-concatenated SQL. Config-driven entity names are resolved against a whitelist from loaded config, never interpolated into SQL |
| RBAC enforcement | Every API route checks role permission **server-side**, not just hidden in the UI. Default deny |
| Rate limiting | On public lead-capture forms and the WhatsApp webhook specifically — both internet-facing and abusable |
| Webhook signature verification | Meta's WhatsApp payloads verified against `X-Hub-Signature-256` using a timing-safe comparison over the **raw** request body. Anything unverified is rejected |
| Audit logging | Every create / update / delete / login logged with who, what, when (Master Dev Reference Section 15) |
| Data encryption in transit | HTTPS/TLS enforced everywhere. No plain HTTP in production |

### Implementation notes that are easy to get wrong

- **Raw body for signature checks.** The signature is computed over the exact
  bytes Meta sent. Capture the raw buffer before any JSON body parser runs, or
  every verification fails (or worse, silently passes on a re-serialized body).
- **Timing-safe compare.** Use `crypto.timingSafeEqual`, not `===`.
- **Config-driven ≠ dynamic SQL.** The whole point of the entity engine is that
  entity names come from user-editable config. Resolve them through the loaded
  config registry and reject unknown names before touching the database.
- **Public forms are unauthenticated by design.** They need rate limiting, a
  size cap, and field-level validation against the form's own config — a public
  form must never be able to write fields it does not declare.
- **Audit log is append-only.** No update or delete route on audit records.

## Incident response

1. Rotate every credential in scope immediately.
2. Preserve audit logs before changing anything else.
3. Determine whether real client data was reachable; if so, notify the affected
   client — this is not optional.
4. Log the incident and the fix in CHANGELOG.md and SESSION_HANDOFF.md.

## Pre-deploy security gate

- [ ] No secrets in the diff or in git history
- [ ] `.env.example` has placeholders only
- [ ] Every new route has a server-side permission check
- [ ] Every new input is validated server-side
- [ ] Rate limits present on any new public route
- [ ] Unauthorized-access attempts tested per role (TEST_PLAN.md 5.1)
- [ ] Tampered webhook payload confirmed rejected
- [ ] HTTPS enforced, no HTTP listener exposed
