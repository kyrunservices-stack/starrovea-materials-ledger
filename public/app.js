// User interface. All arithmetic and validation lives in ledger.js;
// all saving lives in storage.js.

import { parseAmount, formatTotal, newId, validateState } from './ledger.js';
import { createStore } from './storage.js';

const $ = (sel) => document.querySelector(sel);
const gridsEl = $('#grids');
const template = $('#grid-template');
const views = new Map(); // grid id -> view object
let store;
let state;

// ---------------------------------------------------------------- helpers

const findGrid = (id) => state.grids.find((g) => g.id === id);
const displayTitle = (g) => (g.title.trim() ? g.title : 'Untitled grid');

let announceTimer;
function announce(text, kind = 'ok') {
  const el = $('#announce');
  el.textContent = text;
  el.className = `announce ${kind}`;
  clearTimeout(announceTimer);
  if (kind === 'ok') announceTimer = setTimeout(() => { el.textContent = ''; }, 6000);
}

function showMessage(v, text, kind) {
  v.msg.textContent = text;
  v.msg.className = `message ${kind}`;
  clearTimeout(v.msgTimer);
  if (kind === 'ok') v.msgTimer = setTimeout(() => { v.msg.textContent = ''; }, 8000);
}

function flash(v, kind) {
  v.totalBox.classList.remove('flash-add', 'flash-withdraw', 'flash-set');
  void v.totalBox.offsetWidth; // restart the animation
  v.totalBox.classList.add(`flash-${kind}`);
}

function setInvalid(input, invalid) {
  if (invalid) input.setAttribute('aria-invalid', 'true');
  else input.removeAttribute('aria-invalid');
}

/** Run one ledger action through the store and redraw. */
async function run(op) {
  const result = await store.apply(op);
  if (result.state) {
    state = result.state;
    render();
  }
  return result;
}

// Typing in a title or total saves straight away in local mode and after a
// short pause in shared mode (so the server is not hit on every keystroke).
function schedule(v, key, fn) {
  cancel(v, key);
  if (!store.debounceMs) {
    v.pending[key] = fn();
    return;
  }
  v.timers[key] = setTimeout(() => {
    delete v.timers[key];
    v.pending[key] = fn();
  }, store.debounceMs);
  v.flushers[key] = fn;
}
function cancel(v, key) {
  clearTimeout(v.timers[key]);
  delete v.timers[key];
  delete v.flushers[key];
}
async function flush(v, key) {
  if (v.timers[key]) {
    const fn = v.flushers[key];
    cancel(v, key);
    v.pending[key] = fn();
  }
  await v.pending[key];
}

// ---------------------------------------------------------------- dialogs

function confirmDialog(title, body, okLabel) {
  const d = $('#confirm-dialog');
  $('#confirm-title').textContent = title;
  $('#confirm-body').textContent = body;
  $('#confirm-ok').textContent = okLabel;
  d.returnValue = '';
  d.showModal();
  return new Promise((resolve) => {
    d.addEventListener('close', () => resolve(d.returnValue === 'confirm'), { once: true });
  });
}

let codePromise = null;
function askCode(hint) {
  if (codePromise) return codePromise;
  const d = $('#code-dialog');
  const input = $('#code-input');
  if (hint) $('#code-hint').textContent = hint;
  input.value = '';
  d.showModal();
  codePromise = new Promise((resolve) => {
    d.addEventListener('close', () => {
      codePromise = null;
      resolve(input.value.trim());
    }, { once: true });
  });
  return codePromise;
}
// The access code cannot be skipped with Escape.
$('#code-dialog').addEventListener('cancel', (e) => e.preventDefault());

// ---------------------------------------------------------------- grid view

