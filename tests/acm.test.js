'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { unzipSync, zipSync, strToU8 } = require('fflate');
const { createMaster, emit, joinRoom, startTestServer } = require('./helpers');
const { parseAcm } = require('../lib/acm');
const { createFogMask, invertFogMask, isFogCellHidden, paintFogCell } = require('../lib/vision');

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXXcAAAAASUVORK5CYII=';

test('ACM salva e restaura fundo, imagens, tokens, posições, grade e botões sem estado de sessão', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room: createdRoom } = await createMaster(server, 'Mestre', 'senha reservada');
  const room = server.rooms.get(createdRoom.roomId);
  const { socket: player, result: joined } = await joinRoom(server, createdRoom.roomId, 'Jogador', 'senha reservada');
  await emit(master, 'fundo:definir', { dataUrl: PNG });
  await emit(master, 'mapa:modo', { snapToGrid: false });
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

  const archive = server.exportAcm(master.id);
  const files = unzipSync(archive);
  const mesa = JSON.parse(Buffer.from(files['mesa.json']).toString('utf8'));
  assert.equal(mesa.version, 12);
  assert.equal(JSON.parse(Buffer.from(files['metadata.json']).toString('utf8')).version, 12);
  assert.equal(mesa.settings.snapToGrid, false);
  assert.equal(mesa.settings.doorsInteractive, true);
  assert.deepEqual(mesa.walls, [
    { id: wall.wallId, kind: 'parede', x1: 10, y1: 10, x2: 14, y2: 10, thickness: 0.2, open: false, hinge: 'start', openDirection: 1, openAngle: 90, autoOpen: false },
    { id: door.wallId, kind: 'porta', x1: 14, y1: 10, x2: 16, y2: 10, thickness: 0.1, open: false, hinge: 'end', openDirection: -1, openAngle: 120, autoOpen: true },
  ]);
  assert.deepEqual(mesa.map.grid, { cellSize: 48, maxCell: 200 });
  assert.equal(mesa.map.backgroundAsset, 'mapa/fundo.png');
  assert.deepEqual(mesa.vision, {
    fogEnabled: true, fogColor: '#102030', fogOpacity: 0.75,
    hiddenMask: paintFogCell(createFogMask(), 8, 9, true), mistEnabled: true, mistOpacity: 0.4,
    ambientMode: 'noite', ambientLevel: 0.15,
  });
  assert.deepEqual(mesa.tokens[0], {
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
  for (const secret of ['senha reservada', 'sessionToken', 'passwordHash', 'voiceMembers', 'linkPublico', 'diceMethod', 'ownerId']) {
    assert.equal(Buffer.from(files['mesa.json']).toString('utf8').includes(secret), false, `ACM excludes ${secret}`);
  }

  const masterSession = server.sessions.get(master.auth.sessionToken);
  const oldHash = Buffer.from(room.passwordHash);
  room.background = null;
  room.tokens.clear();
  room.tokenImageBytes = 0;
  room.snapToGrid = true;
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
      if (state.fundo !== PNG || state.tokens[0]?.image !== PNG || state.diceButtons[0]?.id !== button.buttonId) return;
      clearTimeout(timer);
      player.off('sala:estado', handler);
      resolve(state);
    };
    player.on('sala:estado', handler);
  });
  const state = server.importAcm(master.id, archive);
  assert.equal(state.snapToGrid, false);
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
  assert.equal(late.result.state.fundo, PNG);
  assert.equal(late.result.state.tokens[0].image, PNG);
  assert.equal(late.result.state.diceButtons[0].id, button.buttonId);
  assert.equal(late.result.state.fog.enabled, true);
  assert.equal(late.result.state.mistEnabled, true);
  assert.equal(late.result.state.mistOpacity, 0.4);
  assert.equal(late.result.state.tokens[0].lantern, true);
  master.close();
  player.close();
  late.socket.close();
});

