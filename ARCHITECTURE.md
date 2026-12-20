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
  camou.js          CamouBrowser (Camoucat) engine, driven from the shell
  host-preload.js   Preload for the app window; exposes window.monitorApp (IPC bridge)
  pane-preload.js   Preload injected into every task webview; reports CAPTCHA / sign-in
  popout.html, popout-preload.js   Solve pop-out window
  package.json      Shell version, Electron + packager versions; `npm run check` syntax-checks the JS
  renderer/         The UI (the part that updates live without a reinstall)
    index.html      Layout: five sections in the left nav (Dashboard, Tasks, Profiles, Activity, Settings); Tasks and
                    Activity have tabs (#subnav: List/Grid; Notifications/Needs you/Logs) + dialogs
    ui.css          Dark theme
    lib.js          Pure helpers shared with the Node tests (window.MSM): readProduct and clickCart (run in the page),
                    productAlerts, task ids, browser-report checks, backoffDelay, PIN hashing, versionStatus, robots.txt
    retailers.js    Retailer integrations (window.MSR): RETAILERS descriptions, retailerFor, readRetailer (runs in the
                    page), health. See docs/RETAILERS.md
    ui.js           All UI logic: one async IIFE, about 2,850 lines
    version.json    {"shell", "renderer"}: the newest published versions of each (see "Shell vs. renderer")
  test/             npm test: unit (lib.test.js, retailers-unit.test.js) and Playwright _electron end-to-end
                    (e2e, retailers, v3, solve, stability, isolation, tasks, auto; camou with MSM_CAMOU=1), with
                    shop.js (fake shop), retail-sim.js (simulated retailers over HTTPS), proxy.js; perf.js (npm run perf)
```

### Browser engine: CamouBrowser (3.3, shell)

- `app/camou.js` wraps the public `camoucat` npm launcher (CamouBrowser / Camoucat anti-detect Firefox). Each task opened in CamouBrowser gets a persistent context (`userData/camou/profiles/task-<id>`) and is driven through Playwright: navigation, page events, `evaluate`, screenshots and mouse/keyboard input. The app-wide proxy is passed at launch with `geoip: true` (relaunching open CamouBrowser pages on change). CamouBrowser pages live in the main process; the shell sends them to the renderer as `camou-event` messages and live JPEG frames (`camou-frame`), and the renderer sends input back (`camou-input`/`camou-edit`).
- Renderer: `newWebview(partition, cls)` returns a real `<webview>` for the built-in engine or a `makeCamouView()` element (class `camouview`) shaped like a webview (same events, `executeJavaScript`, `capturePage`, `getURL`, `getWebContentsId` returns `camou:<key>`, input and context menu). `ENGINE` is chosen in `initEngine()` from `MSM_ENGINE`, `S.opts.engine`, or whether `camoucat` reports an installed build; `applyEngine()` switches engines and reloads tasks. In CamouBrowser mode `applyIdent` is skipped because Camoucat supplies the fingerprint.
- Shell hooks: `clear-profile` / `profile-orphans` / `isolation-report` / `cookies-import` / `session-*` / `profile-info` / `net-stats` are engine-aware (CamouBrowser profiles under `userData/camou/profiles`); the solve pop-out streams frames from `camou.frame` and forwards input through `camou.input`; `before-quit` closes all Camoucat contexts.
- Tests: the existing end-to-end tests force `MSM_ENGINE=electron`; `test/camou.test.js` (run with `MSM_CAMOU=1` and the Camoucat build installed) covers the CamouBrowser engine.

### Shell vs. renderer: how updates reach users

- `main.js` loads the renderer from **GitHub Pages**: `https://turtleedd.github.io/monitor/app/renderer/index.html?t=<now>`, with no cache.
- If that fails to load (offline, or no response within 8 seconds), it falls back to the copy bundled inside the installed app.
- **Renderer-only changes** (`app/renderer/*`): commit and push to `main`. Pages redeploys in about 1 minute. Users get the change the next time they open the app. No reinstall is needed.
- **Shell changes** (`main.js`, `camou.js`, `host-preload.js`, `pane-preload.js`, `popout.html`, `popout-preload.js`, `package.json`, Electron version): these need a new build and a reinstall. Do the following:
  1. Bump `app/package.json` `version`.
  2. Bump `app/renderer/version.json` `shell` to the same value. The live renderer compares this with `monitorApp.version()` and shows "App update available" in the side menu.
  3. Rebuild (see README) and hand out the new zips.
- New renderer code must keep working on older shells. Feature-detect `window.monitorApp.*` methods. For example, checkout profiles show "needs app version 2.2" when `secureSave` is missing.

### Profiles: one per task

- Each task is a `<webview partition="persist:task-<id>">`, so cookies, localStorage, IndexedDB and cache are separate per task.
- `main.js` `will-attach-webview` refuses any partition that isn't `persist:task-*`. It forces `sandbox`, `contextIsolation`, no Node, and `pane-preload.js`.
- The id `xfeed` is reserved for the Drop alerts X window (`persist:task-xfeed`, back in 3.6.3): it is never a task id and never auto-wiped.
- Pop-ups and `target=_blank` links load inside the same task (`setWindowOpenHandler` in `main.js`).
- The user agent has the `Electron/x` token removed. Cookies are flushed to disk every 5 seconds and on quit.
- Background throttling is off for all webviews, so minimized tasks keep running at full speed.

### Data storage (all on the user's computer, in Electron `userData`)

| File | Contents | Written by |
|---|---|---|
| `tasks.json` | `{tasks:[...], opts:{...}}`: task list and settings (settings of removed features, like `opts.feed`, are dropped on load). Written atomically (`tasks.json.tmp` then rename) with the previous good copy kept as `tasks.json.bak`; `store-load` falls back to the `.bak`, and the renderer keeps a third copy in localStorage | IPC `store-save` |
| `proxy.bin` | App-wide proxy `{on,type,host,port,user,pass,bypass,fallback}`, encrypted with `safeStorage`. Only the shell reads it, and the password never goes to the UI | IPC `proxy-set` |
| `sessions/<id>.bin` | Saved session state for a task (its cookies), encrypted with `safeStorage` | IPC `session-save` |
| `wallet.bin` | Checkout profiles and saved logins, encrypted with Electron `safeStorage` (OS keychain). Format inside: `{w:[...wallets], l:[...logins]}`. **The card CVV is never stored.** | IPC `secure-save` |
| Partitions | Each task's browser profile | Chromium |

Task object: `{id, name, url, every, zoom, c, group, wallet, mode: 'manual'|'assist', as: {...assisted settings}, paused, prio: 'high'|'low'|undefined, mon: {stock, drop, change, page, below, size, text}, last: {url, name, price, currency, avail, sizes:[{v,in}], at, textHit, sig}}`.

`opts` also holds `retry: {base, max, limit}` (seconds, tries; limit 0 = never stop), `lockAfter` (minutes) and `pin: {salt, iter, hash}`, which is a PBKDF2-SHA256 hash only. localStorage `msmNotes` holds the last 100 notifications.

The PIN lock only protects the app window on this computer account. It is not encryption: `wallet.bin` is already encrypted by the OS keychain, and the PIN gates whether the app loads it.

### IPC (`host-preload.js` → `main.js`)

| Method | Purpose |
|---|---|
| `load` / `save` | Read and write `tasks.json` |
| `secureLoad` / `secureSave` | Read and write encrypted `wallet.bin` (async `safeStorage`) |
| `clearProfile(id)` | Wipe a task's storage and cache |
| `profileInfo(id)` | Cookie count for a task |
| `importCookies(id, list)` | Import cookies the user exported themselves (JSON or Netscape format) |
| `version()` | Shell version |
| `saveSession(id)` / `restoreSession(id)` / `sessionInfo(id)` / `deleteSession(id)` | Encrypted cookie snapshot of one task, restored into the same task (2.3) |
| `netStats()` / `isolationReport(ids)` / `profileOrphans(keep)` | Per-task network counters and refused permissions; read-only isolation check; profile folders no saved task owns (3.1) |
| `solvePop(on)` / `solveShow(wcId, meta)` / `onSolveCmd(cb)` | Solve pop-out window (3.2) |
| `camouInfo()` / `camouOpen(p)` / `camouCall(...)` / `camouFrame(...)` / `camouInput(...)` / … | CamouBrowser engine (3.3) |
| `proxyGet()` / `proxySet(c)` / `proxyTest(c)` | App-wide proxy. It is applied with `session.setProxy` to every session except the UI's, takes effect live, and answers proxy sign-in in `app.on('login')`. The test runs in a throwaway session against `MSM_PROXY_TEST_URL` (default gstatic generate_204). A health check runs every 5 minutes while the proxy is on (2.3) |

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
  - `highlightCart` / `pointAtCart` / `pointAtSize` outline elements and set `r.cartReady`. The page-side click is one function, `MSM.clickCart(allowBuy)` (lib.js, unit-tested), returning `{ok, status: 'clicked'|'not available'|'no button', label}`. `addToCart(t)` calls it with `false` **only when the user presses Add to cart in the app** (task row or Solve panel), once per page: never Buy now, never checkout. The opt-in Assisted auto add-to-cart (`autoCart`) calls it with `true` (Buy now allowed).
  - `armLinkTask(t, url)` is the link-intake flow (Send link to tasks with Queue + find product): the task becomes Assisted targeting the received link (its own keywords kept), the link opens so the task can stand in the queue, and `assistAfterLoad` resumes the finder when the stage leaves `queue` (`r.queueSince` tracks the wait). The finder's crawl always respects robots.txt (`MSM.robotsAllowed`).
  - `startAssist` / `stopAssist` start and stop tasks.
- **Versions:** `RENDERER_VERSION` + `VERSION_HISTORY` in ui.js, latest shell/renderer in `app/renderer/version.json`, shell version from `API.version()`. `MSM.versionStatus` (lib.js, unit-tested) decides latest / update / unknown; sidebar + Settings → About & updates always show both versions and the status. Every update bumps renderer version, version.json, in-app history and CHANGELOG together.
- **Product monitor:** after every load, `afterLoad(t)` does the retry bookkeeping, then `readProd(t)` runs `MSM.readProduct` in the page. It reads JSON-LD Product/ProductGroup/offers/hasVariant, then meta and microdata, then visible price, size controls and sold-out text, and re-reads once after 3s if no price showed. `MSM.productAlerts(prev, cur, t.mon)` returns alerts that fire on the *change*, not on every check; when a variant is specified and listed in the reading, stock and price are judged by that variant. Readings carry `confidence`/`issues` when retailer and generic sources disagree, and `t.last` keeps them for diagnostics. All hits from one check are joined into one `alertMon` call (one notification); `need()` also skips a message identical to the one still waiting. Assisted watches keep `r.stockWas` / `r.textWas` / `r.base` so they alert once per change. `alertMon` raises them through `need()`, and stock and size alerts also outline Add to cart. `t.last` is saved, so alerts don't repeat after a restart.
- **Refresh rule (`arm`):** Grok's rule skips product, cart and checkout pages. The exception is a product page whose task has alerts on (`monOn(t)`). `arm` also skips paused tasks, held tasks and tasks with a pending retry.
- **Retries / responses:** `MSM.classifyResponse(code, err)` (lib.js, unit-tested) splits ok/auth(401)/forbidden(403)/rate-limited(429)/unavailable(503)/server-error(500,502,504)/gone(404,410)/network/timeout. The shell captures main-frame `Retry-After` (`onHeadersReceived` in `guard()`, Camou response headers) and pushes `net-main` (`API.onNetMain`, feature-detected; older shells fall back to `did-navigate` code/title). `afterLoad` dispatches: 429/503 host cool-down ≥ Retry-After + retry; 5xx per-task backoff, reading kept, no product read; 404/410 long recheck; 401 auth hold; 403 blocked hold + host cool-down. Only a normal load clears a cool-down. Host cool-downs persist in localStorage (`msmHostBlock`, validated/pruned on restore). `scheduleRetry` uses `MSM.retryDelay` (backoff, never before the minimum, jitter after it lifts) and stops after `opts.retry.limit` tries. Pokémon Center pacing floor (`pace:{maxConc:2,minGap:1}` in retailers.js) and retailer `minEvery` floors apply after all overrides.
- **UI audit (3.6.3):** `node test/ui-audit.js [outDir]` opens every page, sub-tab and dialog (through `window.msmUi`) at 1024/1280/1536 wide with realistic task names and fails on anything past the window or its box, cut-off or wrapping buttons, a wrapping header or a sideways-scrolling table; with outDir it saves a screenshot of each. Run it after any layout change. Layout rules it enforces: the task list has fixed column widths (a ticking status never moves the buttons) and secondary columns step out by width; row actions are Pause/Resume, Refresh and a ⋯ menu (`rowMenu` / `profMenu` on the shared `.ctxmenu`); the header never wraps; dialog footers are sticky; native `option`s are styled dark.
- **Drop alerts (3.6.3):** `S.opts.xw` {on, accounts, every, words, sites, auto: off|group|new, group, count, queueFind}. One X webview (`xwView`, partition `persist:task-xfeed`) loads the accounts in turn (`pollX`, one load per `max(3s, every/accounts)`), `readPosts` runs in the page and skips links back to the page's own site, `xwPrimed`/`xwSeen` (localStorage) keep first-check and seen posts from alerting. `onPost` → `xwMatch` → Notifications (kind `drop`) and `xwOpen` → `sendLink`. **Paste links:** `linksIn(text)` + `pasteLinks` → `sendLink` per link in one `together`. `sendLink(url, {ids, fresh, queueFind, burst, group})` is the one send path (Send dialog, alerts, paste).
- **Warm-up (3.6.2):** `warmTasks(ts, url)` / `warmOne` load the site in a hidden `<webview>` on the task's own partition (`persist:task-<id>`) with its identity script, up to `WARM_CONC` at once, waiting out `coolLeft(host)`; success stores `t.warm[host] = at` (fresh for `WARM_FRESH` = 6h). Nothing is copied between profiles. Bulk bar **Warm up…** (`openWarm`), Send dialog hint (`isWarm`). `msmDebug().warming` / `window.msmWarm` for tests.
- **No synchronous shell calls on hot paths (3.6.2):** `softReload(t)` (async in-page reload; address reload on error pages; classic reload as a 4s fallback) replaces `<webview>.reload()` in refresh/retry/auto-refresh; `navBtns` reads back/forward on pointer-enter; `zoomLater` skips hidden panes; `setHtml` writes only changed HTML (WeakMap cache). Benchmarks: `test/scale-bench.js`, `test/send-bench.js`.
- **Manual intervention:** `hold(t, why, kind)` runs on a CAPTCHA (from `pane-preload.js`) or a blocked page. It stops refresh, retries and the finder, keeps the webview as is, takes a screenshot and notifies. `holdCleared(t)` runs when the check disappears or a later load isn't blocked. It changes the status to "Step cleared: press Resume". `unhold(t)` is the Resume button.
- **Stats and screenshots:** `stat()` counts checks, failures, alerts and load times per task for the session. `shot(t, why)` calls `webview.capturePage()`. Hidden tasks briefly get `.pane.snap` (on-screen, clipped to 1px, behind the UI), because hidden webviews don't paint.
- **Task controls:** `editTask` / `#editForm` (priority, alerts, interval, type). `pauseTask` / `resumeTask` work for any task. `openHist` / `drawHist` show the Task details dialog (product and monitoring `<dl>`s, next check from paused/hold/waiting/retry/queue/`r.nextAt`, recent `ERRS`, folded `#histTech`). `byPrio` sorts lists.
- **New task form:** `openNew(tpl)` / `#newForm`. `formCfg()` reads the form, `taskCfg(t)` reads a task, `setup(t, cfg)` applies one to a task that `add()` made. `t.autoName` means "rename from the product name" (`readProd`); editing the name clears it. Saved task fields added in 2.4: `retailer`, `variant`, `autoName`, `okAt` (last successful load).
- **Templates:** `S.opts.templates` = `[{id, name, cfg}]`. `saveTpl(name, cfg)` (same name overwrites), `drawTpl()` on the Tasks page, `[data-t]` actions use/ren/del.
- **Duplicate:** `dupTask(t)` = `add()` + `setup(n, taskCfg(t))` + a deep copy of `t.mon`. New id, so a new `persist:task-<id>` profile and empty history.
- **Main list:** `mainRows()` renders `#dashMon`. `shownTasks()` applies `#fSearch` (task name, product name, retailer), `#fRetailer`, `#fStatus` (`statusKey`) and `#fSort` (`S.opts.view`). `retailerOf(t)` = `t.retailer` or the host. `SEL` holds ticked ids for the `[data-bulk]` bar; `removeMany(ts)` deletes with one 8s Undo (`toastBtn`). `r.lastAct` (set by `log`) drives "most recent activity".
- **PIN lock:** `lockApp()` clears `W`/`L` from memory and shows `#lock`. `saveW()` refuses while locked, so an empty wallet can never overwrite the file. `autofill` refuses too. Unlock re-runs `loadSecure()`. Auto-lock counts time without input in the app window. Focus inside a task webview counts as activity.
- **Load slots:** `gate(t, fn)` queues automatic loads (build, `arm`, retries, scheduled starts). `pump()` runs them up to `opts.concurrency`, high priority first. The slot is navigation admission (site/global concurrency + start gap), so `done(t)` frees it at main-frame `dom-ready` (Camou `domcontentloaded`), not `did-stop-loading`; classify/`afterLoad` still run on stop, and timeout/crash/fail also release (idempotent). `checkTimeouts()` stops loads past `opts.timeout` and books a retry. `window.msmDebug()` shows the queue plus `shared` (deferred followers).
- **Schedules:** `startOf(t)` is `t.start`, or `t.as.start` for Assisted tasks. `waitStart` parks a task until then (state `waiting`). `checkSchedules()` runs in the 1-second tick: it starts waiting tasks whose time has passed and pauses tasks past `t.stop`. No long `setTimeout`s, so it survives sleep and has no 24.8-day limit.
- **Failure types:** `failCat(text)` sorts every bad log entry. `ERRS` (localStorage `msmErrors`, 300 entries) is the saved error history behind the Logs page filter.
- **Queue rule:** when `rt[id].st.stage === 'queue'`, nothing refreshes or navigates that task (`arm`, `kwStep`, `helpers` all check `inQueue`).
- **Right-click and Send link:** `webMenu(wv, params)` is the task-page context menu (Copy link with t.co unwrapping via `clean()`, Open link as a Manual task, Send link to tasks, Copy/Paste). `openSend` / `sendPlan` send a link to several tasks (paced through `gate()`, site-restriction warning only). Pages detected as blocked set `rt[id].blockUntil` (5-minute no-refresh cool-down) and pause Assisted.
- Page-side helper functions are injected with `webview.executeJavaScript('(' + fn.toString() + ')(args)')`, so they must be self-contained, with no outside variables.

### Solve panel (3.2)

- Renderer: `SOLVE` state, `solveList()` (tasks with a hold, captcha or need first, or all), `drawSolve()` and `placeSolve()` (called from `paint`). The chosen task's pane gets `.dock` (fixed over `#solveHost`) or, while popped out, `.mirror` (drawn off-screen at the pop-out's size). `alarm()` opens the panel when `S.opts.solveDock` is on.
- Shell: `solve-pop` opens `popout.html` (preload `popout-preload.js`). `solve-show(wcId, meta)` subscribes to the guest's frames (`beginFrameSubscription`, JPEG, at most 20 per second) and sends them to the pop-out. `solve-input` passes mouse, wheel and key events to the guest with `sendInputEvent`, and edit commands to `copy()`/`paste()`. `solve-cmd` relays the pop-out's buttons to the main window (`API.onSolveCmd`).

