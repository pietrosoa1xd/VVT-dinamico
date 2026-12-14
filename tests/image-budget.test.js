'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMaster, emit, makePng, startTestServer } = require('./helpers');
const { uniqueImageBytes } = require('../lib/validation');

const MIB = 1024 * 1024;

test('imagens idênticas contam uma vez e imagens diferentes somam', () => {
  const first = `data:image/png;base64,${Buffer.alloc(3000).toString('base64')}`;
  const second = `data:image/png;base64,${Buffer.alloc(2000, 1).toString('base64')}`;
  assert.equal(uniqueImageBytes([first, first, second]), 5000);
  assert.equal(uniqueImageBytes([first, null, '', second]), 5000);
  assert.equal(uniqueImageBytes([]), 0);
});

test('orçamento de 32 MiB por sala rejeita excesso, permite substituição e libera remoção', { timeout: 120_000 }, async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const firstImage = makePng(20 * MIB);
  const secondImage = makePng(20 * MIB, true);
  const first = await emit(master, 'personagem:criar', { name: 'Grande A', image: firstImage });
  assert.equal(first.ok, true);
  assert.equal(server.rooms.get(room.roomId).imageBytes, 20 * MIB);

  const overBudget = await emit(master, 'personagem:criar', { name: 'Grande B', image: secondImage });
  assert.equal(overBudget.ok, false);
  assert.match(overBudget.error, /32 MiB/u);
  assert.equal(server.rooms.get(room.roomId).characters.size, 1);

  // Replacing the image must not count old and new at the same time.
  const replaced = await emit(master, 'personagem:atualizar', { characterId: first.characterId, image: secondImage });
  assert.equal(replaced.ok, true);
  assert.equal(server.rooms.get(room.roomId).imageBytes, 20 * MIB);

  // Removing the image frees the budget.
  await emit(master, 'personagem:atualizar', { characterId: first.characterId, image: null });
  assert.equal(server.rooms.get(room.roomId).imageBytes, 0);
  const third = await emit(master, 'personagem:criar', { name: 'Grande C', image: firstImage });
  assert.equal(third.ok, true);

  // Handouts share the same budget.
  const handout = await emit(master, 'handout:criar', { name: 'Mapa grande', image: secondImage });
  assert.equal(handout.ok, false);
  assert.match(handout.error, /32 MiB/u);
  master.close();
});
