// Lets pages framed by the monitor load even when they send X-Frame-Options
// or a CSP frame-ancestors rule. Only applies to frames whose parent page is
// the monitor itself (this extension's page, or a monitor address you list).
const DEFAULT_HOSTS = ['turtleedd.github.io', 'localhost', '127.0.0.1'];

async function getHosts() {
  const { hosts } = await chrome.storage.sync.get('hosts');
  return Array.isArray(hosts) ? hosts : DEFAULT_HOSTS;
}

async function sync() {
  const hosts = await getHosts();
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: [1],
    addRules: [{
      id: 1,
      priority: 1,
      action: {
        type: 'modifyHeaders',
        responseHeaders: [
          { header: 'x-frame-options', operation: 'remove' },
          { header: 'content-security-policy', operation: 'remove' },
          { header: 'cross-origin-opener-policy', operation: 'remove' }
        ]
      },
      condition: {
        resourceTypes: ['sub_frame'],
        initiatorDomains: [chrome.runtime.id, ...hosts]
      }
    }]
  });
  // Tell monitor pages hosted on the web that the unblocker is active.
  try { await chrome.scripting.unregisterContentScripts({ ids: ['flag'] }); } catch (e) {}
  const matches = hosts.flatMap(h => [`http://${h}/*`, `https://${h}/*`]);
  if (matches.length) {
    await chrome.scripting.registerContentScripts([{
      id: 'flag', matches, js: ['content.js'], runAt: 'document_start', allFrames: false
    }]);
  }
}

// Pages a pane navigates to by itself (clicking a search result, a redirect)
// are requested by that page, not by the monitor, so the rule above misses
// them. This second rule covers every frame inside tabs showing the monitor.
async function syncTabs() {
  const hosts = await getHosts();
  const isMonitor = url => {
    try {
      const u = new URL(url);
      return (u.protocol === 'chrome-extension:' && u.host === chrome.runtime.id) || hosts.includes(u.hostname);
    } catch (e) { return false; }
  };
  const tabs = await chrome.tabs.query({});
  const tabIds = tabs.filter(t => isMonitor(t.url || t.pendingUrl || '')).map(t => t.id);
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [2],
    addRules: tabIds.length ? [{
      id: 2,
      priority: 1,
      action: {
        type: 'modifyHeaders',
        responseHeaders: [
          { header: 'x-frame-options', operation: 'remove' },
          { header: 'content-security-policy', operation: 'remove' },
          { header: 'cross-origin-opener-policy', operation: 'remove' }
        ]
      },
      condition: { resourceTypes: ['sub_frame'], tabIds }
    }] : []
  });
}
chrome.tabs.onUpdated.addListener((id, info) => { if (info.url || info.status === 'loading') syncTabs(); });
chrome.tabs.onCreated.addListener(syncTabs);
chrome.tabs.onRemoved.addListener(syncTabs);
chrome.runtime.onInstalled.addListener(syncTabs);
chrome.runtime.onStartup.addListener(syncTabs);
chrome.storage.onChanged.addListener(c => { if (c.hosts) syncTabs(); });

chrome.runtime.onInstalled.addListener(sync);
chrome.runtime.onStartup.addListener(sync);
chrome.storage.onChanged.addListener(c => { if (c.hosts) sync(); });
chrome.action.onClicked.addListener(() => chrome.tabs.create({ url: 'dashboard.html' }));
