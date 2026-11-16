const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('tpDesktop', {
  isDesktop: true,
  platform: process.platform,
  takePendingFile: () => ipcRenderer.invoke('tp:pending-file'),
  onOpenFile: cb => ipcRenderer.on('tp:open-file', () => cb()),
  saveInfo: (name, preferred) => ipcRenderer.invoke('tp:save-info', name, preferred),
  writeFile: (target, text) => ipcRenderer.invoke('tp:write', target, text),
  saveAs: name => ipcRenderer.invoke('tp:save-as', name),
  openFile: () => ipcRenderer.invoke('tp:open'),
});
