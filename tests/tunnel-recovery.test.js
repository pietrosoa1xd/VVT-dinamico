'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { TunnelManager } = require('../lib/tunnel');

function fakeChild() {
  const child = new EventEmitter();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.exited = false;
  child.once('exit', () => { child.exited = true; });
  child.kill = () => { if (!child.exited) child.emit('exit', 0, null); };
  return child;
}

function fakeWorker() {
  const worker = new EventEmitter();
  worker.terminated = false;
  worker.terminate = async () => { worker.terminated = true; worker.emit('exit', 0); };
  return worker;
}

const healthy = async () => ({
  ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ porta: 3000 }),
});

const tick = () => new Promise((resolve) => setImmediate(resolve));

async function waitFor(predicate, timeoutMs = 2000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('condição não atingida no prazo');
}

function cloudflaredThatFails() {
  return () => {
    const child = fakeChild();
    setImmediate(() => child.emit('exit', 1));
    return child;
  };
}

function readyWorker(worker, url) {
  setImmediate(() => worker.emit('message', { type: 'ready', url }));
  return worker;
}

test('erro do LocalTunnel depois de online não encerra o worker', async () => {
  const worker = fakeWorker();
  const tunnel = new TunnelManager({
    port: 1234,
    spawnProcess: cloudflaredThatFails(),
    createLocalTunnelWorker: () => readyWorker(worker, 'https://fake.loca.lt'),
    fetchImpl: healthy,
    healthIntervalMs: 60_000,
  });
  assert.equal((await tunnel.start()).provider, 'localtunnel');
  worker.emit('message', { type: 'error', error: 'ECONNRESET transitório' });
  await tick();
  assert.equal(tunnel.getState().status, 'degraded');
  assert.match(tunnel.getState().error, /ECONNRESET/u);
  assert.equal(worker.terminated, false, 'worker continua vivo para tentar recuperar');
  await tunnel.stop();
});

test('encerramento real do worker é detectado e gera reinício', async () => {
  const workers = [];
  const tunnel = new TunnelManager({
    port: 1234,
    spawnProcess: cloudflaredThatFails(),
    createLocalTunnelWorker: () => {
      const worker = fakeWorker();
      workers.push(worker);
      return readyWorker(worker, `https://w${workers.length}.loca.lt`);
    },
    fetchImpl: healthy,
    healthIntervalMs: 60_000,
    restartBaseDelayMs: 5,
    maxRestartAttempts: 2,
  });
  await tunnel.start();
  workers[0].emit('exit', 1);
  await waitFor(() => workers.length >= 2);
  await waitFor(() => tunnel.getState().status === 'online' && tunnel.getState().url === 'https://w2.loca.lt');
  await tunnel.stop();
});

test('health check saudável mantém online e atualiza a última verificação', async () => {
  let checks = 0;
  const tunnel = new TunnelManager({
    port: 1234,
    spawnProcess: () => { const child = fakeChild(); setImmediate(() => child.stderr.write('https://ok.trycloudflare.com\n')); return child; },
    fetchImpl: async () => { checks += 1; return healthy(); },
    healthIntervalMs: 10,
  });
  await tunnel.start();
  await waitFor(() => checks >= 2 && tunnel.getState().lastCheckAt !== null);
  assert.equal(tunnel.getState().status, 'online');
  assert.equal(tunnel.getState().consecutiveFailures, 0);
  await tunnel.stop();
});

test('uma falha isolada não reinicia o túnel', async () => {
  let calls = 0;
  const states = [];
  const tunnel = new TunnelManager({
    port: 1234,
    spawnProcess: () => { const child = fakeChild(); setImmediate(() => child.stderr.write('https://ok.trycloudflare.com\n')); return child; },
    fetchImpl: async () => {
      calls += 1;
      if (calls === 1) throw Object.assign(new Error('sem DNS'), { code: 'ENOTFOUND' });
      return healthy();
    },
    healthIntervalMs: 10,
    onChange: (state) => states.push(state),
  });
  await tunnel.start();
  await waitFor(() => calls >= 2 && tunnel.getState().status === 'online');
  assert.ok(states.some((state) => state.status === 'degraded' && state.consecutiveFailures === 1));
  assert.ok(states.some((state) => state.status === 'online' && state.consecutiveFailures === 0));
  assert.ok(states.every((state) => state.provider !== 'localtunnel'), 'não houve troca de provedor');
  await tunnel.stop();
});

