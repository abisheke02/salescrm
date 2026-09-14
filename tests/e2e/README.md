# tests/e2e/

Full user flows through the actual UI, run against a **staging** environment
(TEST_PLAN.md 5.1).

## Planned files

| File | Journey |
|---|---|
| `leadLifecycle.spec.ts` | The core journey from the plan: create a lead -> assign -> WhatsApp auto-reply fires -> status change -> notification sent |
| `publicFormCapture.spec.ts` | Submit from an external page -> record appears -> visible to the assigned owner and to nobody else |
| `adminConfigEntity.spec.ts` | Define a new entity in the admin UI -> it appears as a working list page with a working form, with no deploy |
| `bulkImport.spec.ts` | Upload CSV -> dry-run report -> commit -> records present and correctly mapped |
| `verticalTemplate.spec.ts` | Per-client vertical flow, e.g. the gym lead flow. **One of these is required per client before that client goes live** (TEST_PLAN.md 5.3) |

## Rules

- WhatsApp is stubbed at the Meta API boundary. Staging never sends a real
  message to a real number.
- Staging uses sandbox data only - fake business names, fake leads, non-routable
  phone numbers. Real client data never reaches staging (SECURITY.md 4.3).
- Tests are independent and can run in any order; each seeds and cleans up after
  itself.
- Assert on what the user actually sees, not on internal state.
- Flaky E2E tests get fixed or deleted. A test nobody trusts is worse than no
  test - it trains people to ignore red.

```bash
npm run test:e2e   # requires staging up
```
