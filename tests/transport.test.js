'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { connect, createMaster, startTestServer } = require('./helpers');

const waitFor = async (predicate, timeoutMs = 2000) => {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  return false;
};

test('módulos de status e atividade de voz são servidos ao cliente', async (t) => {
  const server = await startTestServer(t);
  for (const file of ['connection-status.js', 'voice-activity.js']) {
    const response = await fetch(`http://127.0.0.1:${server.port}/${file}`);
    assert.equal(response.status, 200, file);
  }
});

test('conecta diretamente por WebSocket', async (t) => {
  const server = await startTestServer(t);
  const socket = await connect(server, null, { transports: ['websocket'] });
  assert.equal(socket.io.engine.transport.name, 'websocket');
  socket.close();
});

test('conecta por polling quando o upgrade está desabilitado', async (t) => {
  const server = await startTestServer(t);
  const socket = await connect(server, null, { transports: ['polling'], upgrade: false });
  assert.equal(socket.io.engine.transport.name, 'polling');
  socket.close();
});

test('upgrade de polling para WebSocket é refletido no transporte', async (t) => {
  const server = await startTestServer(t);
  const socket = await connect(server, null, { transports: ['polling', 'websocket'] });
  assert.equal(await waitFor(() => socket.io.engine.transport.name === 'websocket'), true);
  socket.close();
});

test('jogador entra na sala por polling e por WebSocket', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  for (const [name, options] of [
    ['Polling', { transports: ['polling'], upgrade: false }],
    ['WebSocket', { transports: ['websocket'] }],
  ]) {
    const socket = await connect(server, null, options);
    const result = await new Promise((resolve) => {
      socket.emit('sala:entrar', { roomId: room.roomId, name }, resolve);
    });
    assert.equal(result.ok, true, name);
    socket.close();
  }
  master.close();
});
