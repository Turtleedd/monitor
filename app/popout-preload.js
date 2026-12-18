// Bridge for the solve window (popout.html): live frames of one task's page in, your mouse and keyboard out.
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('solve', {
  onFrame: cb => ipcRenderer.on('solve-frame', (e, buf, size) => cb(buf ? URL.createObjectURL(new Blob([buf], { type: 'image/jpeg' })) : null, size)),
  onMeta: cb => ipcRenderer.on('solve-meta', (e, m) => cb(m)),
  input: ev => ipcRenderer.send('solve-input', ev),
  cmd: c => ipcRenderer.send('solve-cmd', c)
});
