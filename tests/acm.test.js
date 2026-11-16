'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { unzipSync, zipSync, strToU8 } = require('fflate');
const { createMaster, emit, joinRoom, startTestServer } = require('./helpers');
const { parseAcm } = require('../lib/acm');
const { createFogMask, isFogCellRevealed, paintFogCell } = require('../lib/vision');

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXXcAAAAASUVORK5CYII=';

test('ACM salva e restaura fundo, imagens, tokens, posições, grade e botões sem estado de sessão', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room: createdRoom } = await createMaster(server, 'Mestre', 'senha reservada');
  const room = server.rooms.get(createdRoom.roomId);
  const { socket: player, result: joined } = await joinRoom(server, createdRoom.roomId, 'Jogador', 'senha reservada');
  await emit(master, 'fundo:definir', { dataUrl: PNG });
  await emit(master, 'mapa:modo', { snapToGrid: false });
  await emit(master, 'visao:configurar', { fogEnabled: true, mistEnabled: true });
  await emit(master, 'visao:fog:pintar', { x: 8, y: 9, revealed: true });
  const created = await emit(player, 'token:add', { name: 'Feiticeiro', x: 7.25, y: 8.5, size: 1.5, color: '#aabbcc' });
  await emit(player, 'token:atualizar', { tokenId: created.tokenId, image: PNG });
  await emit(player, 'token:atualizar', { tokenId: created.tokenId, renderMode: 'body', rotation: 123.45, flipX: true,
    opacity: 0.6, showName: false, borderColor: '#abcdef', borderWidth: 4.5 });
  await emit(master, 'token:atualizar', { tokenId: created.tokenId, locked: true, collision: true, lantern: true });
  const button = await emit(master, 'dados:botao:salvar', {
    name: 'Ataque de Espada', formula: '1d20+5', description: 'Golpe principal', enabled: true,
  });
  await emit(player, 'dados:metodo', { method: 'vida-real' });

  const archive = server.exportAcm(master.id);
  const files = unzipSync(archive);
  const mesa = JSON.parse(Buffer.from(files['mesa.json']).toString('utf8'));
  assert.equal(mesa.version, 2);
  assert.equal(JSON.parse(Buffer.from(files['metadata.json']).toString('utf8')).version, 2);
  assert.equal(mesa.settings.snapToGrid, false);
  assert.deepEqual(mesa.map.grid, { cellSize: 48, maxCell: 200 });
  assert.equal(mesa.map.backgroundAsset, 'mapa/fundo.png');
  assert.deepEqual(mesa.vision, { fogEnabled: true, mistEnabled: true, revealedMask: paintFogCell(createFogMask(), 8, 9, true) });
  assert.deepEqual(mesa.tokens[0], {
    id: created.tokenId, name: 'Feiticeiro', x: 7.25, y: 8.5, color: '#AABBCC', size: 1.5,
    ownerName: 'Jogador', imageAsset: `tokens/${created.tokenId}.png`,
    renderMode: 'body', rotation: 123.45, flipX: true, opacity: 0.6, showName: false,
    borderColor: '#ABCDEF', borderWidth: 4.5, locked: true, collision: true, lantern: true,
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
  room.fog = { enabled: false, revealedMask: createFogMask() };
  room.mistEnabled = false;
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
  assert.equal(isFogCellRevealed(state.fog.revealedMask, 8, 9), true);
  assert.equal(state.tokens[0].ownerId, joined.state.meuMemberId);
  assert.deepEqual({ renderMode: state.tokens[0].renderMode, rotation: state.tokens[0].rotation, flipX: state.tokens[0].flipX,
    opacity: state.tokens[0].opacity, showName: state.tokens[0].showName, borderColor: state.tokens[0].borderColor,
    borderWidth: state.tokens[0].borderWidth, locked: state.tokens[0].locked, collision: state.tokens[0].collision,
    lantern: state.tokens[0].lantern }, {
    renderMode: 'body', rotation: 123.45, flipX: true, opacity: 0.6, showName: false,
    borderColor: '#ABCDEF', borderWidth: 4.5, locked: true, collision: true, lantern: true,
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

test('ACM v2 com visão inválida é rejeitado sem substituir a sala atual', async (t) => {
  const server = await startTestServer(t);
  const { socket: master, room: created } = await createMaster(server);
  const room = server.rooms.get(created.roomId);
  const token = await emit(master, 'token:add', { name: 'Atual', x: 7, y: 8, color: '#33aa77' });
  await emit(master, 'visao:configurar', { fogEnabled: true, mistEnabled: true });
  await emit(master, 'visao:fog:pintar', { x: 7, y: 8, revealed: true });
  const previous = { token: { ...room.tokens.get(token.tokenId) }, fog: { ...room.fog }, mistEnabled: room.mistEnabled };
  const entries = unzipSync(server.exportAcm(master.id));
  const mesa = JSON.parse(Buffer.from(entries['mesa.json']).toString('utf8'));
  mesa.vision.revealedMask = 'AAAA';
  entries['mesa.json'] = strToU8(JSON.stringify(mesa));
  assert.throws(() => server.importAcm(master.id, zipSync(entries)), /máscara|inválida/u);
  assert.deepEqual(room.tokens.get(token.tokenId), previous.token);
  assert.deepEqual(room.fog, previous.fog);
  assert.equal(room.mistEnabled, previous.mistEnabled);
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
  assert.deepEqual(restored.vision, { fogEnabled: false, mistEnabled: false, revealedMask: createFogMask() });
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
  assert.equal(upgradedMesa.version, 2);
  assert.equal(upgradedMesa.vision.fogEnabled, false);
  assert.equal(upgradedMesa.tokens[0].renderMode, 'circle');
});

test('importar ACM v1 preserva compatibilidade e exporta a próxima gravação em v2', async (t) => {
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
  assert.equal(state.tokens[0].locked, false);
  const upgraded = unzipSync(server.exportAcm(master.id));
  assert.equal(JSON.parse(Buffer.from(upgraded['mesa.json']).toString('utf8')).version, 2);
  master.close();
  assert.equal(server.rooms.get(room.roomId).tokens.get('0123456789abcdef').lantern, false);
});

test('ACM v2 rejeita máscara e propriedades inválidas e colisões arquivadas', () => {
  const { createAcm } = require('../lib/acm');
  const base = createAcm({ background: null, tokens: [], snapToGrid: true, vision: { fogEnabled: false, mistEnabled: false, revealedMask: createFogMask() } });
  const toArchive = (mutate) => {
    const entries = unzipSync(base);
    const mesa = JSON.parse(Buffer.from(entries['mesa.json']).toString('utf8'));
    mutate(mesa);
    entries['mesa.json'] = strToU8(JSON.stringify(mesa));
    return zipSync(entries);
  };
  assert.throws(() => parseAcm(toArchive((mesa) => { mesa.vision.revealedMask = 'AAAA'; })), /máscara|inválida/u);
  assert.throws(() => parseAcm(toArchive((mesa) => {
    mesa.tokens.push({ id: '0123456789abcdef', name: 'A', x: 1, y: 1, color: '#123456', size: 1, ownerName: 'Jogador', imageAsset: null,
      renderMode: 'circle', rotation: null, flipX: false, opacity: 1, showName: true, borderColor: '#000000', borderWidth: 1, locked: false, collision: false, lantern: false });
  })), /rotação|inválida/u);
  assert.throws(() => parseAcm(toArchive((mesa) => {
    mesa.tokens.push({ id: '0123456789abcdef', name: 'A', x: 1, y: 1, color: '#123456', size: 1, ownerName: 'Jogador', imageAsset: null,
      renderMode: 'body', rotation: 361, flipX: false, opacity: 1, showName: true, borderColor: '#000000', borderWidth: 1, locked: false, collision: false, lantern: false });
  })), /rotação|inválida/u);
  assert.throws(() => parseAcm(toArchive((mesa) => {
    const token = (id) => ({ id, name: id, x: 1, y: 1, color: '#123456', size: 1, ownerName: 'Jogador', imageAsset: null,
      renderMode: 'circle', rotation: 0, flipX: false, opacity: 1, showName: true, borderColor: '#000000', borderWidth: 1, locked: false, collision: true, lantern: false });
    mesa.tokens.push(token('0123456789abcdef'), token('fedcba9876543210'));
  })), /colis|sobrepos/u);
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
      archive.writeUInt32LE(5 * 1024 * 1024 + 1, offset + 24);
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
