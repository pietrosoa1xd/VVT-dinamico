'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { crc32 } = require('node:zlib');
const { unzipSync, zipSync, strToU8 } = require('fflate');
const { createMaster, emit, joinRoom, startTestServer } = require('./helpers');
const { GIF, gifBytes } = require('./gif-fixture');
const {
  MAX_ARCHIVE_BYTES, MAX_ARCHIVE_CONTENT_BYTES, MAX_ARCHIVE_ENTRIES, createAcm, inspectZip, parseAcm,
} = require('../lib/acm');
const { MAX_IMAGE_BYTES } = require('../lib/validation');
const { createFogMask, invertFogMask, isFogCellHidden, paintFogCell } = require('../lib/vision');

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXXcAAAAASUVORK5CYII=';
const MIB = 1024 * 1024;
const PNG_BYTES = Buffer.from(PNG.slice(PNG.indexOf(',') + 1), 'base64');

function makePng(size, random = false) {
  const iend = PNG_BYTES.length - 12;
  const prefix = PNG_BYTES.subarray(0, iend);
  const suffix = PNG_BYTES.subarray(iend);
  const payloadLength = size - prefix.length - suffix.length - 12;
  if (payloadLength < 0) throw new Error('Fixture PNG is too small.');
  const payload = random ? crypto.randomBytes(payloadLength) : Buffer.alloc(payloadLength);
  const chunkType = Buffer.from('raNd', 'ascii'); // Valid ancillary PNG chunk ignored by decoders.
  const chunk = Buffer.allocUnsafe(payloadLength + 12);
  chunk.writeUInt32BE(payloadLength, 0);
  chunkType.copy(chunk, 4);
  payload.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(payload, crc32(chunkType)), payloadLength + 8);
  return `data:image/png;base64,${Buffer.concat([prefix, chunk, suffix]).toString('base64')}`;
}

function makeItem(id, image = PNG) {
  return { id, type: 'item', name: `Item ${id}`, description: '', quantity: 1, extra: '', handoutId: null, image, properties: [] };
}

function makeInventoryArchive(imageCount) {
  const characters = [];
  let nextImage = 1;
  while (nextImage <= imageCount) {
    const inventoryCount = Math.min(100, imageCount - nextImage + 1);
    const inventory = Array.from({ length: inventoryCount }, () => {
      const id = nextImage.toString(16).padStart(12, '0');
      nextImage += 1;
      return makeItem(id);
    });
    characters.push({
      id: characters.length.toString(16).padStart(16, '0'),
      name: `Personagem ${characters.length + 1}`,
      fields: [],
      inventory,
    });
  }
  return createAcm({ background: null, tokens: [], snapToGrid: true, characters });
}

function makeDeclaredContentArchive(sizes) {
  const files = {
    'mesa.json': strToU8('{}'),
    'metadata.json': strToU8('{}'),
  };
  const pngSignature = Buffer.alloc(8);
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]).copy(pngSignature);
  const fullImage = Buffer.alloc(20 * MIB);
  pngSignature.copy(fullImage);
  for (let index = 0; index < sizes.length; index += 1) {
    const id = (index + 1).toString(16).padStart(16, '0');
    files[`tokens/${id}.png`] = sizes[index] === fullImage.length
      ? fullImage : fullImage.subarray(0, sizes[index]);
  }
  return Buffer.from(zipSync(files, { level: 6 }));
}

function sha256DataUrl(dataUrl) {
  const bytes = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function withTimeout(promise, timeoutMs, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), timeoutMs); }),
  ]).finally(() => clearTimeout(timer));
}

function waitForSocketState(socket, predicate, message) {
  let timer;
  let handler;
  const cleanup = () => {
    clearTimeout(timer);
    socket.off('sala:estado', handler);
  };
  const promise = new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      cleanup();
      reject(new Error(message));
    }, 30_000);
    handler = (state) => {
      if (!predicate(state)) return;
      cleanup();
      resolve(state);
    };
    socket.on('sala:estado', handler);
  });
  return { promise, cleanup };
}