test('ACM inválido ou corrompido é rejeitado antes de substituir o estado atual', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room: createdRoom } = await createMaster(server);
  const room = server.rooms.get(createdRoom.roomId);
  const token = await emit(master, 'token:add', { name: 'Atual', x: 3, y: 4, color: '#33aa77' });
  const archive = server.exportAcm(master.id);
  const before = { tokens: [...room.tokens.values()].map((item) => ({ ...item })), background: room.background, snapToGrid: room.snapToGrid };
  assert.throws(() => server.importAcm(master.id, Buffer.from('not a zip')), /ACM|inválido|corrompido/u);
  const corrupt = Buffer.from(archive);
  const end = corrupt.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  const centralOffset = corrupt.readUInt32LE(end + 16);
  corrupt[centralOffset + 16] ^= 0xff;
  assert.throws(() => server.importAcm(master.id, corrupt), /corrompido|inválido/u);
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
  const entries = unzipSync(server.exportAcm(master.id));
  const mesa = JSON.parse(Buffer.from(entries['mesa.json']).toString('utf8'));
  mesa.vision.hiddenMask = 'AAAA';
  entries['mesa.json'] = strToU8(JSON.stringify(mesa));
  assert.throws(() => server.importAcm(master.id, zipSync(entries)), /máscara|inválida/u);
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
  assert.equal(upgradedMesa.version, 12);
  assert.equal(upgradedMesa.vision.fogEnabled, false);
  assert.equal(upgradedMesa.tokens[0].renderMode, 'circle');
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
  const state = server.importAcm(master.id, old);
  assert.equal(state.fog.enabled, false);
  assert.equal(state.mistEnabled, false);
  assert.equal(state.mistOpacity, 0.3);
  assert.equal(state.tokens[0].locked, false);
  const upgraded = unzipSync(server.exportAcm(master.id));
  assert.equal(JSON.parse(Buffer.from(upgraded['mesa.json']).toString('utf8')).version, 12);
  master.close();
  assert.equal(server.rooms.get(room.roomId).tokens.get('0123456789abcdef').lantern, false);
});

test('ACM v4 rejeita máscara e propriedades inválidas e colisões arquivadas', () => {
  const { createAcm } = require('../lib/acm');
  const base = createAcm({ background: null, tokens: [], snapToGrid: true, vision: { fogEnabled: false, mistEnabled: false, hiddenMask: createFogMask() } });
  const toArchive = (mutate) => {
    const entries = unzipSync(base);
    const mesa = JSON.parse(Buffer.from(entries['mesa.json']).toString('utf8'));
    mutate(mesa);
    entries['mesa.json'] = strToU8(JSON.stringify(mesa));
    return zipSync(entries);
  };
  assert.throws(() => parseAcm(toArchive((mesa) => { mesa.vision.hiddenMask = 'AAAA'; })), /máscara|inválida/u);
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
    assert.equal(upgraded.version, 12);
    assert.equal(upgraded.tokens[0].lanternRadius, version >= 3 ? 5 : 3);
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
  assert.equal((await emit(master, 'handout:instancia:criar', {
    handoutId: handout.handoutId, x: 20, y: 20, width: 6, height: 6,
  })).ok, true);
  const placed = await emit(player, 'personagem:token', { characterId: character.characterId, action: 'place', x: 40, y: 40 });
  assert.equal(placed.ok, true);
  assert.equal((await emit(master, 'personagem:config', { allowPlayerCreate: false })).ok, true);
  const state = server.importAcm(master.id, server.exportAcm(master.id));
  assert.equal(state.characters.length, 1);
  assert.equal(state.characters[0].name, 'Aria');
  assert.equal(state.characters[0].fields[0].value, 3);
  assert.equal(state.characters[0].ownerId, joined.state.meuMemberId);
  assert.equal(state.characters[0].image, PNG);
  assert.deepEqual(state.characters[0].tokenConfig, { color: '#44AA77', size: 1.5, renderMode: 'body' });
  assert.equal(state.characters[0].tokenId, placed.tokenId, 'associação personagem-token persiste');
  assert.equal(state.tokens.find((token) => token.id === placed.tokenId).image, PNG);
  assert.deepEqual(state.characters[0].inventory.map((item) => [item.name, item.quantity]), [['Corda', 2]]);
  assert.equal(state.characters[0].diceButtons[0].formula, '1d20+3');
  assert.equal(state.handouts.length, 1);
  assert.equal(state.handouts[0].name, 'Pista');
  assert.equal(state.handouts[0].image, PNG);
  assert.equal(state.handoutInstances.length, 1);
  assert.equal(state.handoutInstances[0].width, 6);
  assert.equal(state.handoutInstances[0].handoutId, handout.handoutId);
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
  const archive = server.exportAcm(master.id);
  assert.throws(() => server.exportAcm(player.id), /Mestre/u);
  assert.throws(() => server.importAcm(player.id, archive), /Mestre/u);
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
