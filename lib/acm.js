'use strict';

const { zipSync, unzipSync, strToU8 } = require('fflate');
const { CELL_SIZE, MAX_CELL, cellPoint } = require('./board-camera');
const { createFogMask, decodeFogMask } = require('./vision');
const { tokensOverlap } = require('./token-collision');
const {
  MAX_IMAGE_BYTES,
  MAX_TOKEN_IMAGE_BYTES,
  parseDice,
  validateColor,
  validateCoordinates,
  validateImageDataUrl,
  validateName,
  validateTokenName,
  validateTokenBoolean,
  validateTokenBorderWidth,
  validateTokenOpacity,
  validateTokenRenderMode,
  validateTokenRotation,
  validateTokenSize,
} = require('./validation');

const FORMAT_VERSION = 2;
const MAX_ARCHIVE_BYTES = 10 * 1024 * 1024;
const MAX_ARCHIVE_CONTENT_BYTES = 8 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 103;
const MAX_JSON_BYTES = 256 * 1024;
const MAX_DICE_BUTTONS = 30;
const UUID = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/iu;
const TOKEN_ID = /^[a-f\d]{16}$/iu;
const ASSET_PATH = /^(?:mesa\.json|metadata\.json|mapa\/fundo\.(?:png|jpg|webp)|tokens\/[a-f\d]{16}\.(?:png|jpg|webp))$/iu;
const TOKEN_DEFAULTS = {
  renderMode: 'circle', rotation: 0, flipX: false, opacity: 1, showName: true,
  borderColor: '#141017', borderWidth: 1.5, locked: false, collision: false, lantern: false,
};

function fail(message = 'Arquivo ACM inválido ou corrompido.') {
  throw new Error(message);
}

function assertObject(value, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail(`${label} inválido.`);
}

function assertKeys(value, allowed, required, label) {
  assertObject(value, label);
  if (Object.keys(value).some((key) => !allowed.includes(key)) || required.some((key) => !Object.hasOwn(value, key))) {
    fail(`${label} possui campos inválidos.`);
  }
}

function boundedText(value, label, max, min = 0) {
  if (typeof value !== 'string') fail(`${label} inválido.`);
  const result = value.normalize('NFC').trim();
  const length = Array.from(result).length;
  if (length < min || length > max || /[\u0000-\u001f\u007f]/u.test(result)) fail(`${label} inválido.`);
  return result;
}

function mimeExtension(dataUrl) {
  const mime = /^data:image\/(png|jpeg|webp);base64,/iu.exec(dataUrl)?.[1]?.toLowerCase();
  return mime === 'jpeg' ? 'jpg' : mime;
}

function imageBytes(dataUrl, maxBytes) {
  if (!dataUrl) return null;
  const validated = validateImageDataUrl(dataUrl, maxBytes);
  return Buffer.from(validated.slice(validated.indexOf(',') + 1), 'base64');
}

function imageDataUrl(bytes, extension, maxBytes) {
  const mime = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' }[extension];
  if (!mime || !Buffer.isBuffer(bytes) || bytes.length > maxBytes) fail('Imagem do arquivo ACM inválida ou acima do limite.');
  return validateImageDataUrl(`data:${mime};base64,${bytes.toString('base64')}`, maxBytes);
}

function crc32(bytes) {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  return (crc ^ -1) >>> 0;
}

