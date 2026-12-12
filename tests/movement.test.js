'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createTravelCheck, firstTokenContact, maxTravel, pushDistance, resolveMove } = require('../lib/movement');

const near = (actual, expected, epsilon = 0.02) => assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} != ${expected}`);

test('maxTravel avança até o contato e não atravessa', () => {
  const canTravel = (_from, to) => to.x < 5;
  const result = maxTravel({ x: 0, y: 0 }, { x: 10, y: 0 }, canTravel);
  assert.ok(result.x < 5);
  near(result.x, 5);
  assert.equal(result.y, 0);
});

test('resolução diagonal faz deslizamento no eixo livre', () => {
  const canTravel = (_from, to) => to.y <= 5;
  const result = resolveMove({ from: { x: 0, y: 0 }, desired: { x: 10, y: 10 }, canTravel });
  assert.equal(result.blocked, true);
  near(result.y, 5);
  near(result.x, 10);
});

test('modo snap tenta a célula cheia e depois cada eixo', () => {
  const canTravel = (_from, to) => !(to.x > 0 && to.y > 0);
  const result = resolveMove({ from: { x: 0, y: 0 }, desired: { x: 1, y: 1 }, canTravel, snap: true });
  assert.deepEqual({ x: result.x, y: result.y }, { x: 1, y: 0 });
  const stuck = resolveMove({ from: { x: 0, y: 0 }, desired: { x: 1, y: 1 }, canTravel: () => false, snap: true });
  assert.deepEqual({ x: stuck.x, y: stuck.y }, { x: 0, y: 0 });
});

test('movimento livre aceita totalmente quando não há obstáculo', () => {
  const result = resolveMove({ from: { x: 2, y: 3 }, desired: { x: 4.5, y: 7.25 }, canTravel: () => true });
  assert.deepEqual(result, { x: 4.5, y: 7.25, blocked: false });
});

test('colisão entre tokens usa os dois tamanhos e bloqueia o caminho', () => {
  const tokens = [{ id: 'b', x: 5, y: 0, size: 1, collision: true }];
  const check = createTravelCheck({ size: 1, collision: true, tokens, selfId: 'a' });
  assert.equal(check({ x: 0, y: 0 }, { x: 3.5, y: 0 }), true);
  assert.equal(check({ x: 0, y: 0 }, { x: 4.5, y: 0 }), false, 'não pode ocupar o espaço do outro');
  assert.equal(check({ x: 0, y: 0 }, { x: 10, y: 0 }), false, 'não pode atravessar por salto');

  const large = createTravelCheck({ size: 3, collision: true, tokens, selfId: 'a' });
  assert.equal(large({ x: 0, y: 0 }, { x: 3.5, y: 0 }), false, 'token grande colide antes');
});

test('token com propriedade antiga de colisão desligada continua sólido', () => {
  const tokens = [{ id: 'b', x: 5, y: 0, size: 1, collision: false }];
  const check = createTravelCheck({ size: 1, collision: true, tokens, selfId: 'a' });
  assert.equal(check({ x: 0, y: 0 }, { x: 5, y: 0 }), false);
  assert.equal(check({ x: 0, y: 0 }, { x: 3.5, y: 0 }), true);
});

test('parede bloqueia o caminho e a resolução para antes dela', () => {
  const walls = [{ id: 'w', kind: 'parede', x1: 5, y1: -5, x2: 5, y2: 5, thickness: 0.15 }];
  const check = createTravelCheck({ size: 1, walls });
  const result = resolveMove({ from: { x: 0, y: 0 }, desired: { x: 10, y: 0 }, canTravel: check });
  assert.equal(result.blocked, true);
  assert.ok(result.x < 5);
  assert.ok(result.x > 3.9);
});

test('modo de posicionamento não permite nascer dentro de obstáculo', () => {
  const walls = [{ kind: 'parede', x1: 5, y1: -5, x2: 5, y2: 5, thickness: 0.15 }];
  const placement = createTravelCheck({ size: 1, walls, allowEscape: false });
  assert.equal(placement({ x: 5, y: 0 }, { x: 5, y: 0 }), false);
  const escape = createTravelCheck({ size: 1, walls, allowEscape: true });
  assert.equal(escape({ x: 5, y: 0 }, { x: 5, y: 0 }), true, 'token preso pode se soltar');
});

test('impulso cresce com velocidade e massa do autor e cai com a massa do alvo', () => {
  assert.equal(pushDistance({ speed: 0 }), 0);
  const slow = pushDistance({ speed: 0.4, moverMass: 1, targetMass: 1 });
  const fast = pushDistance({ speed: 2, moverMass: 1, targetMass: 1 });
  assert.ok(fast > slow);
  assert.ok(pushDistance({ speed: 1, moverMass: 4, targetMass: 1 }) > pushDistance({ speed: 1, moverMass: 0.5, targetMass: 1 }));
  assert.ok(pushDistance({ speed: 1, moverMass: 1, targetMass: 4 }) < pushDistance({ speed: 1, moverMass: 1, targetMass: 0.5 }));
  assert.equal(pushDistance({ speed: 100, moverMass: 10, targetMass: 0.1 }), 4, 'limitado');
});

test('primeiro contato identifica o token mais próximo no caminho', () => {
  const tokens = [{ id: 'b', x: 5, y: 0, size: 1 }, { id: 'c', x: 8, y: 0, size: 1 }];
  const contact = firstTokenContact({ from: { x: 0, y: 0 }, to: { x: 10, y: 0 }, size: 1, tokens, selfId: 'a' });
  assert.equal(contact.tokenId, 'b');
  assert.ok(contact.t > 0.3 && contact.t < 0.5);
  assert.equal(firstTokenContact({ from: { x: 0, y: 0 }, to: { x: 3, y: 0 }, size: 1, tokens, selfId: 'a' }), null);
});

test('porta aberta não bloqueia a passagem no vão', () => {
  const door = {
    id: 'd', kind: 'porta', x1: 5, y1: -5, x2: 5, y2: 5, thickness: 0.15,
    open: true, openAngle: 90, openDirection: 1, hinge: 'start', openedAt: 0,
  };
  const check = createTravelCheck({ size: 1, walls: [door], now: 10_000 });
  const result = resolveMove({ from: { x: 0, y: 0 }, desired: { x: 10, y: 0 }, canTravel: check });
  assert.equal(result.blocked, false);
});
