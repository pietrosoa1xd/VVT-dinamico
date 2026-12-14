'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMaster, emit, startTestServer } = require('./helpers');

test('ping de diagnóstico responde e as métricas chegam ao connectionInfo', async (t) => {
  const server = await startTestServer(t);
  const { socket: master } = await createMaster(server);
  const startedAt = Date.now();
  const pong = await emit(master, 'diagnostico:ping', {});
  assert.equal(pong.ok, true);
  assert.equal(typeof pong.at, 'number');
  assert.ok(pong.at >= startedAt);

  const token = await emit(master, 'token:add', { name: 'A', x: 5, y: 5, color: '#aa55cc' });
  assert.equal((await emit(master, 'token:mover', { tokenId: token.tokenId, x: 6, y: 5 })).ok, true);
  await emit(master, 'sala:sincronizar', {});

  const info = server.getConnectionInfo();
  assert.ok(info.metricas.snapshots.count >= 1);
  assert.ok(info.metricas.deltas.count >= 1);
  assert.ok(info.metricas.deltas.bytes > 0);
  assert.equal(info.metricas.deltas.lastRev >= 1, true);
  assert.equal(info.metricas.syncs >= 1, true);
  assert.equal(info.metricas.movements.accepted >= 1, true);
  assert.equal(info.logs, null, 'sem logger configurado no teste');
  assert.doesNotMatch(JSON.stringify(info.metricas), /Infinity|NaN/u);
  master.close();
});
