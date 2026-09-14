# tests/unit/

Individual functions in isolation. No database, no network. Fast enough to run
on every save.

Covers **every service in `backend/src/services/`** (TEST_PLAN.md 5.1).

## Planned files

| File | Covers |
|---|---|
| `crud.test.ts` | Config-driven field validation: required, type coercion, unknown-field rejection, max length, cross-field rules (budget_max >= budget_min) |
| `leadRouting.test.ts` | Round-robin wrap-around, priority ordering, all-owners-unavailable, single-owner |
| `workflowEngine.test.ts` | Trigger condition matching, action ordering, **no infinite trigger loop** |
| `approvalEngine.test.ts` | Approve, reject, self-approval blocked, stale-after-config-change |
| `fieldVersioning.test.ts` | Old records readable after a field rename, removal, retype |
| `rbac.test.ts` | Allow, deny, default-deny on unknown permission, role with no permissions, row filter becomes a WHERE clause, hidden field absent from the response, readonly field rejected on write |
| `transitions.test.ts` | Illegal stage jump rejected, terminal stage cannot be left, unenforced pipeline allows any move, create into a terminal stage rejected |
| `formulaEngine.test.ts` | Arithmetic, IF branches, missing field returns null, divide by zero, currency unwrapping, **and that a formula string cannot execute arbitrary code** |
| `configLoader.test.ts` | Invalid YAML rejected at boot, `extends` resolution, duplicate key detection |
| `signature.test.ts` | Meta webhook signature: valid accepted, tampered rejected, missing rejected |

## Conventions

- One test file per service module, named after it.
- Test names describe the behaviour, not the function:
  `"rejects a payload with a field not declared in the entity config"`.
- Cover the failure path, not just the happy path. The failure paths are the
  security controls.
- Every fixed bug gets a regression test here or in `integration/`
  (TEST_PLAN.md 5.2).

```bash
npm run test:unit
```
