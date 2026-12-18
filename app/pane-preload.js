// Runs inside each task's page. Reports whether the page is showing a
// CAPTCHA, an "are you a robot" check or a sign-in form.
const { ipcRenderer } = require('electron');

const CAP_FRAMES = [
  [/recaptcha\/(api2|enterprise)\/(anchor|bframe)|recaptcha\.net/i, 'reCAPTCHA'],
  [/hcaptcha\.com/i, 'hCaptcha'],
  [/challenges\.cloudflare\.com/i, 'Cloudflare check'],
  [/arkoselabs\.com|funcaptcha\.com/i, 'puzzle check'],
  [/captcha-delivery\.com/i, 'robot check']
];
const CAP_SEL = '#challenge-form,#challenge-running,#cf-challenge-running,.cf-turnstile,#px-captcha,' +
  '.h-captcha:not([data-size=invisible]),.g-recaptcha:not([data-size=invisible]),#captcha-container';
const TITLE_RE = /just a moment|attention required|are you a (robot|human)|verify you are human|bot (check|verification)|captcha|security check|human verification/i;
const TEXT_RE = /verify (that )?you('| a)re (a )?human|are you a robot|i'?m not a robot|press (&|and) hold|unusual traffic from your|confirm you('| a)re not a robot|complete the security check|checking if the site connection is secure|checking your browser|prove you('| a)re human/i;
const visible = el => { const r = el.getBoundingClientRect(); return r.width > 30 && r.height > 20 && getComputedStyle(el).visibility !== 'hidden'; };

function captcha() {
  for (const f of document.querySelectorAll('iframe[src]')) {
    if (/size=invisible/.test(f.src) || !visible(f)) continue;
    for (const [re, name] of CAP_FRAMES) if (re.test(f.src)) return name;
  }
  if (TITLE_RE.test(document.title)) return 'robot check';
  const el = document.querySelector(CAP_SEL);
  if (el && visible(el)) return 'CAPTCHA';
  const text = (document.body && document.body.innerText || '').slice(0, 20000);
  if (TEXT_RE.test(text)) return '"are you a robot" check';
  return '';
}
const signin = () => [...document.querySelectorAll('input[type=password]')].some(visible);

// The full check reads the page's text, which makes the page lay itself out: on a big store page that is real work, and
// every open task did it every 3 seconds. Now it runs only when the page changed since the last look (nodes, attributes,
// text or title), plus a full look every 15 seconds for changes no mutation reports (a resize, a CSS animation). The
// answer is still reported every 3 seconds while a check is showing and every 15 seconds otherwise, as before.
let last = '', lastSent = 0, msg = null, changed = true, lookedAt = 0;
function check() {
  if (!document.documentElement) return;
  const now = Date.now();
  if (changed || !msg || now - lookedAt >= 15000) { changed = false; lookedAt = now; msg = { captcha: captcha(), signin: signin() }; }
  const key = JSON.stringify(msg);
  if (key !== last || msg.captcha || now - lastSent > 15000) {
    last = key; lastSent = now;
    ipcRenderer.sendToHost('status', msg);
  }
}
window.addEventListener('DOMContentLoaded', () => {
  try { new MutationObserver(() => { changed = true; }).observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true }); } catch (e) { changed = true; }
  check(); setInterval(check, 3000);
});
