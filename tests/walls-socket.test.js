'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { emit, createMaster, joinRoom, startTestServer } = require('./helpers');
const { tokenFootprintHitsWall } = require('../lib/walls');
const { tokensOverlap } = require('../lib/token-collision');

function waitForState(socket, predicate) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('sala:estado', handler);
      reject(new Error('Atualização não recebida.'));
    }, 1500);
    function handler(state) {
      if (!predicate(state)) return;
      clearTimeout(timer);
      socket.off('sala:estado', handler);
      resolve(state);
    }
    socket.on('sala:estado', handler);
  });
}

test('somente o Mestre cria/edita paredes e portas, com desfazer e refazer', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Jogador');
  const roomState = server.rooms.get(room.roomId);
  assert.deepEqual(roomState.walls, []);

  const denied = await emit(player, 'paredes:adicionar', { x1: 1, y1: 1, x2: 2, y2: 1 });
  assert.equal(denied.ok, false);
  assert.equal(roomState.walls.length, 0);

  const added = await emit(master, 'paredes:adicionar', { x1: 1, y1: 1, x2: 4, y2: 1, thickness: 0.2 });
  assert.equal(added.ok, true);
  assert.equal(roomState.walls.length, 1);
  assert.equal(roomState.walls[0].kind, 'parede');

  const updated = await emit(master, 'paredes:atualizar', { id: added.wallId, thickness: 0.5 });
  assert.equal(updated.ok, true);
  assert.equal(roomState.walls[0].thickness, 0.5);

  assert.equal((await emit(player, 'paredes:remover', { id: added.wallId })).ok, false);
  assert.equal((await emit(master, 'historico:desfazer', {})).ok, true);
  assert.equal(roomState.walls[0].thickness, 0.2, 'desfazer volta a espessura anterior');
  assert.equal((await emit(master, 'historico:desfazer', {})).ok, true);
  assert.equal(roomState.walls.length, 0, 'desfazer remove a parede criada');
  assert.equal((await emit(master, 'historico:refazer', {})).ok, true);
  assert.equal(roomState.walls.length, 1);
  assert.equal((await emit(master, 'historico:refazer', {})).ok, true);
  assert.equal(roomState.walls[0].thickness, 0.5);
  master.close();
  player.close();
});

test('parede bloqueia travessia e token não pode terminar sobre ela', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Jogador');
  await emit(master, 'mapa:modo', { snapToGrid: false });
  await emit(master, 'paredes:adicionar', { x1: 10, y1: 8, x2: 10, y2: 20, thickness: 0.15 });
  const token = await emit(player, 'token:add', { name: 'Batedor', x: 5, y: 15, color: '#44aa77' });

  const blocked = await emit(player, 'token:mover', { tokenId: token.tokenId, x: 15, y: 15 });
  assert.equal(blocked.ok, true, 'o servidor resolve o movimento até o contato');
  assert.ok(server.rooms.get(room.roomId).tokens.get(token.tokenId).x < 10, 'não atravessa a parede');

  const allowed = await emit(player, 'token:mover', { tokenId: token.tokenId, x: 5, y: 19 });
  assert.equal(allowed.ok, true);

  const onWall = await emit(player, 'token:add', { name: 'Sobre', x: 10, y: 12, color: '#aa55cc' });
  assert.equal(onWall.ok, true, 'token pedido sobre a parede é reposicionado');
  const placed = server.rooms.get(room.roomId).tokens.get(onWall.tokenId);
  assert.equal(tokenFootprintHitsWall(server.rooms.get(room.roomId).walls[0], { x: placed.x + 0.5, y: placed.y + 0.5 }, placed.size), false);
  master.close();
  player.close();
});

