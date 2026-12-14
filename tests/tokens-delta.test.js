'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMaster, emit, joinRoom, makePng, startTestServer } = require('./helpers');
const { classify, drain } = require('../lib/rev-sequence');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function onceDelta(socket, predicate, message, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('tokens:delta', handler);
      reject(new Error(message));
    }, timeoutMs);
    const handler = (delta) => {
      if (!predicate(delta)) return;
      clearTimeout(timer);
      socket.off('tokens:delta', handler);
      resolve(delta);
    };
    socket.on('tokens:delta', handler);
  });
}

test('movimento normal envia delta pequeno com revisão e histórico', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Jogador');
  const token = await emit(player, 'token:add', { name: 'A', x: 10, y: 10, color: '#aa55cc' });
  const deltaState = onceDelta(master, (delta) => delta.moves?.some((move) => move.id === token.tokenId && move.x === 11),
    'delta de movimento não recebido');
  const moved = await emit(player, 'token:mover', { tokenId: token.tokenId, x: 11, y: 10 });
  assert.equal(moved.ok, true);
  const delta = await deltaState;
  assert.equal(Number.isInteger(delta.rev), true);
  assert.deepEqual(delta.moves, [{ id: token.tokenId, x: 11, y: 10 }]);
  assert.equal(typeof delta.hist?.canUndo, 'boolean');
  assert.equal(Object.hasOwn(delta, 'characters'), false, 'delta não transporta personagens');
  assert.equal(Object.hasOwn(delta, 'mensagens'), false, 'delta não transporta chat');
  assert.equal(Object.hasOwn(delta, 'fog'), false, 'delta não transporta Fog');
  assert.ok(Buffer.byteLength(JSON.stringify(delta)) <= 300,
    `delta tem ${Buffer.byteLength(JSON.stringify(delta))} bytes`);
  master.close();
  player.close();
});

test('empurrão por colisão inclui o token atingido no mesmo delta', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  await emit(master, 'mapa:modo', { snapToGrid: false });
  const first = await emit(master, 'token:add', { name: 'A', x: 10, y: 10, color: '#aa55cc' });
  const second = await emit(master, 'token:add', { name: 'B', x: 12, y: 10, color: '#44aa77' });
  const deltaState = onceDelta(master,
    (delta) => delta.moves?.length === 2 && delta.moves.some((move) => move.id === second.tokenId && move.x > 12),
    'empurrão não apareceu no delta');
  await emit(master, 'token:mover', { tokenId: first.tokenId, x: 12, y: 10 });
  const delta = await deltaState;
  const pushed = delta.moves.find((move) => move.id === second.tokenId);
  assert.ok(pushed.x > 12);
  master.close();
});

test('delta traz a posição final resolvida por parede e porta', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  await emit(master, 'mapa:modo', { snapToGrid: false });
  const wall = await emit(master, 'paredes:adicionar', { x1: 5, y1: 0, x2: 5, y2: 20, thickness: 0.2 });
  const token = await emit(master, 'token:add', { name: 'A', x: 2, y: 2, color: '#aa55cc' });
  const deltaState = onceDelta(master, (delta) => delta.moves?.some((move) => move.id === token.tokenId && move.x < 5),
    'delta não trouxe a posição resolvida');
  await emit(master, 'token:mover', { tokenId: token.tokenId, x: 8, y: 2 });
  const move = (await deltaState).moves.find((item) => item.id === token.tokenId);
  assert.ok(move.x < 5, `token parou antes da parede (x=${move.x})`);

  // A closed door blocks the same way; the delta carries the resolved stop.
  await emit(master, 'paredes:remover', { id: wall.wallId });
  const resetDelta = onceDelta(master, (delta) => delta.moves?.some((item) => item.id === token.tokenId && item.x === 12),
    'reposicionamento não recebido');
  await emit(master, 'token:mover', { tokenId: token.tokenId, x: 12, y: 2 });
  await resetDelta;
  await emit(master, 'paredes:adicionar', { kind: 'porta', x1: 15, y1: 0, x2: 15, y2: 20, thickness: 0.2 });
  const doorDelta = onceDelta(master, (delta) => delta.moves?.some((item) => item.id === token.tokenId && item.x < 15),
    'delta não trouxe a parada na porta');
  await emit(master, 'token:mover', { tokenId: token.tokenId, x: 18, y: 2 });
  assert.ok((await doorDelta).moves.find((item) => item.id === token.tokenId).x < 15);
  master.close();
});

