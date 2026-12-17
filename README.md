# Multi-site monitor

Watch up to 16 websites side by side, each in its own browser-like pane. Minimize panes to keep them running out of the way, and use the status sidebar to see what each one is doing.

**Open it:** https://turtleedd.github.io/monitor/

## Install the unblocker

Many sites (Google, Minecraft, banks, social sites) refuse to be shown inside another page, so their panes stay blank. The unblocker Chrome extension lifts that block **only for panes inside this monitor**; normal browsing is unaffected.

1. Download [multi-site-monitor-unblocker.zip](https://github.com/Turtleedd/monitor/raw/main/multi-site-monitor-unblocker.zip) and unzip it.
2. In Chrome, open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and pick the unzipped folder.
4. Reload the monitor. The header badge turns green: **Unblocker on**.

With the unblocker, the sidebar also shows each page's title and alerts you when a pane shows a CAPTCHA, an "are you a robot" check, or a sign-in page. Press **Turn on alerts** for a sound and a desktop notification. Links, searches and pop-ups also stay inside their pane instead of opening new tabs (Ctrl/Cmd-click still opens a new tab).

You can also click the extension's toolbar icon to open a copy of the monitor that lives inside the extension.

Chrome on iPhone and iPad doesn't support extensions, so blocked sites only load on a computer.

## Desktop app (separate profile per task)

The desktop app in `app/` runs every task in its own browser profile, like a separate Chrome user: logins, cookies and storage never mix between tasks. Its UI loads live from this site, so most changes show up the next time you open the app, with no reinstall.

See **[ARCHITECTURE.md](ARCHITECTURE.md)** for how it fits together, and **[CHANGELOG.md](CHANGELOG.md)** for history.

### Using it

**Install.** Download the zip for your computer from the project, unzip it, and open **Multi-site Monitor**. On a Mac, run `xattr -cr "/Applications/Multi-site Monitor.app"` once, because the build is unsigned.

**Add tasks.** Press **+ New task** (top right, on every page). Paste the product link; that's the only required field. The form fills in the rest with sensible defaults:
- **Name:** leave it blank and the task takes the product's name from the page.
- **Retailer:** filled from the link, and you can type your own (for example "Nike").
- **Variant:** a size or colour. With the stock alert on, it also alerts when that variant is available.
- **Check every:** your default interval (1 minute unless changed). **Priority:** Normal.
- **Alert me when it's in stock** and **when the price drops** are on.
- **More options** has start and stop times, group, Manual or Assisted, and Qty (several identical tasks).

Each task gets its own browser profile, so sign in to a store once inside that task and it stays signed in.

**Templates.** In the New task form, type a name next to **Save as template** to keep the current settings (interval, priority, alerts, retailer, variant, group, type). Pick a template at the top of the form to fill it in. Templates are listed on the **Tasks** page, where you can rename or delete them, or start a new task from one. **Save as template** in a task's details does the same from an existing task.

**Duplicate.** **Duplicate** in a task's details makes a copy with the same settings. The copy is a separate task with its own browser profile, status and history.

**Dashboard.** One task list with stock, price, last check and status for every task. Above it:
- **Search** by task or product name.
- **Filter** by retailer and by status (needs you, running, in stock, sold out, errors, paused, scheduled).
- **Sort** by priority, most recent activity, name or price, and **Group by retailer**. Sort and grouping are remembered.
- Tick tasks (or the header box for all shown) to **Pause**, **Resume** or **Delete** them together. Delete asks first and can be undone for 8 seconds.

Notifications and Activity sit below the list.

**Task details.** Click a task's row. The details show the product (name, retailer, variant, availability, price, sizes), monitoring (status, alerts, last successful check, next check, attempts this session, retries, schedule), recent errors and the activity history. **Technical details** (folded) has the profile id, page stage, reading source, load time, loading slot, saved failure counts and screenshots. Buttons: Open, Pause/Resume, Duplicate, Save as template, Edit.

**Watch a product.** Open the product page in a task and press **Edit** on the Dashboard or Tasks page. Under **Alert me when**, pick any of the following:
- it's in stock (or back in stock)
- the price drops
- the price changes at all
- the price is at or under a target
- certain sizes are available
- some text appears
- the page changes

The task then checks the page on its interval. Turning on an alert sets checks to every minute if they were off. Every load reads the product's name, price, stock and sizes. The reading comes from the store's structured product data where there is some, and from the visible page otherwise. The Dashboard list shows the reading for every task. One check that trips several alerts sends one notification, and the same alert isn't repeated until you've dealt with it.

**When something needs you.** Alerts go to **Notifications** on the Dashboard and to **Needs you**. They can also play a sound, show a desktop notification and open the task (turn these on in **Needs you**). When a task hits a robot check or a blocked page, it **holds**: nothing refreshes and its page stays open for you. Solve the check yourself in the task. When the check is gone, the status says **Step cleared: press Resume**, and **Resume** carries on.

**Controls per task:** Edit (name, address, retailer, variant, group, check interval, priority, start and stop times, Manual or Assisted, alerts), Pause and Resume, Refresh, Details, Duplicate, and Close.

**Schedules.** Each task has its own check interval, plus an optional **Start at** (the page opens at that moment) and **Stop at** (the task pauses itself). Set them in the New task form or in **Edit**. Start and stop times are checked every second, so they stay accurate after the computer sleeps and work any distance ahead.

**Browser sessions** (Profiles page). Each task is its own browser profile. Cookies, sign-ins and storage are kept between restarts and never shared with another task. The sessions table shows each profile's status, cookies and last load. It has these buttons:
- **Open:** the live browser, which you can use yourself.
- **Reload**
- **Save state:** an encrypted copy of that task's cookies, kept on this computer.
- **Restore:** puts the saved cookies back into the same task.
- **Clear profile:** signs it out of everything.

**Network proxy** (Settings). This is one HTTP, HTTPS or SOCKS5 proxy for all tasks, for networks where you're required or allowed to use one. It has these settings:
- **Address, port, username and password:** stored encrypted. The password is never shown again.
- **Don't use the proxy for:** an optional list of addresses that go direct.
- **Connect directly if the proxy can't be reached:** turn this on to fall back to a direct connection. With it off, tasks fail with a clear error.
- **Test connection:** shows success, or a plain explanation of the failure, such as a wrong port or a rejected password.

The status pill and the sidebar show whether the proxy is connected. While it's on, the app checks it every 5 minutes. Switching the proxy on or off takes effect immediately, with no restart, and open tasks keep their pages and sign-ins. SOCKS5 can't use a username and password (a browser-engine limit). There is deliberately no per-task proxy and no rotation.

**Performance** (Settings):
- **Pages loading at once:** limits how many tasks load together. Automatic loads (startup, auto-refresh, retries, scheduled starts) wait their turn, high priority first. Loads you start yourself go straight away.
- **Page load timeout:** stops a load that hangs and retries it with backoff.

**Logs:** the **Logs** page shows this session's activity. **Errors and alerts** is a saved history of the last 300 entries, kept across restarts. Each entry is sorted into a type: robot check, blocked, rate limit, timeout, network, page error, gave up, or alert. The page shows a count per type, and you can filter by type or task. Screenshots are taken automatically when a task fails, is blocked or is held.

**Settings:**
- **Retries:** first retry delay, longest wait, and when to stop. Failed loads retry with exponential backoff. Rate limits (HTTP 429/503) wait at least 5 minutes. Blocked pages are never retried automatically.
- **Security:** an optional PIN lock and auto-lock after time away. While locked, saved checkout profiles and logins aren't loaded at all.

### For developers (and AI assistants) picking this up

**Requirements:** Node.js 20+ and npm.

```bash
cd app
npm install          # Electron 45 + @electron/packager
npm start            # runs the app (loads the live UI from GitHub Pages; falls back to app/renderer/)
```

To run with **your local UI edits** instead of the live site, temporarily point `REMOTE` in `app/main.js` at an unreachable URL (for example `http://127.0.0.1:1/x/index.html`). The app then falls back to the bundled `app/renderer/`. Don't commit that change.

**Tests** (from `app/`): `npm test`. It runs the unit tests for `renderer/lib.js` (alert rules, backoff, PIN hashing) and end-to-end tests that start the real app against a fake local shop (`test/shop.js`). The end-to-end tests also use a small local proxy (`test/proxy.js`). They cover:
- reading prices, stock and sizes
- edit, alerts and history
- pause and resume
- rate-limit, network-error and timeout retries
- the PIN lock
- robot-check hold and resume, and screenshots
- priority and sessions
- session save, clear and restore
- start and stop schedules
- load slots
- failure types
- the proxy: test results and errors, on/off without restart, direct fallback, encrypted storage
- a full restart, which checks that tasks, settings, proxy, sign-ins and error history persist On headless Linux, run `xvfb-run -a npm test`. The tests set `MSM_LOCAL_UI=1` (use the bundled UI) and `MSM_USER_DATA=<temp dir>` (throwaway data folder). You can use the same variables yourself for local UI work, instead of editing `REMOTE`. Set `MSM_TEST_DEBUG=1` to print the UI's console output.

On Linux without a keyring, add `--password-store=basic` so encrypted storage works. On headless Linux, use `xvfb-run`. When running as root, add `--no-sandbox`.

**Build installers** (from `app/`):

```bash
npx electron-packager . "Multi-site Monitor" --platform=win32  --arch=x64   --out=dist --overwrite --ignore='^/node_modules'
npx electron-packager . "Multi-site Monitor" --platform=darwin --arch=arm64 --out=dist --overwrite --ignore='^/node_modules'
npx electron-packager . "Multi-site Monitor" --platform=darwin --arch=x64   --out=dist --overwrite --ignore='^/node_modules'
```

Or use `npm run build:win` / `npm run build:mac`. Zip each folder in `dist/` and hand those out. Mac builds are unsigned: users run `xattr -cr "/Applications/Multi-site Monitor.app"` once.

**Releasing:**

| You changed | What to do | Users need to |
|---|---|---|
| `app/renderer/*` only | Push to `main`. GitHub Pages serves it in about 1 minute. | Restart the app |
| `main.js`, `host-preload.js`, `pane-preload.js`, `package.json` | Bump `app/package.json` `version` **and** `app/renderer/version.json` `shell` to match, push, rebuild, then share the new zips | Reinstall (the app shows "App update available") |
| Website (`index.html`, `app.js`) | Bump `app.js?v=N` in `index.html`, push | Reload the page |
| Extension (`extension/`) | Bump `manifest.json` version, rezip to `multi-site-monitor-unblocker.zip`, push | Reload the unpacked extension |

New UI code must keep working on older app versions. Feature-detect `window.monitorApp` methods before using them.

**Product limits to keep:** no automatic add-to-cart or order placing, no CAPTCHA solving, no fingerprint or device-ID spoofing or anti-bot evasion, payment data encrypted locally, and the CVV is never stored. Details are in ARCHITECTURE.md.

**Repo layout:** `app/` desktop app · `index.html` + `app.js` website · `extension/` unblocker source · `multi-site-monitor-unblocker.zip` packaged extension.
