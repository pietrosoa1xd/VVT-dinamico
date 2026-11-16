'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMaster, emit, joinRoom, startTestServer } = require('./helpers');

async function createButton(master, values = {}) {
  return emit(master, 'dados:botao:salvar', {
    name: 'Ataque de Espada', formula: '1d20+5', description: 'Golpe principal', enabled: true, ...values,
  });
}

test('Mestre cria, edita, publica e remove botões; jogador recebe sincronização e não administra', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player, result } = await joinRoom(server, room.roomId, 'Jogador');
  const created = await createButton(master);
  assert.equal(created.ok, true);
  assert.match(created.buttonId, /^[a-f\d-]{36}$/u);
  assert.equal(result.state.diceButtons.length, 0);
  const synced = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('dice button was not synchronized')), 2000);
    const handler = (state) => {
      if (state.diceButtons?.[0]?.id !== created.buttonId || state.diceButtons[0].enabled !== false) return;
      clearTimeout(timer);
      player.off('sala:estado', handler);
      resolve(state);
    };
    player.on('sala:estado', handler);
  });
  const edit = await createButton(master, { id: created.buttonId, name: 'Ataque de Arco', formula: '1d20+4', enabled: false });
  assert.equal(edit.ok, true);
  assert.equal((await synced).diceButtons[0].enabled, false);
  const deniedSave = await createButton(player);
  const deniedRemove = await emit(player, 'dados:botao:remover', { buttonId: created.buttonId });
  assert.equal(deniedSave.ok, false);
  assert.equal(deniedRemove.ok, false);
  assert.equal((await emit(player, 'dados:metodo', { method: 'intuitivo' })).ok, true);
  const hidden = await emit(player, 'dados:botao:rolar', { buttonId: created.buttonId });
  assert.equal(hidden.ok, false);
  const available = await createButton(master, { id: created.buttonId, name: 'Ataque de Arco', formula: '1d20+4', enabled: true });
  assert.equal(available.ok, true);
  const late = await joinRoom(server, room.roomId, 'Tardio');
  assert.equal(late.result.state.diceButtons[0].name, 'Ataque de Arco');
  assert.equal((await emit(master, 'dados:botao:remover', { buttonId: created.buttonId })).ok, true);
  assert.equal(server.rooms.get(room.roomId).diceButtons.length, 0);
  master.close();
  player.close();
  late.socket.close();
});

test('Intuitivo usa a fórmula salva no servidor e publica o resultado oficial', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Jogador');
  const button = await createButton(master);
  await emit(player, 'dados:metodo', { method: 'intuitivo' });
  const result = await emit(player, 'dados:botao:rolar', { buttonId: button.buttonId, formula: '1d1000' });
  assert.equal(result.ok, true);
  const message = server.rooms.get(room.roomId).messages.at(-1);
  assert.equal(message.buttonName, 'Ataque de Espada');
  assert.equal(message.expressao, '1d20+5');
  assert.equal(message.total, message.rolagens[0] + 5);
  const unsupported = await emit(player, 'chat', { message: '/r 1d20' });
  assert.equal(unsupported.ok, false);
  master.close();
  player.close();
});

test('Escrita, Intuitivo e Vida Real coexistem por participante sem substituir /r', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Jogador');
  const button = await createButton(master);

  const written = await emit(player, 'chat', { message: '/r 2d6+3' });
  assert.equal(written.ok, true);
  assert.equal(server.rooms.get(room.roomId).messages.at(-1).tipo, 'dado');

  await emit(player, 'dados:metodo', { method: 'intuitivo' });
  const blockedWrite = await emit(player, 'chat', { message: '/r 1d20' });
  assert.equal(blockedWrite.ok, false);
  const intuitive = await emit(player, 'dados:botao:rolar', { buttonId: button.buttonId });
  assert.equal(intuitive.ok, true);
  assert.equal(server.rooms.get(room.roomId).messages.at(-1).tipo, 'dado');
  assert.equal(server.rooms.get(room.roomId).members.get(server.rooms.get(room.roomId).masterMemberId).diceMethod, 'escrita');

  await emit(player, 'dados:metodo', { method: 'vida-real' });
  const blockedIntuitive = await emit(player, 'dados:botao:rolar', { buttonId: button.buttonId });
  assert.equal(blockedIntuitive.ok, false);
  const reported = await emit(player, 'dados:vida-real', { buttonId: button.buttonId, result: 17 });
  assert.equal(reported.ok, true);
  const manual = server.rooms.get(room.roomId).messages.at(-1);
  assert.equal(manual.tipo, 'dado-manual');
  assert.equal(manual.resultadoInformado, 17);
  assert.equal(manual.status, 'pendente');
  assert.equal(Object.hasOwn(manual, 'rolagens'), false);
  assert.equal(Object.hasOwn(manual, 'total'), false);
  assert.equal((await emit(player, 'dados:vida-real:avaliar', { reportId: manual.id, approved: true })).ok, false);
  assert.equal((await emit(master, 'dados:vida-real:avaliar', { reportId: manual.id, approved: true })).status, 'confirmado');
  assert.equal(manual.avaliadoPor, 'Mestre');
  assert.equal(Object.hasOwn(manual, 'total'), false);

  await emit(player, 'dados:metodo', { method: 'escrita' });
  assert.equal((await emit(player, 'chat', { message: '/r 1d20+5' })).ok, true);
  const invalidPhysical = await emit(player, 'dados:vida-real', { buttonId: button.buttonId, result: '1d20' });
  assert.equal(invalidPhysical.ok, false);
  master.close();
  player.close();
});

test('fórmulas inválidas e métodos client-side não alteram a autoridade do servidor', async (t) => {
  const server = await startTestServer(t);
  const { socket: master } = await createMaster(server);
  const invalid = await createButton(master, { formula: '1d20+process.exit()' });
  assert.equal(invalid.ok, false);
  const badAvailability = await createButton(master, { enabled: 'true' });
  assert.equal(badAvailability.ok, false);
  const room = [...server.rooms.values()][0];
  assert.equal(room.diceButtons.length, 0);
  master.close();
});
