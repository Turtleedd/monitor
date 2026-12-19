// Bridge between the monitor UI and the app. The main process sets each
// task webview's own preload, so the UI only needs a non-empty marker here.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('monitorApp', {
  panePreload: 'set-by-main',
  clearProfile: (id, o) => ipcRenderer.invoke('clear-profile', id, o),
  profileInfo: id => ipcRenderer.invoke('profile-info', id),
  load: () => ipcRenderer.invoke('store-load'),
  save: text => ipcRenderer.invoke('store-save', text),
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
  metrics: () => ipcRenderer.invoke('metrics'),
  netStats: () => ipcRenderer.invoke('net-stats'),
  isolationReport: ids => ipcRenderer.invoke('isolation-report', ids),
  profileOrphans: keep => ipcRenderer.invoke('profile-orphans', keep),
  solvePop: on => ipcRenderer.invoke('solve-pop', on),
  solveShow: (wcId, meta) => ipcRenderer.invoke('solve-show', wcId, meta),
  adblockGet: () => ipcRenderer.invoke('adblock-get'),
  adblockSet: on => ipcRenderer.invoke('adblock-set', on),
  onSolveCmd: cb => ipcRenderer.on('solve-cmd', (e, c) => cb(c))
});