test('ACM salva e restaura fundo, imagens, tokens, posições, grade e botões sem estado de sessão', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room: createdRoom } = await createMaster(server, 'Mestre', 'senha reservada');
  const room = server.rooms.get(createdRoom.roomId);
  const { socket: player, result: joined } = await joinRoom(server, createdRoom.roomId, 'Jogador', 'senha reservada');
  await emit(master, 'fundo:definir', { dataUrl: PNG });
  await emit(master, 'mapa:modo', { snapToGrid: false });
  await emit(master, 'mapa:grade', { gridSpacing: 72 });
  await emit(master, 'visao:configurar', { fogEnabled: true, mistEnabled: true, fogColor: '#102030', fogOpacity: 0.75, mistOpacity: 0.4, ambientMode: 'noite' });
  await emit(master, 'visao:fog:pintar', { x: 8, y: 9, hidden: true });
  const created = await emit(player, 'token:add', { name: 'Feiticeiro', x: 7.25, y: 8.5, size: 1.5, color: '#aabbcc' });
  await emit(player, 'token:atualizar', { tokenId: created.tokenId, image: PNG });
  await emit(player, 'token:atualizar', { tokenId: created.tokenId, renderMode: 'body', rotation: 123.45, flipX: true,
    opacity: 0.6, showName: false, borderColor: '#abcdef', borderWidth: 4.5 });
  await emit(master, 'token:atualizar', { tokenId: created.tokenId, locked: true, collision: true, lantern: true, lanternRadius: 6, lanternAngle: 90, mass: 2.5 });
  const button = await emit(master, 'dados:botao:salvar', {
    name: 'Ataque de Espada', formula: '1d20+5', description: 'Golpe principal', enabled: true,
  });
  await emit(player, 'dados:metodo', { method: 'vida-real' });
  const wall = await emit(master, 'paredes:adicionar', { x1: 10, y1: 10, x2: 14, y2: 10, thickness: 0.2 });
  const door = await emit(master, 'paredes:adicionar', { kind: 'porta', x1: 14, y1: 10, x2: 16, y2: 10, thickness: 0.1 });
  await emit(master, 'paredes:atualizar', { id: door.wallId, hinge: 'end', openDirection: -1, openAngle: 120, autoOpen: true });
  await emit(master, 'portas:interativas', { enabled: true });

  const archive = await server.exportAcm(master.id);
  const files = unzipSync(archive);
  const mesa = JSON.parse(Buffer.from(files['mesa.json']).toString('utf8'));
  assert.equal(mesa.version, 14);
  assert.equal(JSON.parse(Buffer.from(files['metadata.json']).toString('utf8')).version, 14);
  assert.equal(mesa.maps[0].settings.snapToGrid, false);
  assert.equal(mesa.maps[0].settings.doorsInteractive, true);
  assert.deepEqual(mesa.maps[0].walls, [
    { id: wall.wallId, kind: 'parede', x1: 10, y1: 10, x2: 14, y2: 10, thickness: 0.2, open: false, hinge: 'start', openDirection: 1, openAngle: 90, autoOpen: false },
    { id: door.wallId, kind: 'porta', x1: 14, y1: 10, x2: 16, y2: 10, thickness: 0.1, open: false, hinge: 'end', openDirection: -1, openAngle: 120, autoOpen: true },
  ]);
  assert.deepEqual(mesa.maps[0].map.grid, { cellSize: 72, maxCell: 200 });
  assert.equal(mesa.maps[0].map.backgroundAsset, 'mapa/fundo.png');
  assert.deepEqual(mesa.maps[0].vision, {
    fogEnabled: true, fogColor: '#102030', fogOpacity: 0.75,
    hiddenMask: paintFogCell(createFogMask(), 8, 9, true), mistEnabled: true, mistOpacity: 0.4,
    ambientMode: 'noite', ambientLevel: 0.15,
  });
  assert.deepEqual(mesa.maps[0].tokens[0], {
    id: created.tokenId, name: 'Feiticeiro', x: 7.25, y: 8.5, color: '#AABBCC', size: 1.5,
    ownerName: 'Jogador', imageAsset: `tokens/${created.tokenId}.png`,
    renderMode: 'body', rotation: 123.45, flipX: true, opacity: 0.6, showName: false,
    borderColor: '#ABCDEF', borderWidth: 4.5, locked: true, collision: true, lantern: true,
    lanternRadius: 6, lanternAngle: 90, mass: 2.5,
  });
  assert.equal(mesa.diceButtons[0].id, button.buttonId);
  assert.equal(mesa.diceButtons[0].enabled, true);
  assert.equal(files['mapa/fundo.png'].length > 0, true);
  assert.equal(files[`tokens/${created.tokenId}.png`].length > 0, true);
  for (const secret of ['senha reservada', 'sessionToken', 'passwordHash', 'linkPublico', 'diceMethod', 'ownerId']) {
    assert.equal(Buffer.from(files['mesa.json']).toString('utf8').includes(secret), false, `ACM excludes ${secret}`);
  }

  const masterSession = server.sessions.get(master.auth.sessionToken);
  const oldHash = Buffer.from(room.passwordHash);
  room.background = null;
  room.tokens.clear();
  room.tokenImageBytes = 0;
  room.snapToGrid = true;
  room.gridSpacing = 48;
  room.diceButtons = [];
  room.fog = { enabled: false, hiddenMask: createFogMask(), color: '#000000', opacity: 1 };
  room.mistEnabled = false;
  room.mistOpacity = 0.3;
  room.ambient = { mode: 'dia', level: 1 };
  room.walls = [];
  room.doorsInteractive = false;
  const received = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('ACM board not synchronized')), 2000);
    const handler = (state) => {
      if (!state.fundo?.startsWith('/assets/') || !state.tokens[0]?.image?.startsWith('/assets/')
        || state.diceButtons[0]?.id !== button.buttonId) return;
      clearTimeout(timer);
      player.off('sala:estado', handler);
      resolve(state);
    };
    player.on('sala:estado', handler);
  });
  const state = await server.importAcm(master.id, archive);
  assert.equal(state.snapToGrid, false);
  assert.equal(state.gridSpacing, 72);
  assert.equal(room.gridSpacing, 72);
  assert.equal(state.fog.enabled, true);
  assert.equal(state.mistEnabled, true);
  assert.equal(state.mistOpacity, 0.4);
  assert.equal(state.ambient.mode, 'noite');
  assert.equal(state.ambient.level, 0.15);
  assert.equal(state.walls.length, 2);
  assert.equal(state.walls[1].kind, 'porta');
  assert.equal(state.doorsInteractive, true);
  assert.equal(isFogCellHidden(state.fog.hiddenMask, 8, 9), true);
  assert.equal(state.tokens[0].ownerId, joined.state.meuMemberId);
  assert.deepEqual({ renderMode: state.tokens[0].renderMode, rotation: state.tokens[0].rotation, flipX: state.tokens[0].flipX,
    opacity: state.tokens[0].opacity, showName: state.tokens[0].showName, borderColor: state.tokens[0].borderColor,
    borderWidth: state.tokens[0].borderWidth, locked: state.tokens[0].locked, collision: state.tokens[0].collision,
    lantern: state.tokens[0].lantern, lanternRadius: state.tokens[0].lanternRadius, lanternAngle: state.tokens[0].lanternAngle,
    mass: state.tokens[0].mass }, {
    renderMode: 'body', rotation: 123.45, flipX: true, opacity: 0.6, showName: false,
    borderColor: '#ABCDEF', borderWidth: 4.5, locked: true, collision: true, lantern: true,
    lanternRadius: 6, lanternAngle: 90, mass: 2.5,
  });
  assert.equal(state.tokens[0].ownerName, 'Jogador');
  assert.equal((await received).tokens[0].x, 7.25);
  assert.equal(server.sessions.has(master.auth.sessionToken), true);
  assert.equal(masterSession, server.sessions.get(master.auth.sessionToken));
  assert.deepEqual(room.passwordHash, oldHash);
  assert.equal(room.passwordSalt.length, 16);
  assert.equal(room.members.get(joined.state.meuMemberId).diceMethod, 'vida-real');
  const late = await joinRoom(server, room.id, 'Visitante', 'senha reservada');
  assert.match(late.result.state.fundo, /^\/assets\//u);
  assert.match(late.result.state.tokens[0].image, /^\/assets\//u);
  assert.equal(late.result.state.diceButtons[0].id, button.buttonId);
  assert.equal(late.result.state.fog.enabled, true);
  assert.equal(late.result.state.mistEnabled, true);
  assert.equal(late.result.state.mistOpacity, 0.4);
  assert.equal(late.result.state.tokens[0].lantern, true);
  master.close();
  player.close();
  late.socket.close();
});

