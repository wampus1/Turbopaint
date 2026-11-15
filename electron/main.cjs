// TurboPaint desktop shell (Electron).
const { app, BrowserWindow, shell, Menu, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

const isDev = !!process.env.TP_DEV_URL;
let win = null;

function fileArg(argv) {
  return argv.slice(1).find(a => /\.(tpaint|svg|png|jpe?g|webp|gif)$/i.test(a) && fs.existsSync(a)) || null;
}
let pendingFile = fileArg(process.argv);

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 600,
    backgroundColor: '#111111',
    title: 'TurboPaint',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      spellcheck: false,
    },
  });
  Menu.setApplicationMenu(null); // the app draws its own TurboWarp-style menu bar

  if (isDev) win.loadURL(process.env.TP_DEV_URL);
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));

  // links open in the real browser, never inside the app
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('file:') && !isDev) { e.preventDefault(); shell.openExternal(url); } });

  // downloads (export / save) go through a native "Save as" dialog
  win.webContents.session.on('will-download', (_e, item) => {
    item.setSaveDialogOptions({ title: 'Save', defaultPath: path.join(app.getPath('documents'), item.getFilename()) });
  });

  // F11 fullscreen, Ctrl+Shift+I devtools
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
    if (input.key.toLowerCase() === 'i' && input.control && input.shift) { win.webContents.toggleDevTools(); e.preventDefault(); }
  });
}

ipcMain.handle('tp:pending-file', () => {
  if (!pendingFile) return null;
  const p = pendingFile; pendingFile = null;
  return { name: path.basename(p), data: fs.readFileSync(p).toString('base64') };
});

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', (_e, argv) => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
    const f = fileArg(argv);
    if (f) { pendingFile = f; win.webContents.send('tp:open-file'); }
  });
  app.whenReady().then(createWindow);
  app.on('window-all-closed', () => app.quit());
}
