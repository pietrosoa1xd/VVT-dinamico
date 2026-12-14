'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMaster, emit, joinRoom, startTestServer } = require('./helpers');

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXXcAAAAASUVORK5CYII=';

function waitForState(socket, predicate, message) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('sala:estado', handler);
      reject(new Error(message));
    }, 2000);
    const handler = (state) => {
      if (!predicate(state)) return;
      clearTimeout(timer);
      socket.off('sala:estado', handler);
      resolve(state);
    };
    socket.on('sala:estado', handler);
  });
}

test('qualquer jogador move tokens visíveis e desbloqueados, com ou sem lanterna', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: ana, result: anaJoined } = await joinRoom(server, room.roomId, 'Ana');
  const { socket: beto } = await joinRoom(server, room.roomId, 'Beto');

  // NPC/object owned by Ana: Beto may move it.
  const npc = await emit(ana, 'token:add', { name: 'NPC', x: 10, y: 10, color: '#aa55cc' });
  assert.equal((await emit(beto, 'token:mover', { tokenId: npc.tokenId, x: 11, y: 10 })).ok, true);

  // Public character owned by Ana: Beto may move it too.
  const character = await emit(master, 'personagem:criar', {
    name: 'Aria', ownerId: anaJoined.state.meuMemberId, visibility: 'public',
  });
  const placed = await emit(master, 'personagem:token', { characterId: character.characterId, action: 'place', x: 20, y: 20 });
  assert.equal(placed.ok, true);

  // Lantern off -> move.
  assert.equal((await emit(beto, 'token:mover', { tokenId: placed.tokenId, x: 21, y: 20 })).ok, true);
  // Owner turns the lantern on -> another player still moves it.
  assert.equal((await emit(ana, 'token:atualizar', { tokenId: placed.tokenId, lantern: true })).ok, true);
  assert.equal((await emit(beto, 'token:mover', { tokenId: placed.tokenId, x: 22, y: 20 })).ok, true);
  // Owner also moves it while the lantern is on.
  assert.equal((await emit(ana, 'token:mover', { tokenId: placed.tokenId, x: 23, y: 20 })).ok, true);
  // Lantern off again -> move.
  assert.equal((await emit(ana, 'token:atualizar', { tokenId: placed.tokenId, lantern: false })).ok, true);
  assert.equal((await emit(beto, 'token:mover', { tokenId: placed.tokenId, x: 24, y: 20 })).ok, true);
  // The Master keeps moving normally.
  assert.equal((await emit(master, 'token:mover', { tokenId: placed.tokenId, x: 25, y: 20 })).ok, true);

  // Moving is not editing: Beto cannot change the character sheet.
  assert.equal((await emit(beto, 'personagem:atualizar', { characterId: character.characterId, name: 'Tomado' })).ok, false);

  master.close();
  ana.close();
  beto.close();
});

test('arraste contínuo e movimentos simultâneos são confirmados pelo servidor', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: ana } = await joinRoom(server, room.roomId, 'Ana');
  const { socket: beto } = await joinRoom(server, room.roomId, 'Beto');
  const tokenA = await emit(ana, 'token:add', { name: 'A', x: 10, y: 10, color: '#aa55cc' });
  const tokenB = await emit(beto, 'token:add', { name: 'B', x: 30, y: 30, color: '#44aa77' });

  // A continuous drag is a sequence of authoritative moves; the Master
  // observes the final position while both players move different tokens.
  const observed = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Mestre não recebeu a posição final')), 2000);
    const handler = (delta) => {
      if (delta.moves?.find((item) => item.id === tokenA.tokenId)?.x !== 16) return;
      clearTimeout(timer);
      master.off('tokens:delta', handler);
      resolve(delta);
    };
    master.on('tokens:delta', handler);
  });
  for (let index = 1; index <= 6; index += 1) {
    const [moveA, moveB] = await Promise.all([
      emit(ana, 'token:mover', { tokenId: tokenA.tokenId, x: 10 + index, y: 10 }),
      emit(beto, 'token:mover', { tokenId: tokenB.tokenId, x: 30 + index, y: 30 }),
    ]);
    assert.equal(moveA.ok, true);
    assert.equal(moveB.ok, true);
  }
  assert.equal((await observed).moves.find((item) => item.id === tokenA.tokenId).x, 16);
  const state = server.rooms.get(room.roomId);
  assert.deepEqual(
    { a: [state.tokens.get(tokenA.tokenId).x, state.tokens.get(tokenA.tokenId).y],
      b: [state.tokens.get(tokenB.tokenId).x, state.tokens.get(tokenB.tokenId).y] },
    { a: [16, 10], b: [36, 30] },
  );
  // The Master can move the same token right after the player.
  assert.equal((await emit(master, 'token:mover', { tokenId: tokenA.tokenId, x: 12, y: 12 })).ok, true);
  assert.deepEqual([state.tokens.get(tokenA.tokenId).x, state.tokens.get(tokenA.tokenId).y], [12, 12]);

  master.close();
  ana.close();
  beto.close();
});

