# Architecture

This repo holds three parts:

| Part | Folder | What it is |
|---|---|---|
| Desktop app | `app/` | The main product. An Electron app where each "task" is a `<webview>` with its own persistent browser profile. |
| Website | `index.html`, `app.js` (repo root) | The original browser version. Panes are iframes. It is served by GitHub Pages at https://turtleedd.github.io/monitor/. |
| Unblocker extension | `extension/` | A Chrome MV3 extension that lets the website's iframes show sites that refuse to be framed. It is also shipped as `multi-site-monitor-unblocker.zip`. |

Most new work happens in `app/renderer/`.

## Desktop app (`app/`)

```
app/
  main.js           Electron main process (the "shell")
  host-preload.js   Preload for the app window; exposes window.monitorApp (IPC bridge)
  pane-preload.js   Preload injected into every task webview; reports CAPTCHA / sign-in
  package.json      Shell version, Electron + packager versions
  renderer/         The UI (the part that updates live without a reinstall)
    index.html      Layout: left nav + pages (Dashboard, Tasks, Grid, Profiles, Drop alerts, Needs you, Settings) + dialogs
    ui.css          Dark theme
    ui.js           All UI logic: one async IIFE, about 1,100 lines
    version.json    {"shell": "x.y.z"}: the newest shell version (see "Versioning")
```

### Shell vs. renderer: how updates reach users

- `main.js` loads the renderer from **GitHub Pages**: `https://turtleedd.github.io/monitor/app/renderer/index.html?t=<now>`, with no cache.
- If that fails to load (offline, or no response within 8 seconds), it falls back to the copy bundled inside the installed app.
- **Renderer-only changes** (`app/renderer/*`): commit and push to `main`. Pages redeploys in about 1 minute. Users get the change the next time they open the app. No reinstall is needed.
- **Shell changes** (`main.js`, `host-preload.js`, `pane-preload.js`, `package.json`, Electron version): these need a new build and a reinstall. Do the following:
  1. Bump `app/package.json` `version`.
  2. Bump `app/renderer/version.json` `shell` to the same value. The live renderer compares this with `monitorApp.version()` and shows "App update available" in the side menu.
  3. Rebuild (see README) and hand out the new zips.
- New renderer code must keep working on older shells. Feature-detect `window.monitorApp.*` methods. For example, checkout profiles show "needs app version 2.2" when `secureSave` is missing.

### Profiles: one per task

- Each task is a `<webview partition="persist:task-<id>">`, so cookies, localStorage, IndexedDB and cache are separate per task.
- `main.js` `will-attach-webview` refuses any partition that isn't `persist:task-*`. It forces `sandbox`, `contextIsolation`, no Node, and `pane-preload.js`.
- Special profiles reuse that pattern:
  - `persist:task-xfeed` is the X (Twitter) window for Drop alerts.
- Pop-ups and `target=_blank` links load inside the same task (`setWindowOpenHandler` in `main.js`).
- The user agent has the `Electron/x` token removed. Cookies are flushed to disk every 5 seconds and on quit.
- Background throttling is off for all webviews, so minimized tasks keep running at full speed.

### Data storage (all on the user's computer, in Electron `userData`)

| File | Contents | Written by |
|---|---|---|
| `tasks.json` | `{tasks:[...], opts:{...}}`: task list, settings and Drop-alerts settings | IPC `store-save` |
| `wallet.bin` | Checkout profiles and saved logins, encrypted with Electron `safeStorage` (OS keychain). Format inside: `{w:[...wallets], l:[...logins]}`. **The card CVV is never stored.** | IPC `secure-save` |
| Partitions | Each task's browser profile | Chromium |
| localStorage `feedSeen` | Post IDs already seen by Drop alerts | renderer |

Task object: `{id, name, url, every, zoom, c, group, wallet, mode: 'manual'|'assist', as: {...assisted settings}, paused}`.

### IPC (`host-preload.js` → `main.js`)

| Method | Purpose |
|---|---|
| `load` / `save` | Read and write `tasks.json` |
| `secureLoad` / `secureSave` | Read and write encrypted `wallet.bin` (async `safeStorage`) |
| `clearProfile(id)` | Wipe a task's storage and cache |
| `profileInfo(id)` | Cookie count for a task |
| `importCookies(id, list)` | Import cookies the user exported themselves (JSON or Netscape format) |
| `version()` | Shell version |