test('ACM preserva GIF animado de token, personagem e handout byte a byte', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room: createdRoom } = await createMaster(server);
  const room = server.rooms.get(createdRoom.roomId);
  const token = await emit(master, 'token:add', { name: 'Slime', x: 3, y: 3, color: '#55aa55' });
  await emit(master, 'token:atualizar', { tokenId: token.tokenId, image: GIF });
  const character = await emit(master, 'personagem:criar', { name: 'Mascote', image: GIF, visibility: 'public' });
  const handout = await emit(master, 'handout:criar', { name: 'Pista animada', image: GIF });

  const archive = await server.exportAcm(master.id);
  const files = unzipSync(archive);
  assert.equal(JSON.parse(Buffer.from(files['metadata.json']).toString('utf8')).version, 14);
  assert.deepEqual(Buffer.from(files[`tokens/${token.tokenId}.gif`]), gifBytes());
  assert.deepEqual(Buffer.from(files[`personagens/${character.characterId}.gif`]), gifBytes());
  assert.deepEqual(Buffer.from(files[`handouts/${handout.handoutId}.gif`]), gifBytes());

  room.tokens.clear();
  room.tokenImageBytes = 0;
  room.characters.clear();
  room.characterImageBytes = 0;
  room.handouts.clear();
  room.handoutImageBytes = 0;
  await server.importAcm(master.id, archive);
  assert.equal(room.tokens.get(token.tokenId).image, GIF, 'GIF do token preservado sem recompressão');
  assert.equal(room.characters.get(character.characterId).image, GIF, 'GIF do personagem preservado');
  assert.equal(room.handouts.get(handout.handoutId).image, GIF, 'GIF do handout preservado');
  master.close();
});

test('ACM inválido ou corrompido é rejeitado antes de substituir o estado atual', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room: createdRoom } = await createMaster(server);
  const room = server.rooms.get(createdRoom.roomId);
  const token = await emit(master, 'token:add', { name: 'Atual', x: 3, y: 4, color: '#33aa77' });
  const archive = await server.exportAcm(master.id);
  const before = { tokens: [...room.tokens.values()].map((item) => ({ ...item })), background: room.background, snapToGrid: room.snapToGrid };
  await assert.rejects(server.importAcm(master.id, Buffer.from('not a zip')), /ACM|inválido|corrompido/u);
  const corrupt = Buffer.from(archive);
  const end = corrupt.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const centralOffset = corrupt.readUInt32LE(end + 16);
  corrupt[centralOffset + 16] ^= 0xff;
  await assert.rejects(server.importAcm(master.id, corrupt), /corrompido|inválido/u);
  assert.deepEqual([...room.tokens.values()], before.tokens);
  assert.equal(room.background, before.background);
  assert.equal(room.snapToGrid, before.snapToGrid);
  assert.ok(room.tokens.has(token.tokenId));
  master.close();
});

test('ACM v4 com visão inválida é rejeitado sem substituir a sala atual', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room: created } = await createMaster(server);
  const room = server.rooms.get(created.roomId);
  const token = await emit(master, 'token:add', { name: 'Atual', x: 7, y: 8, color: '#33aa77' });
  await emit(master, 'visao:configurar', { fogEnabled: true, mistEnabled: true, fogColor: '#123456', fogOpacity: 0.6, mistOpacity: 0.5 });
  await emit(master, 'visao:fog:pintar', { x: 7, y: 8, hidden: true });
  const previous = { token: { ...room.tokens.get(token.tokenId) }, fog: { ...room.fog }, mistEnabled: room.mistEnabled, mistOpacity: room.mistOpacity };
  const entries = unzipSync(await server.exportAcm(master.id));
  const mesa = JSON.parse(Buffer.from(entries['mesa.json']).toString('utf8'));
  mesa.maps[0].vision.hiddenMask = 'AAAA';
  entries['mesa.json'] = strToU8(JSON.stringify(mesa));
  await assert.rejects(server.importAcm(master.id, zipSync(entries)), /máscara|inválida/u);
  assert.deepEqual(room.tokens.get(token.tokenId), previous.token);
  assert.deepEqual(room.fog, previous.fog);
  assert.equal(room.mistEnabled, previous.mistEnabled);
  assert.equal(room.mistOpacity, previous.mistOpacity);
  master.close();
});

test('ACM rejeita arquivos extras, traversal, versão desconhecida e estrutura incompleta', () => {
  const metadata = { format: 'ACM', version: 1, exportedAt: new Date().toISOString() };
  const mesa = {
    version: 1,
    map: { backgroundAsset: null, grid: { cellSize: 48, maxCell: 200 } },
    settings: { snapToGrid: true }, tokens: [], diceButtons: [],
  };
  const make = (entries) => zipSync(Object.fromEntries(Object.entries(entries).map(([name, value]) => [name, strToU8(JSON.stringify(value))])));
  assert.throws(() => parseAcm(make({ 'mesa.json': mesa, 'metadata.json': metadata, '../fora.txt': {} })), /caminho|inválido/u);
  assert.throws(() => parseAcm(make({ 'mesa.json': { ...mesa, version: 2 }, 'metadata.json': metadata })), /versão|inválido/iu);
  assert.throws(() => parseAcm(make({ 'mesa.json': mesa })), /metadata|inválido/u);
  const badGrid = (cellSize) => ({ ...mesa, map: { ...mesa.map, grid: { cellSize, maxCell: 200 } } });
  assert.throws(() => parseAcm(make({ 'mesa.json': badGrid(7), 'metadata.json': metadata })), /grade|incompatível/iu);
  assert.throws(() => parseAcm(make({ 'mesa.json': badGrid(257), 'metadata.json': metadata })), /grade|incompatível/iu);
  assert.throws(() => require('../lib/acm').createAcm({ background: null, tokens: [], snapToGrid: true, cellSize: 7 }), /grade/iu);
});

