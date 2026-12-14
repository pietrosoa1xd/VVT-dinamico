'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');
const { Worker } = require('node:worker_threads');

// Tunnel lifecycle: provider start, continuous health check of the public URL,
// bounded restarts with backoff, and provider fallback only after recovery
// attempts fail. Every state change is reported through onChange.
class TunnelManager {
  constructor({
    port,
    onChange = () => {},
    cloudflaredTimeoutMs = 20_000,
    localtunnelTimeoutMs = 20_000,
    spawnProcess = spawn,
    createLocalTunnelWorker = (port) => new Worker(path.join(__dirname, 'localtunnel-worker.js'), { workerData: { port } }),
    fetchImpl = (...args) => globalThis.fetch(...args),
    healthIntervalMs = 20_000,
    healthTimeoutMs = 5_000,
    healthFailureThreshold = 3,
    restartBaseDelayMs = 1_000,
    maxRestartAttempts = 3,
    now = Date.now,
  } = {}) {
    this.port = port;
    this.onChange = onChange;
    this.cloudflaredTimeoutMs = cloudflaredTimeoutMs;
    this.localtunnelTimeoutMs = localtunnelTimeoutMs;
    this.spawnProcess = spawnProcess;
    this.createLocalTunnelWorker = createLocalTunnelWorker;
    this.fetchImpl = fetchImpl;
    this.healthIntervalMs = healthIntervalMs;
    this.healthTimeoutMs = healthTimeoutMs;
    this.healthFailureThreshold = healthFailureThreshold;
    this.restartBaseDelayMs = restartBaseDelayMs;
    this.maxRestartAttempts = maxRestartAttempts;
    this.now = now;
    this.state = {
      status: 'stopped', provider: null, url: null, error: null,
      lastCheckAt: null, consecutiveFailures: 0,
      providerChangedAt: null, urlChangedAt: null, restartAttempts: 0,
    };
    this.process = null;
    this.worker = null;
    this.startPromise = null;
    this.cancelled = false;
    this.generation = 0;
    this.healthTimer = null;
    this.healthInFlight = false;
    this.restartWait = null;
    this.recovering = false;
  }

  getState() {
    return { ...this.state };
  }

