'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMaster, emit, joinRoom, startTestServer } = require('./helpers');
const { MAX_TOKEN_SIZE, cellPoint } = require('../lib/board-camera');
const { tokensOverlap } = require('../lib/token-collision');

test('jogador move qualquer token visível, mas só edita o próprio', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Jogador');
  const masterToken = await emit(master, 'token:add', { name: 'Mago', x: 1, y: 2, color: '#aa55cc' });
  const playerToken = await emit(player, 'token:add', { name: 'Guerreiro', x: 3, y: 4, color: '#44aa77' });
  assert.equal(masterToken.ok, true);
  assert.equal(playerToken.ok, true);
  const movedOther = await emit(player, 'token:mover', { tokenId: masterToken.tokenId, x: 7, y: 7 });
  assert.equal(movedOther.ok, true, 'qualquer participante move token visível');
  const editDenied = await emit(player, 'token:atualizar', { tokenId: masterToken.tokenId, name: 'Tomado' });
  assert.equal(editDenied.ok, false, 'mover não concede edição');
  const moved = await emit(player, 'token:mover', { tokenId: playerToken.tokenId, x: 5, y: 6 });
  assert.deepEqual({ ok: moved.ok, x: moved.x, y: moved.y }, { ok: true, x: 5, y: 6 });
  const outOfRange = await emit(player, 'token:mover', { tokenId: playerToken.tokenId, x: 201, y: 6 });
  assert.equal(outOfRange.ok, false);
  const removed = await emit(player, 'token:remover', { tokenId: masterToken.tokenId });
  assert.equal(removed.ok, false);
  const masterRemoved = await emit(master, 'token:remover', { tokenId: playerToken.tokenId });
  assert.equal(masterRemoved.ok, true);
  master.close();
  player.close();
});

test('apenas o Mestre pode alterar o fundo', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId);
  const result = await emit(player, 'fundo:definir', { dataUrl: 'data:image/png;base64,AAAA' });
  assert.equal(result.ok, false);
  assert.match(result.error, /Apenas o Mestre/);
  const invalidImage = await emit(master, 'fundo:definir', { dataUrl: 'data:image/png;base64,AAAA' });
  assert.equal(invalidImage.ok, false);
  assert.match(invalidImage.error, /conteúdo do arquivo/);
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXXcAAAAASUVORK5CYII=';
  const validImage = await emit(master, 'fundo:definir', { dataUrl: png });
  assert.equal(validImage.ok, true);
  assert.equal(server.rooms.get(room.roomId).background, png);
  master.close();
  player.close();
});

test('movimento livre aceita frações e o Mestre pode alternar o snap validado pelo servidor', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player, result } = await joinRoom(server, room.roomId, 'Jogador');
  const created = await emit(player, 'token:add', { name: 'Batedor', x: 1.6, y: 2.4, color: '#44aa77' });
  assert.deepEqual({ x: server.rooms.get(room.roomId).tokens.get(created.tokenId).x, y: server.rooms.get(room.roomId).tokens.get(created.tokenId).y }, { x: 2, y: 2 });

  const denied = await emit(player, 'mapa:modo', { snapToGrid: false });
  assert.equal(denied.ok, false);
  const free = await emit(master, 'mapa:modo', { snapToGrid: false });
  assert.deepEqual({ ok: free.ok, snapToGrid: free.snapToGrid }, { ok: true, snapToGrid: false });
  const syncedMove = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('live token update not received')), 2000);
    const handler = (delta) => {
      const move = delta.moves?.find((item) => item.id === created.tokenId);
      if (move?.x !== 7.35 || move?.y !== 9.62) return;
      clearTimeout(timeout);
      master.off('tokens:delta', handler);
      resolve(move);
    };
    master.on('tokens:delta', handler);
  });
  const freeMove = await emit(player, 'token:mover', { tokenId: created.tokenId, x: 7.35, y: 9.62 });
  assert.deepEqual({ ok: freeMove.ok, x: freeMove.x, y: freeMove.y },
    { ok: true, ...cellPoint({ x: 7.35, y: 9.62 }, false, 1) });
  assert.deepEqual(await syncedMove, { id: created.tokenId, x: 7.35, y: 9.62 });

  await emit(master, 'mapa:modo', { snapToGrid: true });
  const token = server.rooms.get(room.roomId).tokens.get(created.tokenId);
  assert.deepEqual({ x: token.x, y: token.y }, { x: 7, y: 10 });
  const snappedMove = await emit(player, 'token:mover', { tokenId: created.tokenId, x: 3.45, y: 4.78 });
  assert.deepEqual({ ok: snappedMove.ok, x: snappedMove.x, y: snappedMove.y },
    { ok: true, ...cellPoint({ x: 3.45, y: 4.78 }, true, 1) });
  assert.deepEqual({ x: snappedMove.x, y: snappedMove.y }, { x: 3, y: 5 });
  master.close();
  player.close();
  assert.equal(result.state.snapToGrid, true);
});