test('ACM v1 continua carregando com visão desligada e defaults seguros para tokens novos', () => {
  const mesa = {
    version: 1,
    map: { backgroundAsset: null, grid: { cellSize: 48, maxCell: 200 } },
    settings: { snapToGrid: true },
    tokens: [{ id: '0123456789abcdef', name: 'Antigo', x: 2, y: 3, color: '#123456', size: 1, ownerName: 'Jogador', imageAsset: null }],
    diceButtons: [],
  };
  const metadata = { format: 'ACM', version: 1, exportedAt: new Date().toISOString() };
  const archive = zipSync({ 'mesa.json': strToU8(JSON.stringify(mesa)), 'metadata.json': strToU8(JSON.stringify(metadata)) });
  const restored = parseAcm(archive);
  assert.deepEqual(restored.vision, {
    fogEnabled: false, fogColor: '#000000', fogOpacity: 1, hiddenMask: createFogMask(),
    mistEnabled: false, mistOpacity: 0.3, ambientMode: 'dia', ambientLevel: 1,
  });
  assert.deepEqual(restored.characters, []);
  assert.deepEqual(restored.characterConfig, { allowPlayerCreate: true, allowOwnerEdit: true });
  assert.deepEqual({ renderMode: restored.tokens[0].renderMode, rotation: restored.tokens[0].rotation,
    flipX: restored.tokens[0].flipX, opacity: restored.tokens[0].opacity, showName: restored.tokens[0].showName,
    borderColor: restored.tokens[0].borderColor, borderWidth: restored.tokens[0].borderWidth,
    locked: restored.tokens[0].locked, collision: restored.tokens[0].collision, lantern: restored.tokens[0].lantern }, {
    renderMode: 'circle', rotation: 0, flipX: false, opacity: 1, showName: true, borderColor: '#141017',
    borderWidth: 1.5, locked: false, collision: false, lantern: false,
  });
  const upgraded = unzipSync(require('../lib/acm').createAcm({
    background: restored.background, tokens: restored.tokens, snapToGrid: restored.snapToGrid,
    diceButtons: restored.diceButtons, vision: restored.vision,
  }));
  const upgradedMesa = JSON.parse(Buffer.from(upgraded['mesa.json']).toString('utf8'));
  assert.equal(upgradedMesa.version, 14);
  assert.equal(upgradedMesa.maps[0].vision.fogEnabled, false);
  assert.equal(upgradedMesa.maps[0].tokens[0].renderMode, 'circle');
});

test('ACM v13 de mapa único migra para a estrutura de mapas', () => {
  const entries = unzipSync(createAcm({
    background: PNG, tokens: [], snapToGrid: true,
    vision: { fogEnabled: false, mistEnabled: false, hiddenMask: createFogMask() },
  }));
  const mesa14 = JSON.parse(Buffer.from(entries['mesa.json']).toString('utf8'));
  const active = mesa14.maps[0];
  // A real v13 archive: the active map fields lived at the top level.
  const mesa13 = {
    version: 13,
    map: active.map,
    settings: active.settings,
    vision: active.vision,
    walls: active.walls,
    tokens: active.tokens,
    handoutInstances: active.handoutInstances,
    characters: mesa14.characters,
    characterConfig: mesa14.characterConfig,
    handouts: mesa14.handouts,
    diceButtons: mesa14.diceButtons,
  };
  const metadata = { format: 'ACM', version: 13, exportedAt: new Date().toISOString() };
  const restored = parseAcm(zipSync({
    'mesa.json': strToU8(JSON.stringify(mesa13)),
    'metadata.json': strToU8(JSON.stringify(metadata)),
    'mapa/fundo.png': entries['mapa/fundo.png'],
  }));
  assert.equal(restored.maps.length, 1);
  assert.equal(restored.activeMapId, '0000000000000000');
  assert.equal(restored.maps[0].background, PNG);
});

test('importar ACM v1 preserva compatibilidade e exporta a próxima gravação em v4', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const old = zipSync({
    'mesa.json': strToU8(JSON.stringify({ version: 1,
      map: { backgroundAsset: null, grid: { cellSize: 48, maxCell: 200 } },
      settings: { snapToGrid: true },
      tokens: [{ id: '0123456789abcdef', name: 'Antigo', x: 2, y: 3, color: '#123456', size: 1, ownerName: 'Mestre', imageAsset: null }],
      diceButtons: [],
    })),
    'metadata.json': strToU8(JSON.stringify({ format: 'ACM', version: 1, exportedAt: new Date().toISOString() })),
  });
  const state = await server.importAcm(master.id, old);
  assert.equal(state.fog.enabled, false);
  assert.equal(state.mistEnabled, false);
  assert.equal(state.mistOpacity, 0.3);
  assert.equal(state.tokens[0].locked, false);
  const upgraded = unzipSync(await server.exportAcm(master.id));
  assert.equal(JSON.parse(Buffer.from(upgraded['mesa.json']).toString('utf8')).version, 14);
  master.close();
  assert.equal(server.rooms.get(room.roomId).tokens.get('0123456789abcdef').lantern, false);
});

