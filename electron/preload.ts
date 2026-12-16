import { contextBridge, ipcRenderer } from 'electron';

// Secure Preload Bridge exposing safe native APIs to renderer
contextBridge.exposeInMainWorld('omnideskDesktop', {
  isElectron: true,
  platform: process.platform,
  
  // Native File & Directory Dialogs
  openFileDialog: (options?: { title?: string; filters?: Array<{ name: string; extensions: string[] }> }) =>
    ipcRenderer.invoke('dialog:openFile', options),

  openDirectoryDialog: (options?: { title?: string; defaultPath?: string }) =>
    ipcRenderer.invoke('dialog:openDirectory', options),

  // System Specs
  getSystemSpecs: () => ipcRenderer.invoke('system:getSpecs'),

  // Window Controls
  minimizeWindow: () => ipcRenderer.send('window:minimize'),
  maximizeWindow: () => ipcRenderer.send('window:maximize'),
  closeWindow: () => ipcRenderer.send('window:close'),

  // Shell open external links
  openExternalUrl: (url: string) => ipcRenderer.send('shell:openExternal', url),
});