test('limita o centro de tokens grandes para que a imagem permaneça dentro do mapa', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const token = await emit(master, 'token:add', { name: 'Gigante', x: 0, y: 200, size: 3, color: '#aa55cc' });
  const stored = server.rooms.get(room.roomId).tokens.get(token.tokenId);
  assert.deepEqual({ x: stored.x, y: stored.y }, { x: 1, y: 199 });
  const moved = await emit(master, 'token:mover', { tokenId: token.tokenId, x: 0, y: 200 });
  assert.deepEqual({ x: moved.x, y: moved.y }, { x: 1, y: 199 });
  master.close();
});

test('fundo sincroniza com participantes atuais e é incluído no snapshot de novos jogadores', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId);
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXXcAAAAASUVORK5CYII=';
  const received = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('background update not received')), 2000);
    const handler = (state) => {
      if (!state.fundo?.startsWith('/assets/')) return;
      clearTimeout(timeout);
      player.off('sala:estado', handler);
      resolve(state);
    };
    player.on('sala:estado', handler);
  });
  const set = await emit(master, 'fundo:definir', { dataUrl: png });
  assert.equal(set.ok, true);
  assert.match((await received).fundo, /^\/assets\//u);
  const late = await joinRoom(server, room.roomId, 'Tardio');
  assert.match(late.result.state.fundo, /^\/assets\//u);
  master.close();
  player.close();
  late.socket.close();
});

test('troca segura de imagem, nome e tamanho de token sincroniza e respeita propriedade', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Jogador');
  const created = await emit(master, 'token:add', { name: 'Mago', x: 1, y: 2, color: '#aa55cc' });
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXXcAAAAASUVORK5CYII=';
  const changedState = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('token update not received')), 2000);
    const handler = (state) => {
      const token = state.tokens.find((item) => item.id === created.tokenId);
      if (token?.name !== 'Feiticeiro' || !token?.image?.startsWith('/assets/')) return;
      clearTimeout(timeout);
      player.off('sala:estado', handler);
      resolve(state);
    };
    player.on('sala:estado', handler);
  });
  const updated = await emit(master, 'token:atualizar', { tokenId: created.tokenId, name: 'Feiticeiro', size: 2, image: png });
  assert.equal(updated.ok, true);
  const updatedState = await changedState;
  const syncedToken = updatedState.tokens.find((token) => token.id === created.tokenId);
  assert.equal(syncedToken.name, 'Feiticeiro');
  assert.equal(syncedToken.size, 2);
  assert.match(syncedToken.image, /^\/assets\//u);

  const movementState = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('token movement not received')), 2000);
    const handler = (delta) => {
      const move = delta.moves?.find((item) => item.id === created.tokenId);
      if (move?.x !== 2 || move?.y !== 3) return;
      clearTimeout(timeout);
      player.off('tokens:delta', handler);
      resolve(move);
    };
    player.on('tokens:delta', handler);
  });
  await emit(master, 'token:mover', { tokenId: created.tokenId, x: 2, y: 3 });
  const movedToken = await movementState;
  assert.equal(Object.hasOwn(movedToken, 'image'), false);

  const denied = await emit(player, 'token:atualizar', { tokenId: created.tokenId, name: 'Tomado' });
  assert.equal(denied.ok, false);
  const atomicReject = await emit(master, 'token:atualizar', {
    tokenId: created.tokenId, name: 'Não aplicar', size: MAX_TOKEN_SIZE + 1,
  });
  assert.equal(atomicReject.ok, false);
  assert.equal(server.rooms.get(room.roomId).tokens.get(created.tokenId).name, 'Feiticeiro');
  const late = await joinRoom(server, room.roomId, 'Novo');
  assert.match(late.result.state.tokens.find((token) => token.id === created.tokenId).image, /^\/assets\//u);
  master.close();
  player.close();
  late.socket.close();
});