test('ACM v4 rejeita máscara e propriedades inválidas e colisões arquivadas', () => {
  const { createAcm } = require('../lib/acm');
  const base = createAcm({ background: null, tokens: [], snapToGrid: true, vision: { fogEnabled: false, mistEnabled: false, hiddenMask: createFogMask() } });
  const toArchive = (mutate) => {
    const entries = unzipSync(base);
    const mesa = JSON.parse(Buffer.from(entries['mesa.json']).toString('utf8'));
    const active = mesa.maps.find((entry) => entry.id === mesa.activeMapId) || mesa.maps[0];
    // Convenience view over the active map; the fields are shared references,
    // so mutations are written back with the same mesa object.
    mutate({
      ...mesa, map: active.map, settings: active.settings, vision: active.vision,
      walls: active.walls, tokens: active.tokens, handoutInstances: active.handoutInstances,
    });
    entries['mesa.json'] = strToU8(JSON.stringify(mesa));
    return zipSync(entries);
  };
  assert.throws(() => parseAcm(toArchive((mesa) => { mesa.maps[0].vision.hiddenMask = 'AAAA'; })), /máscara|inválida/u);
  assert.throws(() => parseAcm(toArchive((mesa) => {
    mesa.tokens.push({ id: '0123456789abcdef', name: 'A', x: 1, y: 1, color: '#123456', size: 1, ownerName: 'Jogador', imageAsset: null,
      renderMode: 'circle', rotation: null, flipX: false, opacity: 1, showName: true, borderColor: '#000000', borderWidth: 1, locked: false, collision: false, lantern: false,
      lanternRadius: 3, lanternAngle: 360, mass: 1 });
  })), /rotação|inválida/u);
  assert.throws(() => parseAcm(toArchive((mesa) => {
    mesa.tokens.push({ id: '0123456789abcdef', name: 'A', x: 1, y: 1, color: '#123456', size: 1, ownerName: 'Jogador', imageAsset: null,
      renderMode: 'body', rotation: 361, flipX: false, opacity: 1, showName: true, borderColor: '#000000', borderWidth: 1, locked: false, collision: false, lantern: false,
      lanternRadius: 3, lanternAngle: 360, mass: 1 });
  })), /rotação|inválida/u);
  for (const invalid of [{ lanternRadius: 0 }, { lanternRadius: 13 }, { lanternRadius: 2.5 }, { lanternAngle: 20 }, { lanternAngle: 400 }, { lanternAngle: 90.5 }, { mass: 0 }, { mass: 11 }]) {
    assert.throws(() => parseAcm(toArchive((mesa) => {
      mesa.tokens.push({ id: '0123456789abcdef', name: 'A', x: 1, y: 1, color: '#123456', size: 1, ownerName: 'Jogador', imageAsset: null,
        renderMode: 'circle', rotation: 0, flipX: false, opacity: 1, showName: true, borderColor: '#000000', borderWidth: 1, locked: false, collision: false, lantern: true,
        lanternRadius: 3, lanternAngle: 360, mass: 1, ...invalid });
    })), /lanterna|ângulo|alcance|inválid/iu);
  }
  const overlapping = parseAcm(toArchive((mesa) => {
    const token = (id) => ({ id, name: id, x: 1, y: 1, color: '#123456', size: 1, ownerName: 'Jogador', imageAsset: null,
      renderMode: 'circle', rotation: 0, flipX: false, opacity: 1, showName: true, borderColor: '#000000', borderWidth: 1, locked: false, collision: true, lantern: false,
      lanternRadius: 3, lanternAngle: 360, mass: 1 });
    mesa.tokens.push(token('0123456789abcdef'), token('fedcba9876543210'));
  }));
  assert.equal(overlapping.tokens.length, 2, 'ACM antigo com tokens empilhados continua abrindo');
});

test('ACM v2 a v5 continuam carregando e reexportam em v6', () => {
  for (const version of [2, 3, 4, 5]) {
    const legacyVision = version <= 3;
    const mask = paintFogCell(createFogMask(), 4, 5, true);
    const token = {
      id: '0123456789abcdef', name: 'Antigo', x: 2, y: 3, color: '#123456', size: 1, ownerName: 'Jogador', imageAsset: null,
      renderMode: 'body', rotation: 45, flipX: true, opacity: 0.5, showName: false, borderColor: '#654321', borderWidth: 2,
      locked: true, collision: false, lantern: true,
      ...(version >= 3 ? { lanternRadius: 5, lanternAngle: 120 } : {}),
    };
    const mesa = {
      version,
      map: { backgroundAsset: null, grid: { cellSize: 48, maxCell: 200 } },
      settings: { snapToGrid: true },
      vision: legacyVision
        ? { fogEnabled: true, mistEnabled: true, revealedMask: mask }
        : {
          fogEnabled: true, fogColor: '#112233', fogOpacity: 0.5, hiddenMask: mask, mistEnabled: true, mistOpacity: 0.4,
          ...(version >= 5 ? { ambientMode: 'noite', ambientLevel: 0.15 } : {}),
        },
      tokens: [token],
      diceButtons: [],
    };
    const metadata = { format: 'ACM', version, exportedAt: new Date().toISOString() };
    const restored = parseAcm(zipSync({ 'mesa.json': strToU8(JSON.stringify(mesa)), 'metadata.json': strToU8(JSON.stringify(metadata)) }));
    assert.equal(restored.vision.fogEnabled, true);
    assert.equal(restored.vision.hiddenMask, legacyVision ? invertFogMask(mask) : mask, `v${version} lê a máscara`);
    assert.equal(isFogCellHidden(restored.vision.hiddenMask, 4, 5), !legacyVision, `v${version} célula 4,5`);
    assert.equal(isFogCellHidden(restored.vision.hiddenMask, 6, 5), legacyVision, `v${version} célula 6,5`);
    assert.equal(restored.vision.fogColor, legacyVision ? '#000000' : '#112233');
    assert.equal(restored.vision.fogOpacity, legacyVision ? 1 : 0.5);
    assert.equal(restored.vision.mistEnabled, true);
    assert.equal(restored.vision.mistOpacity, legacyVision ? 0.3 : 0.4);
    assert.equal(restored.vision.ambientMode, version >= 5 ? 'noite' : 'dia');
    assert.equal(restored.vision.ambientLevel, version >= 5 ? 0.15 : 1);
    assert.deepEqual(restored.walls, []);
    assert.equal(restored.doorsInteractive, false);
    assert.equal(restored.tokens[0].renderMode, 'body');
    assert.equal(restored.tokens[0].rotation, 45);
    assert.equal(restored.tokens[0].lantern, true);
    assert.equal(restored.tokens[0].lanternRadius, version >= 3 ? 5 : 3);
    assert.equal(restored.tokens[0].lanternAngle, version >= 3 ? 120 : 360);
    assert.equal(restored.tokens[0].mass, 1, `v${version} recebe massa padrão`);
    const upgraded = JSON.parse(Buffer.from(unzipSync(require('../lib/acm').createAcm({
      background: null, tokens: restored.tokens, snapToGrid: true, diceButtons: [], vision: restored.vision,
    }))['mesa.json']).toString('utf8'));
    assert.equal(upgraded.version, 14);
    assert.equal(upgraded.maps[0].tokens[0].lanternRadius, version >= 3 ? 5 : 3);
  }
});

