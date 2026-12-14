'use strict';

const crypto = require('node:crypto');
const { crc32 } = require('node:zlib');
const { io } = require('socket.io-client');
const { createVttServer } = require('../server');

const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXXcAAAAASUVORK5CYII=',
  'base64',
);

// Builds a structurally valid PNG data URL with an exact byte size. The extra
// ancillary chunk is ignored by decoders but exercises the real size limits.
function makePng(size, random = false) {
  const iend = PNG_BYTES.length - 12;
  const prefix = PNG_BYTES.subarray(0, iend);
  const suffix = PNG_BYTES.subarray(iend);
  const payloadLength = size - prefix.length - suffix.length - 12;
  if (payloadLength < 0) throw new Error('PNG fixture is too small.');
  const payload = random ? crypto.randomBytes(payloadLength) : Buffer.alloc(payloadLength);
  const chunkType = Buffer.from('raNd', 'ascii');
  const chunk = Buffer.allocUnsafe(payloadLength + 12);
  chunk.writeUInt32BE(payloadLength, 0);
  chunkType.copy(chunk, 4);
  payload.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(payload, crc32(chunkType)), payloadLength + 8);
  return `data:image/png;base64,${Buffer.concat([prefix, chunk, suffix]).toString('base64')}`;
}

async function startTestServer(t, options = {}) {
  const server = await createVttServer({ host: '127.0.0.1', port: 0, ...options });
  t.after(async () => server.close());
  return server;
}

function connect(server, sessionToken, options = {}) {
  return new Promise((resolve, reject) => {
    const socket = io(`http://127.0.0.1:${server.port}`, {
      autoConnect: false,
      reconnection: false,
      auth: sessionToken ? { sessionToken } : {},
      ...options,
    });
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error('Socket.IO connection timed out'));
    }, 4000);
    socket.once('connect', () => { clearTimeout(timer); resolve(socket); });
    socket.once('connect_error', (error) => { clearTimeout(timer); socket.close(); reject(error); });
    socket.connect();
  });
}

function emit(socket, event, payload = {}) {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}

async function createMaster(server, name = 'Mestre', password = '') {
  const socket = await connect(server);
  const hostTicket = server.issueHostTicket(socket.id);
  const room = await emit(socket, 'sala:criar', { name, password, hostTicket });
  if (!room.ok) throw new Error(room.error);
  socket.auth.sessionToken = room.sessionToken;
  return { socket, room };
}

async function joinRoom(server, roomId, name = 'Jogador', password = '', options = {}) {
  const socket = await connect(server, null, options);
  const result = await emit(socket, 'sala:entrar', { roomId, name, password });
  return { socket, result };
}

module.exports = { connect, createMaster, emit, joinRoom, makePng, startTestServer };
