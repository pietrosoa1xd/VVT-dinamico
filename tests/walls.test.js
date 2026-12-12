'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  applyOrtho, blockingSegments, DOOR_DURATION, doorLeaf, doorProgress, doorSweepHitsToken, pointSegmentDistance,
  subtractSegment, tokenFootprintHitsWall, tokenPathHitsWall, validateWall, wallBlocks,
} = require('../lib/walls');

const wall = (overrides = {}) => ({ id: 'a', kind: 'parede', x1: 5, y1: 10, x2: 15, y2: 10, thickness: 0.15, open: false, ...overrides });

test('valida segmentos, espessura e comprimento', () => {
  assert.deepEqual(validateWall({ x1: 1.234, y1: 2, x2: 5, y2: 6, thickness: 0.2 }), {
    kind: 'parede', x1: 1.23, y1: 2, x2: 5, y2: 6, thickness: 0.2, open: false,
    hinge: 'start', openDirection: 1, openAngle: 90, autoOpen: false,
  });
  assert.equal(validateWall({ kind: 'porta', x1: 0, y1: 0, x2: 1, y2: 0, open: true }).open, true);
  assert.throws(() => validateWall({ x1: 0, y1: 0, x2: 0, y2: 0 }), /comprimento/u);
  assert.throws(() => validateWall({ x1: -1, y1: 0, x2: 1, y2: 0 }), /coordenada/iu);
  assert.throws(() => validateWall({ x1: 0, y1: 0, x2: 1, y2: 0, thickness: 5 }), /espessura/iu);
  assert.throws(() => validateWall({ kind: 'muro', x1: 0, y1: 0, x2: 1, y2: 0 }), /tipo/iu);
});

test('parede sempre bloqueia; porta bloqueia só fechada', () => {
  assert.equal(wallBlocks(wall()), true);
  assert.equal(wallBlocks(wall({ kind: 'porta', open: false })), true);
  assert.equal(wallBlocks(wall({ kind: 'porta', open: true })), false);
});

test('parede horizontal e vertical colidem com o footprint do token', () => {
  const horizontal = wall();
  assert.equal(tokenFootprintHitsWall(horizontal, { x: 10, y: 10 }, 1), true, 'centro sobre a parede');
  assert.equal(tokenFootprintHitsWall(horizontal, { x: 10, y: 9.6 }, 1), true, 'borda encosta');
  assert.equal(tokenFootprintHitsWall(horizontal, { x: 10, y: 8 }, 1), false, 'longe o suficiente');
  assert.equal(tokenFootprintHitsWall(horizontal, { x: 20, y: 10 }, 1), false, 'fora do comprimento');

  const vertical = wall({ x1: 10, y1: 5, x2: 10, y2: 15 });
  assert.equal(tokenFootprintHitsWall(vertical, { x: 10.4, y: 8 }, 1), true);
  assert.equal(tokenFootprintHitsWall(vertical, { x: 12, y: 8 }, 1), false);
});

test('parede diagonal usa geometria real, não a grade', () => {
  const diagonal = wall({ x1: 5, y1: 5, x2: 10, y2: 10 });
  assert.equal(tokenFootprintHitsWall(diagonal, { x: 7.5, y: 7.5 }, 1), true);
  assert.equal(tokenFootprintHitsWall(diagonal, { x: 7.5, y: 9 }, 1), false);
  assert.equal(tokenFootprintHitsWall(diagonal, { x: 9, y: 7.5 }, 1), false);
});

test('token grande colide antes do token pequeno e a espessura conta', () => {
  const horizontal = wall();
  assert.equal(tokenFootprintHitsWall(horizontal, { x: 10, y: 11.2 }, 1), false);
  assert.equal(tokenFootprintHitsWall(horizontal, { x: 10, y: 11.2 }, 3), true);
  assert.equal(tokenFootprintHitsWall(wall({ thickness: 0.8 }), { x: 10, y: 10.8 }, 1), true);
});