test('token bloqueado ou de personagem oculto não é movido por jogador; Mestre move', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: ana } = await joinRoom(server, room.roomId, 'Ana');
  const { socket: beto } = await joinRoom(server, room.roomId, 'Beto');

  const token = await emit(ana, 'token:add', { name: 'Objeto', x: 30, y: 30, color: '#44aa77' });
  assert.equal((await emit(master, 'token:atualizar', { tokenId: token.tokenId, locked: true })).ok, true);
  assert.equal((await emit(beto, 'token:mover', { tokenId: token.tokenId, x: 31, y: 30 })).ok, false);
  assert.equal((await emit(master, 'token:mover', { tokenId: token.tokenId, x: 31, y: 30 })).ok, true);

  const hidden = await emit(master, 'personagem:criar', { name: 'Secreto', visibility: 'master' });
  const hiddenToken = await emit(master, 'personagem:token', { characterId: hidden.characterId, action: 'place', x: 40, y: 40 });
  assert.equal((await emit(beto, 'token:mover', { tokenId: hiddenToken.tokenId, x: 41, y: 40 })).ok, false);
  assert.equal((await emit(master, 'token:mover', { tokenId: hiddenToken.tokenId, x: 41, y: 40 })).ok, true);

  master.close();
  ana.close();
  beto.close();
});

test('jogador move handout visível e desbloqueado, mas não administra', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: ana } = await joinRoom(server, room.roomId, 'Ana');
  const { socket: beto } = await joinRoom(server, room.roomId, 'Beto');
  const handout = await emit(master, 'handout:criar', { name: 'Carta', image: PNG });
  const instance = await emit(master, 'handout:instancia:criar', {
    handoutId: handout.handoutId, x: 30, y: 30, width: 6, height: 6,
  });
  assert.equal(instance.ok, true);

  const synced = waitForState(ana, (state) => state.handoutInstances?.some((item) => item.id === instance.instanceId && item.x === 32),
    'movimento do handout não sincronizou');
  const moved = await emit(beto, 'handout:instancia:atualizar', { instanceId: instance.instanceId, x: 32, y: 31 });
  assert.equal(moved.ok, true);
  assert.equal((await synced).handoutInstances.find((item) => item.id === instance.instanceId).y, 31);

  // Movement does not grant administration.
  assert.equal((await emit(beto, 'handout:atualizar', { handoutId: handout.handoutId, name: 'Hack' })).ok, false);
  assert.equal((await emit(beto, 'handout:instancia:remover', { instanceId: instance.instanceId })).ok, false);
  assert.equal((await emit(beto, 'handout:remover', { handoutId: handout.handoutId })).ok, false);
  assert.equal((await emit(beto, 'handout:instancia:atualizar', { instanceId: instance.instanceId, locked: true })).ok, false);

  // Master still administers lock/visibility.
  assert.equal((await emit(master, 'handout:instancia:atualizar', { instanceId: instance.instanceId, locked: true })).ok, true);
  assert.equal((await emit(beto, 'handout:instancia:atualizar', { instanceId: instance.instanceId, x: 34 })).ok, false);
  assert.equal((await emit(master, 'handout:instancia:atualizar', { instanceId: instance.instanceId, x: 34 })).ok, true);

  assert.equal((await emit(master, 'handout:instancia:atualizar', { instanceId: instance.instanceId, hidden: true })).ok, true);
  assert.equal((await emit(beto, 'handout:instancia:atualizar', { instanceId: instance.instanceId, x: 35 })).ok, false);
  const late = await joinRoom(server, room.roomId, 'Tardio');
  assert.equal(late.result.state.handoutInstances.length, 0, 'handout oculto não vai ao jogador');
  assert.equal(late.result.state.handoutAssets.length, 0);

  // The moved rectangle cannot leave the map.
  assert.equal((await emit(master, 'handout:instancia:atualizar', { instanceId: instance.instanceId, x: 200 })).ok, false);

  master.close();
  ana.close();
  beto.close();
  late.socket.close();
});
