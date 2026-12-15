'use strict';

const { app, BrowserWindow, clipboard, dialog, ipcMain, shell } = require('electron');
const fs = require('node:fs/promises');
const path = require('node:path');
const { createVttServer } = require('./server');
const { createLogger } = require('./lib/logger');
const { MAX_ARCHIVE_BYTES } = require('./lib/acm');

let server;
let mainWindow;
let logger;
let logDirectory;
let quitting = false;

function assertMainWindow(sender) {
  if (!mainWindow || sender !== mainWindow.webContents) throw new Error('Solicitação não autorizada.');
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 960,
    minWidth: 800,
    minHeight: 600,
    backgroundColor: '#11101a',
    title: 'VTT Dinâmico',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, destination) => {
    const currentOrigin = `http://127.0.0.1:${server.port}`;
    try {
      if (new URL(destination).origin !== currentOrigin) event.preventDefault();
    } catch {
      event.preventDefault();
    }
  });
  mainWindow.loadURL(`http://127.0.0.1:${server.port}`);
  mainWindow.on('closed', () => { mainWindow = null; });
}

ipcMain.handle('vtt:open-logs', async (event) => {
  assertMainWindow(event.sender);
  if (!logDirectory) throw new Error('Pasta de logs ainda não disponível.');
  const error = await shell.openPath(logDirectory);
  if (error) throw new Error(error);
  return { opened: true };
});

ipcMain.handle('vtt:connection-info', (event) => {
  assertMainWindow(event.sender);
  return server.getConnectionInfo();
});

ipcMain.handle('vtt:create-room-ticket', (event, socketId) => {
  assertMainWindow(event.sender);
  if (typeof socketId !== 'string') throw new Error('Conexão inválida.');
  return server.issueHostTicket(socketId);
});

ipcMain.handle('vtt:copy-text', (event, text) => {
  assertMainWindow(event.sender);
  if (typeof text !== 'string' || text.length > 2048) throw new Error('Texto de convite inválido.');
  clipboard.writeText(text);
  return true;
});

ipcMain.handle('vtt:tunnel', async (event, enabled) => {
  assertMainWindow(event.sender);
  if (enabled === true) await server.startTunnel();
  else await server.stopTunnel();
  return server.getConnectionInfo();
});

ipcMain.handle('vtt:share-whatsapp', async (event, message) => {
  assertMainWindow(event.sender);
  if (typeof message !== 'string' || message.length > 2000) throw new Error('Texto de compartilhamento inválido.');
  await shell.openExternal(`https://wa.me/?text=${encodeURIComponent(message)}`);
  return true;
});

ipcMain.handle('vtt:save-acm', async (event, socketId) => {
  // The heavy ZIP work runs in a worker inside the server.

  assertMainWindow(event.sender);
  if (typeof socketId !== 'string') throw new Error('Conexão do Mestre inválida.');
  const archive = await server.exportAcm(socketId);
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    title: 'Salvar Mesa',
    defaultPath: 'Mesa.acm',
    buttonLabel: 'Salvar arquivo ACM',
    filters: [{ name: 'Arquivo Compilado de Mesa', extensions: ['acm'] }],
  });
  if (canceled || !filePath) return { canceled: true };
  const destination = filePath.toLowerCase().endsWith('.acm') ? filePath : `${filePath}.acm`;
  await fs.writeFile(destination, archive, { flag: 'w' });
  return { saved: true, fileName: path.basename(destination) };
});

ipcMain.handle('vtt:load-acm', async (event, socketId) => {
  assertMainWindow(event.sender);
  if (typeof socketId !== 'string') throw new Error('Conexão do Mestre inválida.');
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: 'Carregar Mesa',
    buttonLabel: 'Validar e carregar',
    properties: ['openFile'],
    filters: [{ name: 'Arquivo Compilado de Mesa', extensions: ['acm'] }],
  });
  if (canceled || !filePaths[0]) return { canceled: true };
  const filePath = filePaths[0];
  const info = await fs.stat(filePath);
  if (!info.isFile() || info.size > MAX_ARCHIVE_BYTES) throw new Error('O arquivo ACM excede 100 MiB.');
  const archive = await fs.readFile(filePath);
  const state = await server.importAcm(socketId, archive);
  return { loaded: true, fileName: path.basename(filePath), state };
});

ipcMain.handle('vtt:export-map-acm', async (event, socketId, mapId) => {
  assertMainWindow(event.sender);
  if (typeof socketId !== 'string' || typeof mapId !== 'string') throw new Error('Conexão do Mestre inválida.');
  const archive = await server.exportMapAcm(socketId, mapId);
  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    title: 'Exportar Mapa',
    defaultPath: 'Mapa.acm',
    buttonLabel: 'Salvar mapa',
    filters: [{ name: 'Arquivo Compilado de Mesa', extensions: ['acm'] }],
  });
  if (canceled || !filePath) return { canceled: true };
  const destination = filePath.toLowerCase().endsWith('.acm') ? filePath : `${filePath}.acm`;
  await fs.writeFile(destination, archive, { flag: 'w' });
  return { saved: true, fileName: path.basename(destination) };
});

ipcMain.handle('vtt:import-map-acm', async (event, socketId) => {
  assertMainWindow(event.sender);
  if (typeof socketId !== 'string') throw new Error('Conexão do Mestre inválida.');
  const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
    title: 'Importar Mapa',
    buttonLabel: 'Importar mapa',
    properties: ['openFile'],
    filters: [{ name: 'Arquivo Compilado de Mesa', extensions: ['acm'] }],
  });
  if (canceled || !filePaths[0]) return { canceled: true };
  const filePath = filePaths[0];
  const info = await fs.stat(filePath);
  if (!info.isFile() || info.size > MAX_ARCHIVE_BYTES) throw new Error('O arquivo ACM excede 100 MiB.');
  const archive = await fs.readFile(filePath);
  const result = await server.importMapAcm(socketId, archive);
  return { imported: true, fileName: path.basename(filePath), ...result };
});

app.whenReady().then(async () => {
  logDirectory = path.join(app.getPath('userData'), 'logs');
  logger = createLogger({
    directory: logDirectory,
    // Full IPs require an explicit diagnostic opt-in.
    allowFullIp: process.env.VTT_LOG_FULL_IP === '1',
  });
  server = await createVttServer({
    logger,
    onConnectionInfo: (info) => {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('vtt:conexao', info);
    },
  });
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}).catch((error) => {
  console.error('Não foi possível iniciar o VTT Dinâmico:', error);
  app.quit();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', (event) => {
  if (quitting || !server) return;
  event.preventDefault();
  quitting = true;
  Promise.allSettled([server.close(), logger?.close()]).finally(() => app.exit(0));
});
