'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');
const { Worker } = require('node:worker_threads');

class TunnelManager {
  constructor({ port, onChange = () => {}, cloudflaredTimeoutMs = 20_000, localtunnelTimeoutMs = 20_000, spawnProcess = spawn }) {
    this.port = port;
    this.onChange = onChange;
    this.cloudflaredTimeoutMs = cloudflaredTimeoutMs;
    this.localtunnelTimeoutMs = localtunnelTimeoutMs;
    this.spawnProcess = spawnProcess;
    this.state = { status: 'stopped', provider: null, url: null, error: null };
    this.process = null;
    this.worker = null;
    this.startPromise = null;
    this.cancelled = false;
    this.generation = 0;
  }

  getState() {
    return { ...this.state };
  }

  #set(state) {
    this.state = { ...this.state, ...state };
    this.onChange(this.getState());
  }

  start() {
    if (this.startPromise) return this.startPromise;
    if (this.state.status === 'online') return Promise.resolve(this.getState());
    this.cancelled = false;
    const generation = ++this.generation;
    this.#set({ status: 'starting', provider: null, url: null, error: null });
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
        this.#set({ status: 'online', provider: 'cloudflared', url, error: null });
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

  async #startLocalTunnel(firstError, generation) {
    try {
      const worker = new Worker(path.join(__dirname, 'localtunnel-worker.js'), { workerData: { port: this.port } });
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
          if (message.type === 'error') {
            if (!settled) finish(new Error(message.error));
            else if (generation === this.generation && this.state.provider === 'localtunnel') {
              this.worker = null;
              this.#set({ status: 'unavailable', provider: null, url: null, error: message.error });
              worker.terminate();
            }
          }
          if (message.type === 'closed' && generation === this.generation && this.state.provider === 'localtunnel') {
            this.worker = null;
            this.#set({ status: 'unavailable', provider: null, url: null, error: 'O túnel LocalTunnel foi encerrado.' });
          }
        });
        worker.once('error', (error) => {
          if (!settled) finish(error);
          else if (generation === this.generation && this.state.provider === 'localtunnel') {
            this.worker = null;
            this.#set({ status: 'unavailable', provider: null, url: null, error: error.message });
          }
        });
        worker.once('exit', (code) => {
          if (!settled) finish(new Error(`LocalTunnel encerrou antes de abrir o túnel (código ${code}).`));
          if (generation === this.generation && this.state.provider === 'localtunnel') {
            this.worker = null;
            this.#set({ status: 'unavailable', provider: null, url: null, error: 'O túnel LocalTunnel foi encerrado.' });
          }
        });
      });
      if (this.#isCancelled(generation)) {
        if (this.worker === worker) this.worker = null;
        await worker.terminate();
        return this.getState();
      }
      this.#set({ status: 'online', provider: 'localtunnel', url, error: null });
    } catch (error) {
      if (this.worker) {
        const worker = this.worker;
        this.worker = null;
        await worker.terminate();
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
      child.once('exit', (code) => {
        if (!settled) finish(new Error(`cloudflared encerrou antes de abrir o túnel (código ${code ?? 'desconhecido'}).`));
        if (this.process === child && this.state.provider === 'cloudflared' && !this.#isCancelled(generation)) {
          this.process = null;
          const error = new Error('O túnel cloudflared foi encerrado; tentando LocalTunnel.');
          this.#set({ status: 'starting', provider: null, url: null, error: error.message });
          const tracked = this.#startLocalTunnel(error, generation).finally(() => {
            if (this.startPromise === tracked) this.startPromise = null;
          });
          this.startPromise = tracked;
        }
      });
    });
  }

  async stop() {
    this.cancelled = true;
    this.generation += 1;
    this.process?.kill();
    this.process = null;
    if (this.worker) {
      const worker = this.worker;
      this.worker = null;
      await worker.terminate();
    }
    this.startPromise = null;
    this.#set({ status: 'stopped', provider: null, url: null, error: null });
    return this.getState();
  }
}

module.exports = { TunnelManager };