test('ACM salva e restaura personagens, fichas e configuração', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room: created } = await createMaster(server);
  const { socket: player, result: joined } = await joinRoom(server, created.roomId, 'Jogador');
  const character = await emit(player, 'personagem:criar', {
    name: 'Aria', image: PNG,
    tokenConfig: { color: '#44aa77', size: 1.5, renderMode: 'body' },
  });
  assert.equal(character.ok, true);
  assert.equal((await emit(player, 'personagem:atualizar', {
    characterId: character.characterId,
    fields: [{ key: 'forca', label: 'Força', type: 'number', value: 3 }],
    inventory: [{ name: 'Corda', quantity: 2, description: '10 m' }],
    diceButtons: [{ name: 'Ataque', formula: '1d20+3' }],
  })).ok, true);
  const handout = await emit(master, 'handout:criar', { name: 'Pista', image: PNG });
  assert.equal(handout.ok, true);
  const mapInstance = await emit(master, 'handout:instancia:criar', {
    handoutId: handout.handoutId, x: 20, y: 20, width: 6, height: 6,
  });
  assert.equal(mapInstance.ok, true);
  assert.equal((await emit(master, 'handout:instancia:atualizar', {
    instanceId: mapInstance.instanceId, locked: true, hidden: true,
  })).ok, true);
  const placed = await emit(player, 'personagem:token', { characterId: character.characterId, action: 'place', x: 40, y: 40 });
  assert.equal(placed.ok, true);
  assert.equal((await emit(master, 'personagem:config', { allowPlayerCreate: false })).ok, true);
  const state = await server.importAcm(master.id, await server.exportAcm(master.id));
  assert.equal(state.characters.length, 1);
  assert.equal(state.characters[0].name, 'Aria');
  assert.equal(state.characters[0].fields[0].value, 3);
  assert.equal(state.characters[0].ownerId, joined.state.meuMemberId);
  assert.match(state.characters[0].image, /^\/assets\//u);
  assert.deepEqual(state.characters[0].tokenConfig, { color: '#44AA77', size: 1.5, renderMode: 'body' });
  assert.equal(state.characters[0].tokenId, placed.tokenId, 'associação personagem-token persiste');
  assert.match(state.tokens.find((token) => token.id === placed.tokenId).image, /^\/assets\//u);
  assert.deepEqual(state.characters[0].inventory.map((item) => [item.name, item.quantity]), [['Corda', 2]]);
  assert.equal(state.characters[0].diceButtons[0].formula, '1d20+3');
  assert.equal(state.handouts.length, 1);
  assert.equal(state.handouts[0].name, 'Pista');
  assert.match(state.handouts[0].image, /^\/assets\//u);
  assert.equal(state.handoutInstances.length, 1);
  assert.equal(state.handoutInstances[0].width, 6);
  assert.equal(state.handoutInstances[0].handoutId, handout.handoutId);
  assert.equal(state.handoutInstances[0].locked, true);
  assert.equal(state.handoutInstances[0].hidden, true);
  assert.deepEqual(state.characterConfig, { allowPlayerCreate: false, allowOwnerEdit: true });
  master.close();
  player.close();
});

test('ACM valida assinaturas reais das imagens e rejeita fórmulas de dados inválidas', () => {
  const valid = parseAcm(require('../lib/acm').createAcm({
    background: PNG,
    tokens: [],
    snapToGrid: true,
    diceButtons: [{ id: '6f6f3f75-c231-4f34-a3fc-0784b0f3c176', name: 'Ataque', formula: '1d20+5', description: '', enabled: true }],
  }));
  assert.equal(valid.background, PNG);
  assert.throws(() => require('../lib/acm').createAcm({ background: 'data:image/png;base64,AAAA', tokens: [], snapToGrid: true }), /conteúdo|imagem inválida/iu);
  assert.throws(() => require('../lib/acm').createAcm({
    background: PNG,
    tokens: [],
    snapToGrid: true,
    diceButtons: [{ id: '6f6f3f75-c231-4f34-a3fc-0784b0f3c176', name: 'Invalido', formula: '1d20; process.exit()', description: '', enabled: true }],
  }), /Comando|inválido|Use \/r/iu);
});

test('ACM rejeita conteúdo ZIP declarado acima do limite antes de descompactar', () => {
  const archive = Buffer.from(require('../lib/acm').createAcm({ background: PNG, tokens: [], snapToGrid: true }));
  const end = archive.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  let offset = archive.readUInt32LE(end + 16);
  const centralEnd = offset + archive.readUInt32LE(end + 12);
  let patched = false;
  while (offset < centralEnd) {
    const nameLength = archive.readUInt16LE(offset + 28);
    const extraLength = archive.readUInt16LE(offset + 30);
    const commentLength = archive.readUInt16LE(offset + 32);
    const name = archive.toString('ascii', offset + 46, offset + 46 + nameLength);
    if (name === 'mapa/fundo.png') {
      archive.writeUInt32LE(20 * 1024 * 1024 + 1, offset + 24);
      patched = true;
      break;
    }
    offset += 46 + nameLength + extraLength + commentLength;
  }
  assert.equal(patched, true);
  assert.throws(() => parseAcm(archive), /limite|excede/u);
});

test('apenas o Mestre pode exportar ou importar ACM', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Jogador');
  const archive = await server.exportAcm(master.id);
  await assert.rejects(server.exportAcm(player.id), /Mestre/u);
  await assert.rejects(server.importAcm(player.id, archive), /Mestre/u);
  master.close();
  player.close();
});

test('ACM v6 carrega portas antigas com defaults físicos', () => {
  const mesa = {
    version: 6,
    map: { backgroundAsset: null, grid: { cellSize: 48, maxCell: 200 } },
    settings: { snapToGrid: true, doorsInteractive: true },
    vision: {
      fogEnabled: false, fogColor: '#000000', fogOpacity: 1, hiddenMask: createFogMask(),
      mistEnabled: false, mistOpacity: 0.3, ambientMode: 'dia', ambientLevel: 1,
    },
    tokens: [],
    diceButtons: [],
    walls: [{ id: '0123456789abcdef', kind: 'porta', x1: 1, y1: 1, x2: 3, y2: 1, thickness: 0.15, open: true }],
  };
  const metadata = { format: 'ACM', version: 6, exportedAt: new Date().toISOString() };
  const restored = parseAcm(zipSync({ 'mesa.json': strToU8(JSON.stringify(mesa)), 'metadata.json': strToU8(JSON.stringify(metadata)) }));
  assert.equal(restored.doorsInteractive, true);
  assert.deepEqual({
    kind: restored.walls[0].kind, open: restored.walls[0].open, hinge: restored.walls[0].hinge,
    openDirection: restored.walls[0].openDirection, openAngle: restored.walls[0].openAngle, autoOpen: restored.walls[0].autoOpen,
  }, { kind: 'porta', open: true, hinge: 'start', openDirection: 1, openAngle: 90, autoOpen: false });
});

