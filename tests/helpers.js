'use strict';

const { io } = require('socket.io-client');
const { createVttServer } = require('../server');

async function startTestServer(t) {
  const server = await createVttServer({ host: '127.0.0.1', port: 0 });
  t.after(async () => server.close());
  return server;
}

function connect(server, sessionToken) {
  return new Promise((resolve, reject) => {
    const socket = io(`http://127.0.0.1:${server.port}`, {
      autoConnect: false,
      reconnection: false,
      auth: sessionToken ? { sessionToken } : {},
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

async function joinRoom(server, roomId, name = 'Jogador', password = '') {
  const socket = await connect(server);
  const result = await emit(socket, 'sala:entrar', { roomId, name, password });
  return { socket, result };
}

module.exports = { connect, createMaster, emit, joinRoom, startTestServer };
