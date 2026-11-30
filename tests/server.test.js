// Shared-mode server: runs a real server on a random local port with a
// temporary data file. No external network.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createLedgerServer } from '../server.js';

const CODE = 'test-code-1234';
let dir;
let dataFile;

function start(passcode = CODE) {
  const server = createLedgerServer({ passcode, dataFile });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    resolve({ server, base: `http://127.0.0.1:${server.address().port}` });
  }));
}
const stop = (server) => new Promise((r) => server.close(r));

async function call(base, method, route, body, code = CODE) {
  const res = await fetch(`${base}/api/${route}`, {
    method,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${code}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json() };
}

before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-test-'));
  dataFile = path.join(dir, 'ledger.json');
});
after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('local mode reports local and exposes no ledger API', async () => {
  const { server, base } = await start('');
  try {
    assert.deepEqual((await call(base, 'GET', 'config')).data, { mode: 'local' });
    assert.equal((await call(base, 'GET', 'ledger')).status, 404);
    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /House Of Starrovea Materials Ledger/);
    assert.equal((await fetch(`${base}/..%2fserver.js`)).status, 403);
  } finally {
    await stop(server);
  }
});

test('shared mode: access code, operations, isolation and persistence across restart', async () => {
  let { server, base } = await start();
  let gridId;
  try {
    assert.deepEqual((await call(base, 'GET', 'config')).data, { mode: 'shared' });
    assert.equal((await call(base, 'GET', 'ledger', null, 'wrong-code')).status, 401);
    assert.equal((await call(base, 'POST', 'op', { op: { type: 'delete', id: 'x' } }, '')).status, 401);

    let r = await call(base, 'GET', 'ledger');
    assert.equal(r.status, 200);
    gridId = r.data.state.grids[0].id;

    r = await call(base, 'POST', 'op', { op: { type: 'create', id: 'second0001', title: 'Sand' } });
    assert.equal(r.status, 200);
    r = await call(base, 'POST', 'op', { op: { type: 'setTotal', id: gridId, value: '1000' } });
    r = await call(base, 'POST', 'op', { op: { type: 'add', id: 'second0001', amount: '5.5' } });
    assert.equal(r.data.message, 'Added 5.5. Total is now 5.5.');

    // Ten operators withdrawing at the same moment: every one is applied.
    const results = await Promise.all(Array.from({ length: 10 }, () =>
      call(base, 'POST', 'op', { op: { type: 'withdraw', id: gridId, amount: '10' } })));
    assert.ok(results.every((x) => x.status === 200));

    r = await call(base, 'POST', 'op', { op: { type: 'withdraw', id: gridId, amount: '901' } });
    assert.equal(r.status, 422);
    assert.match(r.data.error, /only 900 available/);

    r = await call(base, 'GET', 'ledger');
    assert.deepEqual(r.data.state.grids.map((g) => g.total), ['900', '5.5']);
  } finally {
    await stop(server);
  }

  // Restart: totals are still there.
  ({ server, base } = await start());
  try {
    const r = await call(base, 'GET', 'ledger');
    assert.deepEqual(r.data.state.grids.map((g) => [g.title, g.total]), [['Grid 1', '900'], ['Sand', '5.5']]);
    assert.ok(fs.readdirSync(path.join(dir, 'backups')).length >= 1);
  } finally {
    await stop(server);
  }
});

test('shared mode: restore from backup replaces the ledger and rejects bad files', async () => {
  const { server, base } = await start();
  try {
    let r = await call(base, 'POST', 'replace', { state: { grids: [{ id: 'restored01', title: 'Lime', total: '42' }] } });
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.state.grids.map((g) => g.total), ['42']);
    r = await call(base, 'POST', 'replace', { state: { grids: [{ id: 'restored01', title: 'Lime', total: '-4' }] } });
    assert.equal(r.status, 422);
    r = await call(base, 'GET', 'ledger');
    assert.deepEqual(r.data.state.grids.map((g) => g.total), ['42']);
  } finally {
    await stop(server);
  }
});

test('server refuses a short access code and a damaged data file', () => {
  assert.throws(() => createLedgerServer({ passcode: 'short', dataFile }), /at least 8/);
  const bad = path.join(dir, 'bad.json');
  fs.writeFileSync(bad, '{not json');
  assert.throws(() => createLedgerServer({ passcode: CODE, dataFile: bad }), /Cannot read/);
  assert.equal(fs.readFileSync(bad, 'utf8'), '{not json'); // left untouched
});
