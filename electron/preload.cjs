/** Milon desktop: narrow IPC only; subscription cleanup prevents duplicate commands. */
const { contextBridge, ipcRenderer } = require('electron');
const listenerChannels = new Set(['shortcut', 'request-backup-data', 'restore-backup-data', 'desktop-command', 'desktop-operation-result']);
function subscribe(channel, callback) {
  if (typeof callback !== 'function') throw new TypeError('Expected a callback');
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}
contextBridge.exposeInMainWorld('electronAPI', {
  getVersion: () => ipcRenderer.invoke('get-app-version'),
  isOnline: () => ipcRenderer.invoke('is-online'),
  getConnectionState: () => ipcRenderer.invoke('get-desktop-connection-state'),
  retryConnection: () => ipcRenderer.invoke('retry-app-connection'),
  getBridgeInfo: () => ipcRenderer.invoke('get-desktop-bridge-info'),
  bridgeReady: info => ipcRenderer.invoke('desktop-bridge-ready', info),
  disposeBridge: bridgeId => ipcRenderer.invoke('desktop-bridge-dispose', bridgeId),
  platform: process.platform,
  isElectron: true,
  showNotification: (title, body) => ipcRenderer.invoke('show-notification', { title, body }),
  print: () => ipcRenderer.invoke('print-page'),
  createBackup: () => ipcRenderer.invoke('create-backup'),
  restoreBackup: () => ipcRenderer.invoke('restore-backup'),
  sendRestoreResult: result => ipcRenderer.send('restore-data-ready', result),
  // v1 responses carry a requestId; the main process rejects stale/unmatched replies.
  sendBackupData: data => ipcRenderer.send('backup-data-ready', data),
  // Legacy generic JSON storage is retained for caller compatibility, not ERP posting.
  saveOfflineData: data => ipcRenderer.invoke('save-offline-data', data),
  loadOfflineData: () => ipcRenderer.invoke('load-offline-data'),
  onShortcut: callback => subscribe('shortcut', callback),
  onDesktopCommand: callback => subscribe('desktop-command', callback),
  onOperationResult: callback => subscribe('desktop-operation-result', callback),
  onRequestBackup: callback => subscribe('request-backup-data', callback),
  onRestoreBackup: callback => subscribe('restore-backup-data', callback),
  removeAllListeners: channel => {
    if (listenerChannels.has(channel)) ipcRenderer.removeAllListeners(channel);
  },
});
console.log('Electron preload script loaded successfully');