### Stability (3.1.1, renderer)

- Shared checks / coalescing: `productKey(url)` (host + path). Monitor-only duplicates (not assist, no text/page watch) defer behind the designated leader at startup/admission (`shouldDefer`/`deferTask`): no browser, no request, no browser-limit slot; they take the leader's readings/alerts and materialize through `gate()` on stock/size alert, Open/Expand/Refresh/Preview, assist mode, leader pause/delete/hold/failure, or sharing off (`reconcileShared`, also on the 1s tick). `leaderOf(t)` picks the highest priority, then shortest interval, then list order. `arm()` skips a follower's reload (`SHARED` counter). `readProd` hands its reading to `followers(t)` through `applyReading(t, p, page, spec, from)`. Text and page-change alerts are never shared.
- `OFFLINE` (window offline/online): `arm` skips reloads; `scheduleRetry` defers without counting; `online` reloads tasks with errors through `gate`.
- `sessionHealth()` (every 60s, `window.msmHealth`): `t.ckMax` and a reset report; `r.wiped` marks your own clear. `checkEnv(t)` (after load, at most every 30 min, `window.msmCheckEnv`) keeps `t.envRef`.

### Isolation and sessions (shell 3.1)

- `main.js` `guard(s)` runs for every session whose `storagePath` ends in `Partitions/task-<id>`. It sets permission handlers (allow only fullscreen, clipboard-sanitized-write and pointerLock; device permissions are refused) and non-blocking `webRequest` listeners that fill `NET[id]` (IPC `net-stats`).
- `flush()` writes cookies and DOM storage for every session every 5s. `before-quit` waits for it (3s maximum).
- Webview `setWindowOpenHandler`: a sized `new-window` gets a child window with `webPreferences.session = wc.session` (same profile, sandboxed, no preload). Everything else loads in the same webview.
- `clear-profile` (id, `{ forget }`) clears storage, cache, auth cache, code caches and host cache. With `forget` it also deletes `sessions/<id>.bin` and writes `.msm-cleared` in the folder. `profile-orphans` lists task folders not owned by a saved task and not cleared. The renderer keeps pending wipes in localStorage `msmWipe` and runs `finishWipes()` on start.
- `isolation-report`: storage path and persistence per task, plus cookies identical across tasks (compared by SHA-256, values never returned). The renderer's `isolationCheck()` (`window.msmIso`) adds the page and profile checks, duplicate-id and retailer session-limit warnings, and the read-only `envProbe()` comparison.
- Task identity (renderer): ids are UUIDs allocated by `MSM.uniqueId` against existing tasks, the reserved `xfeed` profile and pending profile wipes. `MSM.repairTaskIds` runs on load and reassigns duplicate/reserved/unsafe ids (first task keeps its profile; repaired tasks clear profile-derived state). Browser presentation is intentionally identical across tasks — only the profile/session differs — and `MSM.envIssues`/`MSM.envDiffs` (lib.js, unit-tested) flag internal inconsistencies and cross-task differences. Bulk loads (Reload all, send-all, group Assisted start, group cookie-import reload) go through `gate()` pacing instead of bursting a site.

