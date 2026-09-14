/**
 * features/importExport/csv.ts - CSV parsing and serialization.
 *
 * Hand-written rather than a dependency, because the rules that matter are
 * few and the failure modes are all about real spreadsheets:
 *
 *   - Quoted fields containing commas: "Nair, Meera"
 *   - Escaped quotes inside quoted fields: "She said ""yes"""
 *   - CRLF line endings, which is what Excel on Windows writes
 *   - A UTF-8 BOM at the start of the file, which Excel also writes, and which
 *     otherwise turns the first header into "﻿full_name" and silently
 *     breaks the mapping
 *   - Trailing blank lines
 */

/** Splits raw CSV text into rows of cells. */
export function parseRows(text: string): string[][] {
  const input = text.replace(/^﻿/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];

    if (inQuotes) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }

  return rows;
}

export interface ParsedCsv {
  headers: string[];
  rows: Record<string, string>[];
}

export function parseCsv(text: string): ParsedCsv {
  const cells = parseRows(text);
  if (cells.length === 0) return { headers: [], rows: [] };

  const headers = cells[0].map((h) => h.trim());

  const rows = cells
    .slice(1)
    // A blank line is not a row. Spreadsheets are full of them.
    .filter((cellRow) => cellRow.some((c) => c.trim() !== ''))
    .map((cellRow) =>
      Object.fromEntries(headers.map((h, i) => [h, (cellRow[i] ?? '').trim()])),
    );

  return { headers, rows };
}

/** Quote a cell only when it needs it, so the output stays readable. */
function quote(value: string): string {
  if (/[",\n]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

export function serializeCsv(headers: string[], rows: (string | number | null | undefined)[][]): string {
  const lines = [headers.map(quote).join(',')];
  for (const row of rows) {
    lines.push(row.map((c) => quote(c === null || c === undefined ? '' : String(c))).join(','));
  }
  // CRLF and a BOM: Excel needs both to open a UTF-8 file correctly, and these
  // files are full of Indian names and rupee symbols.
  return `﻿${lines.join('\r\n')}\r\n`;
}

/** Triggers a browser download of text as a file. */
export function downloadFile(filename: string, text: string, mime = 'text/csv'): void {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
