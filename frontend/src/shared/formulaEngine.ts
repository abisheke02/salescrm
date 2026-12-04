// GENERATED COPY of backend/src/services/formulaEngine.ts - do not edit here.
// The form uses it to show calculated fields (GST, totals) live; the server's
// copy is the one that stores them. A backend test fails if the two drift.

/**
 * services/formulaEngine.ts - Evaluates calculated field expressions.
 *
 * Backs rule-based LEAD SCORING without a scoring engine of its own. A score is
 * a formula on the entity config:
 *
 *   formula: "IF(email != '', 20, 0) + IF(source == 'referral', 30, 0)"
 *
 * SECURITY — the rule that matters most here:
 *   NO eval(), NO Function(), NO vm. Formulas are authored in the admin UI,
 *   which makes them user input that runs on the server — the one place a lazy
 *   `eval` turns a config screen into remote code execution.
 *
 *   This is a hand-written tokenizer + recursive-descent parser producing an
 *   AST, then a walker. The only callable names are the ones in FUNCTIONS
 *   below; anything else is a parse error, not a lookup on some global object.
 *
 * Other rules
 *   - Calculated fields are READ-ONLY. Never accept one from a client payload.
 *   - A formula referencing a missing field yields null rather than throwing —
 *     a bad formula must not take the record view down.
 *   - Division by zero yields null, not Infinity, or it poisons aggregates.
 *   - Currency values are {amount, currency} objects. Unwrap before arithmetic;
 *     this exact shape silently broke four aggregation paths in the reference
 *     build (see docs/SESSION_HANDOFF.md).
 */

export class FormulaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FormulaError';
  }
}

/** Guards against a pathological formula pasted into the admin UI. */
const MAX_LENGTH = 1000;
const MAX_DEPTH = 32;

export type Value = number | string | boolean | null;

// --- tokenizer -------------------------------------------------------------

type TokenType = 'number' | 'string' | 'ident' | 'op' | 'lparen' | 'rparen' | 'comma';

interface Token {
  type: TokenType;
  value: string;
}

const OPERATORS = [
  '==',
  '!=',
  '>=',
  '<=',
  '&&',
  '||',
  '+',
  '-',
  '*',
  '/',
  '%',
  '>',
  '<',
];

export function tokenize(input: string): Token[] {
  if (input.length > MAX_LENGTH) {
    throw new FormulaError(`Formula exceeds ${MAX_LENGTH} characters`);
  }

  const tokens: Token[] = [];
  let i = 0;

  while (i < input.length) {
    const ch = input[i];

    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }

    // String literal, single or double quoted.
    if (ch === "'" || ch === '"') {
      const quote = ch;
      let value = '';
      i += 1;
      while (i < input.length && input[i] !== quote) {
        if (input[i] === '\\' && i + 1 < input.length) {
          value += input[i + 1];
          i += 2;
          continue;
        }
        value += input[i];
        i += 1;
      }
      if (i >= input.length) throw new FormulaError('Unterminated string literal');
      i += 1;
      tokens.push({ type: 'string', value });
      continue;
    }

    if (/[0-9]/.test(ch)) {
      let value = '';
      while (i < input.length && /[0-9.]/.test(input[i])) {
        value += input[i];
        i += 1;
      }
      if ((value.match(/\./g) ?? []).length > 1) {
        throw new FormulaError(`Malformed number "${value}"`);
      }
      tokens.push({ type: 'number', value });
      continue;
    }

    // Identifier: a field name or a function name. Braced {field} is accepted
    // for readability in configs.
    if (/[A-Za-z_{]/.test(ch)) {
      let value = '';
      if (ch === '{') {
        i += 1;
        while (i < input.length && input[i] !== '}') {
          value += input[i];
          i += 1;
        }
        if (i >= input.length) throw new FormulaError('Unterminated {field} reference');
        i += 1;
      } else {
        while (i < input.length && /[A-Za-z0-9_]/.test(input[i])) {
          value += input[i];
          i += 1;
        }
      }
      tokens.push({ type: 'ident', value });
      continue;
    }

    if (ch === '(') {
      tokens.push({ type: 'lparen', value: ch });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen', value: ch });
      i += 1;
      continue;
    }
    if (ch === ',') {
      tokens.push({ type: 'comma', value: ch });
      i += 1;
      continue;
    }

    const two = input.slice(i, i + 2);
    if (OPERATORS.includes(two)) {
      tokens.push({ type: 'op', value: two });
      i += 2;
      continue;
    }
    if (OPERATORS.includes(ch)) {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }

    // Anything unrecognised is refused. This is what stops `;`, backticks,
    // `[`, and every other character an injection attempt would need.
    throw new FormulaError(`Unexpected character "${ch}" in formula`);
  }

  return tokens;
}

