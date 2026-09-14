import { describe, expect, it, vi } from 'vitest';
import {
  compileFormula,
  evaluateFormula,
  FormulaError,
} from '../../src/services/formulaEngine.js';

const lead = {
  full_name: 'Meera',
  email: 'meera@example.com',
  source: 'referral',
  budget_min: 500,
  budget_max: 1500,
  deal_value: { amount: 2000, currency: 'INR' },
  win_probability: 40,
  active: true,
  empty_string: '',
};

describe('arithmetic', () => {
  it('evaluates basic maths with correct precedence', () => {
    expect(evaluateFormula('2 + 3 * 4', {})).toBe(14);
    expect(evaluateFormula('(2 + 3) * 4', {})).toBe(20);
  });

  it('reads fields from the record', () => {
    expect(evaluateFormula('budget_max - budget_min', lead)).toBe(1000);
  });

  it('supports the braced {field} form', () => {
    expect(evaluateFormula('{budget_min} + 1', lead)).toBe(501);
  });

  it('handles unary minus', () => {
    expect(evaluateFormula('-budget_min', lead)).toBe(-500);
  });

  it('computes a weighted value the way the reference build does', () => {
    expect(evaluateFormula('deal_value * win_probability / 100', lead)).toBe(800);
  });
});

describe('currency objects', () => {
  it('unwraps {amount, currency} rather than producing NaN', () => {
    expect(evaluateFormula('deal_value + 1', lead)).toBe(2001);
  });

  it('unwraps on both sides of a comparison', () => {
    expect(evaluateFormula('deal_value > 1999', lead)).toBe(true);
  });
});

describe('division by zero', () => {
  it('returns null, never Infinity — Infinity poisons aggregates', () => {
    expect(evaluateFormula('10 / 0', {})).toBeNull();
    expect(evaluateFormula('10 % 0', {})).toBeNull();
  });
});

describe('missing fields', () => {
  it('returns null instead of throwing, so a stale formula cannot break a page', () => {
    expect(evaluateFormula('ghost_field', lead)).toBeNull();
    expect(evaluateFormula('ghost_field + 1', lead)).toBeNull();
  });

  it('still lets IF branch on a missing field', () => {
    expect(evaluateFormula("IF(ghost_field != '', 10, 0)", lead)).toBe(0);
  });
});

describe('comparison and logic', () => {
  it('compares strings', () => {
    expect(evaluateFormula("source == 'referral'", lead)).toBe(true);
    expect(evaluateFormula("source == 'walk_in'", lead)).toBe(false);
  });

  it('supports != , && and ||', () => {
    expect(evaluateFormula("email != ''", lead)).toBe(true);
    expect(evaluateFormula("source == 'referral' && budget_min > 100", lead)).toBe(true);
    expect(evaluateFormula("source == 'nope' || budget_min > 100", lead)).toBe(true);
  });

  it('treats an empty string as falsy', () => {
    expect(evaluateFormula("IF(empty_string != '', 1, 0)", lead)).toBe(0);
  });
});

describe('functions', () => {
  it('IF returns the right branch', () => {
    expect(evaluateFormula("IF(budget_min > 100, 'big', 'small')", lead)).toBe('big');
  });

  it('CONCAT joins values', () => {
    expect(evaluateFormula("CONCAT(full_name, ' - ', source)", lead)).toBe(
      'Meera - referral',
    );
  });

  it('UPPER, LOWER and LEN', () => {
    expect(evaluateFormula('UPPER(full_name)', lead)).toBe('MEERA');
    expect(evaluateFormula('LOWER(full_name)', lead)).toBe('meera');
    expect(evaluateFormula('LEN(full_name)', lead)).toBe(5);
  });

  it('ROUND with and without places', () => {
    expect(evaluateFormula('ROUND(10 / 3, 2)', {})).toBe(3.33);
    expect(evaluateFormula('ROUND(10 / 3)', {})).toBe(3);
  });

  it('MIN, MAX, ABS, COALESCE, NOT', () => {
    expect(evaluateFormula('MIN(5, 2, 9)', {})).toBe(2);
    expect(evaluateFormula('MAX(5, 2, 9)', {})).toBe(9);
    expect(evaluateFormula('ABS(0 - 7)', {})).toBe(7);
    expect(evaluateFormula('COALESCE(ghost, full_name)', lead)).toBe('Meera');
    expect(evaluateFormula('NOT(1 > 2)', {})).toBe(true);
  });

  it('is case-insensitive on function names', () => {
    expect(evaluateFormula("if(1 > 0, 'y', 'n')", {})).toBe('y');
  });

  it('rejects IF with the wrong argument count', () => {
    expect(() => evaluateFormula('IF(1, 2)', {})).toThrow(/exactly 3/);
  });
});

