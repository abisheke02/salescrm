/**
 * types/importExport.ts - Bulk CSV import and export.
 *
 * Import is TWO-PHASE on purpose: plan, then commit. You see exactly what will
 * happen - rows that will be created, rows rejected and why, duplicates found -
 * before a single record is written. A bad import into a live client's data is
 * expensive to undo, and "it looked fine" is not a plan.
 */

/** What will happen to one row of the file. */
export type ImportAction = 'create' | 'duplicate' | 'error' | 'blocked';

export interface ImportRowPlan {
  /** 1-based row number in the file, not counting the header. */
  row: number;
  action: ImportAction;
  values: Record<string, unknown>;
  /** Field-level validation errors, keyed by field name. */
  errors: Record<string, string>;
  /** Set when this row matches an existing record on the phone number. */
  duplicateOfId?: string;
  duplicateOfName?: string;
  /** Set when the row is refused for a reason other than validation. */
  blockedReason?: string;
}

/**
 * One CSV column and where it goes. `field: null` means "ignore this column" -
 * a deliberate choice the user makes, never a silent drop.
 */
export interface ColumnMapping {
  column: string;
  field: string | null;
}

export interface ImportPlan {
  entityKey: string;
  totalRows: number;
  /** Counts by action, so the summary does not have to re-scan the rows. */
  create: number;
  duplicate: number;
  error: number;
  blocked: number;
  rows: ImportRowPlan[];
  /** Columns the user chose to ignore. Listed so the choice stays visible. */
  ignoredColumns: string[];
}

export interface ImportResult {
  created: number;
  skipped: number;
  /** Rows the plan approved but the server then refused (changed since, or invalid). */
  failures?: { row: number; message: string }[];
}