function createView(id) {
  const root = template.content.firstElementChild.cloneNode(true);
  const q = (sel) => root.querySelector(sel);
  for (const el of root.querySelectorAll('[data-id]')) el.id = `${id}-${el.dataset.id}`;
  for (const el of root.querySelectorAll('[data-for]')) el.htmlFor = `${id}-${el.dataset.for}`;

  const v = {
    id,
    root,
    title: q('.grid-title'),
    total: q('.total-input'),
    readout: q('.readout'),
    totalBox: q('.box-total'),
    withdrawForm: q('.box-withdraw'),
    withdrawInput: q('.box-withdraw .num'),
    addForm: q('.box-add'),
    addInput: q('.box-add .num'),
    msg: q('.message'),
    del: q('.delete-btn'),
    timers: {},
    flushers: {},
    pending: {},
    totalAtFocus: null,
  };

  // Title: saved as the operator types.
  v.title.addEventListener('input', () => {
    schedule(v, 'title', () => run({ type: 'rename', id, title: v.title.value }).then((r) => {
      if (r.error) showMessage(v, r.error, 'error');
    }));
  });
  v.title.addEventListener('blur', () => flush(v, 'title'));
  v.title.addEventListener('keydown', (e) => { if (e.key === 'Enter') v.title.blur(); });

  // Total: any valid amount the operator types is saved immediately.
  v.total.addEventListener('focus', () => { v.totalAtFocus = findGrid(id)?.total ?? null; });
  v.total.addEventListener('input', () => {
    const raw = v.total.value;
    if (raw.trim() === '') { cancel(v, 'total'); setInvalid(v.total, false); return; }
    const p = parseAmount(raw);
    if (p.error) {
      cancel(v, 'total');
      setInvalid(v.total, true);
      showMessage(v, `Total not saved: ${p.error}`, 'error');
      return;
    }
    setInvalid(v.total, false);
    if (v.msg.classList.contains('error')) v.msg.textContent = '';
    schedule(v, 'total', () => run({ type: 'setTotal', id, value: raw }).then((r) => {
      if (r.error) showMessage(v, r.error, 'error');
    }));
  });
  v.total.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); commitTotal(v); }
  });
  v.total.addEventListener('blur', () => commitTotal(v));

  // Withdraw and Add.
  v.withdrawForm.addEventListener('submit', (e) => { e.preventDefault(); transact(v, 'withdraw', v.withdrawInput); });
  v.addForm.addEventListener('submit', (e) => { e.preventDefault(); transact(v, 'add', v.addInput); });
  for (const input of [v.withdrawInput, v.addInput]) {
    input.addEventListener('input', () => setInvalid(input, false));
  }

  v.del.addEventListener('click', () => deleteGrid(v));
  return v;
}

async function commitTotal(v) {
  const g = findGrid(v.id);
  if (!g) return;
  const raw = v.total.value;
  const p = parseAmount(raw);
  if (p.error) {
    cancel(v, 'total');
    await v.pending.total;
    const saved = findGrid(v.id)?.total ?? g.total;
    v.total.value = saved;
    setInvalid(v.total, false);
    showMessage(v, `Total not changed (${p.error}) It is still ${formatTotal(saved)}.`, 'error');
    v.totalAtFocus = saved;
    return;
  }
  await flush(v, 'total');
  const after = findGrid(v.id);
  if (!after) return;
  v.total.value = after.total; // tidy display, e.g. "007.50" -> "7.5"
  if (v.totalAtFocus !== null && after.total !== v.totalAtFocus) {
    showMessage(v, `Total set to ${formatTotal(after.total)}. Saved.`, 'ok');
    flash(v, 'set');
  }
  v.totalAtFocus = after.total;
}

async function transact(v, type, input) {
  await flush(v, 'total'); // finish any half-saved direct edit first
  const result = await run({ type, id: v.id, amount: input.value });
  if (result.error) {
    setInvalid(input, true);
    showMessage(v, result.error, 'error');
    input.focus();
    return;
  }
  input.value = '';
  setInvalid(input, false);
  showMessage(v, result.message, 'ok');
  flash(v, type);
}

async function deleteGrid(v) {
  const g = findGrid(v.id);
  if (!g) return;
  const name = displayTitle(g);
  const ok = await confirmDialog(
    `Delete “${name}”?`,
    `This permanently removes this grid and its total of ${formatTotal(g.total)}. It cannot be undone.`,
    'Delete grid',
  );
  if (!ok) return;
  const result = await run({ type: 'delete', id: v.id });
  if (result.error) {
    showMessage(v, result.error, 'error');
    return;
  }
  announce(`“${name}” deleted.`);
  document.querySelector('[data-action="add-grid"]').focus();
}

