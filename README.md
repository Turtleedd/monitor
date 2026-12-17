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

### For developers (and AI assistants) picking this up

**Requirements:** Node.js 20+ and npm.

```bash
cd app
npm install          # Electron 45 + @electron/packager
npm start            # runs the app (loads the live UI from GitHub Pages; falls back to app/renderer/)
```

To run with **your local UI edits** instead of the live site, temporarily point `REMOTE` in `app/main.js` at an unreachable URL (for example `http://127.0.0.1:1/x/index.html`). The app then falls back to the bundled `app/renderer/`. Don't commit that change.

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
