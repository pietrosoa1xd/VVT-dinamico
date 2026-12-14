'use strict';

const path = require('node:path');
const { Worker } = require('node:worker_threads');

// Small bounded worker pool. Workers are created per task and terminated when
// it finishes, fails or times out, so repeated imports cannot accumulate
// threads.
function createAcmWorkerRunner({
  maxConcurrent = 1,
  timeoutMs = 120_000,
  workerScript = path.join(__dirname, 'acm-worker.js'),
  createWorker = (script, options) => new Worker(script, options),
} = {}) {
  let active = 0;
  let maxActive = 0;
  let closed = false;
  const queue = [];
  const activeWorkers = new Set();

  const runTask = (task) => new Promise((resolve, reject) => {
    let worker;
    try {
      worker = createWorker(workerScript, { workerData: task });
    } catch (error) {
      // Explicit, safe fallback: report that threaded processing is
      // unavailable instead of silently blocking the main event loop.
      const unavailable = new Error(`Worker ACM indisponível neste ambiente: ${error.message}`);
      unavailable.code = 'ACM_WORKER_UNAVAILABLE';
      reject(unavailable);
      return;
    }
    activeWorkers.add(worker);
    let settled = false;
    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      activeWorkers.delete(worker);
      worker.terminate().catch(() => {});
      if (error) reject(error);
      else resolve(result);
    };
    const timer = setTimeout(() => finish(new Error('Tempo excedido ao processar o ACM.')), timeoutMs);
    timer.unref?.();
    worker.once('message', (message) => {
      if (message?.ok) finish(null, message.result);
      else finish(new Error(message?.error || 'Falha no worker ACM.'));
    });
    worker.once('error', (error) => finish(error));
    worker.once('exit', (code) => {
      if (!settled) finish(new Error(`Worker ACM encerrou inesperadamente (código ${code}).`));
    });
  });

  const pump = () => {
    if (closed || active >= maxConcurrent || !queue.length) return;
    const { task, resolve, reject } = queue.shift();
    active += 1;
    maxActive = Math.max(maxActive, active);
    runTask(task).then(resolve, reject).finally(() => {
      active -= 1;
      pump();
    });
  };

  return {
    run(task) {
      if (closed) return Promise.reject(new Error('Servidor encerrado.'));
      return new Promise((resolve, reject) => {
        queue.push({ task, resolve, reject });
        pump();
      });
    },
    stats() {
      return { active, queued: queue.length, maxActive };
    },
    close() {
      closed = true;
      for (const { reject } of queue.splice(0)) reject(new Error('Servidor encerrado.'));
      for (const worker of activeWorkers) worker.terminate().catch(() => {});
      activeWorkers.clear();
    },
  };
}

module.exports = { createAcmWorkerRunner };
