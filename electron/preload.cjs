const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('tpDesktop', {
  isDesktop: true,
  platform: process.platform,
  takePendingFile: () => ipcRenderer.invoke('tp:pending-file'),
  onOpenFile: cb => ipcRenderer.on('tp:open-file', () => cb()),
});
