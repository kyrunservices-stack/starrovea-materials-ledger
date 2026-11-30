// Core ledger rules. Pure functions only: no DOM, no storage, no network.
// The same file is used by the browser app and by the shared-ledger server,
// so every calculation and validation rule exists in exactly one place.
//
// Amounts are held as BigInt counts of thousandths ("units"), never as
// floating-point numbers, so 0.1 + 0.2 is exactly 0.3 and 15-digit totals
// stay exact.

export const DECIMAL_PLACES = 3;
export const MAX_INTEGER_DIGITS = 15;
export const MAX_TITLE_LENGTH = 80;
export const MAX_GRIDS = 500;

const SCALE = 10n ** BigInt(DECIMAL_PLACES);
export const MAX_UNITS = 10n ** BigInt(MAX_INTEGER_DIGITS) * SCALE - 1n;

const ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

// ---------- numbers ----------

/** Parse operator input. Returns { units } or { error }. Never throws. */
export function parseAmount(raw) {
  const s = raw == null ? '' : String(raw).trim();
  if (s === '') return { error: 'Enter an amount.' };
  if (s.startsWith('-')) return { error: 'Negative amounts are not allowed.' };
  if (s.includes(',')) {
    return { error: 'Use digits only, with a full stop for decimals (for example 1250.5).' };
  }
  const m = /^(\d*)(?:\.(\d*))?$/.exec(s);
  if (!m || (m[1] === '' && !m[2])) return { error: 'That is not a valid number.' };
  const intPart = m[1].replace(/^0+(?=\d)/, '') || '0';
  const frac = m[2] ?? '';
  if (intPart.length > MAX_INTEGER_DIGITS) {
    return { error: `Amounts can have at most ${MAX_INTEGER_DIGITS} digits before the decimal point.` };
  }
  if (frac.length > DECIMAL_PLACES) {
    return { error: `Amounts can have at most ${DECIMAL_PLACES} decimal places.` };
  }
  const units = BigInt(intPart) * SCALE + BigInt(frac.padEnd(DECIMAL_PLACES, '0'));
  return { units };
}

/** Units -> plain canonical string, e.g. 1234500n -> "1234.5". */
export function unitsToString(units) {
  const whole = units / SCALE;
  const frac = (units % SCALE).toString().padStart(DECIMAL_PLACES, '0').replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : `${whole}`;
}

/** Units -> grouped string for reading, e.g. 1234567500n -> "1,234,567.5". */
export function formatUnits(units) {
  const [whole, frac] = unitsToString(units).split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac ? `${grouped}.${frac}` : grouped;
}

/** Format a stored canonical total string for reading. */
export function formatTotal(total) {
  const p = parseAmount(total);
  return p.error ? String(total) : formatUnits(p.units);
}

// ---------- ids and state ----------

export function newId() {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes); // works on plain http too, unlike randomUUID
  return 'g' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function initialState(now = new Date().toISOString()) {
  return {
    version: 1,
    ledgerId: newId(),
    rev: 0,
    updatedAt: now,
    grids: [{ id: newId(), title: 'Grid 1', total: '0', updatedAt: now }],
  };
}

function cleanTitle(raw) {
  // Strip control characters; keep everything else exactly as the operator typed it.
  return String(raw ?? '').replace(/[\u0000-\u001f\u007f]/g, '').slice(0, MAX_TITLE_LENGTH);
}

/**
 * Check and normalise a whole ledger (from storage, the server file or a
 * backup file). Returns a clean copy, or throws an Error explaining the problem.
 */
