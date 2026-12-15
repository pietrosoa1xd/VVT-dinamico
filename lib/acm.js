'use strict';

const { zipSync, unzipSync, strToU8 } = require('fflate');
const { CELL_SIZE, MAX_CELL, MAX_GRID_SPACING, MIN_GRID_SPACING, cellPoint } = require('./board-camera');
const { createFogMask, decodeFogMask, invertFogMask } = require('./vision');
const { MAX_WALLS, validateWall } = require('./walls');
const {
  MAX_CHARACTERS, MAX_CHARACTER_IMAGE_BYTES, DEFAULT_TOKEN_CONFIG,
  MAX_ITEM_IMAGE_BYTES,
  validateCharacterDiceButtons, validateCharacterName, validateFields, validateInventory, validateSystem,
  validateTokenConfig, validateVisibility,
} = require('./character');
const {
  MAX_HANDOUTS, MAX_HANDOUT_IMAGE_BYTES, MAX_HANDOUT_INSTANCES,
  validateHandoutImage, validateHandoutName, validateHandoutNote, validateInstanceGeometry,
} = require('./handout');
const {
  AMBIENT_MODES,
  MAX_IMAGE_BYTES,
  parseDice,
  validateColor,
  validateCoordinates,
  validateImageDataUrl,
  validateLanternAngle,
  validateLanternRadius,
  validateName,
  validateTokenMass,
  validateTokenName,
  validateTokenBoolean,
  validateTokenBorderWidth,
  validateTokenOpacity,
  validateTokenRenderMode,
  validateTokenRotation,
  validateTokenSize,
} = require('./validation');

const FORMAT_VERSION = 14;
const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;
const MAX_ARCHIVE_CONTENT_BYTES = 256 * 1024 * 1024;
const MAX_ARCHIVE_ENTRIES = 503;
const MAX_JSON_BYTES = MAX_ARCHIVE_CONTENT_BYTES / 4;
const MAX_DICE_BUTTONS = 30;
const MAX_MAPS = 20;
const LEGACY_MAP_ID = '0000000000000000';
const UUID = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/iu;
const TOKEN_ID = /^[a-f\d]{16}$/iu;
const WALL_ID = /^[a-f\d]{16}$/iu;
const ASSET_PATH = /^(?:mesa\.json|metadata\.json|mapa\/(?:fundo|[a-f\d]{16})\.(?:png|jpg|webp|gif)|tokens\/[a-f\d]{16}\.(?:png|jpg|webp|gif)|personagens\/[a-f\d]{16}\.(?:png|jpg|webp|gif)|handouts\/[a-f\d]{16}\.(?:png|jpg|webp|gif)|itens\/[a-f\d]{12}\.(?:png|jpg|webp|gif))$/iu;
const TOKEN_DEFAULTS = {
  renderMode: 'circle', rotation: 0, flipX: false, opacity: 1, showName: true,
  borderColor: '#141017', borderWidth: 1.5, locked: false, collision: false, lantern: false,
  lanternRadius: 3, lanternAngle: 360, mass: 1,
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
  const mime = /^data:image\/(png|jpeg|webp|gif);base64,/iu.exec(dataUrl)?.[1]?.toLowerCase();
  return mime === 'jpeg' ? 'jpg' : mime;
}

function imageBytes(dataUrl, maxBytes) {
  if (!dataUrl) return null;
  const validated = validateImageDataUrl(dataUrl, maxBytes);
  return Buffer.from(validated.slice(validated.indexOf(',') + 1), 'base64');
}

function imageDataUrl(bytes, extension, maxBytes) {
  const mime = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' }[extension];
  if (!mime || !Buffer.isBuffer(bytes) || bytes.length > maxBytes) fail('Imagem do arquivo ACM inválida ou acima do limite.');
  return validateImageDataUrl(`data:${mime};base64,${bytes.toString('base64')}`, maxBytes);
}

function asBuffer(bytes) {
  if (Buffer.isBuffer(bytes)) return bytes;
  if (!(bytes instanceof Uint8Array)) return Buffer.alloc(0);
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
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
  if (!Buffer.isBuffer(bytes) || bytes.length < 22) fail('O arquivo ACM está vazio ou inválido.');
  if (bytes.length > MAX_ARCHIVE_BYTES) fail('O arquivo ACM excede 100 MiB.');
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
  if (count > MAX_ARCHIVE_ENTRIES) fail(`O arquivo ACM excede ${MAX_ARCHIVE_ENTRIES} entradas ZIP.`);
  if (end + 22 + commentLength !== bytes.length || disk || centralDisk || diskCount !== count
    || count < 2 || centralOffset + centralSize !== end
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
    const maxSize = name === 'mesa.json' || name === 'metadata.json' ? MAX_JSON_BYTES : MAX_IMAGE_BYTES;
    if (originalSize > maxSize || compressedSize > MAX_ARCHIVE_BYTES) fail('O arquivo ACM contém um item acima do limite.');
    totalSize += originalSize;
    if (totalSize > MAX_ARCHIVE_CONTENT_BYTES) fail('O conteúdo descompactado excede 256 MiB.');
    entries.set(name, { checksum, compressedSize, originalSize, method });
    offset = nextOffset;
  }
  if (offset !== end) fail();
  return entries;
}

function encodeJson(value) {
  return strToU8(JSON.stringify(value));
}

function normalizeExportMaps(state) {
  if (Array.isArray(state.maps) && state.maps.length) return state.maps;
  return [{
    id: LEGACY_MAP_ID,
    name: 'Mapa 1',
    order: 1,
    background: state.background,
    tokens: state.tokens,
    snapToGrid: state.snapToGrid,
    cellSize: state.cellSize,
    walls: state.walls,
    doorsInteractive: state.doorsInteractive,
    handoutInstances: state.handoutInstances,
    vision: state.vision,
  }];
}

