import { describe, expect, it } from 'vitest';
import type { FieldConfig } from '../../src/config/types.js';
import { coerceValue, csvCell, toCsv } from '../../src/services/importExport.js';

const field = (over: Partial<FieldConfig>): FieldConfig => ({ name: 'f', label: 'F', type: 'text', ...over }) as FieldConfig;

describe('coerceValue', () => {
  it('turns a 10-digit Indian number into +91 and keeps an international one', () => {
    expect(coerceValue(field({ type: 'phone' }), '98765 43210')).toBe('+919876543210');
    expect(coerceValue(field({ type: 'phone' }), '+44 20 7946 0958')).toBe('+442079460958');
  });

  it('reads amounts with commas and the rupee sign', () => {
    expect(coerceValue(field({ type: 'currency' }), '₹2,50,000')).toBe(250000);
    expect(coerceValue(field({ type: 'number' }), '1,200.5')).toBe(1200.5);
    expect(coerceValue(field({ type: 'number' }), 'abc')).toBe('abc'); // left for validation to reject
  });

  it('reads dd-mm-yyyy and dd/mm/yyyy dates, and leaves ISO dates alone', () => {
    expect(coerceValue(field({ type: 'date' }), '5-11-2026')).toBe('2026-11-05');
    expect(coerceValue(field({ type: 'date' }), '05/11/2026')).toBe('2026-11-05');
    expect(coerceValue(field({ type: 'date' }), '2026-11-05')).toBe('2026-11-05');
  });

  it('matches a select by value, by label in any case, and by slug', () => {
    const stage = field({ type: 'select', options: ['enquiry', 'proposal_submitted', 'Software Development'] });
    expect(coerceValue(stage, 'Proposal Submitted')).toBe('proposal_submitted');
    expect(coerceValue(stage, 'ENQUIRY')).toBe('enquiry');
    expect(coerceValue(stage, 'software development')).toBe('Software Development');
    expect(coerceValue(stage, 'Nonsense')).toBe('Nonsense'); // left for validation to reject
  });

  it('reads yes/no booleans, lowercases emails, trims text', () => {
    expect(coerceValue(field({ type: 'boolean' }), 'Yes')).toBe(true);
    expect(coerceValue(field({ type: 'boolean' }), 'no')).toBe(false);
    expect(coerceValue(field({ type: 'email' }), ' Meera@Example.COM ')).toBe('meera@example.com');
    expect(coerceValue(field({}), '  hello ')).toBe('hello');
  });
});

describe('csvCell / toCsv', () => {
  it('quotes commas, quotes and newlines', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('line1\nline2')).toBe('"line1\nline2"');
    expect(csvCell(null)).toBe('');
  });

  it('neutralises cells a spreadsheet would run as a formula', () => {
    expect(csvCell('=HYPERLINK("http://evil")')).toMatch(/^"'=/);
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('-cmd|calc')).toBe("'-cmd|calc");
    expect(csvCell('+SUM(1)')).toBe("'+SUM(1)");
  });

  it('leaves phone numbers and negative amounts alone so an export can be re-imported', () => {
    expect(csvCell('+919876543210')).toBe('+919876543210');
    expect(csvCell('-5000')).toBe('-5000');
  });

  it('writes a BOM and CRLF line endings for Excel', () => {
    const csv = toCsv([['a', 'b'], ['1', '2']]);
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv).toBe('﻿a,b\r\n1,2\r\n');
  });
});