test('ACM v11 mantém compatibilidade e migra handout revelado para a mesa', () => {
  const handoutId = 'aaaaaaaaaaaaaaaa';
  const imageAsset = `handouts/${handoutId}.png`;
  const mesa = {
    version: 11,
    map: { backgroundAsset: null, grid: { cellSize: 48, maxCell: 200 } },
    settings: { snapToGrid: true, doorsInteractive: false },
    vision: {
      fogEnabled: false, fogColor: '#000000', fogOpacity: 1, hiddenMask: createFogMask(),
      mistEnabled: false, mistOpacity: 0.3, ambientMode: 'dia', ambientLevel: 1,
    },
    walls: [],
    characters: [],
    characterConfig: { allowPlayerCreate: true, allowOwnerEdit: true },
    handouts: [{
      id: handoutId, title: 'Pista antiga', description: '', text: 'Nota',
      imageAsset, revealed: true, onTable: true,
    }],
    tokens: [],
    diceButtons: [],
  };
  const legacy = zipSync({
    'mesa.json': strToU8(JSON.stringify(mesa)),
    'metadata.json': strToU8(JSON.stringify({ format: 'ACM', version: 11, exportedAt: new Date().toISOString() })),
    [imageAsset]: Buffer.from(PNG.slice(PNG.indexOf(',') + 1), 'base64'),
  });
  const restored = parseAcm(legacy);
  assert.equal(restored.handouts[0].name, 'Pista antiga');
  assert.equal(restored.handouts[0].image, PNG);
  assert.equal(restored.handoutInstances.length, 1);
  assert.equal(restored.handoutInstances[0].locked, false);
  assert.equal(restored.handoutInstances[0].hidden, false);
  assert.equal(JSON.parse(Buffer.from(unzipSync(createAcm(restored))['mesa.json']).toString('utf8')).version, 14);
});

test('ACM preserva imagens de 20 MiB em todas as categorias e rejeita 20 MiB + 1 byte', () => {
  const image = makePng(MAX_IMAGE_BYTES);
  const tokenId = '0123456789abcdef';
  const characterId = 'fedcba9876543210';
  const handoutId = 'aaaaaaaaaaaaaaaa';
  const itemId = 'bbbbbbbbbbbb';
  // Two archives keep each compressed file under the 100 MiB limit while
  // still round-tripping an exact 20 MiB image in every category.
  const mapAndToken = createAcm({
    background: image,
    snapToGrid: true,
    tokens: [{
      id: tokenId, name: 'Token', x: 2, y: 3, color: '#123456', size: 1, ownerName: 'Mestre', image,
    }],
    characters: [{ id: characterId, name: 'Personagem', image }],
  });
  const restoredMap = parseAcm(mapAndToken);
  assert.equal(restoredMap.background, image);
  assert.equal(restoredMap.tokens[0].image, image);
  assert.equal(restoredMap.characters[0].image, image);

  const inventoryAndHandout = createAcm({
    background: null,
    snapToGrid: true,
    tokens: [],
    characters: [{ id: characterId, name: 'Personagem', inventory: [makeItem(itemId, image)] }],
    handouts: [{ id: handoutId, name: 'Pista', note: '', image }],
  });
  const restoredHandouts = parseAcm(inventoryAndHandout);
  assert.equal(restoredHandouts.characters[0].inventory[0].image, image);
  assert.equal(restoredHandouts.handouts[0].image, image);

  const oversized = makePng(MAX_IMAGE_BYTES + 1);
  assert.throws(() => createAcm({ background: oversized, tokens: [], snapToGrid: true }), /20 MiB/u);
  assert.throws(() => createAcm({
    background: null, snapToGrid: true,
    tokens: [{ id: tokenId, name: 'Token', x: 2, y: 3, color: '#123456', size: 1, ownerName: 'Mestre', image: oversized }],
  }), /20 MiB/u);
  assert.throws(() => createAcm({
    background: null, snapToGrid: true, tokens: [],
    characters: [{ id: characterId, name: 'Personagem', image: oversized }],
  }), /20 MiB/u);
  assert.throws(() => createAcm({
    background: null, snapToGrid: true, tokens: [],
    characters: [{ id: characterId, name: 'Personagem', inventory: [makeItem(itemId, oversized)] }],
  }), /20 MiB/u);
  assert.throws(() => createAcm({
    background: null, snapToGrid: true, tokens: [],
    handouts: [{ id: handoutId, name: 'Pista', note: '', image: oversized }],
  }), /20 MiB/u);
});

test('ACM aceita mesa.json acima do antigo teto de 256 KiB sem ultrapassar o limite de conteúdo', () => {
  const fields = Array.from({ length: 60 }, (_, index) => ({
    key: `nota_${String(index).padStart(2, '0')}`,
    label: `Anotação extensa ${index}`,
    type: 'longtext',
    value: 'x'.repeat(5000),
  }));
  const archive = createAcm({
    background: null,
    tokens: [],
    snapToGrid: true,
    characters: [{ id: 'fedcba9876543210', name: 'Personagem', fields }],
  });
  const mesaJson = unzipSync(archive)['mesa.json'];
  assert.ok(mesaJson.length > 256 * 1024);
  assert.ok(mesaJson.length < 64 * MIB);
  const restored = parseAcm(archive);
  assert.equal(restored.characters[0].fields.length, 60);
  assert.equal(restored.characters[0].fields[59].value.length, 5000);
});

test('ACM importa próximo do teto compacto e não exporta um arquivo acima de 100 MiB', { timeout: 180_000 }, () => {
  let archiveSize;
  {
    const background = makePng(20 * MIB, true);
    const tokenImage = makePng(20 * MIB, true);
    const characterImage = makePng(20 * MIB, true);
    const handoutImage = makePng(20 * MIB, true);
    const itemImage = makePng(19 * MIB, true);
    const args = {
      background,
      snapToGrid: true,
      tokens: [{
        id: '0123456789abcdef', name: 'Token', x: 2, y: 3, color: '#123456', size: 1, ownerName: 'Mestre', image: tokenImage,
      }],
      characters: [{
        id: 'fedcba9876543210', name: 'Personagem', image: characterImage,
        inventory: [makeItem('bbbbbbbbbbbb', itemImage)],
      }],
      handouts: [{ id: 'aaaaaaaaaaaaaaaa', name: 'Pista', note: '', image: handoutImage }],
    };
    let archive = createAcm(args);
    archiveSize = archive.length;
    assert.ok(archiveSize > 95 * MIB, `arquivo próximo do teto: ${archiveSize} bytes`);
    assert.ok(archiveSize <= MAX_ARCHIVE_BYTES);

    let restored = parseAcm(archive);
    assert.equal(sha256DataUrl(restored.background), sha256DataUrl(background));
    assert.equal(sha256DataUrl(restored.tokens[0].image), sha256DataUrl(tokenImage));
    assert.equal(sha256DataUrl(restored.characters[0].image), sha256DataUrl(characterImage));
    assert.equal(sha256DataUrl(restored.characters[0].inventory[0].image), sha256DataUrl(itemImage));
    assert.equal(sha256DataUrl(restored.handouts[0].image), sha256DataUrl(handoutImage));
    restored = null;
    archive = null;

    const additionalItemImage = makePng(MIB, true);
    assert.throws(() => createAcm({
      ...args,
      characters: [{
        ...args.characters[0],
        inventory: [...args.characters[0].inventory, makeItem('cccccccccccc', additionalItemImage)],
      }],
    }), /100 MiB/u);
  }
  assert.ok(archiveSize <= MAX_ARCHIVE_BYTES);
});

