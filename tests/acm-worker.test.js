'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMaster, emit, makePng, startTestServer } = require('./helpers');
const { createAcmWorkerRunner } = require('../lib/acm-worker-runner');
const { MAX_ARCHIVE_BYTES, parseAcm } = require('../lib/acm');

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXXcAAAAASUVORK5CYII=';
const EXPORT_ARGS = { background: null, tokens: [], snapToGrid: true };

test('exportação e importação assíncronas funcionam pelo worker em Node puro', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  await emit(master, 'fundo:definir', { dataUrl: PNG });
  const archive = await server.exportAcm(master.id);
  assert.ok(Buffer.isBuffer(archive));
  assert.equal(parseAcm(archive).background, PNG);
  const state = await server.importAcm(master.id, archive);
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
  await assert.rejects(server.importAcm(master.id, Buffer.from('arquivo corrompido')), /conteúdo|arquivo|inválido/iu);
  assert.deepEqual({ background: roomState.background, tokens: roomState.tokens.size }, before);
  await assert.rejects(server.importAcm(master.id, Buffer.alloc(MAX_ARCHIVE_BYTES + 1)), /100 MiB/u);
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

test('ambiente sem suporte a worker falha de forma explícita, sem bloquear o servidor', async () => {
  const runner = createAcmWorkerRunner({
    createWorker: () => { throw new Error('worker_threads indisponível'); },
  });
  await assert.rejects(runner.run({ type: 'export', args: EXPORT_ARGS }), (error) => {
    assert.equal(error.code, 'ACM_WORKER_UNAVAILABLE');
    assert.match(error.message, /indisponível/u);
    return true;
  });
  runner.close();
});

test('exportação pesada não bloqueia o event loop do processo principal', { timeout: 60_000 }, async (t) => {
  const server = await startTestServer(t);
  const { socket: master } = await createMaster(server);
  await emit(master, 'fundo:definir', { dataUrl: makePng(4 * 1024 * 1024) });
  let last = Date.now();
  let maxGap = 0;
  const timer = setInterval(() => {
    const now = Date.now();
    maxGap = Math.max(maxGap, now - last);
    last = now;
  }, 10);
  try {
    const archive = await server.exportAcm(master.id);
    assert.ok(archive.length > 0);
  } finally {
    clearInterval(timer);
  }
  assert.ok(maxGap < 250, `event loop ficou ${maxGap} ms sem responder`);
  master.close();
});