// --- AST -------------------------------------------------------------------

type Node =
  | { kind: 'literal'; value: Value }
  | { kind: 'field'; name: string }
  | { kind: 'binary'; op: string; left: Node; right: Node }
  | { kind: 'unary'; op: string; operand: Node }
  | { kind: 'call'; name: string; args: Node[] };

/** The complete set of callable names. Not a lookup on any object. */
const FUNCTIONS = new Set([
  'IF',
  'CONCAT',
  'UPPER',
  'LOWER',
  'ROUND',
  'ABS',
  'MIN',
  'MAX',
  'LEN',
  'COALESCE',
  'NOT',
]);

const PRECEDENCE: Record<string, number> = {
  '||': 1,
  '&&': 2,
  '==': 3,
  '!=': 3,
  '>': 4,
  '<': 4,
  '>=': 4,
  '<=': 4,
  '+': 5,
  '-': 5,
  '*': 6,
  '/': 6,
  '%': 6,
};

export function parse(tokens: Token[]): Node {
  let pos = 0;
  let depth = 0;

  function peek(): Token | undefined {
    return tokens[pos];
  }

  function expect(type: TokenType): Token {
    const token = tokens[pos];
    if (!token || token.type !== type) {
      throw new FormulaError(`Expected ${type} at position ${pos}`);
    }
    pos += 1;
    return token;
  }

  function parseExpression(minPrecedence = 0): Node {
    depth += 1;
    if (depth > MAX_DEPTH) throw new FormulaError('Formula nested too deeply');

    let left = parseUnary();

    for (;;) {
      const token = peek();
      if (!token || token.type !== 'op') break;
      const precedence = PRECEDENCE[token.value];
      if (precedence === undefined || precedence < minPrecedence) break;

      pos += 1;
      const right = parseExpression(precedence + 1);
      left = { kind: 'binary', op: token.value, left, right };
    }

    depth -= 1;
    return left;
  }

  function parseUnary(): Node {
    const token = peek();
    if (token?.type === 'op' && (token.value === '-' || token.value === '+')) {
      pos += 1;
      return { kind: 'unary', op: token.value, operand: parseUnary() };
    }
    return parsePrimary();
  }

  function parsePrimary(): Node {
    const token = peek();
    if (!token) throw new FormulaError('Unexpected end of formula');

    if (token.type === 'number') {
      pos += 1;
      return { kind: 'literal', value: Number(token.value) };
    }
    if (token.type === 'string') {
      pos += 1;
      return { kind: 'literal', value: token.value };
    }
    if (token.type === 'lparen') {
      pos += 1;
      const inner = parseExpression();
      expect('rparen');
      return inner;
    }
    if (token.type === 'ident') {
      pos += 1;
      const name = token.value;

      if (peek()?.type === 'lparen') {
        if (!FUNCTIONS.has(name.toUpperCase())) {
          // The whole safety story: an unknown callable is a parse error, not
          // a property lookup on anything.
          throw new FormulaError(`Unknown function "${name}"`);
        }
        pos += 1;
        const args: Node[] = [];
        if (peek()?.type !== 'rparen') {
          for (;;) {
            args.push(parseExpression());
            if (peek()?.type === 'comma') {
              pos += 1;
              continue;
            }
            break;
          }
        }
        expect('rparen');
        return { kind: 'call', name: name.toUpperCase(), args };
      }

      if (name === 'true') return { kind: 'literal', value: true };
      if (name === 'false') return { kind: 'literal', value: false };
      if (name === 'null') return { kind: 'literal', value: null };

      return { kind: 'field', name };
    }

    throw new FormulaError(`Unexpected token "${token.value}"`);
  }

  const ast = parseExpression();
  if (pos < tokens.length) {
    throw new FormulaError(`Unexpected trailing input at position ${pos}`);
  }
  return ast;
}

// --- evaluation ------------------------------------------------------------

/** Currency values are {amount, currency}, not bare numbers. */
function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'object' && 'amount' in (value as object)) {
    const amount = Number((value as { amount: unknown }).amount);
    return Number.isNaN(amount) ? null : amount;
  }
  if (typeof value === 'boolean') return value ? 1 : 0;
  const num = Number(value);
  return Number.isNaN(num) ? null : num;
}

