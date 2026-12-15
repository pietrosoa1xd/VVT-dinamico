'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAnimationScheduler } = require('../lib/animation-scheduler');

function fakeClock() {
  let nextId = 1;
  let time = 0;
  const pending = new Map();
  return {
    now: () => time,
    requestFrame: (callback) => {
      const id = nextId++;
      pending.set(id, callback);
      return id;
    },
    cancelFrame: (id) => pending.delete(id),
    advance(ms) {
      time += ms;
    },
    // Runs every frame scheduled so far, like one browser frame.
    flush() {
      const callbacks = [...pending.entries()];
      pending.clear();
      for (const [, callback] of callbacks) callback();
    },
    get size() {
      return pending.size;
    },
  };
}

function setup({ active = true } = {}) {
  const clock = fakeClock();
  const state = { active };
  let draws = 0;
  const scheduler = createAnimationScheduler({
    isActive: () => state.active,
    draw: () => { draws += 1; },
    intervalMs: 80,
    now: clock.now,
    requestFrame: clock.requestFrame,
    cancelFrame: clock.cancelFrame,
  });
  return { clock, state, scheduler, draws: () => draws };
}

test('um único loop é iniciado e desenha no máximo uma vez por intervalo', () => {
  const { clock, scheduler, draws } = setup();
  scheduler.sync();
  scheduler.sync();
  assert.equal(scheduler.running, true);
  assert.equal(clock.size, 1, 'sync repetido não cria um segundo loop');
  assert.equal(draws(), 0);

  clock.flush(); // primeiro quadro imediato
  assert.equal(draws(), 1);
  assert.equal(clock.size, 1);

  clock.advance(40);
  clock.flush();
  assert.equal(draws(), 1, 'quadro dentro do intervalo é ignorado');

  clock.advance(40);
  clock.flush();
  assert.equal(draws(), 2, 'intervalo completo desenha de novo');
});

test('o loop para sozinho quando não há mais nada ativo', () => {
  const { clock, state, scheduler, draws } = setup();
  scheduler.sync();
  clock.flush();
  assert.equal(draws(), 1);

  state.active = false;
  clock.flush();
  assert.equal(scheduler.running, false);
  assert.equal(clock.size, 0, 'nenhum quadro é agendado depois de inativo');

  state.active = true;
  scheduler.sync();
  assert.equal(scheduler.running, true, 'volta a animar quando reativado');
});

test('stop cancela o quadro pendente e sync inativo não inicia loop', () => {
  const { clock, state, scheduler } = setup();
  state.active = false;
  scheduler.sync();
  assert.equal(scheduler.running, false);
  assert.equal(clock.size, 0);

  state.active = true;
  scheduler.sync();
  assert.equal(clock.size, 1);
  scheduler.stop();
  assert.equal(scheduler.running, false);
  assert.equal(clock.size, 0);
});

test('exige isActive e draw válidos', () => {
  assert.throws(() => createAnimationScheduler({ draw: () => {} }), /isActive/);
  assert.throws(() => createAnimationScheduler({ isActive: () => true }), /draw/);
  assert.throws(() => createAnimationScheduler({ isActive: () => true, draw: () => {}, intervalMs: 0 }), /Intervalo/);
});