function createAcm(state) {
  const { diceButtons = [], characters = [], characterConfig = {}, handouts = [] } = state;
  const maps = normalizeExportMaps(state);
  if (maps.length > MAX_MAPS) fail('Estado de mapas inválido.');
  const activeIndex = Math.max(0, maps.findIndex((map) => map.id === state.activeMapId));
  const activeMap = maps[activeIndex];
  const {
    background, tokens, snapToGrid, vision = {}, walls = [], doorsInteractive = false, handoutInstances = [],
  } = activeMap;
  const cellSize = activeMap.cellSize === undefined ? CELL_SIZE : activeMap.cellSize;
  if (!Number.isInteger(cellSize) || cellSize < MIN_GRID_SPACING || cellSize > MAX_GRID_SPACING) fail('Tamanho da grade inválido.');
  if (!Array.isArray(tokens) || tokens.length > 100 || !Array.isArray(diceButtons) || diceButtons.length > MAX_DICE_BUTTONS) fail('Estado da mesa inválido.');
  if (!vision || typeof vision !== 'object' || Array.isArray(vision)) fail('Configuração de visão inválida.');
  if (!Array.isArray(walls) || walls.length > MAX_WALLS) fail('Estado de paredes inválido.');
  if (typeof doorsInteractive !== 'boolean') fail('Configuração de portas inválida.');
  const files = Object.create(null);
  const wallIds = new Set();
  const savedWalls = walls.map((wall) => {
    if (!wall || typeof wall.id !== 'string' || !WALL_ID.test(wall.id) || wallIds.has(wall.id)) fail('Parede inválida para salvar.');
    wallIds.add(wall.id);
    try { return { id: wall.id, ...validateWall(wall) }; }
    catch (error) { return fail(error.message); }
  });
  if (!Array.isArray(characters) || characters.length > MAX_CHARACTERS) fail('Estado de personagens inválido.');
  const characterIds = new Set();
  const savedCharacters = characters.map((character) => {
    if (!character || typeof character.id !== 'string' || !TOKEN_ID.test(character.id) || characterIds.has(character.id)) fail('Personagem inválido para salvar.');
    characterIds.add(character.id);
    let fields;
    try { fields = validateFields(character.fields || []); }
    catch (error) { return fail(error.message); }
    let imageAsset = null;
    if (character.image) {
      const bytes = imageBytes(character.image, MAX_CHARACTER_IMAGE_BYTES);
      imageAsset = `personagens/${character.id}.${mimeExtension(character.image)}`;
      // PNG/JPEG/WebP/GIF are already compressed: store them instead of burning
      // CPU trying to deflate them again.
      files[imageAsset] = [bytes, { level: 0 }];
    }
    const tokenId = character.tokenId === undefined || character.tokenId === null ? null : character.tokenId;
    if (tokenId !== null && (typeof tokenId !== 'string' || !TOKEN_ID.test(tokenId))) fail('Token do personagem inválido.');
    return {
      id: character.id,
      name: validateCharacterName(character.name),
      ownerName: character.ownerName ? validateName(character.ownerName) : null,
      systemId: validateSystem(character.systemId || 'universal'),
      visibility: validateVisibility(character.visibility || 'owner'),
      fields,
      tokenId,
      imageAsset,
      tokenConfig: validateTokenConfig(character.tokenConfig),
      inventory: validateInventory(character.inventory).map((item) => {
        let itemImageAsset = null;
        if (item.image) {
          itemImageAsset = `itens/${item.id}.${mimeExtension(item.image)}`;
          files[itemImageAsset] = [imageBytes(item.image, MAX_ITEM_IMAGE_BYTES), { level: 0 }];
        }
        const { image, ...rest } = item;
        return { ...rest, imageAsset: itemImageAsset };
      }),
      diceButtons: validateCharacterDiceButtons(character.diceButtons),
    };
  });
  const savedCharacterConfig = {
    allowPlayerCreate: characterConfig.allowPlayerCreate !== false,
    allowOwnerEdit: characterConfig.allowOwnerEdit !== false,
  };
  if (!Array.isArray(handouts) || handouts.length > MAX_HANDOUTS) fail('Estado de handouts inválido.');
  const savedHandouts = handouts.map((handout) => {
    if (!handout || typeof handout.id !== 'string' || !TOKEN_ID.test(handout.id)) fail('Handout inválido para salvar.');
    let imageAsset = null;
    if (handout.image) {
      const bytes = imageBytes(handout.image, MAX_HANDOUT_IMAGE_BYTES);
      imageAsset = `handouts/${handout.id}.${mimeExtension(handout.image)}`;
      files[imageAsset] = [bytes, { level: 0 }];
    }
    return {
      id: handout.id,
      name: validateHandoutName(handout.name),
      note: validateHandoutNote(handout.note),
      imageAsset,
    };
  });
  if (!Array.isArray(handoutInstances) || handoutInstances.length > MAX_HANDOUT_INSTANCES) fail('Instâncias de handout inválidas.');
  const handoutIds = new Set(savedHandouts.map((handout) => handout.id));
  const savedInstances = handoutInstances.map((instance) => {
    if (!instance || typeof instance.id !== 'string' || !TOKEN_ID.test(instance.id)
      || !handoutIds.has(instance.handoutId)) fail('Instância de handout inválida.');
    return {
      id: instance.id, handoutId: instance.handoutId, ...validateInstanceGeometry(instance),
      locked: instance.locked === true, hidden: instance.hidden === true,
    };
  });
  const ambientMode = vision.ambientMode === undefined ? 'dia' : vision.ambientMode;
  if (!AMBIENT_MODES.includes(ambientMode)) fail('Modo de iluminação inválido.');
  const mesa = {
    version: FORMAT_VERSION,
    map: { backgroundAsset: null, grid: { cellSize, maxCell: MAX_CELL } },
    settings: { snapToGrid: snapToGrid !== false, doorsInteractive },
    walls: savedWalls,
    characters: savedCharacters,
    characterConfig: savedCharacterConfig,
    handouts: savedHandouts,
    handoutInstances: savedInstances,
    vision: {
      fogEnabled: validateTokenBoolean(vision.fogEnabled === undefined ? false : vision.fogEnabled, 'Fog de War'),
      fogColor: vision.fogColor === undefined ? '#000000' : validateColor(vision.fogColor),
      fogOpacity: vision.fogOpacity === undefined ? 1 : validateTokenOpacity(vision.fogOpacity),
      hiddenMask: vision.hiddenMask === undefined ? createFogMask() : vision.hiddenMask,
      mistEnabled: validateTokenBoolean(vision.mistEnabled === undefined ? false : vision.mistEnabled, 'Neblina'),
      mistOpacity: vision.mistOpacity === undefined ? 0.3 : validateTokenOpacity(vision.mistOpacity),
      ambientMode,
      ambientLevel: vision.ambientLevel === undefined ? 1 : validateTokenOpacity(vision.ambientLevel),
    },
    tokens: [],
    diceButtons: [],
  };
  try { decodeFogMask(mesa.vision.hiddenMask); }
  catch { fail('Máscara de visão inválida.'); }
  const backgroundFile = imageBytes(background, MAX_IMAGE_BYTES);
  if (backgroundFile) {
    const asset = `mapa/fundo.${mimeExtension(background)}`;
    files[asset] = [backgroundFile, { level: 0 }];
    mesa.map.backgroundAsset = asset;
  }
  const tokenIds = new Set();
  for (const token of tokens) {
    if (!token || !TOKEN_ID.test(token.id) || tokenIds.has(token.id)) fail('Token inválido para salvar.');
    tokenIds.add(token.id);
    const property = (name) => token[name] === undefined ? TOKEN_DEFAULTS[name] : token[name];
    const point = validateCoordinates(token.x, token.y);
    const size = validateTokenSize(token.size);
    const image = imageBytes(token.image, MAX_IMAGE_BYTES);
    let imageAsset = null;
    if (image) {
      imageAsset = `tokens/${token.id}.${mimeExtension(token.image)}`;
      files[imageAsset] = [image, { level: 0 }];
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
      lanternRadius: validateLanternRadius(property('lanternRadius')),
      lanternAngle: validateLanternAngle(property('lanternAngle')),
      mass: validateTokenMass(property('mass')),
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
  const usedTokenIds = new Set(mesa.tokens.map((token) => token.id));
  const usedMapIds = new Set([activeMap.id]);
  const mapDescriptors = maps.map((map, index) => {
    if (index === activeIndex) {
      return {
        id: map.id,
        name: boundedText(map.name === undefined ? 'Mapa 1' : map.name, 'Nome do mapa', 40, 1),
        order: map.order === undefined ? index + 1 : map.order,
        map: mesa.map,
        settings: mesa.settings,
        vision: mesa.vision,
        walls: mesa.walls,
        tokens: mesa.tokens,
        handoutInstances: mesa.handoutInstances,
      };
    }
    return saveExtraMap(map, files, { usedTokenIds, usedMapIds, handoutIds });
  });
  const mapOrders = new Set();
  for (const descriptor of mapDescriptors) {
    if (!Number.isInteger(descriptor.order) || descriptor.order < 1 || descriptor.order > MAX_MAPS
      || mapOrders.has(descriptor.order)) fail('Ordem de mapas inválida.');
    mapOrders.add(descriptor.order);
  }
  mesa.maps = mapDescriptors.sort((left, right) => left.order - right.order);
  mesa.activeMapId = activeMap.id;
  for (const key of ['map', 'settings', 'vision', 'walls', 'tokens', 'handoutInstances']) delete mesa[key];

  files['mesa.json'] = encodeJson(mesa);
  files['metadata.json'] = encodeJson({ format: 'ACM', version: FORMAT_VERSION, exportedAt: new Date().toISOString() });
  for (const name of ['mesa.json', 'metadata.json']) {
    if (files[name].byteLength > MAX_JSON_BYTES) fail(`${name} excede 64 MiB.`);
  }
  if (Object.keys(files).length > MAX_ARCHIVE_ENTRIES) fail(`O arquivo ACM excede ${MAX_ARCHIVE_ENTRIES} entradas ZIP.`);
  const uncompressedSize = Object.values(files).reduce(
    (sum, content) => sum + (Array.isArray(content) ? content[0].byteLength : content.byteLength), 0,
  );
  if (uncompressedSize > MAX_ARCHIVE_CONTENT_BYTES) fail('O conteúdo descompactado excede 256 MiB.');
  const archive = zipSync(files, { level: 6 });
  if (archive.length > MAX_ARCHIVE_BYTES) fail('O arquivo ACM excede 100 MiB.');
  return Buffer.from(archive.buffer, archive.byteOffset, archive.byteLength);
}

// Extra (non-active) maps are validated with the same rules as the active map.
// Kept separate so the long-standing single-map path above stays untouched.
function saveExtraMap(map, files, { usedTokenIds, usedMapIds, handoutIds }) {
  if (!map || typeof map !== 'object' || Array.isArray(map)) fail('Mapa inválido para salvar.');
  if (typeof map.id !== 'string' || !TOKEN_ID.test(map.id) || usedMapIds.has(map.id)) fail('ID de mapa inválido.');
  usedMapIds.add(map.id);
  if (!Number.isInteger(map.order) || map.order < 1 || map.order > MAX_MAPS) fail('Ordem de mapa inválida.');
  const cellSize = map.cellSize === undefined ? CELL_SIZE : map.cellSize;
  if (!Number.isInteger(cellSize) || cellSize < MIN_GRID_SPACING || cellSize > MAX_GRID_SPACING) fail('Tamanho da grade inválido.');
  const walls = map.walls || [];
  if (!Array.isArray(walls) || walls.length > MAX_WALLS) fail('Estado de paredes inválido.');
  const wallIds = new Set();
  const savedWalls = walls.map((wall) => {
    if (!wall || typeof wall.id !== 'string' || !WALL_ID.test(wall.id) || wallIds.has(wall.id)) fail('Parede inválida para salvar.');
    wallIds.add(wall.id);
    try { return { id: wall.id, ...validateWall(wall) }; }
    catch (error) { return fail(error.message); }
  });
  const vision = map.vision || {};
  if (!vision || typeof vision !== 'object' || Array.isArray(vision)) fail('Configuração de visão inválida.');
  const ambientMode = vision.ambientMode === undefined ? 'dia' : vision.ambientMode;
  if (!AMBIENT_MODES.includes(ambientMode)) fail('Modo de iluminação inválido.');
  const savedVision = {
    fogEnabled: validateTokenBoolean(vision.fogEnabled === undefined ? false : vision.fogEnabled, 'Fog de War'),
    fogColor: vision.fogColor === undefined ? '#000000' : validateColor(vision.fogColor),
    fogOpacity: vision.fogOpacity === undefined ? 1 : validateTokenOpacity(vision.fogOpacity),
    hiddenMask: vision.hiddenMask === undefined ? createFogMask() : vision.hiddenMask,
    mistEnabled: validateTokenBoolean(vision.mistEnabled === undefined ? false : vision.mistEnabled, 'Neblina'),
    mistOpacity: vision.mistOpacity === undefined ? 0.3 : validateTokenOpacity(vision.mistOpacity),
    ambientMode,
    ambientLevel: vision.ambientLevel === undefined ? 1 : validateTokenOpacity(vision.ambientLevel),
  };
  try { decodeFogMask(savedVision.hiddenMask); }
  catch { fail('Máscara de visão inválida.'); }
  let backgroundAsset = null;
  const backgroundFile = imageBytes(map.background, MAX_IMAGE_BYTES);
  if (backgroundFile) {
    backgroundAsset = `mapa/${map.id}.${mimeExtension(map.background)}`;
    files[backgroundAsset] = [backgroundFile, { level: 0 }];
  }
  const tokens = map.tokens || [];
  if (!Array.isArray(tokens) || tokens.length > 100) fail('Estado da mesa inválido.');
  const savedTokens = tokens.map((token) => {
    if (!token || !TOKEN_ID.test(token.id) || usedTokenIds.has(token.id)) fail('Token inválido para salvar.');
    usedTokenIds.add(token.id);
    const property = (name) => token[name] === undefined ? TOKEN_DEFAULTS[name] : token[name];
    const point = validateCoordinates(token.x, token.y);
    const size = validateTokenSize(token.size);
    const image = imageBytes(token.image, MAX_IMAGE_BYTES);
    let imageAsset = null;
    if (image) {
      imageAsset = `tokens/${token.id}.${mimeExtension(token.image)}`;
      files[imageAsset] = [image, { level: 0 }];
    }
    return {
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
      lanternRadius: validateLanternRadius(property('lanternRadius')),
      lanternAngle: validateLanternAngle(property('lanternAngle')),
      mass: validateTokenMass(property('mass')),
    };
  });
  const handoutInstances = map.handoutInstances || [];
  if (!Array.isArray(handoutInstances) || handoutInstances.length > MAX_HANDOUT_INSTANCES) fail('Instâncias de handout inválidas.');
  const instanceIds = new Set();
  const savedInstances = handoutInstances.map((instance) => {
    if (!instance || typeof instance.id !== 'string' || !TOKEN_ID.test(instance.id) || instanceIds.has(instance.id)
      || !handoutIds.has(instance.handoutId)) fail('Instância de handout inválida.');
    instanceIds.add(instance.id);
    return {
      id: instance.id, handoutId: instance.handoutId, ...validateInstanceGeometry(instance),
      locked: instance.locked === true, hidden: instance.hidden === true,
    };
  });
  return {
    id: map.id,
    name: boundedText(map.name === undefined ? 'Mapa' : map.name, 'Nome do mapa', 40, 1),
    order: map.order,
    map: { backgroundAsset, grid: { cellSize, maxCell: MAX_CELL } },
    settings: { snapToGrid: map.snapToGrid !== false, doorsInteractive: map.doorsInteractive === true },
    vision: savedVision,
    walls: savedWalls,
    tokens: savedTokens,
    handoutInstances: savedInstances,
  };
}

function parseAcm(input) {
  const bytes = Buffer.isBuffer(input) ? input
    : input instanceof Uint8Array ? asBuffer(input)
      : Buffer.from(input || []);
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
  if (metadata.format !== 'ACM' || !Number.isInteger(metadata.version) || metadata.version < 1 || metadata.version > FORMAT_VERSION || typeof metadata.exportedAt !== 'string'
    || !Number.isFinite(Date.parse(metadata.exportedAt))) fail('Versão ACM não suportada.');

  const mesa = json('mesa.json');
  const version = metadata.version;
  const multiMap = version >= 14;
  const mesaKeys = multiMap
    ? ['version', 'maps', 'activeMapId', 'characters', 'characterConfig', 'handouts', 'diceButtons']
    : ['version', 'map', 'settings', 'tokens', 'diceButtons',
      ...(version >= 2 ? ['vision'] : []), ...(version >= 6 ? ['walls'] : []),
      ...(version >= 9 ? ['characters', 'characterConfig'] : []), ...(version >= 11 ? ['handouts'] : []),
      ...(version >= 12 ? ['handoutInstances'] : [])];
  assertKeys(mesa, mesaKeys, mesaKeys, 'Mesa');
  if (mesa.version !== version) fail('Versão ACM não suportada.');
  if (multiMap) {
    if (!Array.isArray(mesa.maps) || mesa.maps.length < 1 || mesa.maps.length > MAX_MAPS) fail('Mapas inválidos.');
    const mapIds = new Set();
    const mapOrders = new Set();
    for (const entry of mesa.maps) {
      assertKeys(entry, ['id', 'name', 'order', 'map', 'settings', 'vision', 'walls', 'tokens', 'handoutInstances'],
        ['id', 'name', 'order', 'map', 'settings', 'vision', 'walls', 'tokens', 'handoutInstances'], 'Mapa');
      if (typeof entry.id !== 'string' || !TOKEN_ID.test(entry.id) || mapIds.has(entry.id)) fail('ID de mapa inválido.');
      mapIds.add(entry.id);
      if (!Number.isInteger(entry.order) || entry.order < 1 || entry.order > MAX_MAPS || mapOrders.has(entry.order)) fail('Ordem de mapa inválida.');
      mapOrders.add(entry.order);
      boundedText(entry.name, 'Nome do mapa', 40, 1);
    }
    const active = mesa.maps.find((entry) => entry.id === mesa.activeMapId);
    if (!active) fail('Mapa ativo inválido.');
    // The active map reuses the historical single-map parser below.
    mesa.map = active.map;
    mesa.settings = active.settings;
    mesa.vision = active.vision;
    mesa.walls = active.walls;
    mesa.tokens = active.tokens;
    mesa.handoutInstances = active.handoutInstances;
  }
  assertKeys(mesa.map, ['backgroundAsset', 'grid'], ['backgroundAsset', 'grid'], 'Mapa');
  assertKeys(mesa.map.grid, ['cellSize', 'maxCell'], ['cellSize', 'maxCell'], 'Grade');
  if (!Number.isInteger(mesa.map.grid.cellSize) || mesa.map.grid.cellSize < MIN_GRID_SPACING
    || mesa.map.grid.cellSize > MAX_GRID_SPACING || mesa.map.grid.maxCell !== MAX_CELL) fail('Configuração de grade incompatível.');
  const cellSize = mesa.map.grid.cellSize;
  const settingsKeys = version >= 6 ? ['snapToGrid', 'doorsInteractive'] : ['snapToGrid'];
  assertKeys(mesa.settings, settingsKeys, settingsKeys, 'Configurações');
  if (typeof mesa.settings.snapToGrid !== 'boolean' || (version >= 6 && typeof mesa.settings.doorsInteractive !== 'boolean')
    || !Array.isArray(mesa.tokens) || mesa.tokens.length > 100
    || !Array.isArray(mesa.diceButtons) || mesa.diceButtons.length > MAX_DICE_BUTTONS) fail('Estado da mesa inválido.');
  let vision = {
    fogEnabled: false, fogColor: '#000000', fogOpacity: 1, hiddenMask: createFogMask(),
    mistEnabled: false, mistOpacity: 0.3, ambientMode: 'dia', ambientLevel: 1,
  };
  if (version === 2 || version === 3) {
    assertKeys(mesa.vision, ['fogEnabled', 'mistEnabled', 'revealedMask'], ['fogEnabled', 'mistEnabled', 'revealedMask'], 'Visão');
    if (typeof mesa.vision.fogEnabled !== 'boolean' || typeof mesa.vision.mistEnabled !== 'boolean') fail('Configuração de visão inválida.');
    try { decodeFogMask(mesa.vision.revealedMask); }
    catch { fail('Máscara de visão inválida.'); }
    // v2/v3 stored the cells the player could see; v4 stores hidden cells, so
    // the old mask is inverted to preserve exactly the same picture.
    vision = {
      fogEnabled: mesa.vision.fogEnabled,
      fogColor: '#000000',
      fogOpacity: 1,
      hiddenMask: invertFogMask(mesa.vision.revealedMask),
      mistEnabled: mesa.vision.mistEnabled,
      mistOpacity: 0.3,
      ambientMode: 'dia',
      ambientLevel: 1,
    };
  } else if (version >= 4) {
    const visionKeys = ['fogEnabled', 'fogColor', 'fogOpacity', 'hiddenMask', 'mistEnabled', 'mistOpacity',
      ...(version >= 5 ? ['ambientMode', 'ambientLevel'] : [])];
    assertKeys(mesa.vision, visionKeys, visionKeys, 'Visão');
    if (typeof mesa.vision.fogEnabled !== 'boolean' || typeof mesa.vision.mistEnabled !== 'boolean') fail('Configuração de visão inválida.');
    try { decodeFogMask(mesa.vision.hiddenMask); }
    catch { fail('Máscara de visão inválida.'); }
    if (version >= 5 && !AMBIENT_MODES.includes(mesa.vision.ambientMode)) fail('Modo de iluminação inválido.');
    vision = {
      fogEnabled: mesa.vision.fogEnabled,
      fogColor: validateColor(mesa.vision.fogColor),
      fogOpacity: validateTokenOpacity(mesa.vision.fogOpacity),
      hiddenMask: mesa.vision.hiddenMask,
      mistEnabled: mesa.vision.mistEnabled,
      mistOpacity: validateTokenOpacity(mesa.vision.mistOpacity),
      ambientMode: version >= 5 ? mesa.vision.ambientMode : 'dia',
      ambientLevel: version >= 5 ? validateTokenOpacity(mesa.vision.ambientLevel) : 1,
    };
  }

  let walls = [];
  if (version >= 6) {
    if (!Array.isArray(mesa.walls) || mesa.walls.length > MAX_WALLS) fail('Paredes inválidas.');
    const wallIds = new Set();
    walls = mesa.walls.map((item) => {
      const wallKeys = ['id', 'kind', 'x1', 'y1', 'x2', 'y2', 'thickness', 'open',
        ...(version >= 7 ? ['hinge', 'openDirection', 'openAngle', 'autoOpen'] : [])];
      assertKeys(item, wallKeys, wallKeys, 'Parede');
      if (typeof item.id !== 'string' || !WALL_ID.test(item.id) || wallIds.has(item.id)) fail('ID de parede inválido.');
      wallIds.add(item.id);
      let validated;
      try { validated = validateWall(item); }
      catch (error) { return fail(error.message); }
      if (validated.kind === 'porta' ? typeof item.open !== 'boolean' : item.open !== false) fail('Estado da porta inválido.');
      return { id: item.id, ...validated, open: validated.kind === 'porta' ? item.open : false };
    });
  }

  const allowedAssets = new Set(['mesa.json', 'metadata.json']);
  let characters = [];
  let characterConfig = { allowPlayerCreate: true, allowOwnerEdit: true };
  if (version >= 9) {
    if (!Array.isArray(mesa.characters) || mesa.characters.length > MAX_CHARACTERS) fail('Personagens inválidos.');
    const characterIds = new Set();
    characters = mesa.characters.map((item) => {
      const characterKeys = ['id', 'name', 'ownerName', 'systemId', 'visibility', 'fields',
        ...(version >= 10 ? ['tokenId', 'imageAsset', 'tokenConfig'] : []),
        ...(version >= 11 ? ['inventory', 'diceButtons'] : [])];
      assertKeys(item, characterKeys, characterKeys, 'Personagem');
      if (typeof item.id !== 'string' || !TOKEN_ID.test(item.id) || characterIds.has(item.id)) fail('ID de personagem inválido.');
      characterIds.add(item.id);
      let fields;
      try { fields = validateFields(item.fields); }
      catch (error) { return fail(error.message); }
      let image = null;
      if (version >= 10 && item.imageAsset !== null) {
        const expected = `personagens/${item.id}.`;
        if (typeof item.imageAsset !== 'string' || !item.imageAsset.startsWith(expected)
          || !/^personagens\/[a-f\d]{16}\.(?:png|jpg|webp|gif)$/iu.test(item.imageAsset)) fail('Imagem de personagem inválida.');
        const extension = item.imageAsset.split('.').at(-1);
        image = imageDataUrl(asBuffer(files[item.imageAsset]), extension, MAX_CHARACTER_IMAGE_BYTES);
        allowedAssets.add(item.imageAsset);
      }
      const tokenId = version >= 10
        ? (item.tokenId === null ? null : (typeof item.tokenId === 'string' && TOKEN_ID.test(item.tokenId) ? item.tokenId : fail('Token do personagem inválido.')))
        : null;
      let inventory = [];
      if (version >= 11) {
        try {
          const raw = version >= 12
            ? item.inventory.map((entry) => {
              const itemKeys = ['id', 'type', 'name', 'description', 'quantity', 'extra', 'handoutId', 'weapon', 'properties', 'imageAsset'];
              assertKeys(entry, itemKeys, itemKeys, 'Item');
              let itemImage = null;
              if (entry.imageAsset !== null) {
                const expected = `itens/${entry.id}.`;
                if (typeof entry.imageAsset !== 'string' || !entry.imageAsset.startsWith(expected)
                  || !/^itens\/[a-f\d]{12}\.(?:png|jpg|webp|gif)$/iu.test(entry.imageAsset)) fail('Imagem de item inválida.');
                const extension = entry.imageAsset.split('.').at(-1);
                itemImage = imageDataUrl(asBuffer(files[entry.imageAsset]), extension, MAX_ITEM_IMAGE_BYTES);
                allowedAssets.add(entry.imageAsset);
              }
              return { ...entry, image: itemImage };
            })
            : item.inventory.map((entry) => ({ ...entry, type: 'item' }));
          inventory = validateInventory(raw);
        } catch (error) { return fail(error.message); }
      }
      return {
        id: item.id,
        name: validateCharacterName(item.name),
        ownerName: item.ownerName === null ? null : validateName(item.ownerName),
        systemId: validateSystem(item.systemId),
        visibility: validateVisibility(item.visibility),
        fields,
        tokenId,
        image,
        tokenConfig: version >= 10 ? validateTokenConfig(item.tokenConfig) : { ...DEFAULT_TOKEN_CONFIG },
        inventory,
        diceButtons: version >= 11 ? validateCharacterDiceButtons(item.diceButtons) : [],
      };
    });
    assertKeys(mesa.characterConfig, ['allowPlayerCreate', 'allowOwnerEdit'], ['allowPlayerCreate', 'allowOwnerEdit'], 'Configuração de personagens');
    if (typeof mesa.characterConfig.allowPlayerCreate !== 'boolean' || typeof mesa.characterConfig.allowOwnerEdit !== 'boolean') fail('Configuração de personagens inválida.');
    characterConfig = {
      allowPlayerCreate: mesa.characterConfig.allowPlayerCreate,
      allowOwnerEdit: mesa.characterConfig.allowOwnerEdit,
    };
  }

  let handouts = [];
  let handoutInstances = [];
  if (version === 11) {
    if (!Array.isArray(mesa.handouts) || mesa.handouts.length > MAX_HANDOUTS) fail('Handouts inválidos.');
    const ids = new Set();
    mesa.handouts.forEach((item, index) => {
      const handoutKeys = ['id', 'title', 'description', 'text', 'imageAsset', 'revealed', 'onTable'];
      assertKeys(item, handoutKeys, handoutKeys, 'Handout');
      if (typeof item.id !== 'string' || !TOKEN_ID.test(item.id) || ids.has(item.id)) fail('ID de handout inválido.');
      ids.add(item.id);
      let image = null;
      if (item.imageAsset !== null) {
        const expected = `handouts/${item.id}.`;
        if (typeof item.imageAsset !== 'string' || !item.imageAsset.startsWith(expected)
          || !/^handouts\/[a-f\d]{16}\.(?:png|jpg|webp|gif)$/iu.test(item.imageAsset)) fail('Imagem de handout inválida.');
        const extension = item.imageAsset.split('.').at(-1);
        image = imageDataUrl(asBuffer(files[item.imageAsset]), extension, MAX_HANDOUT_IMAGE_BYTES);
        allowedAssets.add(item.imageAsset);
      }
      if (typeof item.revealed !== 'boolean' || typeof item.onTable !== 'boolean') fail('Estado do handout inválido.');
      const note = [item.description, item.text].filter(Boolean).join('\n\n').slice(0, 2000);
      handouts.push({ id: item.id, name: validateHandoutName(item.title || 'Handout antigo'), note, image });
      if (item.revealed && image) {
        handoutInstances.push({
          id: item.id, handoutId: item.id,
          ...validateInstanceGeometry({ x: Math.min(180, 90 + index * 2), y: 90, width: 8, height: 8 }),
          locked: false, hidden: false,
        });
      }
    });
  } else if (version >= 12) {
    if (!Array.isArray(mesa.handouts) || mesa.handouts.length > MAX_HANDOUTS) fail('Handouts inválidos.');
    const ids = new Set();
    handouts = mesa.handouts.map((item) => {
      const handoutKeys = ['id', 'name', 'note', 'imageAsset'];
      assertKeys(item, handoutKeys, handoutKeys, 'Handout');
      if (typeof item.id !== 'string' || !TOKEN_ID.test(item.id) || ids.has(item.id)) fail('ID de handout inválido.');
      ids.add(item.id);
      let image = null;
      if (item.imageAsset !== null) {
        const expected = `handouts/${item.id}.`;
        if (typeof item.imageAsset !== 'string' || !item.imageAsset.startsWith(expected)
          || !/^handouts\/[a-f\d]{16}\.(?:png|jpg|webp|gif)$/iu.test(item.imageAsset)) fail('Imagem de handout inválida.');
        const extension = item.imageAsset.split('.').at(-1);
        image = imageDataUrl(asBuffer(files[item.imageAsset]), extension, MAX_HANDOUT_IMAGE_BYTES);
        allowedAssets.add(item.imageAsset);
      }
      return { id: item.id, name: validateHandoutName(item.name), note: validateHandoutNote(item.note), image };
    });
    if (!Array.isArray(mesa.handoutInstances) || mesa.handoutInstances.length > MAX_HANDOUT_INSTANCES) fail('Handouts no mapa inválidos.');
    const handoutIds = new Set(handouts.map((handout) => handout.id));
    const instanceIds = new Set();
    handoutInstances = mesa.handoutInstances.map((item) => {
      const instanceKeys = ['id', 'handoutId', 'x', 'y', 'width', 'height'];
      assertKeys(item, [...instanceKeys, 'locked', 'hidden'], instanceKeys, 'Handout no mapa');
      if (typeof item.id !== 'string' || !TOKEN_ID.test(item.id) || instanceIds.has(item.id)
        || !handoutIds.has(item.handoutId)) fail('Handout no mapa inválido.');
      if (item.locked !== undefined && typeof item.locked !== 'boolean') fail('Bloqueio do handout inválido.');
      if (item.hidden !== undefined && typeof item.hidden !== 'boolean') fail('Visibilidade do handout inválida.');
      instanceIds.add(item.id);
      return {
        id: item.id, handoutId: item.handoutId, ...validateInstanceGeometry(item),
        locked: item.locked === true, hidden: item.hidden === true,
      };
    });
  }

  let background = null;
  if (mesa.map.backgroundAsset !== null) {
    if (typeof mesa.map.backgroundAsset !== 'string' || !/^mapa\/fundo\.(?:png|jpg|webp|gif)$/u.test(mesa.map.backgroundAsset)) fail('Imagem de fundo inválida.');
    const extension = mesa.map.backgroundAsset.split('.').at(-1);
    background = imageDataUrl(asBuffer(files[mesa.map.backgroundAsset]), extension, MAX_IMAGE_BYTES);
    allowedAssets.add(mesa.map.backgroundAsset);
  }
  const tokenIds = new Set();
  let tokenImageBytes = 0;
  const tokens = mesa.tokens.map((item) => {
    const legacyKeys = ['id', 'name', 'x', 'y', 'color', 'size', 'ownerName', 'imageAsset'];
    const v2TokenKeys = ['renderMode', 'rotation', 'flipX', 'opacity', 'showName', 'borderColor', 'borderWidth', 'locked', 'collision', 'lantern'];
    const tokenKeys = version === 1 ? legacyKeys
      : version === 2 ? [...legacyKeys, ...v2TokenKeys]
        : version >= 8 ? [...legacyKeys, ...v2TokenKeys, 'lanternRadius', 'lanternAngle', 'mass']
          : [...legacyKeys, ...v2TokenKeys, 'lanternRadius', 'lanternAngle'];
    assertKeys(item, tokenKeys, tokenKeys, 'Token');
    if (typeof item.id !== 'string' || !TOKEN_ID.test(item.id) || tokenIds.has(item.id)) fail('ID de token inválido.');
    tokenIds.add(item.id);
    const point = validateCoordinates(item.x, item.y);
    const size = validateTokenSize(item.size);
    let image = null;
    if (item.imageAsset !== null) {
      const expected = `tokens/${item.id}.`;
      if (typeof item.imageAsset !== 'string' || !item.imageAsset.startsWith(expected) || !/^tokens\/[a-f\d]{16}\.(?:png|jpg|webp|gif)$/iu.test(item.imageAsset)) fail('Imagem de token inválida.');
      const extension = item.imageAsset.split('.').at(-1);
      const data = asBuffer(files[item.imageAsset]);
      tokenImageBytes += data.length;
      image = imageDataUrl(data, extension, MAX_IMAGE_BYTES);
      allowedAssets.add(item.imageAsset);
    }
    const properties = { ...TOKEN_DEFAULTS, ...(version === 1 ? {} : item) };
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
      lanternRadius: validateLanternRadius(properties.lanternRadius),
      lanternAngle: validateLanternAngle(properties.lanternAngle),
      mass: validateTokenMass(properties.mass),
    };
  });
  // Legacy archives may contain overlapping tokens (collision used to be
  // optional). They are accepted here and separated by the server on import.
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
  const extraMaps = [];
  if (multiMap) {
    const usedTokenIds = new Set(tokens.map((token) => token.id));
    const campaignHandoutIds = new Set(handouts.map((handout) => handout.id));
    for (const entry of mesa.maps) {
      if (entry.id === mesa.activeMapId) continue;
      extraMaps.push(parseExtraMap(entry, files, allowedAssets, campaignHandoutIds, usedTokenIds));
    }
  }
  const activeEntry = multiMap ? mesa.maps.find((entry) => entry.id === mesa.activeMapId) : null;
  const maps = [
    {
      id: multiMap ? mesa.activeMapId : LEGACY_MAP_ID,
      name: activeEntry ? activeEntry.name : 'Mapa 1',
      order: activeEntry ? activeEntry.order : 1,
      background, tokens, snapToGrid: mesa.settings.snapToGrid, cellSize, vision, walls,
      doorsInteractive: version >= 6 ? mesa.settings.doorsInteractive : false,
      handoutInstances, tokenImageBytes,
    },
    ...extraMaps,
  ].sort((left, right) => left.order - right.order);
  if ([...entries.keys()].some((name) => !allowedAssets.has(name))
    || [...allowedAssets].some((name) => !entries.has(name))) fail('O arquivo ACM contém arquivos extras ou está incompleto.');
  return {
    maps,
    activeMapId: multiMap ? mesa.activeMapId : LEGACY_MAP_ID,
    tokenImageBytes: maps.reduce((sum, map) => sum + map.tokenImageBytes, 0),
    background, tokens, snapToGrid: mesa.settings.snapToGrid, cellSize, diceButtons, vision, walls,
    doorsInteractive: version >= 6 ? mesa.settings.doorsInteractive : false,
    characters, characterConfig, handouts, handoutInstances,
  };
}

// Modern map entry (ACM v14+). Legacy single-map content goes through
// parseAcm's historical path above; this validates the additional maps.
function parseExtraMap(entry, files, allowedAssets, handoutIds, usedTokenIds) {
  assertKeys(entry, ['id', 'name', 'order', 'map', 'settings', 'vision', 'walls', 'tokens', 'handoutInstances'],
    ['id', 'name', 'order', 'map', 'settings', 'vision', 'walls', 'tokens', 'handoutInstances'], 'Mapa');
  if (typeof entry.id !== 'string' || !TOKEN_ID.test(entry.id)) fail('ID de mapa inválido.');
  const name = boundedText(entry.name, 'Nome do mapa', 40, 1);
  if (!Number.isInteger(entry.order) || entry.order < 1 || entry.order > MAX_MAPS) fail('Ordem de mapa inválida.');
  assertKeys(entry.map, ['backgroundAsset', 'grid'], ['backgroundAsset', 'grid'], 'Mapa');
  assertKeys(entry.map.grid, ['cellSize', 'maxCell'], ['cellSize', 'maxCell'], 'Grade');
  if (!Number.isInteger(entry.map.grid.cellSize) || entry.map.grid.cellSize < MIN_GRID_SPACING
    || entry.map.grid.cellSize > MAX_GRID_SPACING || entry.map.grid.maxCell !== MAX_CELL) fail('Configuração de grade incompatível.');
  const cellSize = entry.map.grid.cellSize;
  assertKeys(entry.settings, ['snapToGrid', 'doorsInteractive'], ['snapToGrid', 'doorsInteractive'], 'Configurações');
  if (typeof entry.settings.snapToGrid !== 'boolean' || typeof entry.settings.doorsInteractive !== 'boolean') fail('Estado da mesa inválido.');
  assertKeys(entry.vision, ['fogEnabled', 'fogColor', 'fogOpacity', 'hiddenMask', 'mistEnabled', 'mistOpacity', 'ambientMode', 'ambientLevel'],
    ['fogEnabled', 'fogColor', 'fogOpacity', 'hiddenMask', 'mistEnabled', 'mistOpacity', 'ambientMode', 'ambientLevel'], 'Visão');
  if (typeof entry.vision.fogEnabled !== 'boolean' || typeof entry.vision.mistEnabled !== 'boolean') fail('Configuração de visão inválida.');
  try { decodeFogMask(entry.vision.hiddenMask); }
  catch { fail('Máscara de visão inválida.'); }
  if (!AMBIENT_MODES.includes(entry.vision.ambientMode)) fail('Modo de iluminação inválido.');
  const vision = {
    fogEnabled: entry.vision.fogEnabled,
    fogColor: validateColor(entry.vision.fogColor),
    fogOpacity: validateTokenOpacity(entry.vision.fogOpacity),
    hiddenMask: entry.vision.hiddenMask,
    mistEnabled: entry.vision.mistEnabled,
    mistOpacity: validateTokenOpacity(entry.vision.mistOpacity),
    ambientMode: entry.vision.ambientMode,
    ambientLevel: validateTokenOpacity(entry.vision.ambientLevel),
  };
  if (!Array.isArray(entry.walls) || entry.walls.length > MAX_WALLS) fail('Paredes inválidas.');
  const wallIds = new Set();
  const walls = entry.walls.map((item) => {
    const wallKeys = ['id', 'kind', 'x1', 'y1', 'x2', 'y2', 'thickness', 'open',
      'hinge', 'openDirection', 'openAngle', 'autoOpen'];
    assertKeys(item, wallKeys, wallKeys, 'Parede');
    if (typeof item.id !== 'string' || !WALL_ID.test(item.id) || wallIds.has(item.id)) fail('ID de parede inválido.');
    wallIds.add(item.id);
    let validated;
    try { validated = validateWall(item); }
    catch (error) { return fail(error.message); }
    if (validated.kind === 'porta' ? typeof item.open !== 'boolean' : item.open !== false) fail('Estado da porta inválido.');
    return { id: item.id, ...validated, open: validated.kind === 'porta' ? item.open : false };
  });
  let background = null;
  if (entry.map.backgroundAsset !== null) {
    if (typeof entry.map.backgroundAsset !== 'string' || !/^mapa\/[a-f\d]{16}\.(?:png|jpg|webp|gif)$/u.test(entry.map.backgroundAsset)) fail('Imagem de fundo inválida.');
    const extension = entry.map.backgroundAsset.split('.').at(-1);
    background = imageDataUrl(asBuffer(files[entry.map.backgroundAsset]), extension, MAX_IMAGE_BYTES);
    allowedAssets.add(entry.map.backgroundAsset);
  }
  if (!Array.isArray(entry.tokens) || entry.tokens.length > 100) fail('Estado da mesa inválido.');
  let tokenImageBytes = 0;
  const tokens = entry.tokens.map((item) => {
    const tokenKeys = ['id', 'name', 'x', 'y', 'color', 'size', 'ownerName', 'imageAsset',
      'renderMode', 'rotation', 'flipX', 'opacity', 'showName', 'borderColor', 'borderWidth',
      'locked', 'collision', 'lantern', 'lanternRadius', 'lanternAngle', 'mass'];
    assertKeys(item, tokenKeys, tokenKeys, 'Token');
    if (typeof item.id !== 'string' || !TOKEN_ID.test(item.id) || usedTokenIds.has(item.id)) fail('ID de token inválido.');
    usedTokenIds.add(item.id);
    const point = validateCoordinates(item.x, item.y);
    const size = validateTokenSize(item.size);
    let image = null;
    if (item.imageAsset !== null) {
      const expected = `tokens/${item.id}.`;
      if (typeof item.imageAsset !== 'string' || !item.imageAsset.startsWith(expected)
        || !/^tokens\/[a-f\d]{16}\.(?:png|jpg|webp|gif)$/iu.test(item.imageAsset)) fail('Imagem de token inválida.');
      const extension = item.imageAsset.split('.').at(-1);
      const data = asBuffer(files[item.imageAsset]);
      tokenImageBytes += data.length;
      image = imageDataUrl(data, extension, MAX_IMAGE_BYTES);
      allowedAssets.add(item.imageAsset);
    }
    return {
      id: item.id,
      name: validateTokenName(item.name),
      ...point,
      color: validateColor(item.color),
      size,
      ownerName: validateName(item.ownerName),
      image,
      renderMode: validateTokenRenderMode(item.renderMode),
      rotation: validateTokenRotation(item.rotation),
      flipX: validateTokenBoolean(item.flipX, 'Inversão horizontal'),
      opacity: validateTokenOpacity(item.opacity),
      showName: validateTokenBoolean(item.showName, 'Visibilidade do nome'),
      borderColor: validateColor(item.borderColor),
      borderWidth: validateTokenBorderWidth(item.borderWidth),
      locked: validateTokenBoolean(item.locked, 'Bloqueio'),
      collision: validateTokenBoolean(item.collision, 'Colisão'),
      lantern: validateTokenBoolean(item.lantern, 'Lanterna'),
      lanternRadius: validateLanternRadius(item.lanternRadius),
      lanternAngle: validateLanternAngle(item.lanternAngle),
      mass: validateTokenMass(item.mass),
    };
  });
  if (!Array.isArray(entry.handoutInstances) || entry.handoutInstances.length > MAX_HANDOUT_INSTANCES) fail('Handouts no mapa inválidos.');
  const instanceIds = new Set();
  const handoutInstances = entry.handoutInstances.map((item) => {
    const instanceKeys = ['id', 'handoutId', 'x', 'y', 'width', 'height'];
    assertKeys(item, [...instanceKeys, 'locked', 'hidden'], instanceKeys, 'Handout no mapa');
    if (typeof item.id !== 'string' || !TOKEN_ID.test(item.id) || instanceIds.has(item.id)
      || !handoutIds.has(item.handoutId)) fail('Handout no mapa inválido.');
    if (item.locked !== undefined && typeof item.locked !== 'boolean') fail('Bloqueio do handout inválido.');
    if (item.hidden !== undefined && typeof item.hidden !== 'boolean') fail('Visibilidade do handout inválida.');
    instanceIds.add(item.id);
    return {
      id: item.id, handoutId: item.handoutId, ...validateInstanceGeometry(item),
      locked: item.locked === true, hidden: item.hidden === true,
    };
  });
  return {
    id: entry.id,
    name,
    order: entry.order,
    background, tokens, snapToGrid: entry.settings.snapToGrid, cellSize, vision, walls,
    doorsInteractive: entry.settings.doorsInteractive, handoutInstances, tokenImageBytes,
  };
}

module.exports = {
  FORMAT_VERSION, MAX_ARCHIVE_BYTES, MAX_ARCHIVE_CONTENT_BYTES, MAX_ARCHIVE_ENTRIES,
  createAcm, inspectZip, parseAcm,
};