test('propriedades visuais sincronizam, opções de Mestre são protegidas e valores inválidos não alteram o token', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Jogador');
  const created = await emit(player, 'token:add', { name: 'Batedor', x: 2, y: 3, color: '#44aa77' });
  const token = server.rooms.get(room.roomId).tokens.get(created.tokenId);
  assert.deepEqual({
    renderMode: token.renderMode, rotation: token.rotation, flipX: token.flipX, opacity: token.opacity,
    showName: token.showName, borderColor: token.borderColor, borderWidth: token.borderWidth,
    locked: token.locked, collision: token.collision, lantern: token.lantern,
  }, {
    renderMode: 'circle', rotation: 0, flipX: false, opacity: 1,
    showName: true, borderColor: '#141017', borderWidth: 1.5, locked: false, collision: false, lantern: false,
  });

  const synced = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Propriedades visuais não sincronizadas')), 1500);
    const handler = (state) => {
      const found = state.tokens.find((item) => item.id === created.tokenId);
      if (found?.rotation !== 123.45 || found.renderMode !== 'body') return;
      clearTimeout(timer);
      master.off('sala:estado', handler);
      resolve(found);
    };
    master.on('sala:estado', handler);
  });
  const visual = await emit(player, 'token:atualizar', {
    tokenId: created.tokenId, renderMode: 'body', rotation: 123.45, flipX: true,
    opacity: 0.35, showName: false, borderColor: '#abcdef', borderWidth: 4.5,
  });
  assert.equal(visual.ok, true);
  const state = await synced;
  assert.deepEqual({
    renderMode: state.renderMode, rotation: state.rotation, flipX: state.flipX,
    opacity: state.opacity, showName: state.showName, borderColor: state.borderColor, borderWidth: state.borderWidth,
  }, { renderMode: 'body', rotation: 123.45, flipX: true, opacity: 0.35, showName: false, borderColor: '#ABCDEF', borderWidth: 4.5 });

  const denied = await emit(player, 'token:atualizar', { tokenId: created.tokenId, name: 'Tomado', locked: true });
  assert.equal(denied.ok, false);
  assert.equal(token.name, 'Batedor');
  assert.equal(token.locked, false);
  for (const invalid of [
    { rotation: 361 }, { opacity: -0.1 }, { borderWidth: 7 }, { renderMode: 'sprite' }, { flipX: 'true' },
  ]) {
    const result = await emit(player, 'token:atualizar', { tokenId: created.tokenId, ...invalid });
    assert.equal(result.ok, false);
  }
  assert.equal(token.rotation, 123.45);
  assert.equal(token.opacity, 0.35);
  master.close();
  player.close();
});

test('token bloqueado não pode ser movido pelo jogador, mas continua sob controle do Mestre', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Jogador');
  const created = await emit(player, 'token:add', { name: 'Sentinela', x: 4, y: 5, color: '#44aa77' });
  const locked = await emit(master, 'token:atualizar', { tokenId: created.tokenId, locked: true });
  assert.equal(locked.ok, true);
  const denied = await emit(player, 'token:mover', { tokenId: created.tokenId, x: 8, y: 9 });
  assert.equal(denied.ok, false);
  assert.deepEqual({ x: server.rooms.get(room.roomId).tokens.get(created.tokenId).x, y: server.rooms.get(room.roomId).tokens.get(created.tokenId).y }, { x: 4, y: 5 });
  const masterMove = await emit(master, 'token:mover', { tokenId: created.tokenId, x: 8, y: 9 });
  assert.deepEqual({ ok: masterMove.ok, x: masterMove.x, y: masterMove.y }, { ok: true, x: 8, y: 9 });

  const edge = await emit(player, 'token:add', { name: 'Na borda', x: 0, y: 0, color: '#44aa77' });
  await emit(master, 'token:atualizar', { tokenId: edge.tokenId, locked: true });
  const resize = await emit(player, 'token:atualizar', { tokenId: edge.tokenId, size: 3 });
  assert.equal(resize.ok, false);
  assert.deepEqual({ x: server.rooms.get(room.roomId).tokens.get(edge.tokenId).x, y: server.rooms.get(room.roomId).tokens.get(edge.tokenId).y,
    size: server.rooms.get(room.roomId).tokens.get(edge.tokenId).size }, { x: 0, y: 0, size: 1 });
  master.close();
  player.close();
});