test('porta fechada bloqueia, aberta libera; jogador só altera se o Mestre permitir', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Jogador');
  await emit(master, 'mapa:modo', { snapToGrid: false });
  const door = await emit(master, 'paredes:adicionar', { kind: 'porta', x1: 10, y1: 8, x2: 10, y2: 20, thickness: 0.15 });
  assert.equal(door.ok, true);
  const token = await emit(player, 'token:add', { name: 'Batedor', x: 5, y: 15, color: '#44aa77' });

  const stoppedByDoor = await emit(player, 'token:mover', { tokenId: token.tokenId, x: 15, y: 15 });
  assert.equal(stoppedByDoor.ok, true);
  assert.ok(server.rooms.get(room.roomId).tokens.get(token.tokenId).x < 10, 'porta fechada bloqueia');
  assert.equal((await emit(player, 'porta:estado', { id: door.wallId, open: true })).ok, false, 'jogador não altera porta sem permissão');
  assert.equal((await emit(master, 'porta:estado', { id: door.wallId, open: true })).ok, true);
  await new Promise((resolve) => setTimeout(resolve, 320));
  assert.equal((await emit(player, 'token:mover', { tokenId: token.tokenId, x: 15, y: 15 })).ok, true);

  // Token parado na porta impede fechá-la.
  await emit(player, 'token:mover', { tokenId: token.tokenId, x: 10, y: 15 });
  const closeDenied = await emit(master, 'porta:estado', { id: door.wallId, open: false });
  assert.equal(closeDenied.ok, false);
  assert.match(closeDenied.error, /token/iu);
  await emit(player, 'token:mover', { tokenId: token.tokenId, x: 14, y: 15 });
  assert.equal((await emit(master, 'porta:estado', { id: door.wallId, open: false })).ok, true);

  await emit(master, 'portas:interativas', { enabled: true });
  const synced = waitForState(player, (state) => state.walls?.find((wall) => wall.id === door.wallId)?.open === true);
  assert.equal((await emit(player, 'porta:estado', { id: door.wallId, open: true })).ok, true);
  await synced;
  master.close();
  player.close();
});

test('porta criada sobre parede abre um vão sem apagar a estrutura inteira', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const roomState = server.rooms.get(room.roomId);
  const wall = await emit(master, 'paredes:adicionar', { x1: 0, y1: 10, x2: 20, y2: 10, thickness: 0.15 });
  assert.equal(wall.ok, true);
  const door = await emit(master, 'paredes:adicionar', { kind: 'porta', x1: 8, y1: 10, x2: 12, y2: 10, thickness: 0.15 });
  assert.equal(door.ok, true);
  assert.equal(roomState.walls.length, 3, 'dois trechos de parede + porta');
  assert.deepEqual(roomState.walls.map((item) => [item.kind, item.x1, item.x2]), [
    ['parede', 0, 8], ['parede', 12, 20], ['porta', 8, 12],
  ]);
  assert.equal((await emit(master, 'historico:desfazer', {})).ok, true);
  assert.equal(roomState.walls.length, 1, 'desfazer a porta restaura a parede inteira');
  assert.deepEqual([roomState.walls[0].x1, roomState.walls[0].x2], [0, 20]);
  master.close();
});

test('porta não abre por contato: o token para e ela continua fechada', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Jogador');
  await emit(master, 'mapa:modo', { snapToGrid: false });
  const door = await emit(master, 'paredes:adicionar', { kind: 'porta', x1: 10, y1: 8, x2: 10, y2: 20, thickness: 0.15, autoOpen: true });
  assert.equal(door.ok, true);
  const token = await emit(player, 'token:add', { name: 'Batedor', x: 5, y: 15, color: '#44aa77' });
  const contact = await emit(player, 'token:mover', { tokenId: token.tokenId, x: 15, y: 15 });
  assert.equal(contact.ok, true);
  assert.ok(server.rooms.get(room.roomId).tokens.get(token.tokenId).x < 10, 'o movimento para no contato');
  assert.equal(server.rooms.get(room.roomId).walls.find((wall) => wall.id === door.wallId).open, false,
    'a porta não abre por contato');
  assert.equal((await emit(master, 'porta:estado', { id: door.wallId, open: true })).ok, true);
  await new Promise((resolve) => setTimeout(resolve, 320));
  assert.equal((await emit(player, 'token:mover', { tokenId: token.tokenId, x: 15, y: 15 })).ok, true);
  master.close();
  player.close();
});

test('fechar porta detecta token entre as antigas amostras do arco', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Jogador');
  await emit(master, 'mapa:modo', { snapToGrid: false });
  const door = await emit(master, 'paredes:adicionar', {
    kind: 'porta', x1: 50, y1: 50, x2: 50, y2: 62, thickness: 0.15, openAngle: 90, hinge: 'start', openDirection: 1,
  });
  await emit(master, 'porta:estado', { id: door.wallId, open: true });
  await new Promise((resolve) => setTimeout(resolve, 320));
  // Pequeno token entre as antigas amostras: ângulo relativo 84,375°, raio 10.
  const center = { x: 50 + Math.cos(174.375 * Math.PI / 180) * 10, y: 50 + Math.sin(174.375 * Math.PI / 180) * 10 };
  const token = await emit(player, 'token:add', { name: 'Pequeno', x: center.x - 0.5, y: center.y - 0.5, size: 0.5, color: '#44aa77' });
  assert.equal(token.ok, true);
  const close = await emit(master, 'porta:estado', { id: door.wallId, open: false });
  assert.equal(close.ok, false, 'a varredura contínua encontra o token');
  assert.equal(server.rooms.get(room.roomId).walls.find((wall) => wall.id === door.wallId).open, true);
  await emit(player, 'token:remover', { tokenId: token.tokenId });
  assert.equal((await emit(master, 'porta:estado', { id: door.wallId, open: false })).ok, true, 'fecha após retirar o token');
  master.close();
  player.close();
});

