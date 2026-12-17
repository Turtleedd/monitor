# Version 3.0: audit, plan and release report

## Phases 1–3: audit findings (before 3.0 work)

Already present (2.2–2.4): per-task isolated profiles, generic product reader (JSON-LD, meta, visible page), stock/price/size/text/page alerts, load slots with priority, page timeout, exponential backoff, rate-limit cool-down, robot-check and block holds with Resume, encrypted session save/restore, app-wide proxy (HTTP/HTTPS/SOCKS5, test, health check, fallback), encrypted checkout profiles and logins (no CVV), checkout autofill (never submits), stage detection (product/cart/checkout/queue/confirmed), Assisted region pick, PIN lock, New task form, templates, duplicate, search/filter/sort/group, bulk actions, task details, error history and categories, screenshots, 32 automated tests.

Missing or weak:
- No per-retailer integrations, SKU reading or layout-change detection.
- No browser crash handling (a crashed task stayed dead).
- Automatic loads could be queued for a task whose page was already loading.
- Sign-in pages, age gates and terms were not detected as interventions; no intervention history.
- Assisted cookie handling clicked **Accept** (conflicts with "never accept agreements automatically").
- Notifications had no kinds, read state, per-kind or per-task settings; no network/crash/proxy notices.
- No real memory/CPU measurement, analytics page, diagnostic export, debug trace or log redaction.
- `tasks.json` written non-atomically.
- Navigation had 8 top-level pages.
- Bug found during testing: a screenshot capture that hung left a hidden task drawn over the app, swallowing clicks.

## Phase 4: plan (as executed, highest value first)
1. Retailer integration layer + simulated-retailer tests. 2. Crash recovery and duplicate-load guard. 3. Intervention and website-setup detection. 4. Notification model. 5. Five-section navigation and dashboard. 6. Measured analytics, diagnostics, redaction. 7. Shell 3.0: atomic save, metrics IPC, UI crash reload. 8. Tests, load/soak runs, docs, builds.

## Report

### 1. Implemented in 3.0
Retailer integrations (Pokémon Center, Target, Walmart, Best Buy, GameStop, Shopify, generic) with SKU/variant reading, layout-change fallback and per-retailer settings; duplicate-load guard; crash recovery; retailer minimum intervals; sign-in and age holds; terms flagging; cookie decline; saved country/postcode/currency with country pick and currency warnings; intervention history; checkout progress and on-request variant selection; notification kinds, read/unread, per-kind and per-task delivery settings, network/proxy/crash/give-up notices; five-section UI with dashboard health; Analytics; diagnostic export; debug trace; redaction; atomic saves; input validation.

### 2. Present before 3.0 (kept, reused)
See the audit list above. Load slots, backoff, holds, sessions, proxy, wallets and the 2.4 task workflows were reused, not rebuilt.

### 3. Tested successfully (automated, `npm test`: 50 of 50 pass)
- Retailers (7): description checks, every integration's name/price/SKU/stock, Shopify variants and SKUs, restock detected once per retailer, layout change fallback + flag, settings and compatibility, URL validation.
- 3.0 workflows (11): sign-in hold → user signs in → noticed → Resume; age gate held and never clicked, noticed without reload, intervention recorded; terms never ticked; cookie banner declined; country picked; browser crash recovered in a new process; network outage → retry → one network notification → recovery; unread/mark read/kind filter/mute; dashboard counts and health; analytics with measured memory; debug trace and redacted export; damaged `tasks.json` recovered from `.bak`.
- All 32 earlier tests still pass after the navigation change.

### 4. Failed testing
None in the final runs. During development, 3 real defects were found by the tests and fixed (stuck screenshot overlay, redaction corrupting timestamps in reports, test readiness race).

### 5. Known limitations
- Integrations were tested only against simulated pages; the real sites weren't reachable from the build environment. Watch Analytics → Retailer integrations after first use.
- Recovery after an outage waits for the next backoff retry (up to the configured longest wait).
- No add-to-cart, order submission, CAPTCHA solving, terms/age acceptance, per-task proxies, rotation or fingerprint changes (deliberate).
- 16 tasks max; 2 for Pokémon Center. Mac builds unsigned. The live UI is served from GitHub Pages: repository access equals code access.
- CPU figures come from a shared container and are noisy.

### 6. Remaining work
- Verify each integration against the live sites and adjust selectors.
- Code-signing for Mac/Windows builds; optional integrity check for the live UI.
- Longer (multi-hour) soak on a real desktop.

### 7. Measurements (Linux container, Electron 45, local test shop; `npm run perf -- 12 16 15 4`)
| Measure | Result |
|---|---|
| Startup to UI ready, no tasks | 651 ms |
| Startup to UI ready, 16 tasks | 518 ms; all 16 product readings within 404 ms more |
| Startup with a damaged task file (recovered) | 470–627 ms |
| 12-minute run, 16 tasks, 15 s checks, 4 load slots | 710 checks, 32 failed (all during a 60 s network cut) |
| Average page response | 33 ms (local server; real sites will be slower) |
| Uptime | 100% before the cut, 87% over the whole run including the cut |
| Recovery after the cut | 16 of 16 tasks recovered, through backoff retries |
| UI heap | 12 MB at start, 12 MB at end (flat) |
| Whole app memory (20 processes) | 1.9–2.1 GB working set, flat (about 125 MB per task browser) |
| CPU, whole app | 1–5% typical; 13–28% for about a minute near the end (not reproduced; shared machine) |
| Duplicate loads skipped / crashes | 0 / 0 in the run; crash recovery covered by the test suite |
| Notifications | 17 recorded, 17 delivered (1 alert + 16 network problems, one per task) |

Bottleneck: memory is dominated by one Chromium renderer per task (~125 MB each); this is the price of isolated profiles. Load slots (Settings → Performance) cap how many load at once on slower computers.
