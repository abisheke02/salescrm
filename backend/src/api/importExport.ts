/**
 * api/importExport.ts - Bulk CSV/Excel import and export.
 *
 * Routes: POST import (upload -> validate -> dry-run report -> commit),
 *         GET export (current filter set -> CSV/XLSX).
 *
 * Import is two-phase on purpose: the user sees exactly what will happen - rows
 * valid, rows rejected and why, duplicates detected - before anything is
 * written. A bad import against a live client is expensive to undo.
 *
 * Requirements:
 *   - Column mapping to entity config fields; unmapped columns rejected, not
 *     guessed.
 *   - Per-row validation using the same validator as the API. One source of
 *     truth for validation, never a second copy.
 *   - Duplicate detection on the whatsappIdentity field (normalized phone).
 *   - Streamed, not loaded whole into memory - hundreds of records is the
 *     stated load target (TEST_PLAN.md 5.1) and it must not block the API.
 *   - File type + size validated. Uploads stored in R2, not on the droplet.
 *   - Export respects RBAC scope: an agent exports only their own records.
 *   - Import and export are both audited, with row counts.
 *
 * Phase 3. Tests: tests/integration/importExport.test.ts + load test.
 */

export {};
// TODO(Phase 3): implement