test('intenção manipulada não gera empurrão sem deslocamento autoritativo', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Jogador');
  await emit(master, 'mapa:modo', { snapToGrid: false });
  const a = await emit(player, 'token:add', { name: 'A', x: 10, y: 10, color: '#44aa77' });
  const b = await emit(player, 'token:add', { name: 'B', x: 11, y: 10, color: '#aa55cc' });
  const before = server.rooms.get(room.roomId).tokens.get(b.tokenId).x;
  const result = await emit(player, 'token:mover', { tokenId: a.tokenId, x: 10, y: 10, intentX: 30, intentY: 10 });
  assert.equal(result.ok, true);
  assert.equal(server.rooms.get(room.roomId).tokens.get(b.tokenId).x, before, 'sem mover A, B não pode ser empurrado');

  const across = await emit(player, 'token:mover', { tokenId: a.tokenId, x: 15, y: 10 });
  assert.equal(across.ok, true);
  const tokens = server.rooms.get(room.roomId).tokens;
  assert.equal(tokensOverlap(tokens.get(a.tokenId), tokens.get(b.tokenId)), false, 'resolução autoritativa impede sobreposição');

  assert.equal((await emit(player, 'token:mover', { tokenId: a.tokenId, x: 999, y: 10 })).ok, false, 'fora dos limites é rejeitado');
  master.close();
  player.close();
});

test('colisões consecutivas entre três tokens permanecem consistentes', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Jogador');
  await emit(master, 'mapa:modo', { snapToGrid: false });
  const a = await emit(player, 'token:add', { name: 'A', x: 5, y: 5, color: '#44aa77' });
  const b = await emit(player, 'token:add', { name: 'B', x: 8, y: 5, color: '#aa55cc' });
  const c = await emit(player, 'token:add', { name: 'C', x: 11, y: 5, color: '#d7a95b' });
  const cBefore = server.rooms.get(room.roomId).tokens.get(c.tokenId).x;
  await emit(player, 'token:mover', { tokenId: a.tokenId, x: 20, y: 5 });
  const tokens = [...server.rooms.get(room.roomId).tokens.values()];
  for (let first = 0; first < tokens.length; first += 1) {
    for (let second = first + 1; second < tokens.length; second += 1) {
      assert.equal(tokensOverlap(tokens[first], tokens[second]), false);
    }
  }
  assert.ok(server.rooms.get(room.roomId).tokens.get(c.tokenId).x >= cBefore, 'C não é arrastado para trás');
  master.close();
  player.close();
});

test('token sobreposto por arquivo antigo consegue se separar', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Jogador');
  await emit(master, 'mapa:modo', { snapToGrid: false });
  const a = await emit(player, 'token:add', { name: 'A', x: 10, y: 10, color: '#44aa77' });
  const b = await emit(player, 'token:add', { name: 'B', x: 20, y: 10, color: '#aa55cc' });
  // Simula um ACM legado com tokens empilhados.
  const stored = server.rooms.get(room.roomId).tokens.get(b.tokenId);
  stored.x = 10;
  stored.y = 10;
  assert.equal((await emit(player, 'token:mover', { tokenId: b.tokenId, x: 12, y: 10 })).ok, true);
  assert.equal(tokensOverlap(server.rooms.get(room.roomId).tokens.get(a.tokenId), server.rooms.get(room.roomId).tokens.get(b.tokenId)), false);
  master.close();
  player.close();
});