  #set(state) {
    const previous = this.state;
    const next = { ...previous, ...state };
    if (state.provider !== undefined && state.provider !== previous.provider) next.providerChangedAt = this.now();
    if (state.url !== undefined && state.url !== previous.url) next.urlChangedAt = this.now();
    this.state = next;
    this.onChange(this.getState());
  }

  start() {
    if (this.startPromise) return this.startPromise;
    if (this.recovering) return Promise.resolve(this.getState());
    if (this.state.status === 'online') return Promise.resolve(this.getState());
    this.cancelled = false;
    const generation = ++this.generation;
    this.#set({
      status: 'starting', provider: null, url: null, error: null,
      consecutiveFailures: 0, restartAttempts: 0,
    });
    const tracked = this.#start(generation).finally(() => {
      if (this.startPromise === tracked) this.startPromise = null;
    });
    this.startPromise = tracked;
    return tracked;
  }

  async #start(generation) {
    let firstError = null;
    try {
      const url = await this.#startCloudflared(generation);
      if (url && !this.#isCancelled(generation)) {
        this.#goOnline('cloudflared', url, generation);
        return this.getState();
      }
    } catch (error) {
      firstError = error;
    }
    if (this.#isCancelled(generation)) return this.getState();
    return this.#startLocalTunnel(firstError, generation);
  }

  #isCancelled(generation) {
    return this.cancelled || generation !== this.generation;
  }

  #goOnline(provider, url, generation) {
    this.#set({
      status: 'online', provider, url, error: null,
      consecutiveFailures: 0, restartAttempts: 0, lastCheckAt: null,
    });
    this.#scheduleHealthCheck(generation);
  }

  #delay(ms, generation) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.restartWait = null;
        resolve(!this.#isCancelled(generation));
      }, ms);
      timer.unref?.();
      this.restartWait = { timer, resolve };
    });
  }

  #cancelDelay() {
    if (!this.restartWait) return;
    clearTimeout(this.restartWait.timer);
    this.restartWait.resolve(false);
    this.restartWait = null;
  }

  // --- LocalTunnel -------------------------------------------------------

  async #startLocalTunnel(firstError, generation) {
    let worker;
    try {
      worker = this.createLocalTunnelWorker(this.port);
      this.worker = worker;
      const url = await new Promise((resolve, reject) => {
        let settled = false;
        const timer = setTimeout(() => finish(new Error('Tempo excedido ao iniciar LocalTunnel.')), this.localtunnelTimeoutMs);
        timer.unref?.();
        const finish = (error, result) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (error) reject(error);
          else resolve(result);
        };
        worker.on('message', (message) => {
          if (message.type === 'ready') finish(null, message.url);
          if (this.worker !== worker) return;
          if (message.type === 'error') {
            if (!settled) return finish(new Error(message.error));
            if (generation !== this.generation || this.state.provider !== 'localtunnel') return;
            // A transient error after online is diagnostic: keep the worker
            // alive so the LocalTunnel client can recover by itself.
            this.#set({ status: 'degraded', error: message.error });
          }
          if (message.type === 'closed') {
            if (!settled) return finish(new Error('O túnel LocalTunnel foi encerrado.'));
            this.#onLocalTunnelLost(generation, 'O túnel LocalTunnel foi encerrado.');
          }
        });
        worker.once('error', (error) => {
          if (!settled) return finish(error);
          if (this.worker !== worker) return;
          this.#onLocalTunnelLost(generation, error.message);
        });
        worker.once('exit', (code) => {
          if (!settled) return finish(new Error(`LocalTunnel encerrou antes de abrir o túnel (código ${code}).`));
          if (this.worker !== worker) return;
          this.#onLocalTunnelLost(generation, `O worker LocalTunnel encerrou (código ${code}).`);
        });
      });
      if (this.#isCancelled(generation)) {
        if (this.worker === worker) this.worker = null;
        await worker.terminate();
        return this.getState();
      }
      this.#goOnline('localtunnel', url, generation);
      if (firstError) this.#set({ error: `Cloudflared indisponível: ${firstError.message}` });
    } catch (error) {
      if (this.worker) {
        const current = this.worker;
        this.worker = null;
        await current.terminate();
      }
      if (!this.#isCancelled(generation)) {
        this.#set({
          status: 'unavailable',
          provider: null,
          url: null,
          error: error.message || firstError?.message || 'Não foi possível iniciar um túnel.',
        });
      }
    }
    return this.getState();
  }

  #onLocalTunnelLost(generation, reason) {
    if (this.#isCancelled(generation)) return;
    if (this.recovering) return;
    if (this.state.provider !== 'localtunnel') return;
    this.worker = null;
    void this.#recoverLocalTunnel(generation, reason);
  }

  async #recoverLocalTunnel(generation, reason) {
    if (this.recovering) return;
    this.recovering = true;
    this.#stopHealthChecks();
    try {
      for (let attempt = 1; attempt <= this.maxRestartAttempts; attempt += 1) {
        if (this.#isCancelled(generation)) return;
        this.#set({
          status: 'degraded', error: `${reason} Reiniciando LocalTunnel (${attempt}/${this.maxRestartAttempts})…`,
          restartAttempts: attempt,
        });
        if (!(await this.#delay(this.restartBaseDelayMs * 2 ** (attempt - 1), generation))) return;
        if (this.#isCancelled(generation)) return;
        await this.#startLocalTunnel(null, generation);
        if (this.state.status === 'online' && this.state.provider === 'localtunnel') return;
      }
      if (this.#isCancelled(generation)) return;
      this.#set({
        status: 'unavailable', provider: null, url: null,
        error: 'O LocalTunnel não se recuperou após várias tentativas.',
      });
    } finally {
      this.recovering = false;
    }
  }

  // --- Cloudflared -------------------------------------------------------

  #startCloudflared(generation) {
    return new Promise((resolve, reject) => {
      let settled = false;
      let output = '';
      const child = this.spawnProcess('cloudflared', ['tunnel', '--url', `http://127.0.0.1:${this.port}`], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      this.process = child;
      const timer = setTimeout(() => finish(new Error('Tempo excedido ao iniciar cloudflared.')), this.cloudflaredTimeoutMs);
      timer.unref?.();
      const finish = (error, url) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) {
          if (this.process === child) this.process = null;
          child.kill();
          reject(error);
        } else resolve(url);
      };
      const inspect = (chunk) => {
        output = (output + chunk.toString()).slice(-12_000);
        const url = /https:\/\/[a-z0-9-]+\.trycloudflare\.com/iu.exec(output)?.[0];
        if (url) finish(null, url);
      };
      child.stdout.on('data', inspect);
      child.stderr.on('data', inspect);
      child.once('error', (error) => finish(error));
      child.once('exit', (code, signal) => {
        if (!settled) {
          finish(new Error(`cloudflared encerrou antes de abrir o túnel (código ${code ?? 'desconhecido'}).`));
          return;
        }
        if (this.process !== child) return;
        this.process = null;
        if (this.#isCancelled(generation) || this.recovering) return;
        if (this.state.provider === 'cloudflared') {
          void this.#recoverCloudflared(generation, `Cloudflared encerrou (código ${code ?? signal ?? 'desconhecido'}).`);
        }
      });
    });
  }

  async #recoverCloudflared(generation, reason) {
    if (this.recovering) return;
    this.recovering = true;
    this.#stopHealthChecks();
    let lastError = new Error(reason);
    try {
      for (let attempt = 1; attempt <= this.maxRestartAttempts; attempt += 1) {
        if (this.#isCancelled(generation)) return;
        this.#set({
          status: 'degraded',
          error: `${reason} Reiniciando cloudflared (${attempt}/${this.maxRestartAttempts})…`,
          restartAttempts: attempt,
        });
        if (!(await this.#delay(this.restartBaseDelayMs * 2 ** (attempt - 1), generation))) return;
        if (this.#isCancelled(generation)) return;
        try {
          const url = await this.#startCloudflared(generation);
          if (this.#isCancelled(generation)) return;
          this.#goOnline('cloudflared', url, generation);
          return;
        } catch (error) {
          lastError = error;
        }
      }
      if (this.#isCancelled(generation)) return;
      // Only after the restart budget is exhausted fall back to LocalTunnel,
      // and the provider change is reported to the Master.
      this.#set({
        status: 'starting', provider: null, url: null,
        error: `Cloudflared não se recuperou: ${lastError.message} Trocando para LocalTunnel.`,
      });
      await this.#startLocalTunnel(lastError, generation);
    } finally {
      this.recovering = false;
    }
  }

  // --- Health check ------------------------------------------------------

  #scheduleHealthCheck(generation) {
    if (this.healthTimer || this.#isCancelled(generation)) return;
    this.healthTimer = setTimeout(() => {
      this.healthTimer = null;
      void this.#checkHealth(generation);
    }, this.healthIntervalMs);
    this.healthTimer.unref?.();
  }

  #stopHealthChecks() {
    if (this.healthTimer) clearTimeout(this.healthTimer);
    this.healthTimer = null;
  }

  async #checkHealth(generation) {
    if (this.healthInFlight || this.#isCancelled(generation)) return;
    if (!['online', 'degraded'].includes(this.state.status) || !this.state.url) return;
    this.healthInFlight = true;
    const checkedUrl = this.state.url;
    const url = `${checkedUrl}/api/status`;
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.healthTimeoutMs);
      timer.unref?.();
      let response;
      try {
        response = await this.fetchImpl(url, {
          headers: { 'Bypass-Tunnel-Reminder': '1' },
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
      if (!response?.ok) {
        const error = new Error(`HTTP ${response?.status ?? 'inválido'}`);
        error.kind = 'http';
        throw error;
      }
      const contentType = response.headers?.get?.('content-type') || '';
      if (contentType && !contentType.includes('application/json')) {
        const error = new Error('Resposta não veio da aplicação VTT.');
        error.kind = 'http';
        throw error;
      }
      const body = await response.json();
      if (!body || typeof body !== 'object' || !Object.hasOwn(body, 'porta')) {
        const error = new Error('Resposta de status inesperada.');
        error.kind = 'http';
        throw error;
      }
      if (this.#isCancelled(generation) || this.state.url !== checkedUrl) return;
      this.#set({
        lastCheckAt: this.now(),
        consecutiveFailures: 0,
        ...(this.state.status === 'degraded' ? { status: 'online', error: null } : {}),
      });
    } catch (error) {
      if (this.#isCancelled(generation) || this.state.url !== checkedUrl) return;
      const kind = error.name === 'AbortError' ? 'timeout'
        : ['ENOTFOUND', 'EAI_AGAIN'].includes(error.code) ? 'DNS'
          : error.code === 'ECONNREFUSED' ? 'conexão recusada'
            : error.kind || 'HTTP';
      const failures = this.state.consecutiveFailures + 1;
      this.#set({
        lastCheckAt: this.now(),
        consecutiveFailures: failures,
        status: 'degraded',
        error: `Health check falhou (${kind}): ${error.message}`,
      });
      if (failures >= this.healthFailureThreshold) {
        const provider = this.state.provider;
        this.#set({ error: 'Link público sem resposta após 3 verificações.' });
        if (provider === 'cloudflared') void this.#recoverCloudflared(generation, 'O link público parou de responder.');
        else if (provider === 'localtunnel') void this.#recoverLocalTunnel(generation, 'O link público parou de responder.');
      }
    } finally {
      this.healthInFlight = false;
      if (!this.recovering) this.#scheduleHealthCheck(generation);
    }
  }

  async stop() {
    this.cancelled = true;
    this.generation += 1;
    this.#stopHealthChecks();
    this.#cancelDelay();
    this.process?.kill();
    this.process = null;
    if (this.worker) {
      const worker = this.worker;
      this.worker = null;
      await worker.terminate();
    }
    this.startPromise = null;
    this.#set({
      status: 'stopped', provider: null, url: null, error: null,
      consecutiveFailures: 0, restartAttempts: 0,
    });
    return this.getState();
  }
}

module.exports = { TunnelManager };