function inspectZip(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 22 || bytes.length > MAX_ARCHIVE_BYTES) fail('O arquivo ACM está vazio ou excede 10 MB.');
  let end = -1;
  for (let offset = bytes.length - 22; offset >= Math.max(0, bytes.length - 65_557); offset -= 1) {
    if (bytes.readUInt32LE(offset) === 0x06054b50) { end = offset; break; }
  }
  if (end < 0) fail();
  const disk = bytes.readUInt16LE(end + 4);
  const centralDisk = bytes.readUInt16LE(end + 6);
  const diskCount = bytes.readUInt16LE(end + 8);
  const count = bytes.readUInt16LE(end + 10);
  const centralSize = bytes.readUInt32LE(end + 12);
  const centralOffset = bytes.readUInt32LE(end + 16);
  const commentLength = bytes.readUInt16LE(end + 20);
  if (end + 22 + commentLength !== bytes.length || disk || centralDisk || diskCount !== count
    || count < 2 || count > MAX_ARCHIVE_ENTRIES || centralOffset + centralSize !== end
    || centralOffset >= end || centralSize > end) fail();

  const entries = new Map();
  let totalSize = 0;
  let offset = centralOffset;
  for (let index = 0; index < count; index += 1) {
    if (offset + 46 > end || bytes.readUInt32LE(offset) !== 0x02014b50) fail();
    const flags = bytes.readUInt16LE(offset + 8);
    const method = bytes.readUInt16LE(offset + 10);
    const checksum = bytes.readUInt32LE(offset + 16);
    const compressedSize = bytes.readUInt32LE(offset + 20);
    const originalSize = bytes.readUInt32LE(offset + 24);
    const nameLength = bytes.readUInt16LE(offset + 28);
    const extraLength = bytes.readUInt16LE(offset + 30);
    const entryCommentLength = bytes.readUInt16LE(offset + 32);
    const startDisk = bytes.readUInt16LE(offset + 34);
    const localOffset = bytes.readUInt32LE(offset + 42);
    const nextOffset = offset + 46 + nameLength + extraLength + entryCommentLength;
    if (!nameLength || nextOffset > end || startDisk !== 0 || (flags & ~0x0808) || ![0, 8].includes(method)
      || compressedSize === 0xffffffff || originalSize === 0xffffffff || localOffset === 0xffffffff) fail();
    const nameBytes = bytes.subarray(offset + 46, offset + 46 + nameLength);
    if ([...nameBytes].some((byte) => byte < 0x20 || byte > 0x7e)) fail();
    const name = nameBytes.toString('ascii');
    if (!ASSET_PATH.test(name) || entries.has(name)) fail('O arquivo ACM contém um caminho inválido ou repetido.');
    const extraStart = offset + 46 + nameLength;
    for (let cursor = extraStart; cursor < extraStart + extraLength;) {
      if (cursor + 4 > extraStart + extraLength) fail();
      const id = bytes.readUInt16LE(cursor);
      const length = bytes.readUInt16LE(cursor + 2);
      cursor += 4 + length;
      if (cursor > extraStart + extraLength || id === 0x0001) fail();
    }
    const local = localOffset;
    if (local + 30 > centralOffset || bytes.readUInt32LE(local) !== 0x04034b50) fail();
    const localFlags = bytes.readUInt16LE(local + 6);
    const localMethod = bytes.readUInt16LE(local + 8);
    const localNameLength = bytes.readUInt16LE(local + 26);
    const localExtraLength = bytes.readUInt16LE(local + 28);
    const localNameStart = local + 30;
    const dataStart = localNameStart + localNameLength + localExtraLength;
    if (localFlags !== flags || (localFlags & ~0x0808) || localMethod !== method || localNameLength !== nameLength
      || bytes.toString('ascii', localNameStart, localNameStart + localNameLength) !== name
      || dataStart + compressedSize > centralOffset) fail();
    const maxSize = name === 'mesa.json' || name === 'metadata.json' ? MAX_JSON_BYTES
      : name.startsWith('mapa/') ? MAX_IMAGE_BYTES : MAX_TOKEN_IMAGE_BYTES;
    if (originalSize > maxSize || compressedSize > MAX_ARCHIVE_BYTES) fail('O arquivo ACM contém um item acima do limite.');
    totalSize += originalSize;
    if (totalSize > MAX_ARCHIVE_CONTENT_BYTES) fail('O conteúdo descompactado excede 8 MB.');
    entries.set(name, { checksum, compressedSize, originalSize, method });
    offset = nextOffset;
  }
  if (offset !== end) fail();
  return entries;
}

function encodeJson(value) {
  return strToU8(JSON.stringify(value));
}

