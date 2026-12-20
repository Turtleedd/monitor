# Changelog

## Desktop app

### 3.6.4 copies open all at once (screen update)
- **New task → How many copies** now creates and opens every copy together (one burst, like Send link to N new tasks). Before, each copy's first load waited its turn at the site's page gap: 28 Pokémon Center copies with a 0.5s gap took 17s to all reach the site; now all 28 arrive within 0.12s, about 1.5s after Create. A site's Retry-After and block cool-downs still apply.
- Measured with 28 tasks on a local stand-in for pokemoncenter.com and the saved settings: Send link and Refresh all already reached the site together (0.2s and 0.01s). App start and auto-refresh follow Settings → Retailers → Pokémon Center → Gap between pages: with a gap they go one at a time; with **No gap** all 28 load at start within 0.2s and auto-refresh together every minute (Pokémon Center's minimum) within 0.05s.
- `msmDebug().timers` lists each task's interval, next refresh and what it is waiting on.

### 3.6.3 Drop alerts are back + Paste links (screen update)
- **Drop alerts (Activity → Drop alerts).** The X window returns (its own profile, `persist:task-xfeed`: sign in to X there once). Add accounts (handles or x.com links, several at once), pick the **refresh** for each account (5s to 5m; with many accounts the window loads one page at least every 3s and the page shows how often each account is really checked), optional drop words and sites. Posts already there when an account is first checked, and pinned posts, never alert. Posts are read as soon as they draw in (no fixed wait).
- **New post with a link:** listed under Recent posts with the real link (X's t.co links resolved from the post), **Copy** (or click the link), **Open as task**, **Open in tasks…** (the Send dialog), and **Copy all links**. A matching post also goes to Notifications (kind "Drop alerts (X)", with Copy link), with sound/desktop notification if those are on.
- **Auto-open:** "Open it automatically in" every task in a group, or N new tasks (1–200), all at once through the same path as Send link (`sendLink`, a burst). Optional Queue + find product. Warmed tasks load much faster. A site's Retry-After and block cool-downs still apply.
- **Paste links (Tasks).** Paste any text with links (one per line, posts, bare `site.com/path`); choose tasks per link and a group; every task is created and opened at once, each with its own profile. Opens with the clipboard's links already filled in.
- **Interface pass.** Every page, sub-tab and dialog checked at 1024, 1280 and 1536 wide by `test/ui-audit.js` (flags anything past the window or its box, cut-off or wrapping buttons, a wrapping header, sideways-scrolling tables). Fixed: dropdown lists were white with light text on Windows (now dark); the task list no longer runs off the right edge (row actions are Pause/Resume, Refresh and a **⋯** menu with Open, Details, Preview, Edit, Assisted, Warm up, Delete; secondary columns step out as the window narrows); the toolbar keeps filters left and actions right; the header never wraps over the page; grid tiles have one clean header line and no overlapping status text; Profiles rows are one line (Reload and Clear profile in **⋯**); the Settings retailer table fits; account chips have a quiet ×; long dialogs keep Cancel/Save in view; cut-off status pills show the full text on hover.
- The Send dialog's logic is now one function (`sendLink`) shared by the dialog, Drop alerts and Paste links. `test/alerts.test.js` covers Paste links and the X watcher against local stand-ins.

### 3.6.2 warm-up + speed at 20–100 tasks (screen update; app download for the shell part)
- **Warm up.** Tasks → select → **Warm up…** → the site's address. Each task visits it in the background in **its own profile** (its own partition and its own browser identity), so the site sets that task's own cookies and the site's scripts and styles land in that task's cache. The page each task shows is untouched, and nothing is copied between tasks: a cookie cloned into many profiles would make them one shopper to the site and break the per-task isolation. Up to 16 warm at once; a 429/503 during warm-up starts the host cool-down and the rest wait. Warm for about 6 hours (`t.warm[host]`, cleared by Clear profile). The Send dialog says how many ticked tasks are warm for the link's site. Built-in browser only.
- **Measured** (local test store: 250ms pages, 1.2s first-visit session set-up, a large cached script): 20 tasks 2.31s → **0.75s** to all fully loaded, 60 tasks 3.35s → **1.72s**, 100 tasks 5.0s → **3.0s** (warm tasks downloaded none of the site's files). `node test/scale-bench.js N cold|warm|new|onsite` reproduces.
- **No screen freezes from synchronous browser calls.** Profiling 100 tasks found the screen blocked on synchronous shell calls: back/forward button state on every navigation of every task (now read when you point at the task's bar), zoom on every new page (hidden panes are zoomed when shown), `<webview>.reload()` on every auto-refresh (now an async in-page reload, an address reload for error pages, the classic reload as a 4s fallback), a forced synchronous save per new task in a burst (now one coalesced write), and `getURL` in the right-click menu. Screen busy time with 100 tasks refreshing every 15s: 3.2s → **1.5s** per 30s; 95th-percentile frame gap at 60–100 tasks 17–29ms → 8–13ms.
- **Redraws only what changed.** The task table, filters, group lists and per-task checkout selects are rewritten only when their HTML changed (they were rebuilt every frame); currency formatters and host parsing are cached.
- **App (shell) 3.6.2:** the blocking response hook that reads `Retry-After` now only sees main-frame responses instead of every image/script/font of every task: 60 tasks × 80 requests per page 6.0–6.9s → 4.7–5.0s to all loaded. Needs the new app download; the screen works on the 3.6.0 app too.
- **Not faster:** sending to brand-new tasks is limited by the app shell creating each browser (about 5s for the last of 100). Make tasks ahead of time and warm them instead.

### 3.6.1 bulk actions load together + Refresh on a selection (screen update)
- **Send link loads every task at once.** Send link to tasks, Open in all and Reload all skip the per-site pacing queue ("navigations at once" / "gap"), so every task reaches the site at the same moment. The Send dialog has **All at once** (on by default); untick it to let a paced site take turns. A site's `Retry-After` and block cool-downs still apply to these bulk actions, as before.
- **Refresh several tasks.** Tasks → tick tasks (or Select all) → **Refresh** in the selection bar reloads them all together, resets their retry count and gave-up state, and stops a hung load first. **Refresh all** reloads every task shown (search and filters apply). **Select problem tasks** ticks every task with an error, a pending or stopped retry, a hold, a `Retry-After` wait or a load spinning for over 20 seconds. The log says how many tasks are still waiting on a site's `Retry-After`/cool-down and for how long: Refresh on one task, or Clear cool-down, skips it.
- **Measured** (local test site set to 1 at once with a 5s gap): Send link to 8 tasks 0.00s first-to-last request (17s for 4 tasks with All at once unticked); Refresh on 8 selected tasks 0.01s; Send link to 30 new tasks 1.2s (browser start-up). `node test/send-bench.js N send|send-new|send-paced|refresh on|off` reproduces; `test/bulk.test.js` covers it.

### 3.6.0 every task opens at once again (app + screen: download the new app)
- **Defaults back to "all at once"** (as before 3.2.1): no per-site pacing (was 2 at once, 3s gap) and shared checks off (same-product duplicates each load their own page). Saved settings still on the old defaults switch over once (`loadAll360`); custom pacing values are kept. Both can be turned back on in Settings.
- **Built-in browser is the default engine.** CamouBrowser (Camoucat) runs only when chosen in Settings → Browser engine; the shell enforces this (`camou-info` reports `forced: 'electron'` unless `opts.engine === 'camou'`), so an older screen can't pick it automatically. The Windows zip is built on Linux, so Camoucat's native module (impit) was the Linux one and every CamouBrowser task failed with "couldn't load native bindings"; this project doesn't maintain the anti-detect engine. The shell also no longer queues Camoucat launches 4 at a time.
- **Windows build fix:** `playwright-core` (a peer dependency of `camoucat`) was a devDependency, so electron-packager left it out and CamouBrowser tasks failed with "Cannot find package 'playwright-core'". It's now a runtime dependency.
- **A new download never runs an older screen.** At startup the shell compares its bundled screen with the live site's `version.json` and uses the bundled copy when the live one is older (a release shipped before the site is updated).
- Pokémon Center's own `pace` default is removed: it follows the app-wide/per-site settings like every site (no cap, no session warning).

### 3.5.1 updates load on restart (screen update)
- **Root cause:** the screen's files were requested as `?v=14` since 3.4.0, and GitHub Pages lets them be cached for 10 minutes, so a restart soon after an update kept the old screen (seen as "Screen 3.4.2 · Old version" after 3.5.0 went live). They're now requested by the screen version (`?v=3.5.1`), and a test keeps that in step with `RENDERER_VERSION`.
- **Cool-down end on unpaced sites:** tasks on a site with pacing off resume together when its cool-down or `Retry-After` ends, instead of being spread over 2–32s. Paced sites keep the spread. The cool-down itself is unchanged.

### 3.5.0 same-site tasks load at once (screen update)
- **Per-site page pacing.** "Navigations at once" and "Gap between pages" can be set per site in Settings → Retailers: dedicated retailers as before, and now every other site your tasks use (an "Other sites" list). Unset means the app-wide value (still 2 at once, 3s gap by default). No limit + No gap turns pacing off for that site.
- **Pacing off means truly together.** Same-site refreshes used to be staggered across the interval (each task given its own phase plus ±7.5% jitter) even with pacing off. On a site with pacing off, refreshes now line up on a shared clock tick every round. Paced sites keep the stagger.
- **Pokémon Center.** The 3.4.1 hard cap (2 at once, 1s gap), the sessions-per-shopper warning and the follower session cap are removed at your request. Pokémon Center defaults to no pacing; you can still set values for it.
- **Unchanged:** host-wide 429/503 cool-down and Retry-After, 15s minimum interval, retailer minimum intervals (Pokémon Center 60s), same-product shared checks (Settings → Performance), Browsers open at once.
- **Measured** (local test site, 800ms responses, 8 tasks on one site starting together): first-to-last request 25.4s → 0.06s, refresh round spread 25.5s → 0.02s. 8 Pokémon Center tasks (local stand-in): 25.9s → 0.01s, refresh spread 58.0s → 0.01s. `node test/pacing-bench.js N mode` reproduces.

### 3.4.2 review fixes: shared checks, waits and saving (shell + renderer, download the new app)
Compliance is unchanged and tightened: nothing here retries or loads before a site's `Retry-After` or a host cool-down through any automatic or bulk path. Only your single explicit Refresh on one task skips those waits, as before. Nothing disguises automation or gets around site limits, challenges or restrictions.
- **One leader election.** Open and shared (deferred) tasks now use the same rule, so a shared follower can no longer be left with no readings behind a leader that itself follows a healthier open task (for example an Assisted one). The follower follows the task that really loads the page.
- **A failing leader keeps its followers waiting.** A leader that is retrying, backing off for a `Retry-After` (including on 5xx/404), timed out, offline or has stopped retrying no longer promotes its followers (each would hit the same failing page). Open followers also hold their own reloads while the product's checker is backing off. A follower that did open only because its leader stopped checking goes back to the shared check (browser closed) once a healthy leader checks again, if it is still a monitor-only duplicate with nothing of its own going on. A **scheduled** leader that has not started yet does not hold followers; a saved-but-not-running (parked) one still does.
- **Grid and bulk actions respect waits.** Opening the Grid opens shared tasks as paced automatic loads, and only once no cool-down, `Retry-After` or backing-off leader says wait (until then they keep their placeholder and make no request). Reload all, Open in all, Send link, Resume on a selection and adding tasks wait out a host cool-down and a `Retry-After` minimum like any automatic load; a bulk Reload no longer clears a `Retry-After` minimum.
- **Spinner restarts are not new pages.** A page that was already judged is no longer re-judged as a successful "code 0" load when its loading spinner restarts, which used to clear its failures, give-up state, `Retry-After` minimum and hold. Only a fresh main-frame navigation starts a response record.
- **Paused tasks.** With "Close a paused task's browser" off, a paused task's browser opens at startup again. Refresh, Send link and Clear profile treat a paused task the same whether or not it is a shared follower (it stays closed until you Resume or open it), and Send link no longer reports a link as sent to a paused task it did not load.
- **Saving.** `save(true)` bursts (alerts for every follower, holds) become one synchronous flush; a save the shell could not store (`false`, a thrown error, a disk problem) is never marked clean, falls back to the async write and is retried with backoff; the shell's save handlers can no longer leave the screen waiting.
- **`Retry-After`.** The site's value wins up to 7 days (was 6 hours), fractional seconds round up (`1.5` → 2), duplicated or joined headers (`120, 120`) take the larger value. A per-task minimum (and gave-up state) survives a restart, like host cool-downs. 404/410 pages are rechecked at 15m, 30m, then hourly and never count toward the retry limit, so a page that is not live before its launch keeps being watched.
- **Response binding.** A `Retry-After` reported before a task's browser is ready is no longer dropped. A stale "why it failed" no longer reloads a healthy task when the connection returns; it is cleared on the first good load.
- **Wording.** "Pages loading at once" is now "Page navigations at once (slot held until DOM-ready)", per site and per retailer, including the Pokémon Center cap, because a slot is released at DOM-ready.
- **Pokémon Center stock alerts.** A shared follower that gets a stock/size alert opens its own browser only while fewer than the retailer's `sessions` (2) tasks are open (or queued to open); extra followers keep the alert, stay closed and open when you open them. Retailers without a `sessions` limit behave as before.
- **Smaller fixes.** Saved tasks without alerts are not tentatively deferred at startup; a follower waiting to open no longer shows "On product page"; changing a task's address clears its old gave-up / `Retry-After` / failure reason.

### 3.4.1 multi-task / Pokémon Center optimization (shell + renderer, download the new app)
- **Same-product coalescing.** Monitor-only duplicates of a product no longer each open a browser and load the page at startup: the leader checks, followers take its readings/alerts with their profile untouched and no extra request, and a follower opens its own browser (through site pacing) on a stock/size alert, when you Open/Expand/Refresh/Preview it, if it becomes Assisted, if the leader pauses/is deleted/is held/fails, or if shared checks are switched off. Deferred followers don't use a browser-limit slot; Grid shows a shared placeholder.
- **Load-slot lease.** A site/global load slot is navigation admission, not the subresource tail: it releases at main-frame DOM-ready (CamouBrowser `domcontentloaded` equivalent) instead of `did-stop-loading`. Start-gap pacing and cool-downs are unchanged; classification still runs on stop.
- **Responses told apart, Retry-After honoured.** 429 rate-limited and 503 unavailable pause the host for at least the site's `Retry-After` (delta-seconds or HTTP-date, captured in the shell for both engines; older shells fall back to status/title); 500/502/504 retry per-task with backoff and keep the last reading; 404/410 recheck later; 401 holds for sign-in; 403 holds and cools the host. Error pages are never read as products and never clear a cool-down. Host cool-downs persist across restart.
- **Pokémon Center floors.** The retailer minimum interval can't be overridden below the integration minimum, and Pokémon Center loading is capped at 2 at once with at least a 1s gap regardless of overrides. The sessions-per-shopper warning is unchanged; nothing here disguises automation or gets around site limits, challenges or restrictions.
- **Hot path.** Coalesced saving, per-task host/retailer/product-key and per-paint leader caches, hidden group/profile tables aren't rebuilt, identity injects once per navigation, queued cool-down/pacing waits don't reserve browser room, the shell flushes only live/recent sessions (staggered; quit still flushes all), and the generic reader is skipped when a retailer reading already has name, price, availability and SKU.

### 3.4.0 lean cleanup + premium redesign (shell + renderer, download the new app)
- **Focused on monitoring.** Removed Agent & automation (Playwright/CDP mode, handoff webhook, config export/import, session log, ad/tracker blocking, self-test), the Analytics page, X Drop alerts, and the top-bar clock. Old settings from those features are cleared on load; everything else, including saved tasks and sessions, carries over.
- **The browser stays.** CamouBrowser and the built-in browser engine, per-task isolated profiles, the live Grid, Solve panel with pop-out, retailer integrations, alerts, proxy, PIN, and checkout assistance (including opt-in auto add to cart / auto checkout) are all retained — demoted where secondary, not deleted.
- **Premium redesign.** Restrained graphite interface with off-white primary actions and status-only color; flat hairline sections instead of nested cards; Dashboard summary strip; grouped, collapsed-by-default advanced settings; system fonts (no remote font load); keyboard/focus/contrast fixes.
- **Bug fix:** manual Add to cart can no longer click Buy now (a duplicated `clickCart` meant the auto version won everywhere); it now reports "not available" when only Buy now is offered. The isolation check also no longer flags deliberate per-task fingerprint variety.
- **Extension 1.4.0** repackaged with the redesigned dashboard; reload the unpacked extension.

### 3.3.0 CamouBrowser engine (shell + renderer)
- **CamouBrowser behind the scenes.** Every task can now run in [CamouBrowser](https://camoubrowser.com/) (the Camoucat anti-detect Firefox, driven through its public `camoucat` launcher) instead of the built-in browser. Each task gets its own persistent Camoucat profile (`userData/camou/profiles/task-<id>`), so cookies, logins and storage stay separate per task and survive restarts. Camoucat draws a full anti-detect device identity per launch (navigator, screen, fonts, WebGL, audio, media/WebRTC, timezone/locale, network) and hides automation markers. When **Automatic** is selected and a CamouBrowser build is installed, it is used by default; **Settings → Performance → Browser engine** switches between CamouBrowser and the built-in browser (open tasks reload in the chosen engine), and the app shows which engine is running. With the app-wide proxy on, CamouBrowser is launched with the same proxy plus GeoIP so timezone, language, geolocation and WebRTC match the proxy exit.
- **Every existing feature keeps working on CamouBrowser pages:** price/stock/size reading and retailer integrations, alerts, refresh and retries, robot-check/sign-in detection and holds, the solve panel and its pop-out window (live frames with mouse, wheel, keyboard, copy/paste), right-click menu, checkouts and auto add-to-cart/auto checkout, cookie import, saved encrypted sessions, session clear/restore, per-task network counters, isolation check and profile cleanup.
- **Notes:** Camoucat is a full anti-detect Firefox browser per task, so an open CamouBrowser task uses more memory than a built-in webview; the "Browsers open at once" limit still applies. Download the paired CamouBrowser build once with `npx camoucat fetch` in `app/` (it downloads on first launch otherwise). `MSM_ENGINE=electron` forces the built-in browser; `MSM_ENGINE=camou` forces CamouBrowser.

### 3.3.0 renderer: auto add to cart, auto checkout, per-task fingerprints, 200 browsers (live without a new download)
- **Auto add to cart (opt-in).** Assisted settings has **Add to cart for me when the product is in stock**. The task picks the size or variant first (a sold-out size is never picked), clicks Add to cart at most once per page load, and tells you the moment it's in the cart. It fires the instant a stock alert, a back-in-stock watch or the keyword finder sees the product, and retries every few seconds while a drop page enables the button without reloading.
- **Auto checkout (opt-in).** Assisted settings has **Continue to checkout and place the order for me**. From the cart the task clicks Checkout; once the checkout form is complete it places the order itself. Two things are always yours: the card security code (never stored — the task waits until you type it, then orders) and terms to accept (never ticked — the task waits for you). The order button is only pressed when every needed field is filled. "Order placed" is notified once.
- **Each task presents as its own device.** Settings → Performance has **Vary each task's browser fingerprint** (on by default). Every task already had its own cookies, storage and cache; now it also presents its own CPU cores, memory, languages, screen size and canvas noise, so hundreds of tasks on one site don't read as one device. Each task's identity is seeded by its id, so a task is the *same* device every run — its cookies and sign-ins stay consistent — while tasks differ from each other. The user agent, platform and client hints are untouched, so nothing contradicts. The isolation check knows the variety is deliberate and no longer flags those differences.
- **200 browsers at once.** *Browsers open at once* goes up to 200 (about 125 MB each, with the measured estimate shown next to it), and the New task form and Send dialog accept up to 200 copies. Saved tasks were already unlimited.
- **Version shown.** The side menu shows the app version *and* the UI version (for example "Version 3.2.0 · UI 3.2.2"), and says **UI update available** when the published UI is newer than the one running — close and reopen the app to pick it up. The app-shell update notice is unchanged.

### 3.3.0 shell + renderer: agent & automation (download the new app for shell parts)
- **Playwright-compatible agent mode.** Start with `MSM_AGENT_PORT=9222` and existing Playwright Python/TypeScript code attaches with `connect_over_cdp` (localhost only, off by default) instead of `launch()`. In-app `window.msmAgent` lists tasks, opens a link as an Assisted queue-to-cart task, and returns the session log. See docs/AGENT.md.
- **Human handoff webhook.** CAPTCHA/2FA/sign-in holds POST `{event, task, id, why, kind, host, stage, at}` to your https webhook; the Solve panel flow is unchanged and nothing is solved automatically.
- **One config + structured session log.** Settings → Agent & automation exports/imports `monitor.config.json` (unknown/mistyped settings rejected) and exports a JSONL session log of stage/handoff/cart events with versions. No secrets in either.
- **Robots + rate limits.** The keyword finder's category crawl respects robots.txt by default (toggleable); per-site pacing and shared cool-downs already apply.
- **Optional ad/tracker blocking** from a small built-in host list (off by default, never blocks the page itself; needs app 3.3).
- **Consistency self-test** reports each running task's real browser presentation and cross-task mismatches. Report-only: nothing is spoofed.
- **IPC hardening (Claude Code review):** sensitive main-process handlers (secure storage, cookie import, session save/restore, proxy, profile clear, task save) now only accept calls from the app UI's top frame, never a task page.
- Not included, by design: fingerprint spoofing/generated device profiles, per-task proxy identities or rotation, geo-spoofing, humanized input, automated CAPTCHA solving.

### 3.2.4 renderer: Claude Code review fixes (live without a new download)
- **No false "Browser configuration changed" alerts from zoom.** Display scaling (`devicePixelRatio`) follows the app's own pane zoom, so it is no longer recorded or compared between tasks.
- **Embedded product matching is stricter.** Names match as whole phrases with an exact-match bonus, a product's variants are no longer rival candidates, and the winner needs a clear lead — a substring recommendation ("Pikachu" for "Pikachu Plush") can no longer win and fire a false in-stock alert. Formatted/sale prices count as candidates again, variants with unknown stock are not reported sold out, and when embedded stock disagrees with the visible page, the visible page wins.
- **Single-source readings are not "sources disagree".** Confidence is only low when sources actually disagree; a generic site read from the visible page is medium confidence with no warning suffix.
- **A chosen variant dropping out of a reading is unknown, not a restock.** It no longer falls back to product-level stock/price and fires false alerts. Variant price alerts also apply when only price alerts are on, and one restock produces one message.
- Window resize/scroll zoom is genuinely debounced now.

### 3.2.3 renderer: queue-to-cart flow and version status (live without a new download)
- **A task that receives a link now runs the whole assisted flow.** Drop-alert tasks and tasks sent a link (Send link to tasks, with the new **Queue + find product** option on by default) become Assisted tasks targeting that link: the link opens so the task can stand in the queue, finder keywords come from the link and the drop post text, and the moment the task is through the queue the keyword finder carries on by itself and gets Add to cart ready.
- **Queue waiting is explicit.** While in a queue/waiting room the task never refreshes, navigates or searches (that could lose its place), its status shows how long it has been holding its place, and getting through alerts you with the wait time.
- **Add to cart from the app, by your click.** When the product is found, an **Add to cart** button appears on the task row and in the Solve panel. Pressing it clicks that one enabled Add to cart button in the task, once, and reports when the task reaches the cart. It never runs by itself, never presses Buy now, and checkout/order placement stay yours. A size in the keywords is still only outlined for you to pick.
- **Version status is always visible.** The sidebar and Settings → About & updates show the app (shell) and screen (renderer) versions you are running, whether they are the **latest** or an **old version**, the latest published versions, a **Check for updates** button, and the recent version history. If the check cannot run (offline copy), it says so instead of claiming to be up to date. Every update now bumps the renderer version, `version.json`, the in-app history and this changelog together.

### 3.2.2 renderer: reading reliability (live without a new download)
- **Negative stock states are no longer read as in stock.** Values such as `Unavailable`, `NotAvailable` and `NotInStock` contain positive-looking substrings and could previously be interpreted as available.
- **Variant alerts now judge the chosen variant.** When a task specifies a size or variant, another variant being in stock or cheaper no longer fires its stock or price alerts. Shopify, embedded-state and JSON-LD readings keep each variant's own price where the site provides it.
- **Embedded product data is matched to the page.** Retailer state that also contains recommendations is scored against the product SKU/id in the address and the page heading/title, instead of taking the first object with a name and price. If several products are plausible and none can be matched, the app falls back to the visible page rather than guessing.
- **Readings carry confidence.** When the retailer reading and the generic page reading disagree on price or stock, the reading is marked low-confidence, the disagreement is logged once and included in diagnostics, and any alert says the sources disagree. Alerts are not suppressed.
- Variant labels with no stock information are no longer reported as sold out, and size matching understands labels such as Medium/M and Extra Large/XL.
- **Task identity is unique and stable.** New task ids are UUIDs checked against existing tasks, the Drop-alerts profile and profiles awaiting wipe, instead of a timestamp plus four random characters. Saved tasks with a duplicate, reserved or partition-unsafe id are repaired on start: the first task keeps its profile and the repaired task starts fresh, rather than two tasks silently sharing one session. Checkout-profile, login and template ids use the same checked allocation.
- **Browser presentation is recorded more completely.** The per-task configuration record now includes client-hint platform/brands, mobile flag, display scaling, CPU cores, device memory and graphics, so a change in any of them is reported. The isolation check also flags a retailer session limit being exceeded and any task whose recorded configuration changed. Identifiers are still never varied per task: every task presents the same real browser, with only its profile/session separate.
- **Bulk actions no longer burst a site.** Reload all, sending every task to one address, starting a whole Assisted group, and reloading after a group cookie import now take turns per site through the same pacing as automatic loads. Window-resize zoom changes are debounced so dragging the window edge doesn't churn every task's viewport.

### 3.2.1 renderer: many tasks on one site, shared block cool-down (live without a new download)
- **Tasks on the same site take turns loading.** Settings → Performance has **Pages loading at once per site** (default 2) and **Gap between pages on the same site** (default 3 seconds, with a little random spread). Startup, auto-refresh, retries, Resume on a selection and Send link to tasks all go through it, so ten tasks on one shop reach it one after another instead of in one burst. A task waiting for its site doesn't hold up tasks on other sites, page loads you or the keyword finder start count toward the gap too, and loads you start go ahead of automatic ones. A task waiting its turn shows "Waiting: pacing loads on example.com". Refresh and Resume on a single task and adding a task go straight away as before.
- **A block or rate limit now pauses every task on that host, not just the one that saw it.** Previously each task only knew about a block it personally hit; other tasks checking the same site kept reloading on their own schedule, which could re-trigger the block before it ever had a chance to clear, making it look permanent. Now the cool-down is shared per host, and repeated blocks on the same host make it last longer (same backoff shape as per-task retries, capped at an hour). The log names the host and how many other tasks are waiting it out with it.
- Rate limits (HTTP 429/503) count too, and so does a task that is blocked again on a retry. Only a block seen again after the cool-down ended makes the next one longer; after an hour without one, it starts over at 5 minutes. A page on that site that loads normally after the block (you refreshed it or solved the step) ends the cool-down for all its tasks.
- Retries, the keyword finder's page steps and the back-online reconnect wait out the host's cool-down too, and when it ends the waiting tasks reload a few seconds apart instead of all at once.
- Tasks on the same site take turns: when several are started together, their first checks are spread across the check interval instead of landing in a burst.
- Waiting tasks say so ("Waiting: example.com is cooling down after a block (8m left)"), task details show when the next check will be, the Dashboard health line lists each site that's cooling down with a **Clear cool-down** button, and the diagnostic report lists each site's blocks and cool-down. Loads you start (adding a task, Resume, Send link to tasks) don't wait out a cool-down.
- A task that was blocked once, long ago, can lead shared checks again (it was barred for the rest of the session, so every task on that product checked for itself).
- **Per-retailer pacing override** (Settings → Retailers): each retailer can have its own *Loading at once* and *Gap between pages* (down to 0.5s, or none), instead of the app-wide per-site values. Use it to send several tasks to one site, such as Pokémon Center, faster. The site's sessions-per-shopper warning is unchanged.

### 3.2.0 shell: Solve panel (download the new app for Pop out)
- **Solve panel** (Solve button, top right, with a count). It shows the tasks that need you (robot checks, sign-ins, age and terms steps, blocks, alerts waiting, any button only you can press) one at a time, with the task's own live page enlarged at the side. Use ‹ › or the task row to move between them, switch to all tasks, open one full size, press Resume, and drag the edge to resize. When a task needs you, it opens here instead of full screen (Settings → Notifications).
- **Pop out** (app 3.2) moves the panel to its own window for another monitor. It shows a live picture of the task's page and passes your own mouse, scrolling and typing (with copy and paste) to that page, in the task's own browser and session. It has the same ‹ › and task row, Resume, Open in main window, and Back to side panel.
- The app never answers a check or presses the button for you.

### 3.1.2 renderer (live)
- **Right-click menu** in the X window and every task page (they had none): Copy link (X's t.co links are copied as the real address the post shows), Open link as a Manual task, Send link to tasks, Copy, Paste, Copy page address, Back, Reload.
- Drop alerts → Recent posts: clicking a link copies it.
- **Templates remember how many tasks to make.** Set "How many copies" before **Save as template**; choosing that template in the New task form fills it in, so pasting the link and pressing Create makes them all at once. The template list and menu show the count.
- **Copy link** on every notification (Dashboard and Activity): copies the product link the alert is about without opening the task.
- **How many copies** in the New task form and **New tasks to add** in the Send dialog now go up to 100.
- **Browsers open at once** now goes up to 100 (64, 80, 100 added), with a memory estimate next to it, measured per browser on your computer once tasks are running.

### 3.1.1 renderer: stability (live without a new download)
- **Shared checks.** When several tasks watch the same product page, one checks it (highest priority, then first in the list) and the others take its reading and run their own alerts, instead of each reloading the page. Their pages, carts and sign-ins aren't touched. Tasks that watch page text or page changes, or are held, on another page or paused, check for themselves. If the leader pauses or fails, the next task takes over. Settings → Performance has a switch, and Analytics counts the page loads saved.
- **Offline.** When the computer goes offline, refreshes and retries wait instead of failing and using up retry attempts. When it's back, tasks with errors load again, and both events are notified.
- **Profile reset detection.** Cookies are counted each minute. A profile that had several and suddenly has none, with nothing in the app clearing it, is reported.
- **Browser configuration changes.** What each task presents (user agent, platform, languages, time zone, screen) is recorded with the task and checked every 30 minutes. A change, usually from an app update or a display change, is reported because sites may ask you to sign in again. It is only recorded, never set.
- Task details show session health (cookies, recorded configuration) and the shared-check role.

### 3.1.0 shell: isolation and sessions (download the new app)
**Fixed.**
- Task pages got every permission they asked for (Electron's default), including camera, microphone, location, notifications and USB/serial/HID devices. Now only full screen, clipboard write and pointer lock are allowed; everything else is refused and counted per task.
- Quitting didn't wait for the last cookie write, so a sign-in made just before closing could be lost. Quitting now waits up to 3 seconds for it. Local storage is now flushed with cookies every 5 seconds, not just cookies.
- Sign-in pop-ups ("Sign in with ...") were loaded in place of the page that opened them, which breaks sign-ins that report back to that page. A sized pop-up now opens in a small window in the same task profile, keeps its link to the opener, and can't open other windows or profiles.
- Deleting a task didn't clear its saved HTTP sign-ins, compiled code or DNS cache, and left its encrypted saved session file. A delete now clears all of these.
- If the app closed during a delete's 8-second Undo window, the profile was never wiped. The pending wipe is now remembered and finished on the next start, along with any other profile folder no saved task owns.

**Added.**
- Isolation check (Profiles). It confirms each open task browser is in its own profile and page and each profile has its own folder on disk. It flags cookies that are identical in several tasks (for example one cookie file imported into many), reports refused permissions and leftover profiles, and compares what each task's browser presents (user agent, platform, client hints, languages, time zone, screen, cores, graphics, automation flag). It flags inconsistencies inside one browser and differences between tasks. It is read-only: identifiers are never changed or varied per task.
- Per-task connection counters (requests, failures by error, 4xx, 5xx, 429, cache hits, average time, last page response with server address, last error) and refused permissions in task details. Task details also have "Check what this browser presents".

### 3.1.0 renderer: task management (live without a new download)
**Task management.** Saved tasks are separate from running browsers. No limit on saved tasks (was 16). New **Settings → Performance → Browsers open at once** (default 16) drives the scheduler: tasks over it wait as "Saved" with no browser and start by priority when one frees up; lowering it closes idle browsers. Paused tasks close their browser by default (switchable); sessions are kept in the profile.

**Pokémon Center.** The hardcoded 2-task limit is removed from task creation, editing, drop alerts and the Send dialog. It is now a site restriction (`sessions: 2` in retailers.js) that warns when more than 2 Pokémon Center tasks run at once. The site's own limits still apply.

**Replace.** Available from task details and the New task form for any task. Keeps the old task's settings, stops and cleans it up fully, and can be undone. The old "site is full, replace one" message is gone.

### 3.0.0 (shell and renderer; download the new app for memory/CPU measurements and atomic saves)
**Retailer integrations.** New `retailers.js`: one description per retailer (Pokémon Center, Target, Walmart, Best Buy, GameStop, any Shopify store) read by one page-side reader, with the generic reader filling gaps. Reads SKU and variant SKUs. Detects a changed site layout (the integration finds nothing, the generic reader stands in) and notifies once. Per-retailer minimum check interval and on/off in Settings → Retailers; compatibility shown in the New task form and task details. Guide: docs/RETAILERS.md.

**Monitoring engine.** Automatic loads are skipped while the same task is already loading. Browser crashes are recovered in the same profile (held after 3 in 10 minutes); the app window reloads itself if the UI crashes. Retailer minimum intervals apply to auto-refresh. Existing: load slots, priorities, timeout, exponential backoff, per-task timing spread for load distribution.

**Manual intervention and website setup.** Sign-in pages (for monitoring tasks) and age checks now hold the task, notify, notice when you've finished without a reload, and wait for Resume. Terms checkboxes are flagged and never ticked. Your country (Settings → Shopping preferences, with postcode and currency) is picked when a site asks; currency mismatches are shown. **Changed:** Assisted cookie-banner handling now declines optional cookies and never accepts them. Every intervention is recorded (Needs you → Intervention history, and per task).

**Notifications.** Kinds (restock, price, needs you, failures, network, crashes, integrations), read/unread with a badge, filters, mark all read, per-kind delivery settings, per-task mute, and duplicate suppression. New notifications for network problems, proxy failure and recovery, retries giving up and browser crashes.

**Interface.** Five sections: Dashboard (totals, paused, attention, health line, availability changes, recent notifications), Tasks (list, Grid and Drop alerts tabs; the task list moved here from the Dashboard), Profiles, Activity (Notifications, Needs you, Logs, Analytics), Settings (Notifications, Shopping preferences, Retailers and Diagnostics added; the alert toggles moved here). Task details add checkout progress, SKU, site setup needs, interventions, integration status and **Select <variant> on the page**.

**Analytics and diagnostics.** Analytics page from measured data: average response, successful and failed checks, uptime, network errors, memory and CPU per task browser, notifications recorded and delivered, crashes and recoveries, integration health. Export diagnostic report (secrets removed), debug mode with a per-task trace, redaction of tokens, emails and card-like numbers in logs and notifications.

**Shell 3.0.** Atomic task saves with a last-good backup and fallback on load; `metrics` IPC; UI crash reload.

**Strict sites.** When Pokémon Center already has its 2 tasks, the New task form offers to replace one of them (for example one that stopped working) instead of refusing.

**Security and input.** Only http and https addresses are accepted. A stuck screenshot could leave a hidden task drawn over the app and swallowing clicks; captures now time out and the overlay ignores the pointer.

**Tests.** 50 automated tests (was 32): simulated retailer sites over HTTPS for every integration (readings, SKUs, restock, layout change, settings), plus sign-in and age holds, terms, cookie decline, country pick, crash recovery, network outage, notifications, dashboard, analytics, diagnostics redaction and damaged-file recovery. `npm run perf` for load and soak runs.

### 2.4.0 (renderer only, live, no reinstall; needs shell 2.3.0 for sessions and the proxy)
**Reliability audit.** Checked session save/restore and persistence across restarts, proxy failure and fallback, schedule accuracy, load-slot limits, duplicate notifications and memory during long runs. Fixed:
- **Schedules** were long timers: they drifted after the computer slept and broke for times more than about 24.8 days ahead. Start and stop are now checked every second.
- **Duplicate notifications:** one check that tripped several alerts (for example a price drop and a size opening up) sent one notification per alert. It now sends one combined notification.
- **Assisted watches** re-alerted on every refresh while an item stayed in stock or the text stayed on the page, and page-change watch kept alerting after one change. Each now alerts once per change.
- **Task file safety:** a damaged `tasks.json` could lose every task. Every save now also keeps a backup copy in the app's storage, used if the file can't be read.
- **Deleting two tasks within 8 seconds** skipped clearing the first task's browser profile. Fixed.
- **Ticking a task's checkbox** (new in this version) opened its details. Fixed during testing.
- Memory: an 8-minute soak with 8 tasks checking every 15 seconds stayed flat (UI heap 10 MB throughout; all logs and lists are capped).

**New task form.** One **+ New task** button opens a single form: product link, name (optional, taken from the product), retailer (filled from the link), variant, check interval, priority, stock and price-drop alerts (on by default), and under More options start and stop times, group, Manual or Assisted, and Qty. Replaces the old inline add row.

**Dashboard organization.** One task list replaces the separate Product monitor, Manual and Assisted boxes. Search by task or product name, filter by retailer and status, sort by priority, most recent activity, name or price, group by retailer (sort and grouping are remembered). Tick tasks to pause, resume or delete them together; delete asks first and has an 8-second Undo for the whole batch.

**Duplicate a task.** Copies every setting into a new, independent task with its own profile, status and history.

**Task templates.** Save settings as a named template from the New task form or from a task's details; pick one in the form; rename, delete or start a task from one on the Tasks page.

**Task details** (replaces History). Product info, current availability, monitoring status, last successful check, next scheduled check, attempts this session, recent errors and the activity history, with a folded Technical details section (profile id, page stage, reading source, load time, slot, saved failures, screenshots). Buttons: Open, Pause/Resume, Duplicate, Save as template, Edit.

**Visual cleanup.** Flat stat cards with a coloured edge instead of gradients, status pills with a dot, one toolbar style, consistent dialog headers and footers, two-column details layout, icon-only sidebar and single-column layouts under 900px wide. No new animations or dependencies.

**Tests.** 7 new end-to-end tests (32 in total) cover the form defaults, templates, duplicate, search/filter/sort/group, bulk actions with Undo, the details dialog, Assisted tasks made from the form, and one-notification-per-check. All existing tests were updated for the new UI.

### 2.3.0 (shell)
- **Browser sessions:** Save state and Restore per task (encrypted cookie snapshot, restored into the same task), shown on the Profiles page with each profile's status.
- **App-wide proxy:** HTTP, HTTPS or SOCKS5, with an encrypted username and password, Test connection, a status pill and sidebar badge, a 5-minute health check, live on/off without a restart, and an optional direct fallback.
- Also in the renderer:
  - start and stop schedules for every task
  - load slots (pages loading at once)
  - page load timeout
  - failure types and a saved error history on the Logs page
- Test hooks: `MSM_LOCAL_UI`, `MSM_USER_DATA`, `MSM_PROXY_TEST_URL`.

### Renderer updates (live, no reinstall), after 2.2.0
- **Product monitor:** every load reads name, price, currency, stock and sizes (JSON-LD, then meta tags, then the visible page). The Dashboard has a Product monitor table (stock, price, alerts, last check, status, per-session stats) and an "In stock" stat.
- **Alerts per task:** in stock or back in stock, price drop, price at or under a target, any price change, sizes available, text appears, page changes. They fire on the change only, and the last reading is saved across restarts. A **Notifications** feed is on the Dashboard.
- **Task controls:** an **Edit** dialog for any task (name, address, group, interval, priority, type, alerts). **Pause and Resume** for any task. A **History** dialog per task (reading, sizes, log, stats, screenshots). **Priority** (High/Normal/Low) sorts every list.
- **Retries:** exponential backoff for failed loads and rate limits (Settings → Retries: first wait, longest wait, stop after). The status shows "retry n/limit in …".
- **Manual intervention:** robot checks and blocked pages hold the task (no refresh, page left open) until you clear the step and press **Resume**. The app notices when the check is gone.
- **Logs page:** all activity with an errors-only filter and a task filter, plus screenshots taken automatically on failures, blocks and holds.
- **Profiles page:** the session list now shows each profile's status and last load, with Reload.
- **Security:** an optional **PIN lock** (PBKDF2 hash only) with auto-lock. Checkout profiles and logins aren't loaded while locked.
- **Tests:** `npm test` (unit and end-to-end with Playwright `_electron` against a fake shop). The shell has test-only env hooks `MSM_LOCAL_UI` and `MSM_USER_DATA`, which ship in the next shell build and change nothing for users.
  - Strict sites (`pokemoncenter.com`) are capped when tasks are created too, at 2 tasks. The Dashboard shows how many are open.
  - Assisted crawl is slower: 12 pages at most, a fixed 4-second gap, and a 3-minute retry.
  - Broader detection of blocked pages (Cloudflare, Imperva, rate limits, "unusual activity"). These go to Needs you, Assisted pauses, and refresh stops for 5 minutes.
  - Auto-refresh skips product, cart and checkout pages.
- **Drop alerts:** **Open as Manual** button on each link; Send dialog suggests 1 new task within the site limit.
- **Grid / Needs you:** "Needs you only" filter on Grid, plus a **Show in Grid** button and per-item Grid buttons on Needs you.
- **Drop alerts:**
  - Watches any number of X accounts in their own signed-in profile.
  - Live feed with Copy and "Send to tasks" for single tasks, several tasks or a whole group.
  - Auto task on drop or queue links.
  - Per-site cap for strict stores (Pokémon Center).
- **Assisted target product link:**
  - Uses the link as a hint: site, name words and product ID.
  - Strict matching: product-type check, page verification, and no near-miss opens.
- **Sharper keyword matching:**
  - Handles plurals, synonyms, `"exact phrase"`, `-skip` and `size:N` (outlines the size).
- **Task tools:**
  - Qty when adding tasks; a batch shares its Assisted settings.
  - Start all / Stop all for Assisted tasks.
- **Keyword finder:**
  - Order: current page, then site search, then a gentle crawl of the site.
  - Strict queue hold: a task in a queue is never refreshed or moved.
- **Manual and Assisted sections.** Assisted tasks support:
  - scheduled start
  - stock, change or text watch
  - queue alerts
  - closing cookie banners
  - picking the region / country
  - fill-on-appear
  - a "Needs you" page
- **Autofill:**
  - Chrome-style fill bar for checkout and sign-in pages.
  - Encrypted saved logins.
- **Viewing:**
  - Grid columns (1–6) and page scale.
  - Inline task preview at "Fit page" scale; Expand for full size.

### 2.2.0 (shell)
- Encrypted storage (`safeStorage`) for checkout profiles and logins, with no CVV.
- Refresh / Close buttons everywhere.
- Page-stage statuses: blocked, queue, product, cart, checkout, confirmed.
- Click-to-Autofill.

### 2.1.0
- Task groups, grid view, and importing the user's own cookies per group.

### 2.0.0
- Desktop app: one persistent browser profile per task, and a task-board UI loaded live from GitHub Pages with an offline fallback.

## Website and extension
- **Website v8:**
  - Task board; minimized-but-running panes; CAPTCHA auto-open; minimal dark theme.
- **Unblocker 1.3.0:**
  - Unblocks framed sites only inside the monitor.
  - Keeps links, forms and pop-ups inside the pane.
  - Session rule by tab ID for in-pane redirects.
