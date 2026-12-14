'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createLogger } = require('../lib/logger');

function tempDir(t) {
  const dir = path.join(os.tmpdir(), `vtt-logs-${crypto.randomBytes(6).toString('hex')}`);
  t.after(() => fsp.rm(dir, { recursive: true, force: true }));
  return dir;
}

async function readLines(dir) {
  return (await fsp.readFile(path.join(dir, 'vtt.log'), 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
}

test('cria o diretório e grava JSON Lines estruturado com timestamp', async (t) => {
  const dir = tempDir(t);
  const logger = createLogger({ directory: dir, flushMs: 60_000 });
  await logger.info('connection', 'connected', { transport: 'websocket' });
  await logger.close();
  const [record] = await readLines(dir);
  assert.equal(record.level, 'info');
  assert.equal(record.category, 'connection');
  assert.equal(record.event, 'connected');
  assert.deepEqual(record.data, { transport: 'websocket' });
  assert.match(record.ts, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u);
});

test('rotaciona por tamanho e limpa os arquivos mais antigos', async (t) => {
  const dir = tempDir(t);
  const logger = createLogger({ directory: dir, maxFileBytes: 200, maxFiles: 2, flushMs: 60_000 });
  for (let index = 0; index < 20; index += 1) await logger.info('test', 'line', { index });
  await logger.close();
  const files = (await fsp.readdir(dir)).filter((file) => file.endsWith('.log')).sort();
  assert.deepEqual(files, ['vtt.1.log', 'vtt.2.log', 'vtt.log']);
});

test('falha de gravação não derruba o logger nem o processo', async (t) => {
  const dir = tempDir(t);
  await fsp.mkdir(path.dirname(dir), { recursive: true });
  await fsp.writeFile(dir, 'não é um diretório');
  const logger = createLogger({ directory: dir, flushMs: 60_000 });
  await logger.info('test', 'event');
  assert.equal(logger.state().enabled, false);
  assert.ok(logger.state().error);
  await logger.close();
});

test('redige tokens, senhas, imagens, URLs e conteúdo de mensagens', async (t) => {
  const dir = tempDir(t);
  const logger = createLogger({ directory: dir, flushMs: 60_000 });
  await logger.info('session', 'login', {
    sessionToken: 'super-secret-token',
    password: 'hunter2',
    image: 'data:image/png;base64,AAAA',
    url: 'https://private.example/invite',
    message: 'conteúdo privado',
    transport: 'websocket',
  });
  await logger.close();
  const text = await fsp.readFile(path.join(dir, 'vtt.log'), 'utf8');
  assert.doesNotMatch(text, /super-secret-token|hunter2|private\.example|data:image|conteúdo privado/u);
  assert.match(text, /websocket/u);
});

test('IP é pseudonimizado de forma estável; opção explícita mantém o valor', async (t) => {
  const dir = tempDir(t);
  const logger = createLogger({ directory: dir, flushMs: 60_000 });
  const first = logger.ip('203.0.113.5');
  assert.equal(first, logger.ip('203.0.113.5'));
  assert.notEqual(first, logger.ip('203.0.113.6'));
  assert.doesNotMatch(first, /203\.0\.113/u);
  assert.match(first, /^ip-[a-f0-9]{12}$/u);
  const full = createLogger({ directory: dir, allowFullIp: true, flushMs: 60_000 });
  assert.equal(full.ip('203.0.113.5'), '203.0.113.5');
  await logger.close();
  await full.close();
});

test('métricas repetitivas são agregadas em uma linha', async (t) => {
  const dir = tempDir(t);
  const logger = createLogger({ directory: dir, flushMs: 60_000 });
  logger.aggregate('movement', { bytes: 100, durationMs: 2 });
  logger.aggregate('movement', { bytes: 300, durationMs: 4, error: true });
  await logger.flushMetrics();
  await logger.close();
  const records = await readLines(dir);
  const metric = records.find((record) => record.category === 'metrics');
  assert.equal(metric.data.count, 2);
  assert.equal(metric.data.bytes, 400);
  assert.equal(metric.data.avgBytes, 200);
  assert.equal(metric.data.maxBytes, 300);
  assert.equal(metric.data.avgDurationMs, 3);
  assert.equal(metric.data.errors, 1);
});

test('close descarrega métricas pendentes', async (t) => {
  const dir = tempDir(t);
  const logger = createLogger({ directory: dir, flushMs: 60_000 });
  logger.aggregate('tokens:delta', { bytes: 120 });
  await logger.close();
  const records = await readLines(dir);
  assert.equal(records.at(-1).category, 'metrics');
  assert.equal(records.at(-1).data.count, 1);
});
