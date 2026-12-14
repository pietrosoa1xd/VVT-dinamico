'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  buildVisibilityGrid, buildVisionLayers, createFogMask, invertFogMask,
  isCellVisible, isFogCellHidden, isPointVisible, lanternRadiusForGrid, lineCells, paintFogCell,
} = require('../lib/vision');

test('máscara vazia não oculta nenhuma célula', () => {
  const mask = createFogMask();
  assert.equal(Buffer.from(mask, 'base64').length, 5051);
  assert.equal(isFogCellHidden(mask, 0, 0), false);
  assert.equal(isFogCellHidden(mask, 200, 200), false);
});

test('marcar e desmarcar uma célula altera só a célula selecionada', () => {
  const empty = createFogMask();
  const hidden = paintFogCell(empty, 12, 34, true);
  assert.equal(isFogCellHidden(empty, 12, 34), false);
  assert.equal(isFogCellHidden(hidden, 12, 34), true);
  assert.equal(isFogCellHidden(hidden, 12, 35), false);
  assert.equal(isFogCellHidden(hidden, 13, 34), false);
  const revealed = paintFogCell(hidden, 12, 34, false);
  assert.equal(isFogCellHidden(revealed, 12, 34), false);
});

test('inverter a máscara complementa os bits e zera os bits fora da grade', () => {
  const original = paintFogCell(createFogMask(), 3, 4, true);
  const inverted = invertFogMask(original);
  assert.equal(isFogCellHidden(inverted, 3, 4), false);
  assert.equal(isFogCellHidden(inverted, 3, 5), true);
  assert.equal(isFogCellHidden(invertFogMask(inverted), 3, 4), true);
  assert.equal(Buffer.from(inverted, 'base64').length, 5051);
});

test('máscara e coordenadas inválidas são rejeitadas', () => {
  const mask = createFogMask();
  assert.throws(() => isFogCellHidden('not-a-mask', 1, 1), /máscara|inválid/iu);
  assert.throws(() => paintFogCell(mask, -1, 0, true), /coordenada|inválid/iu);
  assert.throws(() => paintFogCell(mask, 0, 201, true), /coordenada|inválid/iu);
  assert.throws(() => paintFogCell(mask, 1.5, 2, true), /coordenada|inválid/iu);
});

test('Fog oculta somente as células pintadas e vence a lanterna', () => {
  const mask = paintFogCell(createFogMask(), 5, 5, true);
  const view = (x, y, options = {}) => isCellVisible({
    fogEnabled: true,
    hiddenMask: mask,
    role: 'jogador',
    memberId: 'player-a',
    lights: [{ ownerId: 'player-a', x: 5, y: 5, radius: 3 }],
    ...options,
  }, x, y);

  assert.equal(view(5, 5), false, 'a célula pintada fica oculta mesmo dentro da luz');
  assert.equal(view(5, 6), true, 'célula não pintada dentro do cone continua visível');
  assert.equal(view(6, 5), true);
  assert.equal(view(20, 20), false, 'fora do cone fica escuro quando a lanterna está ligada');
  assert.equal(view(20, 20, { lights: [] }), true, 'sem lanterna ligada, o Fog é a única restrição');
  assert.equal(view(9, 5), false, 'fora do alcance do cone fica escuro quando a lanterna está ligada');
});

test('modos desligados não ocultam e o Mestre enxerga tudo', () => {
  const mask = paintFogCell(createFogMask(), 100, 100, true);
  assert.equal(isCellVisible({ fogEnabled: false, hiddenMask: mask, role: 'jogador', memberId: 'a', lights: [] }, 100, 100), true);
  assert.equal(isCellVisible({ fogEnabled: true, hiddenMask: mask, role: 'mestre', memberId: 'gm', lights: [] }, 100, 100), true);
});

test('sem lanterna ligada não há escuridão; a lanterna acompanha posição e raio', () => {
  const noLight = (cellX) => isCellVisible({
    fogEnabled: false, hiddenMask: createFogMask(), role: 'jogador', memberId: 'p', lights: [],
  }, cellX, 10);
  assert.equal(noLight(0), true);
  assert.equal(noLight(200), true);

  const withLight = (cellX, lightX, memberId = 'p') => isCellVisible({
    fogEnabled: false, hiddenMask: createFogMask(), role: 'jogador', memberId,
    lights: [{ ownerId: 'p', x: lightX, y: 10, radius: 3 }],
  }, cellX, 10);
  assert.equal(withLight(13, 10), true, 'distância 3 entra no raio');
  assert.equal(withLight(14, 10), false, 'distância 4 fica fora');
  assert.equal(withLight(14, 11), true, 'mover a luz move a área visível');
  assert.equal(withLight(14, 10, 'outro'), true, 'a lanterna de outro jogador não escurece a minha visão');
});

