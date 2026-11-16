// TurboPaint desktop shell (Electron).
const { app, BrowserWindow, shell, Menu, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');

const isDev = !!process.env.TP_DEV_URL;

// Draw on the GPU whenever there is one. Chromium falls back to drawing on the CPU for graphics drivers on
// its blocklist, and CPU drawing is many times slower for a drawing app (every layer is blended by the CPU
// on every frame). If a driver really is broken, Chromium still falls back after the GPU process fails.
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-gpu-rasterization');
app.commandLine.appendSwitch('enable-zero-copy');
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

// ---- project files: save next to a known path, ask before overwriting (the renderer shows the prompt) ----
const { dialog } = require('electron');
const projectsDir = () => path.join(app.getPath('documents'), 'TurboPaint');
ipcMain.handle('tp:save-info', (_e, name, preferred) => {
  const target = preferred && path.basename(preferred) === name ? preferred : path.join(projectsDir(), name);
  return { path: target, dir: path.dirname(target), exists: fs.existsSync(target) };
});
ipcMain.handle('tp:write', (_e, target, text) => {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, text, 'utf8');
  return true;
});
ipcMain.handle('tp:save-as', async (_e, name) => {
  const r = await dialog.showSaveDialog(win, { defaultPath: path.join(projectsDir(), name), filters: [{ name: 'TurboPaint drawing', extensions: ['tpaint'] }] });
  return r.canceled ? null : r.filePath;
});
ipcMain.handle('tp:open', async () => {
  const r = await dialog.showOpenDialog(win, { defaultPath: projectsDir(), properties: ['openFile'], filters: [{ name: 'TurboPaint drawing', extensions: ['tpaint', 'json'] }, { name: 'Images & SVG', extensions: ['svg', 'png', 'jpg', 'jpeg', 'webp', 'gif'] }] });
  if (r.canceled || !r.filePaths[0]) return null;
  const p = r.filePaths[0];
  return { path: p, name: path.basename(p), data: fs.readFileSync(p).toString('base64') };
});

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
