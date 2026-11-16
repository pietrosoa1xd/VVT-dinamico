'use strict';

const { parentPort, workerData } = require('node:worker_threads');

async function start() {
  try {
    const localtunnel = require('localtunnel');
    const tunnel = await localtunnel({ port: workerData.port });
    parentPort.postMessage({ type: 'ready', url: tunnel.url });
    tunnel.once('close', () => {
      parentPort.postMessage({ type: 'closed' });
      process.exit(0);
    });
    tunnel.once('error', (error) => {
      parentPort.postMessage({ type: 'error', error: error.message });
    });
    parentPort.once('message', (message) => {
      if (message === 'close') tunnel.close();
    });
  } catch (error) {
    parentPort.postMessage({ type: 'error', error: error.message });
    process.exit(1);
  }
}

start();