test('ACM bloqueia entrada acima de 100 MiB compactados', () => {
  const oversized = Buffer.alloc(MAX_ARCHIVE_BYTES + 1);
  assert.throws(() => parseAcm(oversized), /100 MiB/u);
});

test('limite de 256 MiB descompactados é independente do ZIP compacto', () => {
  assert.equal(MAX_ARCHIVE_CONTENT_BYTES, 256 * MIB);
  const nearLimit = makeDeclaredContentArchive([
    ...Array(12).fill(20 * MIB),
    15 * MIB,
  ]);
  assert.equal(inspectZip(nearLimit).size, 15, '255 MiB de imagens mais os dois manifestos cabem');

  const aboveLimit = makeDeclaredContentArchive(Array(13).fill(20 * MIB));
  assert.throws(() => parseAcm(aboveLimit), /256 MiB/u);
  assert.ok(nearLimit.length < 2 * MIB, 'os dados repetidos ficam compactos; tamanho descompactado é outra proteção');
});

test('exportação aceita exatamente 503 entradas ZIP e recusa 504', () => {
  const archive = makeInventoryArchive(501);
  assert.equal(inspectZip(archive).size, MAX_ARCHIVE_ENTRIES);
  const restored = parseAcm(archive);
  assert.equal(restored.characters.reduce((count, character) => count + character.inventory.length, 0), 501);
  assert.throws(() => makeInventoryArchive(502), /503 entradas ZIP/u);

  const oversizedEntries = { 'mesa.json': strToU8('{}'), 'metadata.json': strToU8('{}') };
  const smallPng = Buffer.from(PNG.slice(PNG.indexOf(',') + 1), 'base64');
  for (let index = 0; index < 502; index += 1) {
    oversizedEntries[`tokens/${(index + 1).toString(16).padStart(16, '0')}.png`] = smallPng;
  }
  assert.throws(() => parseAcm(Buffer.from(zipSync(oversizedEntries))), /503 entradas ZIP/u);
});

test('Socket.IO recebe imagens de 20 MiB em tokens e handouts com envelope abaixo de 32 MiB', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room } = await createMaster(server);
  const { socket: player } = await joinRoom(server, room.roomId, 'Jogador');
  const roomState = server.rooms.get(room.roomId);
  const image = makePng(MAX_IMAGE_BYTES);
  const maxSocketBytes = server.io.engine.opts.maxHttpBufferSize;
  const serializedPacketBytes = Buffer.byteLength(
    `420${JSON.stringify(['token:atualizar', { tokenId: '0123456789abcdef', image }])}`,
  ) + 16; // Engine.IO/transport framing and the ACK envelope.
  assert.equal(maxSocketBytes, 32 * MIB);
  assert.ok(serializedPacketBytes < maxSocketBytes);
  assert.ok(serializedPacketBytes > maxSocketBytes * 0.8, 'a transmissão exercita o limite real, não apenas um payload pequeno');

  const createdToken = await emit(player, 'token:add', { name: 'Token grande', x: 2, y: 3, color: '#123456' });
  assert.equal(createdToken.ok, true);
  const hasAssetImage = (state, id) => state.tokens.some((token) => token.id === id && token.image?.startsWith('/assets/'));
  const waitMasterToken = waitForSocketState(
    master, (state) => hasAssetImage(state, createdToken.tokenId),
    'Mestre não recebeu o token de 20 MiB',
  );
  const waitPlayerToken = waitForSocketState(
    player, (state) => hasAssetImage(state, createdToken.tokenId),
    'Jogador não recebeu o próprio token de 20 MiB',
  );
  let waitPlayerHandout;
  try {
    const ack = await withTimeout(
      emit(player, 'token:atualizar', { tokenId: createdToken.tokenId, image }),
      30_000,
      'Upload Socket.IO do token de 20 MiB expirou',
    );
    assert.equal(ack.ok, true);
    assert.equal(roomState.tokens.get(createdToken.tokenId).image, image);
    assert.equal(roomState.tokenImageBytes, MAX_IMAGE_BYTES, 'não há limite agregado menor para imagens de token');
    await Promise.all([waitMasterToken.promise, waitPlayerToken.promise]);

    waitPlayerHandout = waitForSocketState(
      player,
      (state) => state.handoutAssets.some((asset) => asset.name === 'Pista grande' && asset.image?.startsWith('/assets/')),
      'Jogador não recebeu a imagem de handout de 20 MiB colocada no mapa',
    );
    const handout = await withTimeout(
      emit(master, 'handout:criar', { name: 'Pista grande', image }),
      30_000,
      'Upload Socket.IO do handout de 20 MiB expirou',
    );
    assert.equal(handout.ok, true);
    assert.equal(roomState.handouts.get(handout.handoutId).image, image);
    assert.equal(roomState.handoutImageBytes, MAX_IMAGE_BYTES);
    const placed = await emit(master, 'handout:instancia:criar', {
      handoutId: handout.handoutId, x: 20, y: 20, width: 6, height: 6,
    });
    assert.equal(placed.ok, true);
    assert.equal((await waitPlayerHandout.promise).handoutAssets[0].name, 'Pista grande');
  } finally {
    waitMasterToken.cleanup();
    waitPlayerToken.cleanup();
    waitPlayerHandout?.cleanup();
    master.close();
    player.close();
  }
});