function updateView(v, g) {
  v.root.setAttribute('aria-label', displayTitle(g));
  v.del.setAttribute('aria-label', `Delete grid ${displayTitle(g)}`);
  // Never overwrite a box while the operator is typing in it.
  if (document.activeElement !== v.title && v.title.value !== g.title) v.title.value = g.title;
  if (document.activeElement !== v.total && v.total.value !== g.total) v.total.value = g.total;
  // Grouped readout (e.g. 12,345,678,901) only when it adds something.
  const grouped = formatTotal(g.total);
  v.readout.textContent = grouped === g.total ? '' : grouped;
}

function render() {
  $('#loading').hidden = true;
  let prev = null;
  const seen = new Set();
  for (const g of state.grids) {
    seen.add(g.id);
    let v = views.get(g.id);
    if (!v) {
      v = createView(g.id);
      views.set(g.id, v);
    }
    updateView(v, g);
    const want = prev ? prev.root.nextElementSibling : gridsEl.firstElementChild;
    if (want !== v.root) gridsEl.insertBefore(v.root, want);
    prev = v;
  }
  for (const [id, v] of views) {
    if (!seen.has(id)) {
      v.root.remove();
      views.delete(id);
    }
  }
  $('#empty').hidden = state.grids.length > 0;
}

function renderMode() {
  const m = store.describe();
  $('#mode').className = `mode ${m.kind}`;
  $('#mode-label').textContent = m.label;
  $('#mode-detail').textContent = m.detail;
}

// ---------------------------------------------------------------- toolbar

async function addGrid() {
  const used = new Set(state.grids.map((g) => g.title));
  let n = state.grids.length + 1;
  while (used.has(`Grid ${n}`)) n += 1;
  const id = newId();
  const title = `Grid ${n}`;
  const result = await run({ type: 'create', id, title });
  if (result.error) {
    announce(result.error, 'error');
    return;
  }
  announce(`${title} added. Type a name for it.`);
  const v = views.get(id);
  v.root.scrollIntoView({ behavior: 'smooth', block: 'center' });
  v.title.focus({ preventScroll: true });
  v.title.select();
}

function exportBackup() {
  const data = { app: 'House Of Starrovea Materials Ledger', exportedAt: new Date().toISOString(), ...state };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `starrovea-ledger-backup-${stamp}.json`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  announce(`Backup downloaded (${state.grids.length} grid${state.grids.length === 1 ? '' : 's'}).`);
}

async function importBackup(file) {
  let next;
  try {
    next = validateState(JSON.parse(await file.text()));
  } catch (err) {
    announce(`Backup not restored: ${err instanceof SyntaxError ? 'the file is not a valid backup.' : err.message}`, 'error');
    return;
  }
  const where = store.kind === 'shared' ? ' for every operator' : '';
  const ok = await confirmDialog(
    'Restore from backup?',
    `This replaces all ${state.grids.length} current grid(s)${where} with the ${next.grids.length} grid(s) in “${file.name}”. It cannot be undone. Download a backup first if you may need the current totals.`,
    'Replace all grids',
  );
  if (!ok) return;
  const result = await store.replace(next);
  if (result.error) {
    announce(result.error, 'error');
    return;
  }
  state = result.state;
  render();
  announce(`Backup restored: ${state.grids.length} grid(s).`);
}

for (const btn of document.querySelectorAll('[data-action="add-grid"]')) btn.addEventListener('click', addGrid);
$('#export-btn').addEventListener('click', exportBackup);
$('#import-input').addEventListener('change', (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (file) importBackup(file);
});

// ---------------------------------------------------------------- start

(async () => {
  store = await createStore({
    onChange: (next) => { state = next; render(); },
    onStatus: () => renderMode(),
    askCode,
  });
  state = store.getState();
  render();
  renderMode();
})();

// Send any edit still waiting out its typing pause before the page closes.
window.addEventListener('pagehide', () => {
  for (const v of views.values()) {
    flush(v, 'title');
    flush(v, 'total');
  }
});

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  // Lets operators install the app and open it offline.
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