function createAcm({ background, tokens, snapToGrid, diceButtons = [], vision = {} }) {
  if (!Array.isArray(tokens) || tokens.length > 100 || !Array.isArray(diceButtons) || diceButtons.length > MAX_DICE_BUTTONS) fail('Estado da mesa inválido.');
  if (!vision || typeof vision !== 'object' || Array.isArray(vision)) fail('Configuração de visão inválida.');
  const files = Object.create(null);
  const mesa = {
    version: FORMAT_VERSION,
    map: { backgroundAsset: null, grid: { cellSize: CELL_SIZE, maxCell: MAX_CELL } },
    settings: { snapToGrid: snapToGrid !== false },
    vision: {
      fogEnabled: validateTokenBoolean(vision.fogEnabled === undefined ? false : vision.fogEnabled, 'Fog de War'),
      mistEnabled: validateTokenBoolean(vision.mistEnabled === undefined ? false : vision.mistEnabled, 'Neblina'),
      revealedMask: vision.revealedMask === undefined ? createFogMask() : vision.revealedMask,
    },
    tokens: [],
    diceButtons: [],
  };
  try { decodeFogMask(mesa.vision.revealedMask); }
  catch { fail('Máscara de visão inválida.'); }
  const backgroundFile = imageBytes(background, MAX_IMAGE_BYTES);
  if (backgroundFile) {
    const asset = `mapa/fundo.${mimeExtension(background)}`;
    files[asset] = backgroundFile;
    mesa.map.backgroundAsset = asset;
  }
  let tokenImageBytes = 0;
  const tokenIds = new Set();
  for (const token of tokens) {
    if (!token || !TOKEN_ID.test(token.id) || tokenIds.has(token.id)) fail('Token inválido para salvar.');
    tokenIds.add(token.id);
    const property = (name) => token[name] === undefined ? TOKEN_DEFAULTS[name] : token[name];
    const point = validateCoordinates(token.x, token.y);
    const size = validateTokenSize(token.size);
    const image = imageBytes(token.image, MAX_TOKEN_IMAGE_BYTES);
    let imageAsset = null;
    if (image) {
      tokenImageBytes += image.length;
      if (tokenImageBytes > 2 * 1024 * 1024) fail('Imagens dos tokens excedem 2 MB.');
      imageAsset = `tokens/${token.id}.${mimeExtension(token.image)}`;
      files[imageAsset] = image;
    }
    mesa.tokens.push({
      id: token.id,
      name: validateTokenName(token.name),
      x: point.x,
      y: point.y,
      color: validateColor(token.color),
      size,
      ownerName: validateName(token.ownerName),
      imageAsset,
      renderMode: validateTokenRenderMode(property('renderMode')),
      rotation: validateTokenRotation(property('rotation')),
      flipX: validateTokenBoolean(property('flipX'), 'Inversão horizontal'),
      opacity: validateTokenOpacity(property('opacity')),
      showName: validateTokenBoolean(property('showName'), 'Visibilidade do nome'),
      borderColor: validateColor(property('borderColor')),
      borderWidth: validateTokenBorderWidth(property('borderWidth')),
      locked: validateTokenBoolean(property('locked'), 'Bloqueio'),
      collision: validateTokenBoolean(property('collision'), 'Colisão'),
      lantern: validateTokenBoolean(property('lantern'), 'Lanterna'),
    });
  }
  const buttonIds = new Set();
  for (const button of diceButtons) {
    if (!button || !UUID.test(button.id) || buttonIds.has(button.id)) fail('Botão de rolagem inválido para salvar.');
    buttonIds.add(button.id);
    parseDice(button.formula);
    mesa.diceButtons.push({
      id: button.id,
      name: boundedText(button.name, 'Nome do botão', 32, 1),
      formula: button.formula.trim(),
      description: boundedText(button.description || '', 'Descrição do botão', 120),
      enabled: button.enabled === true,
    });
  }
  files['mesa.json'] = encodeJson(mesa);
  files['metadata.json'] = encodeJson({ format: 'ACM', version: FORMAT_VERSION, exportedAt: new Date().toISOString() });
  const archive = zipSync(files, { level: 6 });
  if (archive.length > MAX_ARCHIVE_BYTES) fail('O arquivo ACM excede 10 MB.');
  return Buffer.from(archive);
}

