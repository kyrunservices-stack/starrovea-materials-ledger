# House Of Starrovea Materials Ledger

A simple ledger for tracking material totals. Each **Grid** has an editable title and three boxes:

| Box | Colour | What it does |
|---|---|---|
| **Total** | white | The current amount. Type a new number at any time to set it directly. Saved as you type. |
| **Withdraw** | red | Takes an amount away from the Total. Cannot take more than the Total holds. |
| **Add** | green | Adds an amount to the Total. |

Press **+ Add Grid** for another grid. **Delete grid** asks for confirmation before removing one. Grids are completely independent of each other.

**Number rules:** whole numbers or up to 3 decimal places (e.g. `1250.5`), up to 15 digits before the decimal point. Use a full stop for decimals and no commas. Blank, negative, zero and invalid amounts are refused with a message. Calculations are exact: no rounding errors, even with decimals.

---

**Live app:** <https://kyrunservices-stack.github.io/starrovea-materials-ledger/>. Open it on any phone, tablet or computer and install it (section 2). Every change pushed to `main` is tested and republished automatically.

## 1. Where the totals are saved: local or shared

The app runs in one of two modes. The box at the bottom of the page always says which one you are in.

### Local mode: "Saved on this device only"
- Totals are saved automatically in **that browser on that device**. They survive refreshing, closing the tab, and restarting the computer.
- They are **not** shared. Another person, another device, or even another browser on the same computer has its own separate ledger.
- Clearing the browser's site data/history for the app **erases the ledger**, so download a backup regularly (section 4).
- On iPhone/iPad: the app installed on the Home Screen keeps a separate ledger from the same page opened in Safari. Pick one and stick to it.

### Shared mode: "Shared ledger: connected"
- One ledger is stored on the computer running the server (in `data/ledger.json`).
- Every operator who opens the link and enters the access code sees and changes **the same totals**. Other people's changes appear within about 3 seconds.
- Additions and withdrawals are applied on the server one at a time against the latest total, so two operators working at once can never cause a wrong total, and an over-withdrawal is still refused.
- If the connection drops, the page shows **OFFLINE** and refuses changes (nothing is silently lost) until it reconnects.
- The server keeps a dated copy of the ledger each day for 30 days in `data/backups/`.

---

## 2. Launching the app

### Simplest: no installation at all (local mode)
Unzip `starrovea-materials-ledger-1.0.0.zip` and double-click **`Open Ledger.html`**. The ledger opens in your browser and works fully: totals are saved in that browser. Nothing to install and nothing to pay for. Bookmark the page so you can come back to it.

> Always open the ledger the same way (same file, same browser). Chrome, Safari and Edge each keep their own copy of the totals.

### With the launcher (needed for shared mode)
Shared mode, and the double-click launchers, need **Node.js** (free, version 18 or newer): download the LTS version from <https://nodejs.org>. Nothing else needs installing; the app has no other dependencies.

### Easiest: double-click (from the release folder or zip)
1. Unzip `starrovea-materials-ledger-1.0.0.zip`.
2. Double-click:
   - **Mac:** `Start Ledger.command`. (The first time, macOS may block it: right-click it, choose **Open**, then **Open** again.)
   - **Windows:** `Start Ledger.bat`.
3. The ledger opens in your browser at `http://localhost:8080`. Keep the small terminal window open while you use it; close it to stop.

### From a terminal
```bash
npm start
```
Then open <http://localhost:8080>. Use `PORT=9000 npm start` to pick another port.

### Install it like a normal app (PWA)
With the ledger open in Chrome or Edge, click the **install** icon in the address bar (or menu → *Install House Of Starrovea Materials Ledger*). On iPhone/iPad in Safari: **Share → Add to Home Screen**. On Android Chrome: menu → **Install app**. The installed app opens in its own window and works offline in local mode.

> Installing requires the page to come from `localhost` or an `https://` address. A plain `http://192.168…` network address works in the browser but cannot be installed.

---

## 3. Sharing it with other operators

Choose the option that matches what you need.

### A. Everyone keeps their own separate totals
Send people the zip file (section 2), or host the `public/` folder on any static web host (e.g. Netlify, GitHub Pages, Cloudflare Pages: upload the folder, no build step needed) and send the `https://` link. Each person gets their own local ledger.

### B. Everyone works on the same totals, on the same network (office/site Wi-Fi)
1. On one computer that will stay switched on, double-click **`Start Shared Ledger.command`** (Mac) or **`Start Shared Ledger.bat`** (Windows), or run:
   ```bash
   LEDGER_PASSCODE="choose-a-long-code" npm start
   ```
2. Choose an access code of at least 8 characters.
3. The window prints the address for other operators, e.g. `http://192.168.1.20:8080`. They open that in their browser and type the access code once (it is remembered on their device).
4. That computer must stay on with the window open. If it sleeps, other operators see **OFFLINE**.

Note: on a local network the address is plain `http`, so the access code is not encrypted in transit. Fine for a trusted office network; use option C for anything wider.

### C. Everyone works on the same totals, from anywhere (internet)
Run `server.js` in shared mode on an always-on server with **HTTPS** and a **persistent disk**: for example a small cloud server (VPS) behind a reverse proxy such as Caddy or nginx, or a platform such as Render, Railway or Fly.io with a mounted volume. These usually cost a few pounds a month. Set:

```
LEDGER_PASSCODE=<long access code>
LEDGER_DATA_FILE=/path/on/the/persistent/disk/ledger.json
PORT=<the port the platform gives you>
HOST=0.0.0.0
```
Then share the `https://` link and the access code. Never run shared mode on the open internet over plain `http`.

The storage layer (`public/storage.js`) is written so another database (for example a hosted Postgres/Supabase backend with individual logins) can be swapped in later without changing the screens or the calculation rules.

---

## 4. Backing up and restoring

**Back up:** press **Download backup** at the bottom of the page. A file like `starrovea-ledger-backup-2026-11-30-14-05.json` is saved to your Downloads. Keep copies somewhere safe (another drive, cloud storage, email to yourself).

**Restore:** press **Restore from backup…**, pick a backup file, and confirm. This **replaces all grids** with the ones in the file (in shared mode, for every operator). Download a fresh backup first if you might need the current totals.

**Move to a new device:** download a backup on the old device, then restore it on the new one.

**Shared mode extras:** the server also keeps `data/backups/ledger-YYYY-MM-DD.json` (last 30 days). To roll back the whole shared ledger, stop the server, copy the chosen file over `data/ledger.json`, and start it again. If `data/ledger.json` is ever damaged, the server refuses to start rather than overwrite it.

---

## 5. For maintainers

```
public/           the app (works on any static web host)
  index.html      page structure
  styles.css      appearance (white, black outlines, Times New Roman 14pt)
  app.js          screen behaviour
  ledger.js       all calculation and validation rules (shared with the server)
  storage.js      local (browser) and shared (server) saving
  sw.js           offline support for the installed app
server.js         static server + optional shared ledger (no dependencies)
launchers/        double-click start files for Mac and Windows
tests/            automated tests (node --test)
scripts/          build and icon generation
```

| Command | What it does |
|---|---|
| `npm start` | Run the app at http://localhost:8080 |
| `npm test` | Run all automated tests |
| `npm run build` | Run the tests, then create `release/starrovea-materials-ledger-<version>/` and a `.zip` to share |
| `npm run icons` | Regenerate the app icons |

To release a new version, change `"version"` in `package.json` and run `npm run build`. Installed copies pick up the new version automatically the next time they open while online.