describe('the real lead-scoring formula from general-lead.yaml', () => {
  const formula =
    "IF(email != '', 20, 0) + IF(source == 'referral', 30, 0) + IF(source == 'web_form', 15, 0)";

  it('scores a referral with an email at 50', () => {
    expect(evaluateFormula(formula, lead)).toBe(50);
  });

  it('scores a web-form lead without an email at 15', () => {
    expect(evaluateFormula(formula, { source: 'web_form', email: '' })).toBe(15);
  });

  it('scores an empty lead at 0', () => {
    expect(evaluateFormula(formula, {})).toBe(0);
  });
});

// --- security --------------------------------------------------------------

describe('SECURITY: a formula cannot execute arbitrary code', () => {
  it('refuses a statement separator', () => {
    expect(() => evaluateFormula('1; process.exit(1)', {})).toThrow(FormulaError);
  });

  it('refuses property access, so no globals are reachable', () => {
    expect(() => evaluateFormula('process.env', {})).toThrow(FormulaError);
    expect(() => evaluateFormula('constructor.constructor', {})).toThrow(FormulaError);
  });

  it('refuses bracket access', () => {
    expect(() => evaluateFormula("global['process']", {})).toThrow(FormulaError);
  });

  it('refuses backticks and template syntax', () => {
    expect(() => evaluateFormula('`${1}`', {})).toThrow(FormulaError);
  });

  it('refuses an unknown function rather than looking it up anywhere', () => {
    expect(() => evaluateFormula('require("fs")', {})).toThrow(/Unknown function/);
    expect(() => evaluateFormula('alert(1)', {})).toThrow(/Unknown function/);
    expect(() => evaluateFormula('eval("1+1")', {})).toThrow(/Unknown function/);
  });

  it('treats a bare unknown identifier as a null field, not a global', () => {
    expect(evaluateFormula('process', {})).toBeNull();
    expect(evaluateFormula('globalThis', {})).toBeNull();
  });

  it('does not invoke a function even if the record contains one', () => {
    const spy = vi.fn();
    expect(evaluateFormula('danger', { danger: spy })).toBe(String(spy));
    expect(spy).not.toHaveBeenCalled();
  });

  it('caps formula length', () => {
    expect(() => evaluateFormula('1+'.repeat(600) + '1', {})).toThrow(/exceeds/);
  });

  it('caps nesting depth rather than blowing the stack', () => {
    const deep = '('.repeat(60) + '1' + ')'.repeat(60);
    expect(() => evaluateFormula(deep, {})).toThrow(/nested too deeply/);
  });

  it('rejects trailing garbage instead of silently ignoring it', () => {
    expect(() => evaluateFormula('1 + 1 rm', {})).toThrow(/trailing input/);
  });

  it('rejects an unterminated string', () => {
    expect(() => evaluateFormula("'unclosed", {})).toThrow(/Unterminated/);
  });
});

describe('compileFormula', () => {
  it('parses once and evaluates many times', () => {
    const score = compileFormula("IF(source == 'referral', 30, 0)");
    expect(score({ source: 'referral' })).toBe(30);
    expect(score({ source: 'walk_in' })).toBe(0);
  });

  it('throws at compile time for a bad formula, not per record', () => {
    expect(() => compileFormula('1 +')).toThrow(FormulaError);
  });
});
