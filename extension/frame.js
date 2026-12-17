// Runs inside pages shown in the monitor's panes (and nowhere else).
// Reports the page title and address, and whether it is showing a CAPTCHA,
// an "are you a robot" check or a sign-in form, so the monitor can alert you.
(() => {
  if (window === window.top) return;
  const anc = [...(location.ancestorOrigins || [])];
  const topOrigin = anc[anc.length - 1];
  if (!topOrigin) return;
  const DEFAULT_HOSTS = ['turtleedd.github.io', 'localhost', '127.0.0.1'];
  const paneTop = anc.length === 1;

  chrome.storage.sync.get('hosts').then(({ hosts }) => {
    hosts = Array.isArray(hosts) ? hosts : DEFAULT_HOSTS;
    let u; try { u = new URL(topOrigin); } catch (e) { return; }
    const ok = (u.protocol === 'chrome-extension:' && u.host === chrome.runtime.id) || hosts.includes(u.hostname);
    if (ok) start();
  }).catch(() => {});

  const CAP_SEL = '#challenge-form,#challenge-running,#cf-challenge-running,.cf-turnstile,#px-captcha,' +
    '.h-captcha:not([data-size=invisible]),.g-recaptcha:not([data-size=invisible]),#captcha-container,[id*=captcha i]:not(script)';
  const TITLE_RE = /just a moment|attention required|are you a (robot|human)|verify you are human|bot (check|verification)|captcha|security check|human verification/i;
  const TEXT_RE = /verify (that )?you('| a)re (a )?human|are you a robot|i'?m not a robot|press (&|and) hold|unusual traffic from your|confirm you('| a)re not a robot|complete the security check|checking if the site connection is secure|checking your browser|prove you('| a)re human/i;
  const visible = el => { const r = el.getBoundingClientRect(); return r.width > 30 && r.height > 20 && getComputedStyle(el).visibility !== 'hidden'; };

  function captcha() {
    const h = location.hostname, path = location.pathname, q = location.search + location.hash;
    const big = innerWidth > 60 && innerHeight > 60 && !/size=invisible/.test(q);
    if ((/recaptcha\.net$/.test(h) || (/(^|\.)google\.com$/.test(h) && path.startsWith('/recaptcha'))) && big) return 'reCAPTCHA';
    if (/hcaptcha\.com$/.test(h) && big) return 'hCaptcha';
    if (h === 'challenges.cloudflare.com' && big) return 'Cloudflare check';
    if (/arkoselabs\.com$|funcaptcha\.com$/.test(h) && big) return 'puzzle check';
    if (/captcha-delivery\.com$/.test(h) && big) return 'robot check';
    if (TITLE_RE.test(document.title)) return 'robot check';
    const el = document.querySelector(CAP_SEL);
    if (el && visible(el)) return 'CAPTCHA';
    const text = (document.body && document.body.innerText || '').slice(0, 20000);
    if (TEXT_RE.test(text)) return '"are you a robot" check';
    return '';
  }
  function signin() {
    return [...document.querySelectorAll('input[type=password]')].some(visible);
  }

  let last = '', lastSent = 0;
  function check() {
    const msg = { msm: 'v1', top: paneTop, captcha: captcha() };
    if (paneTop) { msg.title = document.title.slice(0, 200); msg.url = location.href; msg.signin = signin(); }
    const key = JSON.stringify(msg), now = Date.now();
    // Send on change, keep repeating while a check is showing, and a heartbeat now and then.
    if (key !== last || msg.captcha || now - lastSent > 15000) {
      last = key; lastSent = now;
      try { window.top.postMessage(msg, topOrigin); } catch (e) {}
    }
  }
  // Keep links, forms and pop-ups inside the pane instead of opening new tabs.
  function keepInPane() {
    document.documentElement.dataset.msmPane = '1';
    const localFrame = t => { try { return !!document.querySelector('iframe[name="' + CSS.escape(t) + '"],frame[name="' + CSS.escape(t) + '"]'); } catch (e) { return false; } };
    const outward = t => { t = (t || '').trim(); return !!t && !/^_self$/i.test(t) && !localFrame(t); };
    const fixBase = () => document.querySelectorAll('base[target]').forEach(b => { if (outward(b.target)) b.target = '_self'; });
    fixBase();
    addEventListener('click', e => {
      if (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey) return; // Ctrl/Cmd/Shift-click still opens a new tab on purpose
      const a = e.target.closest && e.target.closest('a[href],area[href]');
      if (!a) return;
      fixBase();
      if (outward(a.getAttribute('target'))) a.setAttribute('target', '_self');
    }, true);
    addEventListener('submit', e => {
      const f = e.target;
      if (f && outward(f.getAttribute('target'))) f.setAttribute('target', '_self');
    }, true);
  }
  function start() {
    if (paneTop) keepInPane();
    check();
    setInterval(check, 3000);
    addEventListener('load', check);
  }
})();
