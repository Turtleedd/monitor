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

## Desktop app

A desktop product monitor and purchasing assistant. Each task watches one product page in its own browser profile (like a separate Chrome user), reads price, stock, sizes and SKU, and tells you when something changes. It prepares what it can (opens the page, selects your size when you ask, fills checkout forms) and, with the two auto switches in its Assisted settings, can finish the purchase itself: pick the size, add to cart, go to checkout and place the order. Robot checks, sign-ins, the card security code and terms to accept stay yours.

See **[ARCHITECTURE.md](ARCHITECTURE.md)** for how it fits together, **[docs/RETAILERS.md](docs/RETAILERS.md)** for writing a retailer integration, and **[CHANGELOG.md](CHANGELOG.md)** for history.

### Features
- **Retailer integrations** for Pokémon Center, Target, Walmart, Best Buy, GameStop and any Shopify store, plus a generic reader for every other site. Each integration reads that site's own product data (price, stock, SKU, variants). If a site changes its layout, the generic reader stands in and the app tells you.
- **Monitoring engine:** load slots (how many pages load at once), priorities, a page timeout, retries with exponential backoff, no duplicate loads, small per-task timing spread so tasks don't all fire together, per-retailer minimum intervals, and automatic recovery from browser crashes and network outages.
- **Task management:** one-form task creation with sensible defaults, templates, duplicate, priorities, start and stop times, search, filters, sort, group by retailer, bulk pause, resume and delete with Undo.
- **Browser sessions:** a persistent, isolated profile per task; encrypted session backup and restore; sessions survive restarts and crashes.
- **Checkout assistance:** checkout progress (product → cart → checkout → details → placed), variant selection, encrypted checkout profiles and logins (no CVV, ever), form filling, and — per task, opt-in — auto add to cart and auto checkout all the way to a placed order (it waits for you to type the card security code and to accept terms).
- **Per-task device identity:** every task has its own cookies, storage and cache, and (on by default) presents its own CPU cores, memory, languages, screen size and canvas noise, stable per task across restarts, so many tasks on one site don't read as one device.
- **CamouBrowser engine (3.3):** each task can run in [CamouBrowser](https://camoubrowser.com/) — the Camoucat anti-detect Firefox — behind the scenes, in its own persistent Camoucat profile, with full fingerprint protection (navigator, screen, fonts, WebGL, audio, WebRTC, locale/timezone and more) and GeoIP-matched proxy support. The app drives it through the official `camoucat` npm launcher and shows its pages live in every pane, so all monitoring, alerts, solve panel, checkout and session features work the same. **Settings → Performance → Browser engine** picks CamouBrowser (the default when installed), Automatic, or the built-in browser. Run `npx camoucat fetch` in `app/` once to download the paired CamouBrowser build (about 1.3 GB); it downloads on the first CamouBrowser task otherwise.
- **Manual intervention:** robot checks, blocked pages, sign-in requests, age checks and repeated crashes hold the task with its page open, notify you, notice when you've finished, and wait for **Resume**. Every intervention is recorded.
- **Website setup:** your country, postcode and currency are saved once. The app picks your country when a site asks, flags terms you need to accept, and warns when a site shows another currency. It never accepts terms, confirms age or picks a location that isn't yours.
- **Notifications** with read/unread, kinds (restock, price, needs you, failures, network, crashes, integrations), per-kind delivery settings, per-task mute and duplicate suppression.
- **Diagnostics:** an exportable report with secrets removed, debug mode with a step-by-step trace per task, screenshots on failures, error types and history.
- **Network proxy:** one app-wide HTTP, HTTPS or SOCKS5 proxy with encrypted login, test, health checks, failure notifications and a direct fallback.

### Install
Download the zip for your computer, unzip it, and open **Multi-site Monitor**. On a Mac, run `xattr -cr "/Applications/Multi-site Monitor.app"` once, because the build is unsigned. The screen itself updates live from this site; only changes to the app shell (like 3.0) need the new download. The sidebar always shows your app and screen versions and whether they are the **latest** or an **old version**; Settings → **About & updates** has the latest published versions, a check button, and the version history.

### Using it
The app has five sections.

**Dashboard.** Totals (tasks, monitoring, paused, needing attention, in stock), a one-line system health summary (proxy, recent errors, loading, checks this session, integrations, site cool-downs), what needs your attention, recent availability and price changes, and recent notifications.

**Tasks.** Press **+ New task** (top right, everywhere) and paste a product link: that's the only required field. The form shows which integration the site uses. Defaults: name from the product, retailer from the link, checks every minute (or your default), Normal priority, alerts for stock and price drops. **Variant** (a size or colour) also alerts when that variant is available. **More options** has start and stop times, group, Manual or Assisted, and copies. **Save as template** keeps the settings, including how many copies to make (pick the template, paste the link, Create, and they all start); templates are listed on this page (rename, delete, start a task from one).

The task list has search, retailer and status filters, sort (priority, recent activity, name, price), group by retailer, and checkboxes for bulk pause, resume and delete (delete asks first and can be undone for 8 seconds). Click a row for **details**: product, availability, SKU, checkout progress, monitoring status, last successful check, next check, attempts, site setup needs, interventions, recent errors, activity, and folded technical details (with the trace in debug mode). Buttons: Open, Pause or Resume, Duplicate, Save as template, Edit, and **Select <variant> on the page** (it selects; you add to cart). The **Grid** tab shows every task's live page. **Groups, Assisted controls and preview** (folded) has per-group start/stop, cookie import and inline previews.

**Saved tasks and running browsers.** You can save any number of tasks. Only running tasks have a browser open. **Settings → Performance → Browsers open at once** (default 16, up to 200, or No limit; a memory estimate is shown next to it — about 125 MB each) is the app's limit on that: tasks over it show **Saved: waiting for a free browser** and start on their own, high priority first, when a task is paused, deleted or stops. Lowering the limit closes the lowest-priority idle browsers straight away; a task that needs you (held, in a queue, in cart or checkout, or showing an alert) keeps its browser. **Paused tasks close their browser** to free memory (a switch in the same box turns this off); Resume reopens it in the same profile, so sign-ins and cookies are kept. The Dashboard shows how many browsers are open against the limit.

**App limits vs site restrictions.** The browser limit above is the app's, for your computer's memory and CPU. Site restrictions are the retailer's: Pokémon Center limits sessions per shopper (about 2). The app no longer refuses tasks for it. It warns (a notification, the Dashboard line, the New task form, the Send dialog) when more than 2 of its tasks are running at once. Changing the app's limit doesn't change the site's rules: the site can still block, queue or cancel extra sessions, and every task uses the same connection, so the site sees all of them.

**Replace.** For a task that's stuck or broken: open its details and press **Replace…** (or pick it under **Replace a task** in the New task form). The form fills in with that task's link, name and settings; change what you need, usually the link. The old task is stopped and deleted (browser closed, retries, timers and queue entries cleared, profile wiped after 8 seconds) and the new one takes its place in the list, keeping priority, group, interval, alerts, retailer, variant, Assisted settings, checkout profile, zoom, mute and stop time. **Undo** removes the replacement and brings the original back in its own profile.

**Isolation and sessions (app 3.1).** Each task is its own profile (`persist:task-<id>`): separate cookies, local and session storage, IndexedDB, cache and service workers, checked by tests. Task ids are unique UUIDs, and a saved duplicate or invalid id is repaired on start so two tasks never silently share one session. Every task presents the same real browser on this computer — only the profile/session is separate — and the app records that presentation per task so a change is reported. Profiles → **Isolation check** confirms this for your tasks, flags cookies that are the same in several tasks (usually one cookie file imported into many, which makes the site see one signed-in session), flags a site's session-per-shopper limit being exceeded, and reads what each task's browser presents to flag inconsistencies. It only reads. Sign-in pop-ups open in a small window in the same task profile. Task details show per-task connection counters.

**Stability (3.1.1).** Tasks on the same product share one check: one task loads the page and the others take its reading and alert as usual (switch in Settings → Performance). While the computer is offline, nothing retries; when it's back, failed tasks load again. You're told if a task's profile loses its cookies without being cleared, or if what its browser presents changes (for example after an update). Task details show each task's session health and who checks its product.

**Many tasks on one site (3.2.1).** Tasks on the same site take turns: at most 2 page navigations from one site are in progress at once (a slot is held until the page's DOM is ready), about 3 seconds apart (**Settings → Performance → Page navigations at once per site** and **Gap between pages on the same site**), and a task waiting its turn shows **Waiting: pacing loads on** the site. This covers startup, auto-refresh, retries, Resume on a selection and Send link to tasks; a task waiting for one site never holds up another site. Tasks armed together also spread their first checks across their interval. When one task is blocked or rate-limited, every task on that site waits out a shared cool-down (5 minutes, longer each time it happens again soon after, up to an hour; back to 5 minutes after a quiet hour). Waiting tasks say so, the Dashboard lists each site that's cooling down with a **Clear cool-down** button, and a page on that site that loads normally (you refresh it or solve the step) ends the cool-down for all its tasks. Refresh and Resume on one task still go straight away; bulk actions (Reload all, Open in all, Send link, Grid, adding tasks) and automatic loads wait out a cool-down and any `Retry-After`. **Settings → Retailers** can override *Navigations at once* and *Gap between pages* for one retailer, within that retailer's floor: Pokémon Center is capped at 2 navigations at once with at least a 1s gap and a 1-minute minimum check interval, whatever the override says. Monitor-only tasks on the exact same product coalesce behind one leader at startup — followers open no browser and make no request until a stock/size alert or you open them — so duplicates don't multiply load on the site.

**Solve panel.** Press **Solve** (top right; the number is how many tasks need you). The tasks that stopped for you (robot check, sign-in, age or terms step, block, a button only you can press) appear one at a time, with the task's own page enlarged at the side. Use ‹ › or the row of tasks to move between them, choose All tasks to see every task, press **Full size** to focus one, **Resume** when you're done, and drag the panel's edge to resize it. **Pop out** (app 3.2) puts it in its own window you can move to another monitor. You click, scroll and type there and it goes to the task's page; **Back to side panel** returns it. You do the step yourself; the app never answers or clicks it.

**Right-click** in any task page for Copy link (t.co links are copied as the real address), Open link as a Manual task, Send link to tasks, Copy and Paste.

**Profiles.** Checkout profiles and saved logins (encrypted with your computer's keychain; the card security code is never stored), and the browser sessions table: open a profile, reload, save or restore its state, or clear it.

**Activity.** **Notifications** (filter by kind, unread only, mark all read, Copy link on each), **Needs you** (tasks waiting for you, plus the intervention history), and **Logs** (activity, saved error history by type, screenshots).

**Settings.** Defaults; **Notifications** (sound, desktop, open the task, and which kinds do that); **Shopping preferences** (country, postcode, currency); **Retailers** (each integration's minimum interval, pages loading at once and gap between pages, site restriction, health, and an on/off switch to fall back to the generic reader); Retries; Performance (browsers open at once, close paused browsers, pages loading at once, per site and the gap between them, timeout); **Network proxy**; Security (PIN lock, auto-lock); **Diagnostics** (debug mode, export report).

### Proxy
One proxy for all tasks, for networks where you're required or allowed to use one. Address, port and an optional login (stored encrypted, never shown again), an optional bypass list, and **Connect directly if the proxy can't be reached**. **Test connection** explains failures plainly. While on, it's checked every 5 minutes; you're notified when it starts failing and when it recovers. On/off applies immediately without closing pages or sign-ins. SOCKS5 can't use a login (a browser-engine limit). There is deliberately no per-task proxy and no rotation.

### Troubleshooting
- **A task shows "Layout changed" for its retailer** (Settings → Retailers): the site changed its page. Readings still work through the generic reader; the integration needs an update (see docs/RETAILERS.md). You can switch the integration off in Settings → Retailers meanwhile.
- **"Paused for you" and nothing happens:** open the task (Needs you → Open), finish the step on the page, then press Resume.
- **Rate limited or blocked:** HTTP 429 (rate limited) and 503 (unavailable) pause every task on that host for at least 5 minutes and at least the site's `Retry-After` if it sends one; the cool-down survives restarting the app. 500/502/504 retry with backoff keeping the last reading, 404/410 recheck much later, 401 holds for sign-in, and 403 holds for you and cools the host. Blocks are never retried automatically (see the Dashboard; Clear cool-down overrides it). If a site keeps blocking, run fewer tasks on it, use longer intervals, set **Pages loading at once per site** to 1 and raise the **Gap between pages on the same site**. The app doesn't hide what it is or change its connection to get around a block. Pokémon Center limits sessions per shopper (about 2); running more than that is allowed but the site may block or queue the extras.
- **Proxy failing:** Settings → Network proxy → Test connection shows the reason. Turn on direct fallback or switch the proxy off.
- **Something else:** Settings → Diagnostics → turn on Debug mode, reproduce it, then **Export diagnostic report** and share the file. Passwords, card details, cookies, emails and sign-in tokens are removed from it.

### Security
- Checkout profiles, logins, saved sessions and the proxy login are encrypted with the operating system's keychain (Electron safeStorage). The CVV is never stored.
- The optional PIN is stored only as a salted PBKDF2 hash; while locked, profiles and logins aren't loaded.
- Logs, notifications and diagnostic reports remove sign-in tokens from addresses, emails and card-like numbers.
- Tasks are saved atomically (temporary file, then rename) with a last-good backup, plus a copy in the app's own storage, so a crash mid-save can't lose them.
- Task pages run without Node.js access, each in its own partition; only web addresses (http and https) are accepted.
- The screen loads from this GitHub Pages site over HTTPS, so anyone who can push to this repository can change it. Protect the repository accordingly.

### For developers (and AI assistants) picking this up

**Requirements:** Node.js 20+ and npm.

```bash
cd app
npm install          # Electron 45 + @electron/packager
npm start            # runs the app (loads the live UI from GitHub Pages; falls back to app/renderer/)
```

To run with **your local UI edits** instead of the live site, temporarily point `REMOTE` in `app/main.js` at an unreachable URL (for example `http://127.0.0.1:1/x/index.html`). The app then falls back to the bundled `app/renderer/`. Don't commit that change.

**Tests** (from `app/`): `npm run check` syntax-checks the app's JS; `npm test` runs the unit tests for `renderer/lib.js` (alert rules, the Add to cart click, backoff, PIN hashing) and `renderer/retailers.js`, and end-to-end tests that start the real app against a fake local shop (`test/shop.js`). The end-to-end tests also use a small local proxy (`test/proxy.js`). They cover:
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
- a full restart, which checks that tasks, settings, proxy, sign-ins and error history persist
- the 2.4 workflows: new-task form, templates, duplicate, search/filter/sort/group, bulk actions, details
- retailer integrations against simulated retailer sites (`test/retail-sim.js`, HTTPS with a test-only certificate in `test/fixtures/`, mapped with `--host-resolver-rules`)
- solve panel (`test/solve.test.js`): cycling, all tasks, full size, Resume from the panel; pop-out window with a live picture, a real click on a page button and typing into a page field through it, Prev/Next, back to the side panel
- stability (`test/stability.test.js`): shared checks (only the leader loads the page, followers get the reading and alert, handover on pause, switch off), offline without using retries and recovery when back, a rate limit pausing the other tasks on that site (Dashboard, Clear cool-down, recovery), two tasks on one site starting at least the site gap apart, profile reset reported but your own clear not, browser configuration change recorded
- isolation (`test/isolation.test.js`): cookies, local storage, session storage and IndexedDB kept apart between two tasks on the same site; sign-in pop-up in the same profile reporting back; refused permissions; network counters and details; the isolation check (including shared imported cookies); a cookie set just before quitting kept; a delete interrupted by quitting finished on the next start
- task management (`test/tasks.test.js`): the browser limit drives the scheduler, saved tasks wait without a browser, pause frees the browser and keeps cookies, 30 saved tasks with 4 running, lowering the limit, Replace keeping settings plus Undo; Pokémon Center 3rd task runs with a warning (retailers tests)
- 3.0: sign-in and age holds, terms flagged, cookie decline, country pick, browser crash recovery, network outage recovery, notifications, dashboard, diagnostics redaction, queue-to-cart, damaged task file recovery
- auto add to cart and auto checkout (`test/auto.test.js`); the CamouBrowser engine (`test/camou.test.js`, only with `MSM_CAMOU=1` and the Camoucat build installed)

**Performance runs:** `npm run perf -- <minutes> <tasks> <every> <slots>` (for example `npm run perf -- 12 16 15 4`) prints startup times, response times, check counts, uptime, memory and CPU every 30 seconds, with a network outage in the middle. On headless Linux, run `xvfb-run -a npm test`. The tests set `MSM_LOCAL_UI=1` (use the bundled UI) and `MSM_USER_DATA=<temp dir>` (throwaway data folder). You can use the same variables yourself for local UI work, instead of editing `REMOTE`. Set `MSM_TEST_DEBUG=1` to print the UI's console output.

On Linux without a keyring, add `--password-store=basic` so encrypted storage works. On headless Linux, use `xvfb-run`. When running as root, add `--no-sandbox`.

**Build installers** (from `app/`):

```bash
npm run build:win    # electron-packager . "Multi-site Monitor" --platform=win32 --arch=x64 --out=dist --overwrite --ignore=^/dist --ignore=^/test
npm run build:mac    # same, --platform=darwin --arch=arm64,x64
```

Don't add `--ignore=^/node_modules`: the app needs its runtime dependency `camoucat` (electron-packager already leaves out devDependencies). Zip each folder in `dist/` and hand those out. Mac builds are unsigned: users run `xattr -cr "/Applications/Multi-site Monitor.app"` once.

**Releasing:**

| You changed | What to do | Users need to |
|---|---|---|
| `app/renderer/*` only | Bump `RENDERER_VERSION` + `VERSION_HISTORY` in `ui.js`, `renderer` in `app/renderer/version.json`, and add a `CHANGELOG.md` entry — every update, no exceptions — then push to `main`. GitHub Pages serves it in about 1 minute. | Restart the app (the sidebar says **Latest** or **Old version**) |
| `main.js`, `camou.js`, `host-preload.js`, `pane-preload.js`, `popout.html`, `popout-preload.js`, `package.json` | Bump `app/package.json` `version` **and** `app/renderer/version.json` `shell` to match, push, rebuild, then share the new zips | Reinstall (the app shows "App update available") |
| Website (`index.html`, `app.js`) | Bump `app.js?v=N` in `index.html`, run `node scripts/sync-extension.mjs` to copy both files into `extension/`, push | Reload the page |
| Extension (`extension/`) | Bump `manifest.json` version, run `node scripts/sync-extension.mjs --check` (dashboard copies must match the website), rezip the contents of `extension/` to `multi-site-monitor-unblocker.zip`, push | Reload the unpacked extension |

New UI code must keep working on older app versions. Feature-detect `window.monitorApp` methods before using them.


**Repo layout:** `app/` desktop app · `index.html` + `app.js` website · `extension/` unblocker source · `multi-site-monitor-unblocker.zip` packaged extension.