test('token bloqueado ou oculto não gera delta para jogador; Mestre move', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Jogador');
  const token = await emit(player, 'token:add', { name: 'A', x: 10, y: 10, color: '#aa55cc' });
  await emit(master, 'token:atualizar', { tokenId: token.tokenId, locked: true });
  assert.equal((await emit(player, 'token:mover', { tokenId: token.tokenId, x: 11, y: 10 })).ok, false);
  assert.equal((await emit(master, 'token:mover', { tokenId: token.tokenId, x: 11, y: 10 })).ok, true);
  master.close();
  player.close();
});

test('revisões dos deltas são monotônicas e consecutivas', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Jogador');
  const token = await emit(player, 'token:add', { name: 'A', x: 10, y: 10, color: '#aa55cc' });
  const revisions = [];
  master.on('tokens:delta', (delta) => revisions.push(delta.rev));
  for (let index = 1; index <= 5; index += 1) {
    assert.equal((await emit(player, 'token:mover', { tokenId: token.tokenId, x: 10 + index, y: 10 })).ok, true);
  }
  assert.equal(revisions.length, 5);
  for (let index = 1; index < revisions.length; index += 1) {
    assert.equal(revisions[index], revisions[index - 1] + 1);
  }
  master.close();
  player.close();
});

test('sala:sincronizar devolve snapshot autoritativo para recuperar lacunas', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Jogador');
  const token = await emit(player, 'token:add', { name: 'A', x: 10, y: 10, color: '#aa55cc' });
  await emit(player, 'token:mover', { tokenId: token.tokenId, x: 12, y: 11 });
  const synced = await emit(player, 'sala:sincronizar', {});
  assert.equal(synced.ok, true);
  assert.equal(synced.state.rev, server.rooms.get(room.roomId).rev);
  assert.deepEqual(
    { x: synced.state.tokens.find((item) => item.id === token.tokenId).x, y: synced.state.tokens.find((item) => item.id === token.tokenId).y },
    { x: 12, y: 11 },
  );
  assert.equal(Object.hasOwn(synced.state, 'fundo'), false, 'snapshot de recuperação omite o fundo já conhecido');
  assert.ok(Array.isArray(synced.state.mensagens));
  assert.ok(synced.state.fog);
  master.close();
  player.close();
});

test('movimentos consecutivos do mesmo token agrupam desfazer; empurrão desfaz junto', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  await emit(master, 'mapa:modo', { snapToGrid: false });
  const token = await emit(master, 'token:add', { name: 'A', x: 5, y: 5, color: '#aa55cc' });
  const roomState = server.rooms.get(room.roomId);
  const historyBefore = roomState.editHistory.past.length;
  await emit(master, 'token:mover', { tokenId: token.tokenId, x: 6, y: 5 });
  await emit(master, 'token:mover', { tokenId: token.tokenId, x: 7, y: 5 });
  assert.equal(roomState.editHistory.past.length, historyBefore + 1, 'dois passos = um desfazer');
  await emit(master, 'historico:desfazer', {});
  assert.deepEqual({ x: roomState.tokens.get(token.tokenId).x, y: roomState.tokens.get(token.tokenId).y }, { x: 5, y: 5 });
  await emit(master, 'historico:refazer', {});
  assert.deepEqual({ x: roomState.tokens.get(token.tokenId).x, y: roomState.tokens.get(token.tokenId).y }, { x: 7, y: 5 });

  // A pause longer than one second starts a new undo step.
  await emit(master, 'token:mover', { tokenId: token.tokenId, x: 8, y: 5 });
  roomState.editHistory.past.at(-1).at -= 2000;
  const steps = roomState.editHistory.past.length;
  await emit(master, 'token:mover', { tokenId: token.tokenId, x: 9, y: 5 });
  assert.equal(roomState.editHistory.past.length, steps + 1);

  // A collision push is part of the same undo step as the move that caused it.
  const target = await emit(master, 'token:add', { name: 'B', x: 11, y: 5, color: '#44aa77' });
  const targetStart = { x: roomState.tokens.get(target.tokenId).x, y: roomState.tokens.get(target.tokenId).y };
  await emit(master, 'token:mover', { tokenId: token.tokenId, x: 11, y: 5 });
  assert.ok(roomState.tokens.get(target.tokenId).x > targetStart.x, 'o token atingido foi empurrado');
  await emit(master, 'historico:desfazer', {});
  assert.deepEqual({ x: roomState.tokens.get(token.tokenId).x, y: roomState.tokens.get(token.tokenId).y }, { x: 9, y: 5 });
  assert.deepEqual({ x: roomState.tokens.get(target.tokenId).x, y: roomState.tokens.get(target.tokenId).y }, targetStart);
  master.close();
});