### Renderer (`ui.js`) map

- **State:** `S` (saved), `rt[id]` (runtime per task: element, webview, status), `W` (wallets), `L` (logins), `LOG`.
- **Panes:** `build(t)` and `load(t)` create the pane and webview and wire the events. `setSt(t, {...})` updates status. `label(t)` is the status text.
- **Page stages:** `classify(t)` runs after each load and reads the URL, title, HTTP code and page text. The stages are blocked, queue, product, cart, checkout, filling and confirmed.
- **Views:** `openTask(id)` shows the full view. `peek(id)` / `placePeek()` show the inline preview. `place()` lays out the grid. `applyZoom()` sets the page scale ("Fit" means width ÷ 1280).
- **Autofill:** `autofill(t)` / `fillPage()` fill checkout fields. `fillLogin()` / `loginFields()` fill sign-in fields. `suggest(t)` shows the fill bar. These only fill fields. They never submit.
- **Assisted:**
  - `waitStart` handles the scheduled start.
  - `assistAfterLoad` handles watch, queue alerts and fill-on-appear.
  - `helpers` / `pageHelpers` close cookie banners and pick the region.
  - `kwStep` is the keyword finder. Its steps are: current page, then site search (`siteSearch`), then crawl (`crawlLinks`, at most `CRAWL_MAX` = 12 pages with a fixed `CRAWL_GAP` = 4 seconds).
  - `pickProduct(q, hint)` does the matching. `targetHint(link)` handles the target product link. `verifyProduct` checks the product page.
  - `highlightCart` / `pointAtCart` / `pointAtSize` outline elements and never click them.
  - `startAssist` / `stopAssist` start and stop tasks.
- **Queue rule:** when `rt[id].st.stage === 'queue'`, nothing refreshes or navigates that task (`arm`, `kwStep`, `helpers` all check `inQueue`).
- **Drop alerts:** `pollFeed` checks one account per tick in the `xfeed` webview. `readPosts` parses `article` elements. `onPost` decides what happens with a new post. `taskForLink` creates or opens a task, capped per site. `openSend` / `sendPlan` handle sending a link to several tasks. `STRICT_SITES` lists sites capped at `STRICT_CAP` tasks (1 by default, 2 at most, set from Drop alerts > Tasks per site), enforced in `add()`, `taskForLink()` and `sendPlan()`. Pages detected as blocked set `rt[id].blockUntil` (5-minute no-refresh cool-down) and pause Assisted.
- Page-side helper functions are injected with `webview.executeJavaScript('(' + fn.toString() + ')(args)')`, so they must be self-contained, with no outside variables.

## Product limits (keep these)

These are deliberate. Agreed with the owner:

- No automatic add-to-cart, purchase-terms acceptance or order submission. A human click places every order.
- No CAPTCHA or "are you a robot" solving. The app detects these and alerts the user.
- No randomized or human-imitating timing meant to avoid detection, no fingerprint or device-ID spoofing, no generated or shared cookie packs, and no evasion of anti-bot systems (for example Imperva on Pokémon Center). Per-site task caps (`STRICT_SITES`) stay.
- Payment data stays encrypted locally, and the CVV is never stored.

## Website + extension

- `index.html` + `app.js` hold the panes (iframes), task board and sidebar. Bump `app.js?v=N` in `index.html` on every release, because Pages caches files.
- `extension/`:
  - `background.js` uses declarativeNetRequest to remove `X-Frame-Options`, CSP and COOP from **sub_frame** responses. It does this only when the parent is the monitor: a dynamic rule by initiator, plus a session rule by monitor tab ID.
  - `frame.js` runs in all frames and reports title, URL, CAPTCHA and sign-in to the parent through `postMessage`. It also keeps links in the pane.
  - `popup-guard.js` runs in the MAIN world and overrides `window.open`.
  - `options.*` sets the allowed monitor hosts.
  - `dashboard.html` + `app.js` are a bundled copy of the website.
