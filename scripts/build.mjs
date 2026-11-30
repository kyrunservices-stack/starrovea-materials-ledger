// Production build: runs the tests, stamps the offline cache version, and
// produces release/starrovea-materials-ledger-<version>/ plus a .zip of it
// that can be emailed or shared with other operators.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const name = `starrovea-materials-ledger-${pkg.version}`;
const RELEASE = path.join(ROOT, 'release');
const OUT = path.join(RELEASE, name);

console.log('Running tests...');
execFileSync(process.execPath, ['--test', 'tests/**/*.test.js'], { cwd: ROOT, stdio: 'inherit' });

fs.rmSync(OUT, { recursive: true, force: true });
fs.rmSync(`${OUT}.zip`, { force: true });
fs.mkdirSync(OUT, { recursive: true });

// App files, with the service-worker cache named after a hash of their content
// so installed copies pick up a new release automatically.
fs.cpSync(path.join(ROOT, 'public'), path.join(OUT, 'public'), { recursive: true });
const hash = crypto.createHash('sha256');
for (const f of fs.readdirSync(path.join(OUT, 'public'), { recursive: true }).sort()) {
  const p = path.join(OUT, 'public', f);
  if (fs.statSync(p).isFile()) hash.update(f).update(fs.readFileSync(p));
}
const build = `${pkg.version}-${hash.digest('hex').slice(0, 10)}`;
const swPath = path.join(OUT, 'public', 'sw.js');
fs.writeFileSync(swPath, fs.readFileSync(swPath, 'utf8')
  .replace('__BUILD__', build)
  .replace("'./app.js',", "'./app.js',\n  './app.bundle.js',"));

// Browsers refuse to run module scripts from a file opened by double-click
// (file://). Join the three modules into one classic script so the release
// works with no server at all.
const strip = (src) => src
  .replace(/^import [^;]+;[ \t]*$/gm, '')
  .replace(/^export (?=(?:const|let|class|function|async function) )/gm, '');
const bundle = ['ledger.js', 'storage.js', 'app.js']
  .map((f) => `// ---- ${f}\n${strip(fs.readFileSync(path.join(ROOT, 'public', f), 'utf8'))}`)
  .join('\n');
const bundlePath = path.join(OUT, 'public', 'app.bundle.js');
fs.writeFileSync(bundlePath, `(() => {\n'use strict';\n${bundle}\n})();\n`);
execFileSync(process.execPath, ['--check', bundlePath]); // fails the build on a syntax error
const indexPath = path.join(OUT, 'public', 'index.html');
const index = fs.readFileSync(indexPath, 'utf8');
const swapped = index.replace('<script type="module" src="app.js"></script>', '<script defer src="app.bundle.js"></script>');
if (swapped === index) throw new Error('Could not switch index.html to the bundled script.');
fs.writeFileSync(indexPath, swapped);

// Top-level double-click entry point.
fs.writeFileSync(path.join(OUT, 'Open Ledger.html'), `<!doctype html>
<html lang="en-GB"><head><meta charset="utf-8">
<meta http-equiv="refresh" content="0; url=public/index.html">
<title>House Of Starrovea Materials Ledger</title></head>
<body style="font-family:'Times New Roman',serif;font-size:14pt">
<p><a href="public/index.html">Open House Of Starrovea Materials Ledger</a></p>
</body></html>
`);

for (const f of ['server.js', 'package.json', 'README.md']) fs.copyFileSync(path.join(ROOT, f), path.join(OUT, f));
for (const f of fs.readdirSync(path.join(ROOT, 'launchers'))) {
  const dest = path.join(OUT, f);
  fs.copyFileSync(path.join(ROOT, 'launchers', f), dest);
  if (f.endsWith('.command')) fs.chmodSync(dest, 0o755);
}

execFileSync('zip', ['-r', '-X', '-q', `${name}.zip`, name], { cwd: RELEASE });
console.log(`\nBuild ${build} ready:\n  ${OUT}\n  ${OUT}.zip`);
