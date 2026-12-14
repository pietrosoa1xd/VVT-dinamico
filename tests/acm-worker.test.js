'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMaster, emit, startTestServer } = require('./helpers');
const { createAcmWorkerRunner } = require('../lib/acm-worker-runner');
const { MAX_ARCHIVE_BYTES, parseAcm } = require('../lib/acm');

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXXcAAAAASUVORK5CYII=';
const EXPORT_ARGS = { background: null, tokens: [], snapToGrid: true };

test('exportação e importação assíncronas funcionam pelo worker', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  await emit(master, 'fundo:definir', { dataUrl: PNG });
  const archive = await server.exportAcmAsync(master.id);
  assert.ok(Buffer.isBuffer(archive));
  assert.equal(parseAcm(archive).background, PNG);
  const state = await server.importAcmAsync(master.id, archive);
  assert.equal(state.id, room.roomId);
  assert.match(state.fundo, /^\/assets\//u);
  master.close();
});

test('importação assíncrona inválida não altera a campanha', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  await emit(master, 'fundo:definir', { dataUrl: PNG });
  const roomState = server.rooms.get(room.roomId);
  const before = { background: roomState.background, tokens: roomState.tokens.size };
  await assert.rejects(server.importAcmAsync(master.id, Buffer.from('arquivo corrompido')), /conteúdo|arquivo|inválido/iu);
  assert.deepEqual({ background: roomState.background, tokens: roomState.tokens.size }, before);
  await assert.rejects(server.importAcmAsync(master.id, Buffer.alloc(MAX_ARCHIVE_BYTES + 1)), /100 MiB/u);
  master.close();
});

test('runner limita concorrência de workers', async () => {
  const runner = createAcmWorkerRunner({ maxConcurrent: 1, timeoutMs: 10_000 });
  const [first, second] = await Promise.all([
    runner.run({ type: 'export', args: EXPORT_ARGS }),
    runner.run({ type: 'export', args: EXPORT_ARGS }),
  ]);
  assert.ok(first.length > 0);
  assert.ok(second.length > 0);
  assert.equal(runner.stats().maxActive, 1);
  runner.close();
});

test('runner encerra o worker por timeout e por erro de tarefa', async () => {
  const timedOut = createAcmWorkerRunner({ timeoutMs: 1 });
  await assert.rejects(timedOut.run({ type: 'export', args: EXPORT_ARGS }), /Tempo excedido/u);
  timedOut.close();

  const invalid = createAcmWorkerRunner({ timeoutMs: 10_000 });
  await assert.rejects(invalid.run({ type: 'desconhecida' }), /desconhecida/u);
  invalid.close();
});
