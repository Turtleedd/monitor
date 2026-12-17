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

The desktop app in `app/` runs every task in its own browser profile, like a separate Chrome user: logins, cookies and storage never mix between tasks. Its task-board screen loads from this site, so changes show up the next time you open the app, with no reinstall. If an update ever needs a new download, the app's side menu says "App update available".

Run from source: `cd app && npm install && npm start`.