test('colisão rejeita sobreposição atomicamente e movimento snap que criaria conflito', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Jogador');
  await emit(master, 'mapa:modo', { snapToGrid: false });
  const first = await emit(player, 'token:add', { name: 'A', x: 1, y: 2, color: '#aa55cc' });
  const second = await emit(player, 'token:add', { name: 'B', x: 2, y: 2, color: '#44aa77' });
  assert.equal((await emit(master, 'token:atualizar', { tokenId: first.tokenId, collision: true })).ok, true);
  assert.equal((await emit(master, 'token:atualizar', { tokenId: second.tokenId, collision: true })).ok, true);

  const beforeSecond = { x: server.rooms.get(room.roomId).tokens.get(second.tokenId).x };
  await emit(player, 'token:mover', { tokenId: first.tokenId, x: 0.5, y: 2 });
  const stopped = await emit(player, 'token:mover', { tokenId: first.tokenId, x: 1.5, y: 2 });
  assert.equal(stopped.ok, true, 'o movimento é resolvido fisicamente, sem erro');
  const afterImpact = server.rooms.get(room.roomId);
  assert.equal(tokensOverlap(afterImpact.tokens.get(first.tokenId), afterImpact.tokens.get(second.tokenId)), false);
  assert.ok(afterImpact.tokens.get(second.tokenId).x > beforeSecond.x, 'o token atingido recebe impulso');
  const around = await emit(player, 'token:mover', { tokenId: first.tokenId, x: 1, y: 4 });
  assert.deepEqual({ ok: around.ok, x: around.x, y: around.y }, { ok: true, x: 1, y: 4 });

  const largeFirst = await emit(player, 'token:add', { name: 'C', x: 10.5, y: 12, size: 1.5, color: '#aa55cc' });
  const largeSecond = await emit(player, 'token:add', { name: 'D', x: 12, y: 12, size: 1.5, color: '#44aa77' });
  assert.equal((await emit(master, 'token:atualizar', { tokenId: largeFirst.tokenId, collision: true })).ok, true);
  assert.equal((await emit(master, 'token:atualizar', { tokenId: largeSecond.tokenId, collision: true })).ok, true);
  const toggle = await emit(master, 'mapa:modo', { snapToGrid: true });
  assert.equal(toggle.ok, false);
  const currentRoom = server.rooms.get(room.roomId);
  assert.equal(currentRoom.snapToGrid, false);
  assert.equal(currentRoom.tokens.get(largeFirst.tokenId).x, 10.5);
  assert.equal(currentRoom.tokens.get(largeSecond.tokenId).x, 12);
  master.close();
  player.close();
});

test('aumentar tamanho não confirma alteração que gere sobreposição', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Jogador');
  await emit(master, 'mapa:modo', { snapToGrid: false });
  const first = await emit(player, 'token:add', { name: 'A', x: 20, y: 20, color: '#aa55cc' });
  const second = await emit(player, 'token:add', { name: 'B', x: 21, y: 20, color: '#44aa77' });
  assert.equal(second.ok, true);
  const resize = await emit(master, 'token:atualizar', { tokenId: first.tokenId, size: 3 });
  assert.equal(resize.ok, false);
  assert.equal(server.rooms.get(room.roomId).tokens.get(first.tokenId).size, 1);

  const distant = await emit(player, 'token:add', { name: 'C', x: 30, y: 20, color: '#aa55cc' });
  assert.equal((await emit(master, 'token:atualizar', { tokenId: distant.tokenId, size: 3 })).ok, true);
  master.close();
  player.close();
});

test('token maior que 3 células persiste, move e não atravessa parede', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Jogador');
  const giant = await emit(player, 'token:add', { name: 'Dragão', x: 60, y: 60, size: 10, color: '#aa55cc' });
  assert.equal(giant.ok, true);
  const stored = () => server.rooms.get(room.roomId).tokens.get(giant.tokenId);
  assert.equal(stored().size, 10);

  const resized = await emit(player, 'token:atualizar', { tokenId: giant.tokenId, size: 12 });
  assert.equal(resized.ok, true);
  assert.equal(stored().size, 12);

  await emit(master, 'paredes:adicionar', { x1: 68, y1: 50, x2: 68, y2: 75, thickness: 0.2 });
  const blocked = await emit(player, 'token:mover', { tokenId: giant.tokenId, x: 70, y: 60 });
  assert.equal(blocked.ok, true, 'o movimento é resolvido fisicamente, sem erro');
  assert.ok(stored().x < 64, `token grande parou antes da parede (x=${stored().x})`);
  assert.ok(stored().x + 6 <= 68, 'nenhuma parte do footprint atravessa a parede');
  master.close();
  player.close();
});