test('três falhas consecutivas acionam recuperação', async () => {
  const workers = [];
  const states = [];
  const tunnel = new TunnelManager({
    port: 1234,
    spawnProcess: cloudflaredThatFails(),
    createLocalTunnelWorker: () => {
      const worker = fakeWorker();
      workers.push(worker);
      return readyWorker(worker, `https://w${workers.length}.loca.lt`);
    },
    fetchImpl: async () => { throw new Error('link fora do ar'); },
    healthIntervalMs: 10,
    restartBaseDelayMs: 5,
    maxRestartAttempts: 1,
    onChange: (state) => states.push(state),
  });
  await tunnel.start();
  await waitFor(() => workers.length >= 2);
  assert.ok(states.some((state) => state.error?.includes('Link público sem resposta')));
  assert.ok(states.some((state) => state.restartAttempts >= 1));
  await tunnel.stop();
});

test('timeout do health check é classificado', async () => {
  const tunnel = new TunnelManager({
    port: 1234,
    spawnProcess: () => { const child = fakeChild(); setImmediate(() => child.stderr.write('https://ok.trycloudflare.com\n')); return child; },
    fetchImpl: async () => { const error = new Error('aborted'); error.name = 'AbortError'; throw error; },
    healthIntervalMs: 10,
    healthFailureThreshold: 10,
  });
  await tunnel.start();
  await waitFor(() => tunnel.getState().error?.includes('timeout'));
  await tunnel.stop();
});

test('health checks não se sobrepõem e param são cancelados', async () => {
  let calls = 0;
  let concurrent = 0;
  let maxConcurrent = 0;
  const tunnel = new TunnelManager({
    port: 1234,
    spawnProcess: () => { const child = fakeChild(); setImmediate(() => child.stderr.write('https://ok.trycloudflare.com\n')); return child; },
    fetchImpl: async () => {
      calls += 1;
      concurrent += 1;
      maxConcurrent = Math.max(maxConcurrent, concurrent);
      await new Promise((resolve) => setTimeout(resolve, 30));
      concurrent -= 1;
      return healthy();
    },
    healthIntervalMs: 5,
  });
  await tunnel.start();
  await waitFor(() => calls >= 2);
  assert.equal(maxConcurrent, 1);
  await tunnel.stop();
  const afterStop = calls;
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(calls, afterStop, 'nenhuma verificação depois de parar');
});

test('cloudflared reinicia antes de cair para LocalTunnel e a mudança é comunicada', async () => {
  const states = [];
  let spawns = 0;
  const worker = fakeWorker();
  const tunnel = new TunnelManager({
    port: 1234,
    spawnProcess: () => {
      spawns += 1;
      const child = fakeChild();
      if (spawns === 1) setImmediate(() => child.stderr.write('https://old.trycloudflare.com\n'));
      else setImmediate(() => child.emit('exit', 1));
      return child;
    },
    createLocalTunnelWorker: () => readyWorker(worker, 'https://fallback.loca.lt'),
    fetchImpl: healthy,
    healthIntervalMs: 60_000,
    restartBaseDelayMs: 5,
    maxRestartAttempts: 1,
    onChange: (state) => states.push(state),
  });
  await tunnel.start();
  tunnel.process.emit('exit', 1);
  await waitFor(() => tunnel.getState().provider === 'localtunnel' && tunnel.getState().status === 'online');
  assert.equal(spawns, 2, 'tentou reiniciar o cloudflared antes do fallback');
  assert.ok(tunnel.getState().providerChangedAt, 'mudança de provedor registrada');
  assert.ok(tunnel.getState().urlChangedAt, 'mudança de URL registrada');
  assert.ok(states.some((state) => state.provider === 'cloudflared' && state.url === 'https://old.trycloudflare.com'));
  assert.ok(states.some((state) => state.provider === 'localtunnel' && state.url === 'https://fallback.loca.lt'));
  await tunnel.stop();
});

test('reinício do cloudflared usa backoff e registra a nova URL', async () => {
  const spawnTimes = [];
  let spawns = 0;
  const tunnel = new TunnelManager({
    port: 1234,
    spawnProcess: () => {
      spawnTimes.push(Date.now());
      spawns += 1;
      const child = fakeChild();
      if (spawns === 1) setImmediate(() => child.stderr.write('https://first.trycloudflare.com\n'));
      else if (spawns === 2) setImmediate(() => child.emit('exit', 1));
      else setImmediate(() => child.stderr.write('https://second.trycloudflare.com\n'));
      return child;
    },
    fetchImpl: healthy,
    healthIntervalMs: 60_000,
    restartBaseDelayMs: 20,
    maxRestartAttempts: 2,
  });
  await tunnel.start();
  tunnel.process.emit('exit', 1);
  await waitFor(() => tunnel.getState().url === 'https://second.trycloudflare.com');
  assert.equal(spawns, 3);
  assert.ok(spawnTimes[1] - spawnTimes[0] >= 15, 'primeiro backoff aplicado');
  assert.ok(spawnTimes[2] - spawnTimes[1] >= 35, 'backoff cresce entre tentativas');
  assert.ok(tunnel.getState().urlChangedAt);
  await tunnel.stop();
});
