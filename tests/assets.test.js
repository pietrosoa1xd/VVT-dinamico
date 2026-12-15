'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createMaster, emit, joinRoom, startTestServer } = require('./helpers');
const { GIF, gifBytes } = require('./gif-fixture');

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXXcAAAAASUVORK5CYII=';
const PNG_2 = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const pngBytes = (value) => Buffer.from(value.slice(value.indexOf(',') + 1), 'base64');

async function fetchAsset(server, url, headers = {}) {
  const response = await fetch(`http://127.0.0.1:${server.port}${url}`, { headers });
  return { response, bytes: Buffer.from(await response.arrayBuffer()) };
}

function assetId(url) {
  return /^\/assets\/[A-Z0-9]+\/([a-f0-9]{64})\?/u.exec(url || '')?.[1] || null;
}

test('conteúdo idêntico gera um único asset e a rota entrega MIME, ETag e 304', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  await emit(master, 'fundo:definir', { dataUrl: PNG });
  const token = await emit(master, 'token:add', { name: 'A', x: 5, y: 5, color: '#aa55cc' });
  await emit(master, 'token:atualizar', { tokenId: token.tokenId, image: PNG });
  const { socket: viewer, result } = await joinRoom(server, room.roomId, 'Observador');
  const backgroundUrl = result.state.fundo;
  const tokenUrl = result.state.tokens.find((item) => item.id === token.tokenId).image;
  assert.match(backgroundUrl, /^\/assets\//u);
  assert.equal(assetId(backgroundUrl), assetId(tokenUrl), 'mesmo conteúdo = mesmo asset');
  assert.equal(server.rooms.get(room.roomId).assets.size, 1);
  assert.deepEqual([...server.rooms.get(room.roomId).assets.values()][0].bytes, pngBytes(PNG));

  const first = await fetchAsset(server, backgroundUrl);
  assert.equal(first.response.status, 200);
  assert.equal(first.response.headers.get('content-type'), 'image/png');
  assert.deepEqual(first.bytes, pngBytes(PNG));
  const etag = first.response.headers.get('etag');
  assert.ok(etag);
  const cached = await fetchAsset(server, backgroundUrl, { 'If-None-Match': etag });
  assert.equal(cached.response.status, 304);
  // The same member receives the same URL again, so reconnect reuses the
  // browser cache instead of downloading the image twice.
  const resync = await emit(viewer, 'sala:sincronizar', {});
  assert.equal(resync.state.tokens.find((item) => item.id === token.tokenId).image, tokenUrl);
  master.close();
  viewer.close();
});

test('asset inexistente, de outra sala ou de membro removido retorna 404', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  await emit(master, 'fundo:definir', { dataUrl: PNG });
  const { socket: viewer, result } = await joinRoom(server, room.roomId, 'Observador');
  const url = result.state.fundo;
  const otherRoom = await createMaster(server, 'Outro Mestre');
  const movedRoom = url.replace(/^\/assets\/[A-Z0-9]+/u, `/assets/${otherRoom.room.roomId}`);
  assert.equal((await fetchAsset(server, movedRoom)).response.status, 404);
  const missing = url.replace(/[a-f0-9]{64}/u, 'f'.repeat(64));
  assert.equal((await fetchAsset(server, missing)).response.status, 404);
  // The URL is a capability for a member; once the member leaves it dies.
  const memberId = /member=([a-f0-9]{16})/u.exec(url)[1];
  server.rooms.get(room.roomId).members.delete(memberId);
  server.sessions.delete(result.sessionToken);
  assert.equal((await fetchAsset(server, url)).response.status, 404);
  master.close();
  otherRoom.socket.close();
  viewer.close();
});

test('substituir ou remover imagem invalida a URL antiga e limpa o asset', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  await emit(master, 'fundo:definir', { dataUrl: PNG });
  const { socket: viewer, result } = await joinRoom(server, room.roomId, 'Observador');
  const firstUrl = result.state.fundo;
  assert.equal((await fetchAsset(server, firstUrl)).response.status, 200);
  await emit(master, 'fundo:definir', { dataUrl: PNG_2 });
  assert.equal((await fetchAsset(server, firstUrl)).response.status, 404);
  assert.equal(server.rooms.get(room.roomId).assets.size, 1);
  await emit(master, 'fundo:remover', {});
  assert.equal(server.rooms.get(room.roomId).assets.size, 0);
  master.close();
  viewer.close();
});