test('o caminho inteiro é verificado, então não há travessia por salto', () => {
  const horizontal = wall();
  assert.equal(tokenFootprintHitsWall(horizontal, { x: 10, y: 8 }, 1), false);
  assert.equal(tokenFootprintHitsWall(horizontal, { x: 10, y: 12 }, 1), false);
  assert.equal(tokenPathHitsWall(horizontal, { x: 10, y: 8 }, { x: 10, y: 12 }, 1), true);
  assert.equal(tokenPathHitsWall(horizontal, { x: 10, y: 11.2 }, { x: 14, y: 11.2 }, 1), false, 'paralelo distante');
  assert.equal(tokenPathHitsWall(horizontal, { x: 10, y: 10.4 }, { x: 14, y: 10.4 }, 1), true, 'paralelo encostando');
});

test('porta aberta não bloqueia o vão, mas a folha física ainda colide onde está', () => {
  const open = {
    kind: 'porta', x1: 10, y1: 8, x2: 10, y2: 20, thickness: 0.15,
    open: true, hinge: 'start', openDirection: 1, openAngle: 90, openedAt: 0,
  };
  const leaf = blockingSegments(open, 10_000)[0];
  assert.equal(tokenPathHitsWall(leaf, { x: 8, y: 15 }, { x: 12, y: 15 }, 1), false, 'vão livre longe da dobradiça');
  assert.equal(tokenPathHitsWall(leaf, { x: 8, y: 8.5 }, { x: 12, y: 8.5 }, 1), true, 'folha aberta ainda ocupa espaço');
  const closed = blockingSegments({ ...open, open: false }, 10_000)[0];
  assert.equal(tokenPathHitsWall(closed, { x: 8, y: 15 }, { x: 12, y: 15 }, 1), true, 'fechada bloqueia o vão');
});

test('porta subtrai o trecho correspondente da parede', () => {
  const segment = { x1: 0, y1: 10, x2: 20, y2: 10 };
  assert.deepEqual(subtractSegment(segment, { x1: 8, y1: 10, x2: 12, y2: 10 }), [
    { x1: 0, y1: 10, x2: 8, y2: 10 },
    { x1: 12, y1: 10, x2: 20, y2: 10 },
  ]);
  assert.deepEqual(subtractSegment(segment, { x1: -5, y1: 10, x2: 5, y2: 10 }), [{ x1: 5, y1: 10, x2: 20, y2: 10 }]);
  assert.deepEqual(subtractSegment(segment, { x1: 5, y1: 10, x2: 30, y2: 10 }), [{ x1: 0, y1: 10, x2: 5, y2: 10 }]);
  assert.deepEqual(subtractSegment(segment, { x1: 25, y1: 10, x2: 30, y2: 10 }), [segment]);
  assert.deepEqual(subtractSegment(segment, { x1: 5, y1: 12, x2: 8, y2: 12 }), [segment], 'não colinear não corta');
});

test('a folha da porta acompanha a animação e a dobradiça escolhida', () => {
  const door = {
    kind: 'porta', x1: 10, y1: 8, x2: 10, y2: 20, thickness: 0.15,
    open: true, hinge: 'start', openDirection: 1, openAngle: 90, openedAt: 1000,
  };
  assert.equal(doorProgress(door, 1000), 0);
  assert.equal(doorProgress(door, 1000 + DOOR_DURATION), 1);
  const mid = doorProgress(door, 1000 + DOOR_DURATION / 2);
  assert.ok(mid > 0 && mid < 1);
  const leaf = doorLeaf(door, door.openAngle * mid);
  assert.ok(Math.hypot(leaf.x2 - leaf.x1, leaf.y2 - leaf.y1) > 11.9, 'folha mantém o comprimento da porta');
  assert.ok(Math.abs(leaf.x2 - door.x1) > 0.1, 'folha parcialmente girada ocupa o vão');
  const endHinge = doorLeaf({ ...door, hinge: 'end' }, 90);
  assert.equal(endHinge.x1, 10);
  assert.equal(endHinge.y1, 20);
});

