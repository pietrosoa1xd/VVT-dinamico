'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMaster, emit, joinRoom, startTestServer } = require('./helpers');

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXXcAAAAASUVORK5CYII=';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('jogador cria personagem e só ele e o Mestre o recebem', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: ana, result: anaState } = await joinRoom(server, room.roomId, 'Ana');
  const { socket: beto } = await joinRoom(server, room.roomId, 'Beto');
  let betoReceived = null;
  beto.on('sala:estado', (state) => { if (state.characters?.length) betoReceived = state.characters; });
  const masterSees = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Mestre não recebeu')), 1500);
    master.on('sala:estado', (state) => {
      if (!state.characters?.some((character) => character.name === 'Aria')) return;
      clearTimeout(timer);
      resolve(state);
    });
  });
  const created = await emit(ana, 'personagem:criar', { name: 'Aria' });
  assert.equal(created.ok, true);
  const stored = server.rooms.get(room.roomId).characters.get(created.characterId);
  assert.equal(stored.ownerId, anaState.state.meuMemberId);
  assert.equal((await masterSees).characters.length, 1);
  await sleep(120);
  assert.equal(betoReceived, null, 'personagem privado não vai para outro jogador');

  const late = await joinRoom(server, room.roomId, 'Tardio');
  assert.equal(late.result.state.characters.some((character) => character.id === created.characterId), false);
  master.close();
  ana.close();
  beto.close();
  late.socket.close();
});

test('permissões de personagem: dono edita, Mestre atribui, outros não', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: ana } = await joinRoom(server, room.roomId, 'Ana');
  const { socket: beto, result: betoState } = await joinRoom(server, room.roomId, 'Beto');
  const created = await emit(ana, 'personagem:criar', { name: 'Aria' });
  const id = created.characterId;

  assert.equal((await emit(beto, 'personagem:atualizar', { characterId: id, name: 'Hack' })).ok, false);
  assert.equal((await emit(ana, 'personagem:atribuir', { characterId: id, memberId: betoState.state.meuMemberId })).ok, false);
  assert.equal((await emit(ana, 'personagem:atualizar', { characterId: id, visibility: 'public' })).ok, false);
  assert.equal((await emit(ana, 'personagem:atualizar', { characterId: id, fields: [{ key: 'pv', label: 'PV', type: 'number', value: 7 }] })).ok, true);
  assert.equal(server.rooms.get(room.roomId).characters.get(id).fields[0].value, 7);

  assert.equal((await emit(master, 'personagem:atribuir', { characterId: id, memberId: betoState.state.meuMemberId })).ok, true);
  assert.equal(server.rooms.get(room.roomId).characters.get(id).ownerId, betoState.state.meuMemberId);
  assert.equal((await emit(ana, 'personagem:atualizar', { characterId: id, name: 'Outra' })).ok, false);
  assert.equal((await emit(master, 'personagem:atualizar', { characterId: id, visibility: 'public' })).ok, true);
  master.close();
  ana.close();
  beto.close();
});

test('configuração do Mestre controla criação e edição pelos jogadores', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: ana } = await joinRoom(server, room.roomId, 'Ana');
  const created = await emit(ana, 'personagem:criar', { name: 'Aria' });
  assert.equal((await emit(master, 'personagem:config', { allowPlayerCreate: false })).ok, true);
  assert.equal((await emit(ana, 'personagem:criar', { name: 'Outra' })).ok, false);
  assert.equal((await emit(master, 'personagem:config', { allowOwnerEdit: false })).ok, true);
  assert.equal((await emit(ana, 'personagem:atualizar', { characterId: created.characterId, name: 'Mudou' })).ok, false);
  assert.equal(server.rooms.get(room.roomId).characters.get(created.characterId).name, 'Aria');
  master.close();
  ana.close();
});

