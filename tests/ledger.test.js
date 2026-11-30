import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyOp, parseAmount, unitsToString, formatUnits, initialState, validateState, newId, MAX_UNITS,
} from '../public/ledger.js';

function ledgerWith(...totals) {
  const s = initialState();
  s.grids = totals.map((total, i) => ({ id: `grid000${i}`, title: `G${i}`, total, updatedAt: '' }));
  return s;
}
const ok = (r) => {
  assert.equal(r.error, undefined, r.error);
  return r.state;
};
const totals = (s) => s.grids.map((g) => g.total);

test('parseAmount accepts whole numbers, decimals and 11+ digit values', () => {
  assert.equal(parseAmount('150').units, 150000n);
  assert.equal(parseAmount(' 12.5 ').units, 12500n);
  assert.equal(parseAmount('.5').units, 500n);
  assert.equal(parseAmount('007').units, 7000n);
  assert.equal(unitsToString(parseAmount('99999999999').units), '99999999999'); // 11 digits
  assert.equal(unitsToString(parseAmount('999999999999999.999').units), '999999999999999.999'); // 15 + 3
});

test('parseAmount rejects blank, invalid, negative, too long and too precise input', () => {
  for (const bad of ['', '   ', null, undefined, 'abc', '1.2.3', '1e5', '.', '+5', '12a', '0x10', 'Infinity', 'NaN']) {
    assert.ok(parseAmount(bad).error, `should reject ${JSON.stringify(bad)}`);
  }
  assert.match(parseAmount('-5').error, /Negative/);
  assert.match(parseAmount('1,000').error, /full stop/);
  assert.match(parseAmount('1234567890123456').error, /15 digits/);
  assert.match(parseAmount('1.2345').error, /3 decimal places/);
});

test('formatting is exact and readable', () => {
  assert.equal(formatUnits(parseAmount('1234567890.5').units), '1,234,567,890.5');
  assert.equal(formatUnits(0n), '0');
  assert.equal(unitsToString(parseAmount('10.500').units), '10.5');
});

test('add: total = previous + amount', () => {
  const s = ok(applyOp(ledgerWith('100'), { type: 'add', id: 'grid0000', amount: '50' }));
  assert.equal(s.grids[0].total, '150');
});

test('withdraw: total = previous - amount', () => {
  const s = ok(applyOp(ledgerWith('100'), { type: 'withdraw', id: 'grid0000', amount: '30' }));
  assert.equal(s.grids[0].total, '70');
});

test('withdrawing exactly the whole total leaves zero', () => {
  const s = ok(applyOp(ledgerWith('100'), { type: 'withdraw', id: 'grid0000', amount: '100' }));
  assert.equal(s.grids[0].total, '0');
});

test('withdrawals larger than the total are refused and nothing changes', () => {
  const before = ledgerWith('100');
  const r = applyOp(before, { type: 'withdraw', id: 'grid0000', amount: '100.001' });
  assert.match(r.error, /only 100 available/);
  assert.equal(before.grids[0].total, '100');
  assert.match(applyOp(ledgerWith('0'), { type: 'withdraw', id: 'grid0000', amount: '1' }).error, /only 0 available/);
});

test('negative, zero, blank and invalid transaction amounts are refused', () => {
  for (const type of ['add', 'withdraw']) {
    for (const amount of ['-5', '0', '0.000', '', 'ten', '1,5']) {
      const r = applyOp(ledgerWith('100'), { type, id: 'grid0000', amount });
      assert.ok(r.error, `${type} ${JSON.stringify(amount)} should fail`);
    }
  }
});

test('the add box can never reduce a total and the withdraw box can never increase it', () => {
  const add = applyOp(ledgerWith('100'), { type: 'add', id: 'grid0000', amount: '-50' });
  assert.ok(add.error);
  const wd = applyOp(ledgerWith('100'), { type: 'withdraw', id: 'grid0000', amount: '-50' });
  assert.ok(wd.error);
});

test('decimals have no floating-point error', () => {
  let s = ledgerWith('0');
  s = ok(applyOp(s, { type: 'add', id: 'grid0000', amount: '0.1' }));
  s = ok(applyOp(s, { type: 'add', id: 'grid0000', amount: '0.2' }));
  assert.equal(s.grids[0].total, '0.3');
  s = ok(applyOp(s, { type: 'withdraw', id: 'grid0000', amount: '0.3' }));
  assert.equal(s.grids[0].total, '0');
  // 1000 additions of 0.001
  for (let i = 0; i < 1000; i++) s = ok(applyOp(s, { type: 'add', id: 'grid0000', amount: '0.001' }));
  assert.equal(s.grids[0].total, '1');
});

