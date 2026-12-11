const { contextBridge, shell, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('neoamp', {
  openExternal: url => { if (/^https?:\/\//.test(url)) shell.openExternal(url); },
  fetchText: url => ipcRenderer.invoke('fetch-text', String(url)),
});
