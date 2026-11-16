'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createFogMask, isCellVisible, isFogCellRevealed, paintFogCell } = require('../lib/vision');
const { buildVisibilityGrid } = require('../lib/vision');

test('máscara vazia mantém todas as células escondidas', () => {
  const mask = createFogMask();
  assert.equal(Buffer.from(mask, 'base64').length, 5051);
  assert.equal(isFogCellRevealed(mask, 0, 0), false);
  assert.equal(isFogCellRevealed(mask, 200, 200), false);
});

test('revelar e esconder uma célula altera só a célula selecionada', () => {
  const empty = createFogMask();
  const revealed = paintFogCell(empty, 12, 34, true);
  assert.equal(isFogCellRevealed(empty, 12, 34), false);
  assert.equal(isFogCellRevealed(revealed, 12, 34), true);
  assert.equal(isFogCellRevealed(revealed, 12, 35), false);
  assert.equal(isFogCellRevealed(revealed, 13, 34), false);
  const hidden = paintFogCell(revealed, 12, 34, false);
  assert.equal(isFogCellRevealed(hidden, 12, 34), false);
});

test('máscara e coordenadas inválidas são rejeitadas', () => {
  const mask = createFogMask();
  assert.throws(() => isFogCellRevealed('not-a-mask', 1, 1), /máscara|inválid/iu);
  assert.throws(() => paintFogCell(mask, -1, 0, true), /coordenada|inválid/iu);
  assert.throws(() => paintFogCell(mask, 0, 201, true), /coordenada|inválid/iu);
  assert.throws(() => paintFogCell(mask, 1.5, 2, true), /coordenada|inválid/iu);
});

test('visão combina Fog comum e a lanterna própria do jogador', () => {
  const mask = paintFogCell(createFogMask(), 5, 5, true);
  const view = (x, y, options = {}) => isCellVisible({
    fogEnabled: true,
    mistEnabled: true,
    fogMask: mask,
    role: 'jogador',
    memberId: 'player-a',
    lights: [{ ownerId: 'player-a', x: 5, y: 5, radius: 3 }],
    ...options,
  }, x, y);

  assert.equal(view(5, 5), true);
  assert.equal(view(5, 6), false, 'unrevealed cell stays hidden inside the light radius');
  assert.equal(view(9, 5), false, 'revealed cell outside the light radius stays hidden');
  assert.equal(view(5, 5, { lights: [{ ownerId: 'player-b', x: 5, y: 5, radius: 3 }] }), false);
});

test('modos desligados não ocultam e o Mestre enxerga fora dos dois modos', () => {
  const mask = createFogMask();
  assert.equal(isCellVisible({ fogEnabled: false, mistEnabled: false, fogMask: mask, role: 'jogador', memberId: 'a', lights: [] }, 100, 100), true);
  assert.equal(isCellVisible({ fogEnabled: true, mistEnabled: true, fogMask: mask, role: 'mestre', memberId: 'gm', lights: [] }, 100, 100), true);
});

test('a lanterna acompanha posição e respeita o raio em células', () => {
  const visible = (cellX, lightX) => isCellVisible({
    fogEnabled: false,
    mistEnabled: true,
    fogMask: createFogMask(),
    role: 'jogador',
    memberId: 'p',
    lights: [{ ownerId: 'p', x: lightX, y: 10, radius: 3 }],
  }, cellX, 10);
  assert.equal(visible(13, 10), true, 'distance 3 cell centers is included');
  assert.equal(visible(14, 10), false, 'distance 4 cell centers is excluded');
  assert.equal(visible(14, 11), true, 'moving the light moves the visible region');
});

test('grade de visão separa lanternas por jogador e pode ser reaproveitada no Canvas', () => {
  const lights = [
    { ownerId: 'a', x: 10, y: 10, radius: 1 },
    { ownerId: 'b', x: 20, y: 20, radius: 2 },
  ];
  const forA = buildVisibilityGrid({ fogEnabled: false, mistEnabled: true, fogMask: createFogMask(), memberId: 'a', lights });
  assert.equal(forA[10 * 201 + 10], 1);
  assert.equal(forA[10 * 201 + 11], 1);
  assert.equal(forA[10 * 201 + 12], 0);
  assert.equal(forA[20 * 201 + 20], 0);
  const forB = buildVisibilityGrid({ fogEnabled: false, mistEnabled: true, fogMask: createFogMask(), memberId: 'b', lights });
  assert.equal(forB[10 * 201 + 10], 0);
  assert.equal(forB[20 * 201 + 21], 1);
});