test('ficha inválida é rejeitada e saída do jogador libera o personagem', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: ana } = await joinRoom(server, room.roomId, 'Ana');
  const created = await emit(ana, 'personagem:criar', { name: 'Aria' });
  const id = created.characterId;
  const before = server.rooms.get(room.roomId).characters.get(id).fields;
  assert.equal((await emit(ana, 'personagem:atualizar', { characterId: id, fields: [{ key: 'a', type: 'number', value: 'x' }] })).ok, false);
  assert.deepEqual(server.rooms.get(room.roomId).characters.get(id).fields, before);
  assert.equal((await emit(ana, 'sala:sair', {})).ok, true);
  assert.equal(server.rooms.get(room.roomId).characters.get(id).ownerId, null, 'personagem fica sem dono para o Mestre reatribuir');
  master.close();
  ana.close();
});

test('personagem com token: colocar, sincronizar, remover e recolocar sem duplicar', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: ana } = await joinRoom(server, room.roomId, 'Ana');
  const { socket: beto } = await joinRoom(server, room.roomId, 'Beto');
  const created = await emit(ana, 'personagem:criar', {
    name: 'Aria', image: PNG,
    tokenConfig: { color: '#44aa77', size: 1.5, renderMode: 'body' },
  });
  assert.equal(created.ok, true);
  const roomState = server.rooms.get(room.roomId);
  assert.equal((await emit(beto, 'personagem:token', { characterId: created.characterId, action: 'place' })).ok, false);

  const placed = await emit(ana, 'personagem:token', { characterId: created.characterId, action: 'place', x: 50, y: 50 });
  assert.equal(placed.ok, true);
  assert.ok(placed.tokenId);
  const token = roomState.tokens.get(placed.tokenId);
  assert.equal(token.image, PNG);
  assert.equal(token.size, 1.5);
  assert.equal(token.renderMode, 'body');
  assert.equal(roomState.characters.get(created.characterId).tokenId, placed.tokenId);

  await emit(ana, 'personagem:atualizar', {
    characterId: created.characterId, name: 'Aria 2',
    tokenConfig: { color: '#aa55cc', size: 1, renderMode: 'circle' },
  });
  assert.equal((await emit(ana, 'personagem:token', { characterId: created.characterId, action: 'sync' })).ok, true);
  assert.equal(roomState.tokens.get(placed.tokenId).name, 'Aria 2');
  assert.equal(roomState.tokens.get(placed.tokenId).color, '#AA55CC');
  assert.equal(roomState.characters.size, 1, 'sincronizar não duplica personagem');

  assert.equal((await emit(ana, 'token:remover', { tokenId: placed.tokenId })).ok, true);
  assert.equal(roomState.characters.get(created.characterId).tokenId, null, 'token removido desassocia sem apagar o personagem');
  const placedAgain = await emit(ana, 'personagem:token', { characterId: created.characterId, action: 'place' });
  assert.equal(placedAgain.ok, true);
  assert.notEqual(placedAgain.tokenId, placed.tokenId);
  assert.equal(roomState.characters.size, 1);
  master.close();
  ana.close();
  beto.close();
});

test('inventário e botões de dados persistem e rolam pelo sistema existente', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: ana } = await joinRoom(server, room.roomId, 'Ana');
  const { socket: beto } = await joinRoom(server, room.roomId, 'Beto');
  const created = await emit(ana, 'personagem:criar', { name: 'Aria' });
  const id = created.characterId;
  assert.equal((await emit(ana, 'personagem:atualizar', {
    characterId: id,
    inventory: [{ name: 'Corda', quantity: 3, description: '10 m' }],
    diceButtons: [{ name: 'Percepção', formula: '1d20+2' }],
  })).ok, true);
  const stored = server.rooms.get(room.roomId).characters.get(id);
  assert.equal(stored.inventory[0].name, 'Corda');
  assert.equal(stored.inventory[0].quantity, 3);
  assert.equal(stored.diceButtons[0].formula, '1d20+2');

  const roll = await emit(ana, 'personagem:rolar', { characterId: id, buttonId: stored.diceButtons[0].id });
  assert.equal(roll.ok, true);
  assert.equal(typeof roll.total, 'number');
  const message = server.rooms.get(room.roomId).messages.at(-1);
  assert.equal(message.tipo, 'dado');
  assert.match(message.buttonName, /Aria · Percepção/u);
  assert.equal((await emit(beto, 'personagem:rolar', { characterId: id, buttonId: stored.diceButtons[0].id })).ok, false);
  assert.equal((await emit(ana, 'personagem:atualizar', { characterId: id, diceButtons: [{ name: 'X', formula: 'alert(1)' }] })).ok, false);
  master.close();
  ana.close();
  beto.close();
});

