'use strict';

const { parentPort, workerData } = require('node:worker_threads');
const { createAcm, parseAcm } = require('./acm');

try {
  let result;
  if (workerData?.type === 'export') result = createAcm(workerData.args);
  else if (workerData?.type === 'import') result = parseAcm(Buffer.from(workerData.archive));
  else throw new Error('Tarefa ACM desconhecida.');
  parentPort.postMessage({ ok: true, result });
} catch (error) {
  parentPort.postMessage({ ok: false, error: error?.message || 'Falha ao processar o ACM.' });
}
