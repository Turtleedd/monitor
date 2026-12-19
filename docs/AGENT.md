# Agent & automation

Monitor can be driven by your own Playwright code, and can hand off to a human
when a site asks for one. It does not spoof fingerprints, rotate proxies or
identities, humanize input to look non-automated, or solve CAPTCHAs.

## Playwright (Python / TypeScript)

Start the app with a local debugging port (off by default):

```sh
MSM_AGENT_PORT=9222 "Multi-site Monitor"
```

Then swap only the launch call for a connect call; the rest of your Playwright
code works against the app's real pages and task profiles:

```python
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    browser = p.chromium.connect_over_cdp("http://127.0.0.1:9222")
    page = browser.contexts[0].pages[0]
    print(page.title())
```

```ts
import { chromium } from 'playwright';
const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
const page = browser.contexts()[0].pages()[0];
console.log(await page.title());
```

Security: anyone who can reach that port controls the app, including signed-in
task sessions. It binds to 127.0.0.1 and only opens when you set
`MSM_AGENT_PORT`. Never expose it. Automated add-to-cart and checkout through
this port are unsupported and outside Monitor's rules: a human presses those
buttons in the app.

In-app, `window.msmAgent` exposes `tasks()`, `openLink(url, text)` (creates an
Assisted task that queues, then finds the product) and `sessionLog()`.

## Human handoff

CAPTCHAs, 2FA, sign-ins and age/terms steps pause the task and appear in the
Solve panel. Set **Settings → Agent & automation → Handoff webhook** to an
https URL to also receive a POST: `{event, task, id, why, kind, host, stage, at}`.
No cookies, passwords or card data are sent. Resume in the app when done.

## Config and session log

**Export config** writes `monitor.config.json` (concurrency, pacing, rate
limits, robots, ad-blocking, webhook, notifications). **Import config**
validates it and rejects unknown or mistyped settings. **Export session log**
writes JSONL stage/handoff/cart events with the app/screen versions, so a
session can be reproduced. Secrets are never included.

## Rate limits, robots, ad/tracker blocking

Per-site pacing, shared block cool-downs and `Retry-After`-style backoff are
built in and configurable in Settings → Performance / Retailers. With
**Respect robots.txt** on (default), the keyword finder's category crawl skips
paths disallowed for `*`. Optional ad/tracker blocking uses a small built-in
host list (off by default, never blocks the page itself); it is not uBlock and
downloads no lists.

## Consistency self-test

**Run consistency self-test** reports each running task's real browser
presentation (UA, platform, client hints, timezone, languages) and any
mismatches between tasks. It reports only — nothing is spoofed to pass.

## Headless / virtual display

The test suite runs the real app under Xvfb: `xvfb-run -a npm test` in `app/`.
That is the supported headless mode for automation and CI.
