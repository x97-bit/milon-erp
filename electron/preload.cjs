/**
 * Milon Sales Tracker - Electron Preload Script
 * Secure bridge between main process and renderer
 */

const { contextBridge, ipcRenderer } = require('electron');

// Expose protected methods to renderer
contextBridge.exposeInMainWorld('electronAPI', {
  // App info
  getVersion: () => ipcRenderer.invoke('get-app-version'),
  isOnline: () => ipcRenderer.invoke('is-online'),
  
  // Platform info
  platform: process.platform,
  isElectron: true,
  
  // Notifications
  showNotification: (title, body) => ipcRenderer.invoke('show-notification', { title, body }),
  
  // Printing
  print: () => ipcRenderer.invoke('print-page'),
  
  // Backup & Restore
  createBackup: () => ipcRenderer.invoke('create-backup'),
  sendBackupData: (data) => ipcRenderer.send('backup-data-ready', data),
  
  // Offline data
  saveOfflineData: (data) => ipcRenderer.invoke('save-offline-data', data),
  loadOfflineData: () => ipcRenderer.invoke('load-offline-data'),
  
  // File dialogs
  showSaveDialog: (options) => ipcRenderer.invoke('show-save-dialog', options),
  showOpenDialog: (options) => ipcRenderer.invoke('show-open-dialog', options),
  
  // File operations
  saveFile: (filePath, data) => ipcRenderer.invoke('save-file', { filePath, data }),
  readFile: (filePath) => ipcRenderer.invoke('read-file', filePath),
  
  // Event listeners
  onShortcut: (callback) => {
    ipcRenderer.on('shortcut', (event, action) => callback(action));
  },
  
  onRequestBackup: (callback) => {
    ipcRenderer.on('request-backup-data', () => callback());
  },
  
  onRestoreBackup: (callback) => {
    ipcRenderer.on('restore-backup-data', (event, data) => callback(data));
  },
  
  // Remove listeners
  removeAllListeners: (channel) => {
    ipcRenderer.removeAllListeners(channel);
  },
});

// Log when preload script is loaded
console.log('Electron preload script loaded successfully');
