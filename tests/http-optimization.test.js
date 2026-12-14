'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const zlib = require('node:zlib');
const { createMaster, emit, joinRoom, startTestServer } = require('./helpers');

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXXcAAAAASUVORK5CYII=';

function request(server, requestPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: server.port, path: requestPath, headers, agent: false }, (response) => {
      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => resolve({ response, body: Buffer.concat(chunks) }));
    });
    req.setTimeout(4000, () => req.destroy(new Error(`timeout em ${requestPath}`)));
    req.on('error', reject);
  });
}

const decoded = ({ response, body }) => (response.headers['content-encoding'] === 'gzip' ? zlib.gunzipSync(body) : body);

test('respostas de texto são comprimidas quando o cliente aceita gzip', async (t) => {
  const server = await startTestServer(t);
  const compressed = await request(server, '/', { 'Accept-Encoding': 'gzip' });
  assert.equal(compressed.response.headers['content-encoding'], 'gzip');
  assert.match(compressed.response.headers['content-type'], /text\/html/u);
  assert.match(decoded(compressed).toString('utf8'), /<!DOCTYPE html>/iu);
  assert.ok(compressed.body.length < decoded(compressed).length);

  const script = await request(server, '/renderer.js', { 'Accept-Encoding': 'gzip' });
  assert.equal(script.response.headers['content-encoding'], 'gzip');
  assert.match(script.response.headers['content-type'], /javascript/u);
  assert.ok(script.body.length < decoded(script).length);
});

test('sem Accept-Encoding a resposta continua idêntica e não comprimida', async (t) => {
  const server = await startTestServer(t);
  const plain = await request(server, '/', { 'Accept-Encoding': 'identity' });
  assert.equal(plain.response.headers['content-encoding'], undefined);
  assert.match(plain.body.toString('utf8'), /<!DOCTYPE html>/iu);
});

test('cache curto para estáticos e revalidação para HTML', async (t) => {
  const server = await startTestServer(t);
  const html = await request(server, '/');
  assert.match(html.response.headers['cache-control'], /no-cache/u);
  const css = await request(server, '/style.css');
  assert.match(css.response.headers['cache-control'], /max-age=600/u);
  const lib = await request(server, '/board-camera.js');
  assert.match(lib.response.headers['cache-control'], /max-age=600/u);
  assert.ok(css.response.headers.etag);
  const cached = await request(server, '/style.css', { 'If-None-Match': css.response.headers.etag });
  assert.equal(cached.response.statusCode, 304);
});

test('imagens e Socket.IO não são comprimidos nem corrompidos', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  await emit(master, 'fundo:definir', { dataUrl: PNG });
  const { socket: viewer, result } = await joinRoom(server, room.roomId, 'Observador');
  const asset = await request(server, result.state.fundo, { 'Accept-Encoding': 'gzip' });
  assert.equal(asset.response.headers['content-encoding'], undefined);
  assert.equal(asset.response.headers['content-type'], 'image/png');
  assert.deepEqual(asset.body, Buffer.from(PNG.slice(PNG.indexOf(',') + 1), 'base64'));

  const polling = await request(server, '/socket.io/?EIO=4&transport=polling', { 'Accept-Encoding': 'gzip' });
  assert.equal(polling.response.statusCode, 200);
  assert.equal(polling.response.headers['content-encoding'], undefined);
  assert.match(polling.body.toString('utf8'), /^0\{/u);
  master.close();
  viewer.close();
});
