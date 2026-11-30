// Where the ledger is saved. Two interchangeable stores share one interface:
//
//   getState()        -> current ledger
//   apply(op)         -> Promise<{ state, message } | { error, state? }>
//   replace(state)    -> Promise<{ state } | { error }>   (restore from backup)
//   describe()        -> { kind, label, detail }
//   debounceMs        -> how long to wait while the operator is still typing
//
// LocalStore  : saves in this browser only (localStorage). Not shared.
// RemoteStore : saves on the shared-ledger server (server.js run with an
//               access code). Every operator sees the same totals.
//
// The app picks RemoteStore automatically when the page is served by a
// server running in shared mode; otherwise it uses LocalStore.

import { applyOp, initialState, validateState } from './ledger.js';

const LOCAL_KEY = 'starrovea-ledger-v1';
const SHARED_CACHE_KEY = 'starrovea-ledger-shared-cache-v1';
const CODE_KEY = 'starrovea-ledger-access-code';

function safeGet(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function safeSet(key, value) {
  try { localStorage.setItem(key, value); return true; } catch { return false; }
}

export async function createStore(handlers) {
  let config = null;
  try {
    // Give up quickly on a slow or patchy connection rather than leave the
    // operator looking at "Loading ledger…".
    const res = await fetch('api/config', { cache: 'no-store', signal: AbortSignal.timeout(3000) });
    if (res.ok) config = await res.json();
  } catch {
    // Opened from a static host, a file, or offline: local mode.
  }
  if (config && config.mode === 'shared') return new RemoteStore(handlers).start();
  return new LocalStore(handlers).start();
}

// ---------------------------------------------------------------- local

class LocalStore {
  constructor(handlers) {
    this.h = handlers;
    this.kind = 'local';
    this.debounceMs = 0;
    this.problem = '';
  }

  start() {
    this.state = this.read();
    if (!safeGet(LOCAL_KEY) && !this.write(this.state)) {
      this.problem = 'This browser is not allowing the ledger to be saved (private browsing or storage blocked). Changes will be lost when the page closes.';
    }
    // Keep several open tabs of the app in step with each other.
    window.addEventListener('storage', (e) => {
      if (e.key === LOCAL_KEY) {
        this.state = this.read();
        this.h.onChange(this.state);
      }
    });
    // Ask the browser not to clear this site's data under storage pressure.
    navigator.storage?.persist?.().catch(() => {});
    return this;
  }

  read() {
    const raw = safeGet(LOCAL_KEY);
    if (!raw) return this.state ?? initialState();
    try {
      return validateState(JSON.parse(raw));
    } catch {
      // Never silently overwrite unreadable data: keep a copy aside first.
      safeSet(`${LOCAL_KEY}-unreadable-${Date.now()}`, raw);
      this.problem = 'Saved data in this browser could not be read. A copy was kept aside and a fresh ledger was started.';
      const fresh = initialState();
      this.write(fresh);
      return fresh;
    }
  }

  write(state) {
    return safeSet(LOCAL_KEY, JSON.stringify(state));
  }

  getState() {
    return this.state;
  }

  async apply(op) {
    // Always start from what is actually saved, in case another tab changed it.
    const current = this.read();
    const result = applyOp(current, op);
    if (result.error) return { ...result, state: current };
    if (!this.write(result.state)) {
      return { error: 'Not saved: this browser’s storage is blocked or full.', state: current };
    }
    this.state = result.state;
    return result;
  }

  async replace(next) {
    const current = this.read();
    const state = { ...validateState(next), ledgerId: current.ledgerId, rev: current.rev + 1, updatedAt: new Date().toISOString() };
    if (!this.write(state)) return { error: 'Not restored: this browser’s storage is blocked or full.' };
    this.state = state;
    return { state };
  }

  describe() {
    return {
      kind: this.problem ? 'warning' : 'local',
      label: 'Saved on this device only',
      detail: this.problem ||
        'Totals are saved automatically in this browser and survive closing and refreshing. ' +
        'Other devices and other operators do not see them. Use “Download backup” regularly.',
    };
  }
}

// ---------------------------------------------------------------- shared

class RemoteStore {
  constructor(handlers) {
    this.h = handlers;
    this.kind = 'shared';
    this.debounceMs = 400;
    this.code = safeGet(CODE_KEY) || '';
    this.online = true;
    this.state = null;
  }

  async start() {
    await this.load(true);
    setInterval(() => this.load(false), 3000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.load(false); });
    window.addEventListener('online', () => this.load(false));
    return this;
  }

  setOnline(online) {
    if (online !== this.online) {
      this.online = online;
      this.h.onStatus?.();
    }
  }

  async request(method, path, body) {
    for (;;) {
      let res;
      try {
        res = await fetch(path, {
          method,
          cache: 'no-store',
          // Small single actions finish even if the page is closing.
          // (Not for backup restores: keepalive bodies are capped at 64 KB.)
          keepalive: path === 'api/op',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.code}` },
          body: body ? JSON.stringify(body) : undefined,
        });
      } catch {
        this.setOnline(false);
        return { networkError: true };
      }
      if (res.status === 401) {
        this.code = await this.h.askCode(this.code ? 'That access code was not accepted. Please try again.' : '');
        safeSet(CODE_KEY, this.code);
        continue;
      }
      this.setOnline(true);
      let data = null;
      try { data = await res.json(); } catch { /* empty or non-JSON body */ }
      return { status: res.status, data };
    }
  }

  // Only move forward: ignore a response older than what we already show.
  accept(next) {
    if (!next) return false;
    const cur = this.state;
    if (cur && next.ledgerId === cur.ledgerId && next.rev <= cur.rev) return false;
    this.state = next;
    safeSet(SHARED_CACHE_KEY, JSON.stringify(next));
    return true;
  }

  async load(initial) {
    const r = await this.request('GET', 'api/ledger');
    if (r.networkError) {
      if (initial) {
        let cached = null;
        try { cached = validateState(JSON.parse(safeGet(SHARED_CACHE_KEY))); } catch { /* none */ }
        this.state = cached ?? { ...initialState(), grids: [] };
      }
      return;
    }
    if (r.status === 200 && r.data?.state && this.accept(r.data.state) && !initial) {
      this.h.onChange(this.state);
    }
  }

  getState() {
    return this.state;
  }

  async apply(op) {
    const r = await this.request('POST', 'api/op', { op });
    if (r.networkError) {
      return { error: 'Not saved: cannot reach the shared ledger server. Check the connection and try again.', state: this.state };
    }
    this.accept(r.data?.state);
    if (r.status !== 200) return { error: r.data?.error || `Not saved: server error (${r.status}).`, state: this.state };
    return { state: this.state, message: r.data.message };
  }

  async replace(next) {
    const r = await this.request('POST', 'api/replace', { state: validateState(next) });
    if (r.networkError) return { error: 'Not restored: cannot reach the shared ledger server.' };
    if (r.status !== 200) return { error: r.data?.error || `Not restored: server error (${r.status}).` };
    this.accept(r.data.state);
    return { state: this.state };
  }

  describe() {
    if (!this.online) {
      return {
        kind: 'warning',
        label: 'Shared ledger: OFFLINE',
        detail: 'Cannot reach the ledger server. Showing the last totals received. Changes cannot be saved until the connection returns.',
      };
    }
    return {
      kind: 'shared',
      label: 'Shared ledger: connected',
      detail: 'Changes are saved on the ledger server and appear for every operator within a few seconds.',
    };
  }
}
