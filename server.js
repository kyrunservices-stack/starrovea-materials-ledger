#!/usr/bin/env node
// House Of Starrovea Materials Ledger: app server (no dependencies, Node 18+).
//
//   node server.js
//       Serves the app. Each browser keeps its own totals (local mode).
//
//   LEDGER_PASSCODE="a-long-code" node server.js
//       Shared mode: one ledger stored on this computer in data/ledger.json.
//       Every operator who opens the link and enters the code sees and
//       changes the same totals.
//
// Settings (environment variables):
//   PORT               default 8080
//   HOST               default 127.0.0.1 (local mode) or 0.0.0.0 (shared mode)
//   LEDGER_PASSCODE    turns on shared mode (at least 8 characters)
//   LEDGER_DATA_FILE   default ./data/ledger.json

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { applyOp, initialState, validateState } from './public/ledger.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
const MAX_BODY = 2 * 1024 * 1024;
const BACKUP_DAYS = 30;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; " +
    "manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
};

// ---------------------------------------------------------------- storage

class LedgerFile {
  constructor(file) {
    this.file = file;
    this.backupDir = path.join(path.dirname(file), 'backups');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (fs.existsSync(file)) {
      // Refuse to start on a damaged file rather than overwrite it.
      try {
        this.state = validateState(JSON.parse(fs.readFileSync(file, 'utf8')));
      } catch (err) {
        throw new Error(`Cannot read ${file}: ${err.message}. Fix or restore the file (see data/backups) and start again.`);
      }
    } else {
      this.state = initialState();
      this.save(this.state);
    }
  }

  // Atomic write: a crash mid-save can never leave a half-written ledger.
  save(state) {
    const json = JSON.stringify(state, null, 2);
    const tmp = `${this.file}.${process.pid}.tmp`;
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeSync(fd, json);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, this.file);
    this.state = state;
    this.dailyBackup(json);
  }

  dailyBackup(json) {
    try {
      fs.mkdirSync(this.backupDir, { recursive: true });
      const day = new Date().toISOString().slice(0, 10);
      fs.writeFileSync(path.join(this.backupDir, `ledger-${day}.json`), json);
      const files = fs.readdirSync(this.backupDir).filter((f) => /^ledger-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
      for (const old of files.slice(0, Math.max(0, files.length - BACKUP_DAYS))) {
        fs.unlinkSync(path.join(this.backupDir, old));
      }
    } catch (err) {
      console.error('Daily backup failed:', err.message);
    }
  }
}

// ---------------------------------------------------------------- http

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  res.end(body);
}
function sendJson(res, status, data) {
  send(res, status, JSON.stringify(data), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('Request too large.'), { status: 413 }));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(Object.assign(new Error('Invalid JSON.'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, publicDir) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  } catch {
    return send(res, 400, 'Bad request');
  }
  if (pathname.endsWith('/')) pathname += 'index.html';
  const file = path.normalize(path.join(publicDir, pathname));
  if (!file.startsWith(publicDir + path.sep)) return send(res, 403, 'Forbidden');
  fs.readFile(file, (err, data) => {
    if (err) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain; charset=utf-8' });
    send(res, 200, req.method === 'HEAD' ? undefined : data, {
      'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
  });
}

const digest = (s) => crypto.createHash('sha256').update(String(s)).digest();

export function createLedgerServer({ passcode = '', dataFile, publicDir = PUBLIC_DIR } = {}) {
  const shared = passcode.length > 0;
  if (shared && passcode.length < 8) throw new Error('LEDGER_PASSCODE must be at least 8 characters.');
  const ledger = shared ? new LedgerFile(dataFile) : null;
  const expected = digest(passcode);

  const authorised = (req) => {
    const m = /^Bearer (.+)$/.exec(req.headers.authorization || '');
    return !!m && crypto.timingSafeEqual(digest(m[1]), expected);
  };

  async function handleApi(req, res, route) {
    if (route === 'config' && req.method === 'GET') return sendJson(res, 200, { mode: shared ? 'shared' : 'local' });
    if (!shared) return sendJson(res, 404, { error: 'Shared mode is not enabled on this server.' });
    if (!authorised(req)) {
      await new Promise((r) => setTimeout(r, 500)); // slow down guessing
      return sendJson(res, 401, { error: 'Access code required.' });
    }

    if (route === 'ledger' && req.method === 'GET') return sendJson(res, 200, { state: ledger.state });

    if (route === 'op' && req.method === 'POST') {
      const body = await readJson(req);
      // Node runs this synchronously, so concurrent operators are applied
      // one at a time against the latest saved totals.
      const result = applyOp(ledger.state, body.op);
      if (result.error) return sendJson(res, 422, { error: result.error, state: ledger.state });
      ledger.save(result.state);
      return sendJson(res, 200, { state: ledger.state, message: result.message });
    }

    if (route === 'replace' && req.method === 'POST') {
      const body = await readJson(req);
      let next;
      try {
        next = validateState(body.state);
      } catch (err) {
        return sendJson(res, 422, { error: err.message });
      }
      const current = ledger.state;
      ledger.save({ ...next, ledgerId: current.ledgerId, rev: current.rev + 1, updatedAt: new Date().toISOString() });
      return sendJson(res, 200, { state: ledger.state });
    }

    return sendJson(res, 404, { error: 'Not found.' });
  }

  const server = http.createServer(async (req, res) => {
    try {
      const { pathname } = new URL(req.url, 'http://x');
      const m = /^\/api\/([a-z]+)$/.exec(pathname);
      if (m) return await handleApi(req, res, m[1]);
      return serveStatic(req, res, publicDir);
    } catch (err) {
      if (!res.headersSent) sendJson(res, err.status || 500, { error: err.status ? err.message : 'Server error.' });
      if (!err.status) console.error(err);
    }
  });
  server.shared = shared;
  return server;
}

// ---------------------------------------------------------------- main

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const passcode = process.env.LEDGER_PASSCODE || '';
  const port = Number(process.env.PORT || 8080);
  const host = process.env.HOST || (passcode ? '0.0.0.0' : '127.0.0.1');
  const dataFile = path.resolve(process.env.LEDGER_DATA_FILE || path.join(ROOT, 'data', 'ledger.json'));
  let server;
  try {
    server = createLedgerServer({ passcode, dataFile });
  } catch (err) {
    console.error(`\nCannot start: ${err.message}\n`);
    process.exit(1);
  }
  server.listen(port, host, () => {
    console.log('\nHouse Of Starrovea Materials Ledger is running.');
    console.log(`  Open:  http://localhost:${port}`);
    if (server.shared) {
      console.log('  Mode:  SHARED (one ledger for every operator who has the access code)');
      console.log(`  Data:  ${dataFile}`);
      console.log('  Other devices on this network can open http://<this-computer-ip>:' + port);
    } else {
      console.log('  Mode:  LOCAL (each browser keeps its own totals)');
    }
    console.log('  Stop:  press Ctrl+C\n');
  });
}