export function validateState(input) {
  if (!input || typeof input !== 'object' || !Array.isArray(input.grids)) {
    throw new Error('This is not a Materials Ledger file (no list of grids found).');
  }
  if (input.grids.length > MAX_GRIDS) throw new Error(`A ledger can hold at most ${MAX_GRIDS} grids.`);
  const seen = new Set();
  const grids = input.grids.map((g, i) => {
    if (!g || typeof g !== 'object') throw new Error(`Grid ${i + 1} is not valid.`);
    if (typeof g.id !== 'string' || !ID_PATTERN.test(g.id) || seen.has(g.id)) {
      throw new Error(`Grid ${i + 1} has a missing or duplicate id.`);
    }
    seen.add(g.id);
    if (typeof g.title !== 'string') throw new Error(`Grid ${i + 1} has no title.`);
    const p = parseAmount(g.total);
    if (typeof g.total !== 'string' || p.error) {
      throw new Error(`Grid ${i + 1} ("${g.title}") has an invalid total.`);
    }
    return {
      id: g.id,
      title: cleanTitle(g.title),
      total: unitsToString(p.units),
      updatedAt: typeof g.updatedAt === 'string' ? g.updatedAt : '',
    };
  });
  return {
    version: 1,
    ledgerId: typeof input.ledgerId === 'string' && ID_PATTERN.test(input.ledgerId) ? input.ledgerId : newId(),
    rev: Number.isSafeInteger(input.rev) && input.rev >= 0 ? input.rev : 0,
    updatedAt: typeof input.updatedAt === 'string' ? input.updatedAt : '',
    grids,
  };
}

// ---------- operations ----------

const fail = (error) => ({ error });

/**
 * Apply one operator action to a ledger and return { state, message } or
 * { error }. The input state is never modified. Every action touches only
 * the grid whose id it names.
 *
 * Actions:
 *   { type: 'create',   id, title }
 *   { type: 'rename',   id, title }
 *   { type: 'setTotal', id, value }
 *   { type: 'add',      id, amount }
 *   { type: 'withdraw', id, amount }
 *   { type: 'delete',   id }
 */
export function applyOp(state, op, now = new Date().toISOString()) {
  if (!op || typeof op !== 'object' || typeof op.type !== 'string') return fail('Invalid action.');
  const grids = state.grids;
  const index = grids.findIndex((g) => g.id === op.id);
  const grid = grids[index];
  const missing = 'This grid no longer exists (it may have been deleted by another operator).';

  const commit = (nextGrids, message) => ({
    state: { ...state, grids: nextGrids, rev: state.rev + 1, updatedAt: now },
    message,
  });
  const replaceGrid = (changes) => grids.map((g, i) => (i === index ? { ...g, ...changes, updatedAt: now } : g));

  switch (op.type) {
    case 'create': {
      if (typeof op.id !== 'string' || !ID_PATTERN.test(op.id) || grid) return fail('Could not create the grid (bad id).');
      if (grids.length >= MAX_GRIDS) return fail(`A ledger can hold at most ${MAX_GRIDS} grids.`);
      const title = cleanTitle(op.title);
      return commit([...grids, { id: op.id, title, total: '0', updatedAt: now }], `${title || 'Grid'} added.`);
    }
    case 'rename': {
      if (!grid) return fail(missing);
      return commit(replaceGrid({ title: cleanTitle(op.title) }), 'Title saved.');
    }
    case 'setTotal': {
      if (!grid) return fail(missing);
      const p = parseAmount(op.value);
      if (p.error) return fail(p.error);
      return commit(replaceGrid({ total: unitsToString(p.units) }), `Total set to ${formatUnits(p.units)}.`);
    }
    case 'add':
    case 'withdraw': {
      if (!grid) return fail(missing);
      const p = parseAmount(op.amount);
      if (p.error) return fail(p.error);
      if (p.units === 0n) return fail('Enter an amount greater than zero.');
      const current = parseAmount(grid.total).units;
      let next;
      if (op.type === 'add') {
        next = current + p.units;
        if (next > MAX_UNITS) {
          return fail(`Cannot add ${formatUnits(p.units)}: the total would exceed the maximum of ${formatUnits(MAX_UNITS)}.`);
        }
      } else {
        if (p.units > current) {
          return fail(`Cannot withdraw ${formatUnits(p.units)}: only ${formatUnits(current)} available.`);
        }
        next = current - p.units;
      }
      const verb = op.type === 'add' ? 'Added' : 'Withdrew';
      return commit(
        replaceGrid({ total: unitsToString(next) }),
        `${verb} ${formatUnits(p.units)}. Total is now ${formatUnits(next)}.`,
      );
    }
    case 'delete': {
      if (!grid) return fail(missing);
      return commit(grids.filter((g) => g.id !== op.id), `${grid.title || 'Untitled grid'} deleted.`);
    }
    default:
      return fail('Invalid action.');
  }
}