### Task management (saved tasks vs running browsers)

- No saved-task limit (the old `MAX = 16` and `STRICT_SITES`/`STRICT_CAP` are gone). `S.opts.maxRun` (Settings → Browsers open at once, 0 = none) is checked in `load()`: a task that would create a webview over the limit is parked (`park()`, `st.state = 'parked'`, no webview). `admit()` runs every second and after a browser closes, starting parked tasks by priority through `gate()`. `enforce()` runs when the limit changes and parks the lowest-priority idle browsers.
- `closeBrowser(t)` is the one cleanup path: frees the load slot, drops queue entries, retries and finder timers, removes the webview. The partition (`persist:task-<id>`) stays, so cookies survive. `pauseTask` uses it when `S.opts.freePaused` is on; `load()` won't open a paused task's browser unless forced.
- Site restrictions: `sessions` in a retailer description (retailers.js). `siteWarn(t)` notifies when more of that retailer's tasks have a webview than `sessions`. It never blocks.
- Replace: `replaceTask(old, make)` deletes the old task with `removeMany` (8s Undo, profile wiped after) and puts the new one at its index; `undo.made` lets Undo `purge()` the replacement. `fillReplace()` fills the New task form from `taskCfg(old)`.

### 3.0 additions in `ui.js`

- **Retailers:** `retailerSpec(t)` (respects `S.opts.rset[id].off`), `minEveryOf(t)` (used by `arm`), `noteHealth` fills `RH` and notifies once when an integration falls back. `t.hint` remembers what the page said about itself (Shopify). `t.last.sku`, `t.last.via`.
- **Duplicate loads:** `gate()` skips an automatic load while that task's page is already loading (`DUPS` counter).
- **Crash recovery:** `crashed(t, w, reason)` on `render-process-gone` / `crashed`: notifies, rebuilds the webview in the same partition through `gate`, and holds the task (`kind: 'crash'`) after 3 crashes in 10 minutes. `main.js` reloads the app window if the UI itself crashes.
- **Website setup:** `needsPage()` (runs in the page) finds a visible password field, an age gate, unticked terms checkboxes and a country chooser. `siteNeeds(t)` (after every load, before reading) holds for sign-in (`auth`, only for monitoring/Assisted tasks or after a shop page) and age (`gate`), picks the saved country with `pageHelpers({region})`, flags terms (never ticks them) and currency mismatches, and keeps `r.reqs` for the details dialog. `recheckHolds()` (every 5 s) notices a finished sign-in or age check without a reload. Cookie banners (Assisted, `pageHelpers({cookies})`) are declined, never accepted.
- **Interventions:** `IVH` (localStorage `msmIvh`, 200) records every `hold`, `holdCleared` and `unhold` with times.
- **Notifications:** `note(t, text, kind)` with kinds `stock, price, need, fail, network, crash, integration`, `read` flags and duplicate suppression (same unread text within 10 minutes is counted, not repeated; returns false). `alarm(t, kind)` delivers sound/desktop/open only for kinds switched on in `S.opts.nk` and tasks without `t.mute`. `need(t, why, kind)`.
- **Counters:** `stat()` per task (checks, fails, ms, crashes, `alive`/`up` seconds), shown in task details and the diagnostic report; `ST0`, `DUPS`, `SHARED` app counters (`msmDebug`); `drawDash()` (Dashboard health, including checks this session and average load time).
- **Diagnostics:** `redact()` on every log line and notification; `diagReport()` / `window.msmDiag()` builds the export (deep-redacted, no PIN, no proxy login, no wallets). `tr()` keeps a 200-step trace per task when `S.opts.debug` is on.
- **Settings:** `S.opts.shop = {country, zip, cur}` (`S.opts.region` kept in step for older code), `S.opts.rset`, `S.opts.nk`, `S.opts.debug`.
- **Navigation:** `go(page)` maps sub-pages to their section with `SECTIONS` / `parentOf` and draws `#subnav`.

## Website + extension

- `index.html` + `app.js` hold the panes (iframes), task board and sidebar. Bump `app.js?v=N` in `index.html` on every release, because Pages caches files.
- `extension/`:
  - `background.js` uses declarativeNetRequest to remove `X-Frame-Options`, CSP and COOP from **sub_frame** responses. It does this only when the parent is the monitor: a dynamic rule by initiator, plus a session rule by monitor tab ID.
  - `frame.js` runs in all frames and reports title, URL, CAPTCHA and sign-in to the parent through `postMessage`. It also keeps links in the pane.
  - `popup-guard.js` runs in the MAIN world and overrides `window.open`.
  - `options.*` sets the allowed monitor hosts.
  - `dashboard.html` + `app.js` are a bundled copy of the website.