test('handouts: biblioteca privada, instância no mapa, cópia no inventário e compartilhamento', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: ana } = await joinRoom(server, room.roomId, 'Ana');
  const character = await emit(ana, 'personagem:criar', { name: 'Aria' });
  const handout = await emit(master, 'handout:criar', { name: 'Carta', image: PNG });
  assert.equal(handout.ok, true);
  assert.equal((await emit(ana, 'handout:criar', { name: 'Hack', image: PNG })).ok, false);
  const roomState = server.rooms.get(room.roomId);

  const lateLibrary = await joinRoom(server, room.roomId, 'Tardio');
  assert.equal(lateLibrary.result.state.handouts.length, 0, 'biblioteca é privada do Mestre');
  const instance = await emit(master, 'handout:instancia:criar', { handoutId: handout.handoutId, x: 30, y: 30, width: 6, height: 6 });
  assert.equal(instance.ok, true);
  const lateMap = await joinRoom(server, room.roomId, 'Tardio2');
  assert.equal(lateMap.result.state.handoutInstances.length, 1);
  assert.match(lateMap.result.state.handoutAssets[0].image, /^\/assets\//u);
  assert.equal((await emit(ana, 'handout:instancia:criar', { handoutId: handout.handoutId })).ok, false);

  assert.equal((await emit(ana, 'handout:guardar', { handoutId: handout.handoutId, characterId: character.characterId })).ok, true);
  const stored = roomState.characters.get(character.characterId).inventory.at(-1);
  assert.equal(stored.type, 'document');
  assert.equal(stored.handoutId, handout.handoutId);
  assert.equal(stored.image, PNG);
  assert.equal(roomState.handoutInstances.size, 0, 'guardar remove a apresentação da mesa');
  assert.ok(instance.instanceId);
  assert.equal(roomState.characters.get(character.characterId).inventory.some((item) => item.handoutId === handout.handoutId), true,
    'conteúdo preservado no inventário');

  // Withdrawing from the table is not deletion: the library entry survives.
  const replacement = await emit(master, 'handout:instancia:criar', { handoutId: handout.handoutId, x: 40, y: 40, width: 4, height: 4 });
  assert.equal((await emit(master, 'handout:instancia:remover', { instanceId: replacement.instanceId })).ok, true);
  assert.equal(roomState.handouts.has(handout.handoutId), true, 'retirar da mesa preserva a biblioteca');
  assert.equal(roomState.handoutInstances.size, 0);

  assert.equal((await emit(ana, 'handout:apresentar', { handoutId: handout.handoutId, present: true })).ok, true);
  assert.equal(roomState.presentedHandout.id, handout.handoutId);
  assert.equal((await emit(master, 'handout:apresentar', { handoutId: handout.handoutId, present: false })).ok, true);
  assert.equal(roomState.presentedHandout, null);

  assert.equal((await emit(master, 'handout:remover', { handoutId: handout.handoutId })).ok, true);
  assert.equal(roomState.handouts.size, 0);
  assert.equal(roomState.characters.get(character.characterId).inventory.some((item) => item.handoutId === handout.handoutId), true,
    'excluir o original não apaga a cópia do jogador');
  master.close();
  ana.close();
  lateLibrary.socket.close();
  lateMap.socket.close();
});

