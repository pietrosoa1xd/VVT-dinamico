'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { createVttServer } = require('../server');

test('Quick Tunnel aponta para a porta HTTP efetiva e pode parar sem derrubar o servidor local', async (t) => {
  let command;
  let child;
  const updates = [];
  const server = await createVttServer({
    host: '127.0.0.1',
    port: 0,
    onConnectionInfo: (info) => updates.push(info),
    cloudflaredSpawn(file, args) {
      command = { file, args };
      child = new EventEmitter();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.kill = () => child.emit('exit', 0);
      setImmediate(() => child.stderr.write('Quick Tunnel ready: https://mesa.trycloudflare.com\n'));
      return child;
    },
  });
  t.after(async () => server.close());

  const tunnel = await server.startTunnel();
  assert.deepEqual(command, {
    file: 'cloudflared',
    args: ['tunnel', '--url', `http://127.0.0.1:${server.port}`],
  });
  assert.equal(tunnel.status, 'online');
  assert.equal(tunnel.provider, 'cloudflared');
  assert.equal(server.getConnectionInfo().linkPublico, 'https://mesa.trycloudflare.com');

  assert.ok(updates.some((info) => info.linkPublico === 'https://mesa.trycloudflare.com'), 'push de conexão recebeu a URL');
  await server.stopTunnel();
  assert.equal(updates.at(-1).linkPublico, null, 'push de conexão recebeu o encerramento');
  const response = await fetch(`http://127.0.0.1:${server.port}/api/status`);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).linkPublico, null);
});
