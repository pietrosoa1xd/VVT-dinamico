'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('vttDesktop', Object.freeze({
  getConnectionInfo: () => ipcRenderer.invoke('vtt:connection-info'),
  requestRoomCreation: (socketId) => ipcRenderer.invoke('vtt:create-room-ticket', socketId),
  requestVoicePermission: () => ipcRenderer.invoke('vtt:voice-permission'),
  copyText: (text) => ipcRenderer.invoke('vtt:copy-text', text),
  setTunnelEnabled: (enabled) => ipcRenderer.invoke('vtt:tunnel', enabled === true),
  shareWhatsApp: (message) => ipcRenderer.invoke('vtt:share-whatsapp', message),
  saveAcm: (socketId) => ipcRenderer.invoke('vtt:save-acm', socketId),
  loadAcm: (socketId) => ipcRenderer.invoke('vtt:load-acm', socketId),
}));
