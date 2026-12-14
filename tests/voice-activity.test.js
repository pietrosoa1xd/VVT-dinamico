'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createVoiceActivity } = require('../lib/voice-activity');

test('pico curto não ativa; fala contínua ativa após 150 ms', () => {
  const activity = createVoiceActivity();
  assert.equal(activity.update(0.5, true, 0), null);
  assert.equal(activity.update(0.5, true, 100), null);
  assert.equal(activity.update(0.0, true, 120), null, 'pico curto é cancelado');
  assert.equal(activity.update(0.5, true, 200), null);
  assert.equal(activity.update(0.5, true, 360), true, '150 ms contínuos confirmam');
});

test('pausa curta mantém; silêncio prolongado desativa após 500 ms', () => {
  const activity = createVoiceActivity();
  activity.update(0.5, true, 0);
  assert.equal(activity.update(0.5, true, 200), true);
  assert.equal(activity.update(0.0, true, 300), null, 'pausa curta não desliga');
  assert.equal(activity.update(0.0, true, 700), null);
  assert.equal(activity.update(0.0, true, 810), false, '500 ms de silêncio confirmam');
});

test('oscilações rápidas não geram sequência de eventos', () => {
  const activity = createVoiceActivity();
  const events = [];
  for (let time = 0; time < 1000; time += 20) {
    const energy = time % 80 < 40 ? 0.5 : 0.0;
    const state = activity.update(energy, true, time);
    if (state !== null) events.push(state);
  }
  assert.ok(events.length <= 2, `eventos demais: ${events.length}`);
});

test('microfone desligado e reset limpam o estado', () => {
  const activity = createVoiceActivity();
  activity.update(0.5, true, 0);
  assert.equal(activity.update(0.5, true, 200), true);
  assert.equal(activity.update(0.5, false, 250), null);
  assert.equal(activity.update(0.5, false, 800), false);
  activity.update(0.5, true, 1000);
  activity.reset();
  assert.equal(activity.speaking, false);
  assert.equal(activity.update(0.5, true, 1100), null, 'reset também cancela o pendente');
});