function truthy(value: Value): boolean {
  if (value === null) return false;
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  return value !== '';
}

function evaluateNode(node: Node, record: Record<string, unknown>): Value {
  switch (node.kind) {
    case 'literal':
      return node.value;

    case 'field': {
      const raw = record[node.name];
      // A reference to a field that does not exist is null, not an error — a
      // stale formula must not take the record view down.
      if (raw === undefined || raw === null) return null;
      if (typeof raw === 'object' && 'amount' in (raw as object)) {
        return toNumber(raw);
      }
      if (typeof raw === 'number' || typeof raw === 'boolean' || typeof raw === 'string') {
        return raw;
      }
      return String(raw);
    }

    case 'unary': {
      const operand = toNumber(evaluateNode(node.operand, record));
      if (operand === null) return null;
      return node.op === '-' ? -operand : operand;
    }

    case 'binary': {
      const left = evaluateNode(node.left, record);
      const right = evaluateNode(node.right, record);

      switch (node.op) {
        case '==':
          return left === right || String(left ?? '') === String(right ?? '');
        case '!=':
          return !(left === right || String(left ?? '') === String(right ?? ''));
        case '&&':
          return truthy(left) && truthy(right);
        case '||':
          return truthy(left) || truthy(right);
        default:
          break;
      }

      const a = toNumber(left);
      const b = toNumber(right);

      // String concatenation with + when either side is non-numeric text.
      if (node.op === '+' && (a === null || b === null)) {
        if (typeof left === 'string' || typeof right === 'string') {
          return `${left ?? ''}${right ?? ''}`;
        }
      }

      if (a === null || b === null) return null;

      switch (node.op) {
        case '+':
          return a + b;
        case '-':
          return a - b;
        case '*':
          return a * b;
        case '/':
          // Not Infinity: an Infinity poisons every aggregate downstream.
          return b === 0 ? null : a / b;
        case '%':
          return b === 0 ? null : a % b;
        case '>':
          return a > b;
        case '<':
          return a < b;
        case '>=':
          return a >= b;
        case '<=':
          return a <= b;
        default:
          throw new FormulaError(`Unsupported operator "${node.op}"`);
      }
    }

    case 'call': {
      const args = node.args.map((arg) => evaluateNode(arg, record));

      switch (node.name) {
        case 'IF':
          if (args.length !== 3) throw new FormulaError('IF takes exactly 3 arguments');
          return truthy(args[0]) ? args[1] : args[2];

        case 'NOT':
          return !truthy(args[0] ?? null);

        case 'CONCAT':
          return args.map((a) => (a === null ? '' : String(a))).join('');

        case 'UPPER':
          return String(args[0] ?? '').toUpperCase();

        case 'LOWER':
          return String(args[0] ?? '').toLowerCase();

        case 'LEN':
          return String(args[0] ?? '').length;

        case 'ABS': {
          const n = toNumber(args[0]);
          return n === null ? null : Math.abs(n);
        }

        case 'ROUND': {
          const n = toNumber(args[0]);
          if (n === null) return null;
          const places = args.length > 1 ? (toNumber(args[1]) ?? 0) : 0;
          const factor = 10 ** places;
          return Math.round(n * factor) / factor;
        }

        case 'MIN':
        case 'MAX': {
          const numbers = args.map(toNumber).filter((n): n is number => n !== null);
          if (numbers.length === 0) return null;
          return node.name === 'MIN' ? Math.min(...numbers) : Math.max(...numbers);
        }

        case 'COALESCE':
          return args.find((a) => a !== null && a !== '') ?? null;

        default:
          throw new FormulaError(`Unknown function "${node.name}"`);
      }
    }

    default:
      throw new FormulaError('Malformed expression');
  }
}

/**
 * Evaluate a formula against a record.
 *
 * Throws FormulaError for a formula that cannot be parsed — that is an admin
 * error worth surfacing. Returns null for a formula that parses but cannot be
 * computed against this record.
 */
export function evaluateFormula(
  formula: string,
  record: Record<string, unknown>,
): Value {
  const ast = parse(tokenize(formula));
  return evaluateNode(ast, record);
}

/** Compile once, evaluate many — for scoring a page of records. */
export function compileFormula(formula: string): (record: Record<string, unknown>) => Value {
  const ast = parse(tokenize(formula));
  return (record) => evaluateNode(ast, record);
}