test('camadas de visão separam Fog de escuridão da lanterna', () => {
  const mask = paintFogCell(createFogMask(), 10, 10, true);
  const layers = buildVisionLayers({
    fogEnabled: true, hiddenMask: mask, role: 'jogador', memberId: 'p',
    lights: [{ ownerId: 'p', x: 10, y: 10, radius: 2 }],
  });
  const at = (x, y) => y * 201 + x;
  assert.equal(layers.fogHidden[at(10, 10)], 1);
  assert.equal(layers.dark[at(10, 10)], 0, 'a célula do Fog está no cone');
  assert.equal(layers.visible[at(10, 10)], 0);
  assert.equal(layers.fogHidden[at(13, 10)], 0);
  assert.equal(layers.dark[at(13, 10)], 1);
  assert.equal(layers.visible[at(13, 10)], 0);
  assert.equal(layers.visible[at(11, 10)], 1);

  const master = buildVisionLayers({ fogEnabled: true, hiddenMask: mask, role: 'mestre', memberId: 'gm', lights: [] });
  assert.equal(master.visible[at(10, 10)], 1);
  assert.equal(master.fogHidden[at(10, 10)], 0);
});

test('grade de visão separa lanternas por jogador e pode ser reaproveitada no Canvas', () => {
  const lights = [
    { ownerId: 'a', x: 10, y: 10, radius: 1 },
    { ownerId: 'b', x: 20, y: 20, radius: 2 },
  ];
  const forA = buildVisibilityGrid({ fogEnabled: false, hiddenMask: createFogMask(), memberId: 'a', lights });
  assert.equal(forA[10 * 201 + 10], 1);
  assert.equal(forA[10 * 201 + 11], 1);
  assert.equal(forA[10 * 201 + 12], 0);
  assert.equal(forA[20 * 201 + 20], 0);
  const forB = buildVisibilityGrid({ fogEnabled: false, hiddenMask: createFogMask(), memberId: 'b', lights });
  assert.equal(forB[10 * 201 + 10], 0);
  assert.equal(forB[20 * 201 + 21], 1);
});

test('linha de pintura do Fog conecta células sem buracos', () => {
  assert.deepEqual(lineCells({ x: 2, y: 2 }, { x: 2, y: 2 }), [{ x: 2, y: 2 }]);
  assert.deepEqual(lineCells({ x: 0, y: 0 }, { x: 3, y: 0 }), [
    { x: 0, y: 0 }, { x: 1, y: 0 }, { x: 2, y: 0 }, { x: 3, y: 0 },
  ]);
  const diagonal = lineCells({ x: 0, y: 0 }, { x: 4, y: 4 });
  assert.equal(diagonal.length, 5);
  assert.deepEqual(diagonal[0], { x: 0, y: 0 });
  assert.deepEqual(diagonal.at(-1), { x: 4, y: 4 });
  for (let index = 1; index < diagonal.length; index += 1) {
    assert.ok(Math.abs(diagonal[index].x - diagonal[index - 1].x) <= 1);
    assert.ok(Math.abs(diagonal[index].y - diagonal[index - 1].y) <= 1);
  }
  assert.throws(() => lineCells({ x: -1, y: 0 }, { x: 0, y: 0 }), /coordenada|inválid/iu);
  assert.throws(() => lineCells({ x: 0, y: 0 }, { x: 1.5, y: 0 }), /coordenada|inválid/iu);
});

test('vários tokens do mesmo jogador somam as visões', () => {
  const lights = [
    { ownerId: 'p', x: 10, y: 10, radius: 3, angle: 90, rotation: 0 },
    { ownerId: 'p', x: 20, y: 20, radius: 3, angle: 90, rotation: 180 },
  ];
  const view = (x, y) => isCellVisible({ fogEnabled: false, hiddenMask: createFogMask(), role: 'jogador', memberId: 'p', lights }, x, y);
  assert.equal(view(10, 8), true, 'cone do primeiro token');
  assert.equal(view(20, 22), true, 'cone do segundo token');
  assert.equal(view(10, 12), false, 'atrás do primeiro cone');
  assert.equal(view(15, 15), false, 'entre os dois cones');
});

test('raio visual da lanterna acompanha o espaçamento do grid em células do mundo', () => {
  assert.equal(lanternRadiusForGrid(3, 48), 3);
  assert.equal(lanternRadiusForGrid(3, 96), 6);
  assert.equal(lanternRadiusForGrid(2, 24), 1);
  assert.equal(lanternRadiusForGrid(12, 256), 64);
  assert.equal(lanternRadiusForGrid(3, 0), 3);
});