test('colar token por imageAsset reutiliza o asset e rejeita asset de outra sala', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const source = await emit(master, 'token:add', { name: 'Fonte', x: 5, y: 5, color: '#aa55cc' });
  await emit(master, 'token:atualizar', { tokenId: source.tokenId, image: PNG });
  const { result } = await joinRoom(server, room.roomId, 'Observador');
  const sourceAsset = assetId(result.state.tokens.find((item) => item.id === source.tokenId).image);
  assert.ok(sourceAsset);
  const copy = await emit(master, 'token:add', { name: 'Cópia', x: 8, y: 8, color: '#44aa77' });
  assert.equal((await emit(master, 'token:atualizar', { tokenId: copy.tokenId, imageAsset: sourceAsset })).ok, true);
  assert.equal(server.rooms.get(room.roomId).tokens.get(copy.tokenId).image, PNG);

  const otherRoom = await createMaster(server, 'Outro Mestre');
  const otherToken = await emit(otherRoom.socket, 'token:add', { name: 'Outro', x: 3, y: 3, color: '#44aa77' });
  const crossRoom = await emit(otherRoom.socket, 'token:atualizar', { tokenId: otherToken.tokenId, imageAsset: sourceAsset });
  assert.equal(crossRoom.ok, false);
  assert.match(crossRoom.error, /não encontrada ou não autorizada/u);
  master.close();
  otherRoom.socket.close();
});

test('handout ocultado deixa de autorizar a URL já entregue ao jogador', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const handout = await emit(master, 'handout:criar', { name: 'Pista', image: PNG });
  const instance = await emit(master, 'handout:instancia:criar', { handoutId: handout.handoutId, x: 10, y: 10, width: 4, height: 4 });
  const { socket: player, result } = await joinRoom(server, room.roomId, 'Jogador');
  const playerUrl = result.state.handoutAssets.find((asset) => asset.id === handout.handoutId).image;
  assert.match(playerUrl, /^\/assets\//u);
  assert.equal((await fetchAsset(server, playerUrl)).response.status, 200);
  assert.equal((await emit(master, 'handout:instancia:atualizar', { instanceId: instance.instanceId, hidden: true })).ok, true);
  assert.equal((await fetchAsset(server, playerUrl)).response.status, 404);
  master.close();
  player.close();
});

test('tokens com GIF animado são servidos como image/gif e marcados para animação', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const first = await emit(master, 'token:add', { name: 'Slime', x: 2, y: 2, color: '#55aa55' });
  const second = await emit(master, 'token:add', { name: 'Geleia', x: 8, y: 2, color: '#aa5555' });
  const still = await emit(master, 'token:add', { name: 'Pedra', x: 14, y: 2, color: '#888888' });
  await emit(master, 'token:atualizar', { tokenId: first.tokenId, image: GIF });
  await emit(master, 'token:atualizar', { tokenId: second.tokenId, image: GIF });
  await emit(master, 'token:atualizar', { tokenId: still.tokenId, image: PNG });
  // Rotation, scale and position are independent of the image format.
  assert.equal((await emit(master, 'token:atualizar', { tokenId: first.tokenId, rotation: 45, size: 2 })).ok, true);
  assert.equal((await emit(master, 'token:mover', { tokenId: first.tokenId, x: 2, y: 12 })).ok, true);

  const { socket: viewer, result } = await joinRoom(server, room.roomId, 'Observador');
  const find = (state, id) => state.tokens.find((item) => item.id === id);
  const animated = find(result.state, first.tokenId);
  assert.equal(animated.imageAnimated, true);
  assert.equal(find(result.state, second.tokenId).imageAnimated, true, 'vários GIFs ao mesmo tempo');
  assert.equal(find(result.state, still.tokenId).imageAnimated, false, 'imagem estática não entra no loop');
  assert.equal(animated.rotation, 45);
  assert.equal(animated.size, 2);
  assert.equal(animated.x, 2);
  assert.equal(animated.y, 12);

  const fetched = await fetchAsset(server, animated.image);
  assert.equal(fetched.response.status, 200);
  assert.equal(fetched.response.headers.get('content-type'), 'image/gif');
  assert.deepEqual(fetched.bytes, gifBytes(), 'bytes originais, sem achatar quadros');

  // Reconnection/re-sync carries the same flag and the untouched asset.
  const resync = await emit(viewer, 'sala:sincronizar', {});
  assert.equal(find(resync.state, first.tokenId).imageAnimated, true);
  assert.equal(find(resync.state, first.tokenId).image, animated.image);
  master.close();
  viewer.close();
});
