# Changelog

## Desktop app

### 3.3.0 shell + renderer: execution engine efficiency (renderer part live; download the new app for the shell part)
Measured with the new `npm run scale` (75 monitoring tasks, 10 hosts, 30s checks, app limits opened up, 4-core machine):

| | 3.2.1 | 3.3.0 |
|---|---|---|
| UI thread busy (scheduler, events, drawing) | 54% | 18% |
| UI event-loop lag p95 / max | 76 / 661 ms | 17 / 404 ms |
| Whole-app CPU | 32.6% | 22.9% |
| Memory per task | 138 MB | 122 MB |
| Browser start → first page done (avg) | 5.4 s | 4.2 s |

At 50 tasks UI busy went from 29% to 11% and CPU from 18.7% to 12%. Page loads per minute are unchanged: they are set by each task's interval, not by the engine.

**Renderer (live).**
- **Redraws no longer grow with the square of the task count.** Each status line asked "which task checks this product for the others?" by scanning every task; shared-check leaders are now worked out once per pass. Addresses, product keys and retailer lookups are parsed once per URL.
- **Redraws are bounded.** At most once per frame, and spaced so drawing stays under about a fifth of the UI thread, which also runs the scheduler and receives every task's browser events. Hidden pages' lists are refreshed at most once a second, and the page you open is drawn at once.
- **Engine saves are folded together.** Navigation, product readings, cookie counts and browser-configuration records rewrote the whole task file each time. Now they're written at most once a second, and an unchanged file isn't rewritten. Your own changes are still written at once, and a pending write is flushed when the app closes.
- A page's regular "nothing changed" status report no longer triggers a redraw. The scheduler counts open browsers once per pass instead of once per waiting task. The product reader's source is built once.
- `msmDebug().engine` reports scheduler passes and time, redraws and time, and saves.

**Shell 3.3.0 (download).**
- Robot-check and sign-in detection in each page reads the page text (forcing layout) only after the page changed, plus a full look every 15 seconds. It used to read it every 3 seconds in every open task. Reports to the app keep the same timing.
- Cookies are written to disk only for profiles whose cookies changed, and local storage only for profiles with a page open, plus once when the last page closes. Before, every profile ever opened was flushed every 5 seconds.
- Request timing is measured for the page request only, filtered before any JavaScript runs. Before, every image and script cost two extra calls into the main process. Request counters still count everything. Task details now say "ms average page response".
- Task-file saves skip re-reading the previous file when this run wrote it. Spell checking is off in task pages. Memory metrics read process data once per poll.

**Unchanged on purpose:** per-site pacing (2 loads at once, 3s gap), the shared block cool-down, retailer session warnings and the 15s minimum interval. "Browsers open at once" stays user-set (about 120 to 140 MB per browser measured; each task needs its own browser process for isolation).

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