test('massa influencia o impulso e o token empurrado respeita paredes', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Jogador');
  await emit(master, 'mapa:modo', { snapToGrid: false });

  const heavy = await emit(player, 'token:add', { name: 'Pesado', x: 5, y: 5, color: '#44aa77' });
  const light = await emit(player, 'token:add', { name: 'Leve', x: 9, y: 5, color: '#aa55cc' });
  assert.equal((await emit(player, 'token:atualizar', { tokenId: heavy.tokenId, mass: 2 })).ok, false, 'massa é do Mestre');
  assert.equal((await emit(master, 'token:atualizar', { tokenId: heavy.tokenId, mass: 4 })).ok, true);
  assert.equal((await emit(master, 'token:atualizar', { tokenId: light.tokenId, mass: 0.5 })).ok, true);
  assert.equal(server.rooms.get(room.roomId).tokens.get(heavy.tokenId).mass, 4);
  const lightStart = server.rooms.get(room.roomId).tokens.get(light.tokenId).x;
  await emit(player, 'token:mover', { tokenId: heavy.tokenId, x: 10, y: 5 });
  const lightPush = server.rooms.get(room.roomId).tokens.get(light.tokenId).x - lightStart;
  assert.ok(lightPush > 0.5, 'token leve é deslocado pelo pesado');

  const heavy2 = await emit(player, 'token:add', { name: 'Pesado2', x: 20, y: 5, color: '#44aa77' });
  const light2 = await emit(player, 'token:add', { name: 'Leve2', x: 16, y: 5, color: '#aa55cc' });
  await emit(master, 'token:atualizar', { tokenId: heavy2.tokenId, mass: 4 });
  await emit(master, 'token:atualizar', { tokenId: light2.tokenId, mass: 0.5 });
  const heavyStart = server.rooms.get(room.roomId).tokens.get(heavy2.tokenId).x;
  await emit(player, 'token:mover', { tokenId: light2.tokenId, x: 19, y: 5 });
  const heavyPush = server.rooms.get(room.roomId).tokens.get(heavy2.tokenId).x - heavyStart;
  assert.ok(heavyPush < lightPush, 'massa maior resiste ao impulso');

  await emit(master, 'paredes:adicionar', { x1: 32, y1: 0, x2: 32, y2: 20, thickness: 0.15 });
  const walled = await emit(player, 'token:add', { name: 'Alvo', x: 30, y: 10, color: '#44aa77' });
  const pusher = await emit(player, 'token:add', { name: 'Autor', x: 27, y: 10, color: '#aa55cc' });
  await emit(master, 'token:atualizar', { tokenId: pusher.tokenId, mass: 4 });
  await emit(master, 'token:mover', { tokenId: pusher.tokenId, x: 31, y: 10 });
  const walledToken = server.rooms.get(room.roomId).tokens.get(walled.tokenId);
  assert.ok(walledToken.x + 0.5 <= 32 - 0.075 + 1e-6, 'o empurrado não atravessa a parede');

  master.close();
  player.close();
});

test('dois jogadores movendo para a mesma célula não produzem sobreposição', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: first } = await joinRoom(server, room.roomId, 'Primeiro');
  const { socket: second } = await joinRoom(server, room.roomId, 'Segundo');
  await emit(master, 'mapa:modo', { snapToGrid: false });
  const tokenA = await emit(first, 'token:add', { name: 'A', x: 5, y: 5, color: '#44aa77' });
  const tokenB = await emit(second, 'token:add', { name: 'B', x: 9, y: 5, color: '#aa55cc' });
  assert.equal((await emit(master, 'token:atualizar', { tokenId: tokenA.tokenId, collision: true })).ok, true);
  assert.equal((await emit(master, 'token:atualizar', { tokenId: tokenB.tokenId, collision: true })).ok, true);

  const [moveA, moveB] = await Promise.all([
    emit(first, 'token:mover', { tokenId: tokenA.tokenId, x: 7, y: 5 }),
    emit(second, 'token:mover', { tokenId: tokenB.tokenId, x: 7, y: 5 }),
  ]);
  assert.equal(moveA.ok, true);
  assert.equal(moveB.ok, true);
  const tokens = [...server.rooms.get(room.roomId).tokens.values()];
  assert.equal(tokensOverlap(tokens[0], tokens[1]), false, 'resolução física impede sobreposição');
  master.close();
  first.close();
  second.close();
});

test('colisão entre tokens vale mesmo com a propriedade antiga desligada', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Jogador');
  await emit(master, 'mapa:modo', { snapToGrid: false });
  const fixed = await emit(player, 'token:add', { name: 'Fixo', x: 10, y: 10, color: '#44aa77' });
  const ghost = await emit(player, 'token:add', { name: 'Fantasma', x: 5, y: 10, color: '#aa55cc' });

  const contact = await emit(player, 'token:mover', { tokenId: ghost.tokenId, x: 10, y: 10 });
  assert.equal(contact.ok, true, 'o movimento é resolvido fisicamente');
  const tokens = server.rooms.get(room.roomId).tokens;
  assert.equal(tokensOverlap(tokens.get(ghost.tokenId), tokens.get(fixed.tokenId)), false, 'tokens são sólidos por padrão');
  await emit(player, 'token:mover', { tokenId: ghost.tokenId, x: 10.4, y: 10 });
  assert.equal(tokensOverlap(tokens.get(ghost.tokenId), tokens.get(fixed.tokenId)), false);
  assert.equal((await emit(player, 'token:mover', { tokenId: ghost.tokenId, x: 6, y: 10 })).ok, true);
  master.close();
  player.close();
});