function parseAcm(input) {
  const bytes = Buffer.isBuffer(input) ? input : Buffer.from(input || []);
  const entries = inspectZip(bytes);
  const files = unzipSync(bytes, {
    filter: (entry) => {
      const expected = entries.get(entry.name);
      if (!expected || entry.originalSize !== expected.originalSize || entry.size !== expected.compressedSize
        || entry.compression !== expected.method) fail();
      return true;
    },
  });
  if (Object.keys(files).length !== entries.size) fail();
  for (const [name, entry] of entries) {
    const content = files[name];
    if (!content || content.length !== entry.originalSize || crc32(content) !== entry.checksum) fail('O arquivo ACM está corrompido.');
  }
  if (!entries.has('mesa.json') || !entries.has('metadata.json')) fail('O ACM precisa conter mesa.json e metadata.json.');
  const json = (name) => {
    const content = files[name];
    if (!content || content.length > MAX_JSON_BYTES) fail(`${name} inválido.`);
    try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(content)); }
    catch { fail(`${name} corrompido.`); }
  };
  const metadata = json('metadata.json');
  assertKeys(metadata, ['format', 'version', 'exportedAt'], ['format', 'version', 'exportedAt'], 'Metadados');
  if (metadata.format !== 'ACM' || ![1, FORMAT_VERSION].includes(metadata.version) || typeof metadata.exportedAt !== 'string'
    || !Number.isFinite(Date.parse(metadata.exportedAt))) fail('Versão ACM não suportada.');

  const mesa = json('mesa.json');
  const version = metadata.version;
  const mesaKeys = ['version', 'map', 'settings', 'tokens', 'diceButtons', ...(version === 2 ? ['vision'] : [])];
  assertKeys(mesa, mesaKeys, mesaKeys, 'Mesa');
  if (mesa.version !== version) fail('Versão ACM não suportada.');
  assertKeys(mesa.map, ['backgroundAsset', 'grid'], ['backgroundAsset', 'grid'], 'Mapa');
  assertKeys(mesa.map.grid, ['cellSize', 'maxCell'], ['cellSize', 'maxCell'], 'Grade');
  if (mesa.map.grid.cellSize !== CELL_SIZE || mesa.map.grid.maxCell !== MAX_CELL) fail('Configuração de grade incompatível.');
  assertKeys(mesa.settings, ['snapToGrid'], ['snapToGrid'], 'Configurações');
  if (typeof mesa.settings.snapToGrid !== 'boolean' || !Array.isArray(mesa.tokens) || mesa.tokens.length > 100
    || !Array.isArray(mesa.diceButtons) || mesa.diceButtons.length > MAX_DICE_BUTTONS) fail('Estado da mesa inválido.');
  let vision = { fogEnabled: false, mistEnabled: false, revealedMask: createFogMask() };
  if (version === 2) {
    assertKeys(mesa.vision, ['fogEnabled', 'mistEnabled', 'revealedMask'], ['fogEnabled', 'mistEnabled', 'revealedMask'], 'Visão');
    if (typeof mesa.vision.fogEnabled !== 'boolean' || typeof mesa.vision.mistEnabled !== 'boolean') fail('Configuração de visão inválida.');
    try { decodeFogMask(mesa.vision.revealedMask); }
    catch { fail('Máscara de visão inválida.'); }
    vision = { fogEnabled: mesa.vision.fogEnabled, mistEnabled: mesa.vision.mistEnabled, revealedMask: mesa.vision.revealedMask };
  }

  const allowedAssets = new Set(['mesa.json', 'metadata.json']);
  let background = null;
  if (mesa.map.backgroundAsset !== null) {
    if (typeof mesa.map.backgroundAsset !== 'string' || !/^mapa\/fundo\.(?:png|jpg|webp)$/u.test(mesa.map.backgroundAsset)) fail('Imagem de fundo inválida.');
    const extension = mesa.map.backgroundAsset.split('.').at(-1);
    background = imageDataUrl(Buffer.from(files[mesa.map.backgroundAsset] || []), extension, MAX_IMAGE_BYTES);
    allowedAssets.add(mesa.map.backgroundAsset);
  }
  const tokenIds = new Set();
  let tokenImageBytes = 0;
  const tokens = mesa.tokens.map((item) => {
    const legacyKeys = ['id', 'name', 'x', 'y', 'color', 'size', 'ownerName', 'imageAsset'];
    const extraTokenKeys = ['renderMode', 'rotation', 'flipX', 'opacity', 'showName', 'borderColor', 'borderWidth', 'locked', 'collision', 'lantern'];
    const tokenKeys = version === 2 ? [...legacyKeys, ...extraTokenKeys] : legacyKeys;
    assertKeys(item, tokenKeys, tokenKeys, 'Token');
    if (typeof item.id !== 'string' || !TOKEN_ID.test(item.id) || tokenIds.has(item.id)) fail('ID de token inválido.');
    tokenIds.add(item.id);
    const point = validateCoordinates(item.x, item.y);
    const size = validateTokenSize(item.size);
    let image = null;
    if (item.imageAsset !== null) {
      const expected = `tokens/${item.id}.`;
      if (typeof item.imageAsset !== 'string' || !item.imageAsset.startsWith(expected) || !/^tokens\/[a-f\d]{16}\.(?:png|jpg|webp)$/iu.test(item.imageAsset)) fail('Imagem de token inválida.');
      const extension = item.imageAsset.split('.').at(-1);
      const data = Buffer.from(files[item.imageAsset] || []);
      tokenImageBytes += data.length;
      if (tokenImageBytes > 2 * 1024 * 1024) fail('Imagens dos tokens excedem 2 MB.');
      image = imageDataUrl(data, extension, MAX_TOKEN_IMAGE_BYTES);
      allowedAssets.add(item.imageAsset);
    }
    const properties = version === 1 ? TOKEN_DEFAULTS : item;
    return {
      id: item.id,
      name: validateTokenName(item.name),
      ...point,
      color: validateColor(item.color),
      size,
      ownerName: validateName(item.ownerName),
      image,
      renderMode: validateTokenRenderMode(properties.renderMode),
      rotation: validateTokenRotation(properties.rotation),
      flipX: validateTokenBoolean(properties.flipX, 'Inversão horizontal'),
      opacity: validateTokenOpacity(properties.opacity),
      showName: validateTokenBoolean(properties.showName, 'Visibilidade do nome'),
      borderColor: validateColor(properties.borderColor),
      borderWidth: validateTokenBorderWidth(properties.borderWidth),
      locked: validateTokenBoolean(properties.locked, 'Bloqueio'),
      collision: validateTokenBoolean(properties.collision, 'Colisão'),
      lantern: validateTokenBoolean(properties.lantern, 'Lanterna'),
    };
  });
  const positionedTokens = tokens.map((token) => ({
    ...token,
    ...cellPoint({ x: token.x, y: token.y }, mesa.settings.snapToGrid, token.size),
  }));
  for (let index = 0; index < positionedTokens.length; index += 1) {
    if (positionedTokens.slice(index + 1).some((other) => tokensOverlap(positionedTokens[index], other))) {
      fail('O arquivo ACM contém tokens com colisão sobreposta.');
    }
  }
  const buttonIds = new Set();
  const diceButtons = mesa.diceButtons.map((button) => {
    assertKeys(button, ['id', 'name', 'formula', 'description', 'enabled'], ['id', 'name', 'formula', 'description', 'enabled'], 'Botão de rolagem');
    if (typeof button.id !== 'string' || !UUID.test(button.id) || buttonIds.has(button.id)) fail('ID de botão inválido.');
    if (typeof button.enabled !== 'boolean') fail('Disponibilidade do botão inválida.');
    buttonIds.add(button.id);
    const name = boundedText(button.name, 'Nome do botão', 32, 1);
    const formula = boundedText(button.formula, 'Fórmula', 24, 1);
    parseDice(formula);
    return { id: button.id, name, formula, description: boundedText(button.description, 'Descrição do botão', 120), enabled: button.enabled };
  });
  if ([...entries.keys()].some((name) => !allowedAssets.has(name))
    || [...allowedAssets].some((name) => !entries.has(name))) fail('O arquivo ACM contém arquivos extras ou está incompleto.');
  return { background, tokens, snapToGrid: mesa.settings.snapToGrid, diceButtons, tokenImageBytes, vision };
}

module.exports = { FORMAT_VERSION, MAX_ARCHIVE_BYTES, createAcm, parseAcm };
