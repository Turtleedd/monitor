// Bridge between the monitor UI and the app. The main process sets each
// task webview's own preload, so the UI only needs a non-empty marker here.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('monitorApp', {
  panePreload: 'set-by-main',
  clearProfile: (id, o) => ipcRenderer.invoke('clear-profile', id, o),
  profileInfo: id => ipcRenderer.invoke('profile-info', id),
  load: () => ipcRenderer.invoke('store-load'),
  save: text => ipcRenderer.invoke('store-save', text),
  saveSync: text => ipcRenderer.sendSync('store-save-sync', text),
  version: () => ipcRenderer.invoke('app-version'),
  importCookies: (id, list) => ipcRenderer.invoke('cookies-import', id, list),
  secureLoad: () => ipcRenderer.invoke('secure-load'),
  secureSave: text => ipcRenderer.invoke('secure-save', text),
  saveSession: id => ipcRenderer.invoke('session-save', id),
  restoreSession: id => ipcRenderer.invoke('session-restore', id),
  sessionInfo: id => ipcRenderer.invoke('session-info', id),
  deleteSession: id => ipcRenderer.invoke('session-delete', id),
  proxyGet: () => ipcRenderer.invoke('proxy-get'),
  proxySet: c => ipcRenderer.invoke('proxy-set', c),
  proxyTest: c => ipcRenderer.invoke('proxy-test', c),
  netStats: () => ipcRenderer.invoke('net-stats'),
  onNetMain: cb => ipcRenderer.on('net-main', (e, m) => cb(m)),
  isolationReport: ids => ipcRenderer.invoke('isolation-report', ids),
  profileOrphans: keep => ipcRenderer.invoke('profile-orphans', keep),
  solvePop: on => ipcRenderer.invoke('solve-pop', on),
  solveShow: (wcId, meta) => ipcRenderer.invoke('solve-show', wcId, meta),
  onSolveCmd: cb => ipcRenderer.on('solve-cmd', (e, c) => cb(c)),
  // CamouBrowser engine (Camoucat): task pages run in the shell; the UI gets frames, events and sends input.
  camouInfo: () => ipcRenderer.invoke('camou-info'),
  camouOpen: p => ipcRenderer.invoke('camou-open', p),
  camouClose: key => ipcRenderer.invoke('camou-close', key),
  camouCall: (key, method, args) => ipcRenderer.invoke('camou-call', key, method, args),
  camouFrame: (key, png) => ipcRenderer.invoke('camou-frame', key, png),
  camouShot: key => ipcRenderer.invoke('camou-shot', key),
  camouInput: (key, ev) => ipcRenderer.invoke('camou-input', key, ev),
  camouEdit: (key, what) => ipcRenderer.invoke('camou-edit', key, what),
  camouOn: cb => ipcRenderer.on('camou-event', (e, m) => cb(m))
});