test('modo ortogonal acompanha o eixo predominante', () => {
  assert.deepEqual(applyOrtho({ x: 0, y: 0 }, { x: 10, y: 2 }), { x: 10, y: 0 });
  assert.deepEqual(applyOrtho({ x: 0, y: 0 }, { x: 2, y: 10 }), { x: 0, y: 10 });
  assert.deepEqual(applyOrtho({ x: 5, y: 5 }, { x: 5, y: 9 }), { x: 5, y: 9 });
});

test('varredura contínua da porta cobre todo o arco, sem amostragem', () => {
  const door = {
    kind: 'porta', x1: 10, y1: 8, x2: 10, y2: 20, thickness: 0.15,
    open: true, hinge: 'start', openDirection: 1, openAngle: 90, openedAt: 0,
  };
  const now = 10_000;
  const at = (angleDegrees, radius) => ({
    x: 10 + Math.cos(angleDegrees * Math.PI / 180) * radius,
    y: 8 + Math.sin(angleDegrees * Math.PI / 180) * radius,
  });

  assert.equal(doorSweepHitsToken(door, now, { x: 60, y: 60 }, 1), false, 'sem obstáculo');
  assert.equal(doorSweepHitsToken(door, now, at(135, 6), 1), true, 'sobre o arco');
  assert.equal(doorSweepHitsToken(door, now, at(135, 0.3), 1), true, 'perto da dobradiça');
  assert.equal(doorSweepHitsToken(door, now, at(135, 11.5), 1), true, 'perto da ponta');
  assert.equal(doorSweepHitsToken(door, now, at(135, 14), 1), false, 'além da ponta');

  // Caso crítico: token pequeno exatamente entre duas amostras antigas.
  const between = at(174.375, 10);
  assert.equal(doorSweepHitsToken(door, now, between, 0.5), true, 'detecta entre amostras');
  let oldHits = 0;
  for (let step = 0; step <= 8; step += 1) {
    const leaf = doorLeaf(door, 90 * (1 - step / 8));
    if (tokenFootprintHitsWall(leaf, between, 0.5)) oldHits += 1;
  }
  assert.equal(oldHits, 0, 'a amostragem antiga realmente não detectava esse caso');

  assert.equal(doorSweepHitsToken({ ...door, openAngle: 30 }, now, at(105, 6), 1), true);
  assert.equal(doorSweepHitsToken({ ...door, openAngle: 30 }, now, at(150, 6), 1), false);
  assert.equal(doorSweepHitsToken({ ...door, openAngle: 180 }, now, at(170, 6), 1), true);

  const halfway = { ...door, openedAt: now - DOOR_DURATION / 2 };
  assert.equal(doorSweepHitsToken(halfway, now, at(110, 6), 1), true, 'parcialmente aberta');
  assert.equal(doorSweepHitsToken(halfway, now, at(160, 6), 1), false);

  const endHinge = { ...door, hinge: 'end' };
  assert.equal(doorSweepHitsToken(endHinge, now, { x: 10 + Math.cos(-Math.PI / 4) * 6, y: 20 + Math.sin(-Math.PI / 4) * 6 }, 1), true);

  const reversed = { ...door, openDirection: -1 };
  assert.equal(doorSweepHitsToken(reversed, now, at(45, 6), 1), true);

  assert.equal(doorSweepHitsToken(door, now, at(135, 11.6), 3), true, 'token grande intersecta parte da região');
});

test('distância ponto-segmento é usada para selecionar portas e paredes', () => {
  assert.equal(pointSegmentDistance({ x: 5, y: 12 }, { x: 0, y: 10 }, { x: 10, y: 10 }), 2);
  assert.equal(pointSegmentDistance({ x: -3, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 10 }), 3);
  assert.equal(pointSegmentDistance({ x: 5, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 10 }), 0);
});