test('jogador move token visível, mas não o de personagem oculto', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: ana } = await joinRoom(server, room.roomId, 'Ana');
  const hidden = await emit(master, 'personagem:criar', { name: 'Secreto', visibility: 'master' });
  const placed = await emit(master, 'personagem:token', { characterId: hidden.characterId, action: 'place', x: 30, y: 30 });
  assert.equal(placed.ok, true);
  assert.equal((await emit(ana, 'token:mover', { tokenId: placed.tokenId, x: 31, y: 30 })).ok, false);
  await emit(master, 'personagem:atualizar', { characterId: hidden.characterId, visibility: 'public' });
  assert.equal((await emit(ana, 'token:mover', { tokenId: placed.tokenId, x: 31, y: 30 })).ok, true);
  master.close();
  ana.close();
});

test('limite de imagens usa referências reais: inventário vazio não consome e remover libera', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: ana } = await joinRoom(server, room.roomId, 'Ana');
  const character = await emit(ana, 'personagem:criar', { name: 'Aria' });
  const roomState = server.rooms.get(room.roomId);
  assert.equal(roomState.characterImageBytes, 0, 'inventário vazio não consome');
  await emit(ana, 'personagem:atualizar', { characterId: character.characterId, inventory: [{ name: 'Corda', quantity: 1 }] });
  assert.equal(roomState.characterImageBytes, 0, 'item sem imagem não consome');
  const handout = await emit(master, 'handout:criar', { name: 'Pista', image: PNG });
  // Players may only store a handout that is available on the map (or presented).
  assert.equal((await emit(master, 'handout:instancia:criar', {
    handoutId: handout.handoutId, x: 20, y: 20, width: 4, height: 4,
  })).ok, true);
  await emit(ana, 'handout:guardar', { handoutId: handout.handoutId, characterId: character.characterId });
  const withImage = roomState.characterImageBytes;
  assert.ok(withImage > 0);
  await emit(ana, 'personagem:atualizar', { characterId: character.characterId, inventory: [{ name: 'Corda', quantity: 1 }] });
  assert.equal(roomState.characterImageBytes, 0, 'remover o item libera a imagem');
  // The map presentation was consumed; the Master can still copy from the library.
  await emit(master, 'handout:guardar', { handoutId: handout.handoutId, characterId: character.characterId });
  const single = roomState.characterImageBytes;
  await emit(master, 'handout:guardar', { handoutId: handout.handoutId, characterId: character.characterId });
  assert.equal(roomState.characterImageBytes, single, 'imagem compartilhada conta uma vez');
  master.close();
  ana.close();
});

test('personagem duplicado mantém imagem independente e persiste no ACM', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const original = await emit(master, 'personagem:criar', {
    name: 'Mago', image: PNG,
    tokenConfig: { color: '#aa55cc', size: 10, renderMode: 'body' },
  });
  const copy = await emit(master, 'personagem:duplicar', { characterId: original.characterId });
  assert.equal(copy.ok, true);
  assert.notEqual(copy.characterId, original.characterId);
  const roomState = server.rooms.get(room.roomId);
  assert.match(roomState.characters.get(copy.characterId).name, /\(cópia\)$/u);
  assert.equal(roomState.characters.get(copy.characterId).image, PNG);
  assert.equal(roomState.characters.get(copy.characterId).tokenConfig.size, 10);
  assert.equal(roomState.characters.get(copy.characterId).tokenId, null);

  // Changing or deleting the original image must not break the copy.
  await emit(master, 'personagem:atualizar', { characterId: original.characterId, image: null });
  assert.equal(roomState.characters.get(original.characterId).image, null);
  assert.equal(roomState.characters.get(copy.characterId).image, PNG);
  await emit(master, 'personagem:remover', { characterId: original.characterId });
  assert.equal(roomState.characters.get(copy.characterId).image, PNG);

  const archive = await server.exportAcm(master.id);
  const restored = require('../lib/acm').parseAcm(archive);
  assert.equal(restored.characters.find((character) => character.id === copy.characterId).image, PNG);
  master.close();
});