test('large totals (11 to 15 digits) stay exact', () => {
  let s = ledgerWith('99999999999');
  s = ok(applyOp(s, { type: 'add', id: 'grid0000', amount: '1' }));
  assert.equal(s.grids[0].total, '100000000000');
  s = ok(applyOp(s, { type: 'withdraw', id: 'grid0000', amount: '0.001' }));
  assert.equal(s.grids[0].total, '99999999999.999');
  const near = ledgerWith(unitsToString(MAX_UNITS));
  assert.match(applyOp(near, { type: 'add', id: 'grid0000', amount: '0.001' }).error, /exceed the maximum/);
});

test('setTotal edits the total directly and validates it', () => {
  const s = ok(applyOp(ledgerWith('5'), { type: 'setTotal', id: 'grid0000', value: '12345678901.25' }));
  assert.equal(s.grids[0].total, '12345678901.25');
  assert.equal(ok(applyOp(s, { type: 'setTotal', id: 'grid0000', value: '0' })).grids[0].total, '0');
  for (const value of ['', '-1', 'abc']) assert.ok(applyOp(s, { type: 'setTotal', id: 'grid0000', value }).error);
});

test('every action changes only its own grid', () => {
  let s = ledgerWith('100', '200', '300');
  s = ok(applyOp(s, { type: 'add', id: 'grid0001', amount: '5' }));
  assert.deepEqual(totals(s), ['100', '205', '300']);
  s = ok(applyOp(s, { type: 'withdraw', id: 'grid0002', amount: '50' }));
  assert.deepEqual(totals(s), ['100', '205', '250']);
  s = ok(applyOp(s, { type: 'setTotal', id: 'grid0000', value: '1' }));
  assert.deepEqual(totals(s), ['1', '205', '250']);
  s = ok(applyOp(s, { type: 'rename', id: 'grid0001', title: 'Oak' }));
  assert.deepEqual(s.grids.map((g) => g.title), ['G0', 'Oak', 'G2']);
  s = ok(applyOp(s, { type: 'delete', id: 'grid0001' }));
  assert.deepEqual(totals(s), ['1', '250']);
});

test('creating grids: new grids start at zero and ids must be unique', () => {
  let s = ledgerWith('10');
  const id = newId();
  s = ok(applyOp(s, { type: 'create', id, title: 'Steel' }));
  assert.equal(s.grids.length, 2);
  assert.deepEqual({ ...s.grids[1], updatedAt: '' }, { id, title: 'Steel', total: '0', updatedAt: '' });
  assert.ok(applyOp(s, { type: 'create', id, title: 'Again' }).error);
  assert.ok(applyOp(s, { type: 'create', id: 'bad id!', title: 'X' }).error);
});

test('titles can be anything the operator types, within 80 characters', () => {
  const s = ok(applyOp(ledgerWith('0'), { type: 'rename', id: 'grid0000', title: 'Red Brick — Yard 2 (pallets) £' }));
  assert.equal(s.grids[0].title, 'Red Brick — Yard 2 (pallets) £');
  const long = ok(applyOp(s, { type: 'rename', id: 'grid0000', title: 'x'.repeat(200) }));
  assert.equal(long.grids[0].title.length, 80);
});

test('actions on a grid that no longer exists are refused', () => {
  for (const op of [
    { type: 'add', id: 'gone00000', amount: '1' },
    { type: 'withdraw', id: 'gone00000', amount: '1' },
    { type: 'setTotal', id: 'gone00000', value: '1' },
    { type: 'rename', id: 'gone00000', title: 'x' },
    { type: 'delete', id: 'gone00000' },
  ]) assert.match(applyOp(ledgerWith('1'), op).error, /no longer exists/);
  assert.ok(applyOp(ledgerWith('1'), { type: 'explode', id: 'grid0000' }).error);
  assert.ok(applyOp(ledgerWith('1'), null).error);
});

test('applyOp never mutates the state it is given, and bumps the revision', () => {
  const s = ledgerWith('100');
  const frozen = JSON.stringify(s);
  const r = applyOp(s, { type: 'add', id: 'grid0000', amount: '1' });
  assert.equal(JSON.stringify(s), frozen);
  assert.equal(r.state.rev, s.rev + 1);
});

test('validateState accepts a good backup and rejects damaged ones', () => {
  const s = ledgerWith('1.50', '2');
  const v = validateState(JSON.parse(JSON.stringify(s)));
  assert.deepEqual(totals(v), ['1.5', '2']);
  assert.throws(() => validateState({}), /not a Materials Ledger/);
  assert.throws(() => validateState({ grids: [{ id: 'grid0000', title: 'a', total: '-1' }] }), /invalid total/);
  assert.throws(() => validateState({ grids: [{ id: 'grid0000', title: 'a', total: 5 }] }), /invalid total/);
  assert.throws(() => validateState({ grids: [
    { id: 'grid0000', title: 'a', total: '1' }, { id: 'grid0000', title: 'b', total: '1' },
  ] }), /duplicate/);
});
