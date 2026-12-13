/* NeoAmp for the desktop (Electron): the same app as on the phone, in a narrow upright window.
   Handy for trying things out on a PC; the phone app is built with Capacitor (see README). */
const { app, BrowserWindow, protocol, net, shell, ipcMain } = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');

const WWW = path.join(__dirname, '..', 'www');
// the app is served from app://neoamp/ (a real origin: ES modules, fetch and IndexedDB all work)
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

function createWindow() {
  const win = new BrowserWindow({
    width: 412, height: 880, minWidth: 300, minHeight: 500,
    backgroundColor: '#000000', autoHideMenuBar: true, title: 'NeoAmp',
    icon: path.join(WWW, 'icons', 'icon-512.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true,
      // (internet radio: many stations stream over plain http)
      allowRunningInsecureContent: true },
  });
  win.loadURL('app://neoamp/index.html');
  // links (Winamp Skin Museum, Soranix) open in the normal browser
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' }; });
}

app.whenReady().then(() => {
  protocol.handle('app', req => {
    const p = decodeURIComponent(new URL(req.url).pathname);
    const file = path.normalize(path.join(WWW, p));
    if (!file.startsWith(WWW)) return new Response('not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });
  // a radio station's .pls / .m3u playlist (the page itself may not read other sites)
  ipcMain.handle('fetch-text', async (_e, url) => {
    if (!/^https?:\/\//i.test(String(url))) throw new Error('not a web address');
    const r = await net.fetch(url);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return (await r.text()).slice(0, 200000);
  });
  ipcMain.handle('stream-title', (_e, url) => require('./stream-title')(url));
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
