'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vttDesktop', Object.freeze({
  getConnectionInfo: () => ipcRenderer.invoke('vtt:connection-info'),
  openLogs: () => ipcRenderer.invoke('vtt:open-logs'),
  onConnectionInfo: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const handler = (_event, info) => callback(info);
    ipcRenderer.on('vtt:conexao', handler);
    return () => ipcRenderer.removeListener('vtt:conexao', handler);
  },
  requestRoomCreation: (socketId) => ipcRenderer.invoke('vtt:create-room-ticket', socketId),
  copyText: (text) => ipcRenderer.invoke('vtt:copy-text', text),
  setTunnelEnabled: (enabled) => ipcRenderer.invoke('vtt:tunnel', enabled === true),
  shareWhatsApp: (message) => ipcRenderer.invoke('vtt:share-whatsapp', message),
  saveAcm: (socketId) => ipcRenderer.invoke('vtt:save-acm', socketId),
  loadAcm: (socketId) => ipcRenderer.invoke('vtt:load-acm', socketId),
  exportMapAcm: (socketId, mapId) => ipcRenderer.invoke('vtt:export-map-acm', socketId, mapId),
  importMapAcm: (socketId) => ipcRenderer.invoke('vtt:import-map-acm', socketId),
}));
