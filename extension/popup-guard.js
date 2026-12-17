// Runs in the page's own context. When the page is a pane inside the monitor
// (frame.js marks it), window.open() navigates the pane instead of opening a
// new tab or window. Pop-ups without an address still open normally.
(() => {
  if (window === window.top) return;
  const original = window.open;
  window.open = function (url, name, features) {
    try {
      const inPane = document.documentElement.dataset.msmPane === '1';
      const t = (name || '').trim();
      const toLocalFrame = t && !/^_(blank|top|parent|self)$/i.test(t) &&
        document.querySelector('iframe[name="' + CSS.escape(t) + '"]');
      if (inPane && url && !toLocalFrame) {
        location.href = new URL(String(url), location.href).href;
        return window;
      }
    } catch (e) {}
    return original.apply(this, arguments);
  };
})();
