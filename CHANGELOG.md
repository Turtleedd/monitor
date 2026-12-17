# Changelog

## Desktop app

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
- **Gentler behavior and fewer blocks** (contributed by another AI, reviewed and adjusted):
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
