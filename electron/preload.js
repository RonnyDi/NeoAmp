const { contextBridge, shell } = require('electron');
contextBridge.exposeInMainWorld('neoamp', {
  openExternal: url => { if (/^https?:\/\//.test(url)) shell.openExternal(url); },
});