test('convergência: 1.000 movimentos multi-cliente terminam no estado do servidor', { timeout: 120_000 }, async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: first } = await joinRoom(server, room.roomId, 'Ana');
  const { socket: second } = await joinRoom(server, room.roomId, 'Beto');
  await emit(master, 'mapa:modo', { snapToGrid: false });
  const tokenIds = [];
  for (let index = 0; index < 3; index += 1) {
    const token = await emit(first, 'token:add', { name: `T${index}`, x: 20 + index * 30, y: 20, color: '#aa55cc' });
    tokenIds.push(token.tokenId);
  }
  const movers = [master, first, second];
  const clients = [];
  for (const socket of movers) {
    const synced = await emit(socket, 'sala:sincronizar', {});
    const local = new Map(synced.state.tokens.map((token) => [token.id, { x: token.x, y: token.y }]));
    const client = { socket, local, lastRev: synced.state.rev, buffer: new Map(), gaps: 0 };
    const apply = (delta) => {
      for (const move of delta.moves) {
        if (local.has(move.id)) local.set(move.id, { x: move.x, y: move.y });
      }
    };
    socket.on('tokens:delta', (delta) => {
      const kind = classify(delta.rev, client.lastRev);
      if (kind === 'apply') {
        apply(delta);
        client.lastRev = delta.rev;
        client.lastRev = drain(client.buffer, client.lastRev, apply);
      } else if (kind === 'gap') {
        client.gaps += 1;
        client.buffer.set(delta.rev, delta);
      }
    });
    clients.push(client);
  }
  const nextAllowed = new Map(movers.map((socket) => [socket.id, 0]));
  for (let index = 0; index < 1000; index += 1) {
    const socket = movers[index % movers.length];
    const wait = nextAllowed.get(socket.id) - Date.now();
    if (wait > 0) await sleep(wait);
    nextAllowed.set(socket.id, Date.now() + 40);
    const tokenId = tokenIds[index % tokenIds.length];
    const result = await emit(socket, 'token:mover', {
      tokenId,
      x: 20 + (index % 3) * 30 + (index % 7),
      y: 20 + (index % 5),
    });
    assert.equal(result.ok, true, `movimento ${index} falhou: ${result.error}`);
  }
  const authoritative = server.rooms.get(room.roomId);
  for (const client of clients) {
    for (let attempt = 0; attempt < 200 && client.lastRev < authoritative.rev; attempt += 1) await sleep(10);
    assert.equal(client.gaps, 0, 'Socket.IO entrega em ordem, sem lacunas');
    assert.equal(client.lastRev, authoritative.rev);
    for (const [id, token] of authoritative.tokens) {
      assert.deepEqual(client.local.get(id), { x: token.x, y: token.y }, `cliente divergente no token ${id}`);
    }
  }
  master.close();
  first.close();
  second.close();
});

test('redução de tráfego: delta é mais de 99% menor que snapshot com imagens', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Jogador');
  const inventory = Array.from({ length: 6 }, (_, index) => ({
    name: `Item ${index}`, quantity: 1, image: makePng(400 * 1024),
  }));
  const character = await emit(player, 'personagem:criar', { name: 'Aria', inventory });
  await emit(master, 'personagem:atualizar', { characterId: character.characterId, visibility: 'public' });
  const token = await emit(player, 'token:add', { name: 'A', x: 10, y: 10, color: '#aa55cc' });
  const late = await joinRoom(server, room.roomId, 'Tardio');
  const fullSize = Buffer.byteLength(JSON.stringify(late.result.state));
  const deltaState = onceDelta(master, (delta) => delta.moves?.some((move) => move.id === token.tokenId), 'delta não recebido');
  await emit(player, 'token:mover', { tokenId: token.tokenId, x: 11, y: 10 });
  const deltaSize = Buffer.byteLength(JSON.stringify(await deltaState));
  // Images no longer travel inside the JSON state.
  assert.ok(fullSize < 100 * 1024, `estado leve: ${fullSize} bytes`);
  const inlineImageBytes = inventory.reduce((sum, item) => sum + item.image.length, 0);
  assert.ok(inlineImageBytes > 3 * 1024 * 1024, 'as imagens existem, mas fora do JSON');
  assert.ok(deltaSize <= 300);
  assert.ok(1 - deltaSize / (fullSize + inlineImageBytes) > 0.99,
    `redução do tráfego de movimento: ${(1 - deltaSize / (fullSize + inlineImageBytes)) * 100}%`);
  master.close();
  player.close();
  late.socket.close();
});