test('lanterna convertida mantém a relação com o grid e respeita o Fog', () => {
  const hiddenMask = paintFogCell(createFogMask(), 8, 5, true);
  const radius = lanternRadiusForGrid(3, 96);
  const options = {
    fogEnabled: true,
    hiddenMask,
    role: 'jogador',
    memberId: 'm1',
    lights: [{ ownerId: 'm1', x: 5, y: 5, radius, angle: 360, rotation: 0 }],
  };
  assert.equal(isCellVisible(options, 7, 5), true, 'célula a 2 casas dentro de raio 6');
  assert.equal(isCellVisible(options, 8, 5), false, 'Fog continua ocultando');
  assert.equal(isCellVisible(options, 12, 5), false, 'fora do raio convertido');
});

test('token em posição fracionária continua visível para si em cone direcional', () => {
  const options = {
    fogEnabled: false,
    hiddenMask: createFogMask(),
    role: 'jogador',
    memberId: 'p',
    lights: [{ ownerId: 'p', x: 10.25, y: 10.25, radius: 1.5, angle: 90, rotation: 0 }],
  };
  assert.equal(isPointVisible(options, 10.25, 10.25), true, 'origem do cone é sempre coberta');
  assert.equal(isPointVisible(options, 10.25, 12.25), false, 'sul fica fora do cone ao norte');
  assert.equal(isPointVisible(options, 12.25, 10.25), false, 'leste fica fora de 90°');
});

test('Fog continua ocultando o ponto do token mesmo com lanterna', () => {
  const hiddenMask = paintFogCell(createFogMask(), 10, 10, true);
  const options = {
    fogEnabled: true, hiddenMask, role: 'jogador', memberId: 'p',
    lights: [{ ownerId: 'p', x: 10.25, y: 10.25, radius: 3, angle: 360, rotation: 0 }],
  };
  assert.equal(isPointVisible(options, 10.25, 10.25), false, 'Fog tem precedência');
  assert.equal(isPointVisible(options, 10.25, 12.25), true, 'fora da célula oculta continua visível');
});

test('FOV direcional respeita ângulo, rotação e alcance da lanterna', () => {
  const view = (x, y, light) => isCellVisible({
    fogEnabled: false,
    hiddenMask: createFogMask(),
    role: 'jogador',
    memberId: 'p',
    lights: [{ ownerId: 'p', x: 10, y: 10, radius: 5, angle: 90, rotation: 0, ...light }],
  }, x, y);

  assert.equal(view(10, 10), true, 'a própria célula da lanterna é sempre coberta');
  assert.equal(view(10, 7), true, 'norte está no cone com rotação 0');
  assert.equal(view(11, 9), true, '45 graus está na borda do cone');
  assert.equal(view(13, 10), false, 'leste fica fora de um cone de 90 graus apontando ao norte');
  assert.equal(view(10, 13), false, 'sul fica atrás do cone');
  assert.equal(view(7, 10), false, 'oeste fica atrás do cone');
  assert.equal(view(10, 4), false, 'o alcance continua limitando o cone');

  assert.equal(view(13, 10, { rotation: 90 }), true, 'a rotação gira o cone no sentido horário');
  assert.equal(view(10, 7, { rotation: 90 }), false);
  assert.equal(view(13, 10, { angle: 360 }), true, '360 graus é luz circular');
  assert.equal(view(10, 10, { radius: 0 }), true, 'a célula da própria luz é sempre coberta');

  assert.equal(view(13, 10, { angle: 0 }), true, 'aberturas inválidas são ignoradas (sem escuridão)');
  assert.equal(view(13, 10, { rotation: Number.NaN }), true, 'rotação inválida é ignorada (sem escuridão)');
});

test('grade de visão e consulta célula a célula concordam para FOV direcional', () => {
  const lights = [{ ownerId: 'p', x: 30, y: 30, radius: 4, angle: 120, rotation: 45 }];
  const options = { fogEnabled: false, hiddenMask: createFogMask(), memberId: 'p', lights };
  const grid = buildVisibilityGrid({ ...options, role: 'jogador' });
  for (const [x, y] of [[30, 30], [30, 27], [32, 28], [27, 30], [33, 33], [30, 34], [26, 30]]) {
    const expected = isCellVisible({ ...options, role: 'jogador' }, x, y);
    assert.equal(grid[y * 201 + x] === 1, expected, `célula ${x},${y}`);
  }
});
