'use strict';

const { randomInt } = require('node:crypto');
const { MAX_TOKEN_SIZE, MIN_TOKEN_SIZE } = require('./board-camera');

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_TOKEN_IMAGE_BYTES = MAX_IMAGE_BYTES;
// Combined payload of character, inventory and handout images per room.
const MAX_ROOM_IMAGE_BYTES = 32 * 1024 * 1024;
const AMBIENT_MODES = Object.freeze(['dia', 'entardecer', 'noite', 'personalizado']);
const AMBIENT_PRESETS = Object.freeze({ dia: 1, entardecer: 0.6, noite: 0.15 });

function text(value, { label, max, min = 1 }) {
  if (typeof value !== 'string') throw new Error(`${label} inválido.`);
  const result = value.normalize('NFC').trim();
  const length = Array.from(result).length;
  if (length < min || length > max || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(result)) {
    throw new Error(`${label} deve ter entre ${min} e ${max} caracteres.`);
  }
  return result;
}

function validateName(value) {
  return text(value, { label: 'Nome', max: 16 });
}

function validateRoomId(value) {
  if (typeof value !== 'string' || !/^[A-Z0-9]{6,12}$/u.test(value.toUpperCase())) {
    throw new Error('ID da sala inválido.');
  }
  return value.toUpperCase();
}

function validatePassword(value) {
  if (value === undefined || value === null || value === '') return '';
  return text(value, { label: 'Senha', min: 4, max: 64 });
}

function validateMessage(value) {
  return text(value, { label: 'Mensagem', max: 300 });
}

function validateTokenName(value) {
  return text(value, { label: 'Nome do token', max: 16 });
}

function validateMapName(value) {
  return text(value, { label: 'Nome do mapa', max: 40 });
}

function validateCoordinates(x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > 200 || y > 200) {
    throw new Error('Coordenadas inválidas.');
  }
  return { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 };
}

function validateTokenSize(value) {
  // Quarter-cell steps; the cap is a world-capacity safety limit, not a
  // creature size rule.
  if (typeof value !== 'number' || !Number.isFinite(value) || value < MIN_TOKEN_SIZE
    || value > MAX_TOKEN_SIZE || Math.round(value * 4) !== value * 4) {
    throw new Error('Tamanho do token inválido.');
  }
  return value;
}

function validateTokenRenderMode(value) {
  if (value !== 'circle' && value !== 'body') throw new Error('Modo de exibição do token inválido.');
  return value;
}

function validateTokenRotation(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 360) {
    throw new Error('Rotação do token inválida.');
  }
  return Math.round(value * 100) / 100;
}

function validateTokenOpacity(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
    throw new Error('Opacidade do token inválida.');
  }
  return Math.round(value * 100) / 100;
}

function validateTokenBoolean(value, label = 'Propriedade do token') {
  if (typeof value !== 'boolean') throw new Error(`${label} inválida.`);
  return value;
}

function validateTokenBorderWidth(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 6) {
    throw new Error('Espessura da borda inválida.');
  }
  return Math.round(value * 100) / 100;
}

function validateLanternRadius(value) {
  if (!Number.isInteger(value) || value < 1 || value > 12) {
    throw new Error('Alcance da lanterna inválido. Use de 1 a 12 células.');
  }
  return value;
}

function validateLanternAngle(value) {
  if (!Number.isInteger(value) || value < 30 || value > 360) {
    throw new Error('Ângulo de visão inválido. Use de 30 a 360 graus.');
  }
  return value;
}

function validateColor(value) {
  if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/iu.test(value)) {
    throw new Error('Cor inválida.');
  }
  return value.toUpperCase();
}

const MAX_DICE_GROUPS = 10;
const MAX_TOTAL_DICE = 50;

function parseDice(expression) {
  if (typeof expression !== 'string' || expression.length > 80) throw new Error('Comando de dados inválido.');
  const text = expression.trim().replace(/\s*([d+\-])\s*/giu, '$1');
  if (!text) throw new Error('Use /r NdS ou /r NdS+M, por exemplo: /r 2d6+3.');
  const groups = [];
  let modifier = 0;
  let totalDice = 0;
  let index = 0;
  while (index < text.length) {
    const sign = text[index] === '-' ? '-' : '+';
    if (text[index] === '+' || text[index] === '-') index += 1;
    const dice = /^(\d{1,2})d(\d{1,4})/iu.exec(text.slice(index));
    if (dice) {
      if (sign === '-') throw new Error('Grupos de dados não podem ter sinal negativo.');
      const count = Number(dice[1]);
      const sides = Number(dice[2]);
      if (count < 1 || count > 50 || sides < 2 || sides > 1000) {
        throw new Error('Limites: até 50 dados, d2 até d1000 e modificador de -10000 a 10000.');
      }
      totalDice += count;
      if (totalDice > MAX_TOTAL_DICE) throw new Error('Limites: até 50 dados por rolagem.');
      if (groups.length >= MAX_DICE_GROUPS) throw new Error(`Limites: até ${MAX_DICE_GROUPS} grupos de dados por rolagem.`);
      groups.push({ count, sides });
      index += dice[0].length;
      continue;
    }
    const number = /^(\d{1,5})/u.exec(text.slice(index));
    if (!number) throw new Error('Use /r NdS ou /r NdS+M, por exemplo: /r 2d6+3.');
    modifier += (sign === '-' ? -1 : 1) * Number(number[1]);
    index += number[0].length;
  }
  if (!groups.length) throw new Error('Use /r NdS ou /r NdS+M, por exemplo: /r 2d6+3.');
  if (Math.abs(modifier) > 10000) throw new Error('Limites: modificador de -10000 a 10000.');
  const legacy = groups.length === 1 ? { count: groups[0].count, sides: groups[0].sides } : {};
  const result = { ...legacy, modifier };
  // Kept non-enumerable so the original single-group return shape stays compatible.
  Object.defineProperty(result, 'groups', { value: groups, enumerable: false });
  return result;
}

function rollDice(expression, rng = randomInt) {
  const parsed = parseDice(expression);
  const groups = parsed.groups.map((group) => {
    const rolls = Array.from({ length: group.count }, () => rng(1, group.sides + 1));
    return { sides: group.sides, count: group.count, rolls, total: rolls.reduce((sum, roll) => sum + roll, 0) };
  });
  const rolls = groups.flatMap((group) => group.rolls);
  const total = groups.reduce((sum, group) => sum + group.total, parsed.modifier);
  const result = { rolls, modifier: parsed.modifier, total };
  Object.defineProperty(result, 'groups', { value: groups, enumerable: false });
  return result;
}

function imageBytesOf(value) {
  if (!value) return 0;
  return Buffer.byteLength(value.slice(value.indexOf(',') + 1), 'base64');
}

// Identical data URLs count once: the same image shared by several objects
// must not consume the room budget multiple times.
function uniqueImageBytes(values = []) {
  const seen = new Set();
  let total = 0;
  for (const value of values) {
    if (!value || seen.has(value)) continue;
    seen.add(value);
    total += imageBytesOf(value);
  }
  return total;
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

// Canonical base64 check without re-encoding the whole payload: only the last
// quantum can carry non-zero unused bits.
function isCanonicalBase64(value) {
  if (!value.length || value.length % 4 !== 0) return false;
  if (!/^[a-z0-9+/]*={0,2}$/iu.test(value)) return false;
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  if (!padding) return true;
  const last = BASE64_ALPHABET.indexOf(value[value.length - padding - 1]);
  if (last < 0) return false;
  return padding === 2 ? (last & 0x0f) === 0 : (last & 0x03) === 0;
}

function isAnimatedImageDataUrl(value) {
  return typeof value === 'string' && /^data:image\/gif;base64,/iu.test(value);
}

function validateImageDataUrl(value, maxBytes = MAX_IMAGE_BYTES) {
  if (!Number.isInteger(maxBytes) || maxBytes < 1) {
    throw new Error(`Imagem maior que ${Math.round(maxBytes / 1024 / 1024 * 100) / 100} MiB.`);
  }
  if (typeof value !== 'string') throw new Error('Envie uma imagem PNG, JPEG, WebP ou GIF válida.');
  const comma = value.indexOf(',');
  const match = /^data:(image\/(?:png|jpeg|webp|gif));base64$/iu.exec(comma < 0 ? '' : value.slice(0, comma));
  if (!match) throw new Error('Envie uma imagem PNG, JPEG, WebP ou GIF válida.');
  const mime = match[1].toLowerCase();
  const base64 = value.slice(comma + 1);
  const limitLabel = Math.round(maxBytes / 1024 / 1024 * 100) / 100;
  // Check the encoded length before allocating the decoded buffer.
  if (base64.length > Math.ceil(maxBytes * 4 / 3) + 4) throw new Error(`Imagem maior que ${limitLabel} MiB.`);
  if (!isCanonicalBase64(base64)) throw new Error('Envie uma imagem PNG, JPEG, WebP ou GIF válida.');
  const bytes = Buffer.from(base64, 'base64');
  if (!bytes.length || bytes.length > maxBytes) throw new Error(`Imagem inválida ou maior que ${limitLabel} MiB.`);
  const png = bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const jpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const webp = bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  const gif = bytes.length >= 6 && ['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6));
  if (!(mime === 'image/png' && png) && !(mime === 'image/jpeg' && jpeg)
    && !(mime === 'image/webp' && webp) && !(mime === 'image/gif' && gif)) {
    throw new Error('O conteúdo do arquivo não corresponde ao tipo da imagem.');
  }
  const normalized = `data:${mime};base64,`;
  return value.startsWith(normalized) ? value : `${normalized}${base64}`;
}

function validateTokenMass(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0.1 || value > 10) {
    throw new Error('Massa do token inválida. Use de 0.1 a 10.');
  }
  return Math.round(value * 100) / 100;
}

module.exports = {
  AMBIENT_MODES,
  AMBIENT_PRESETS,
  MAX_IMAGE_BYTES,
  MAX_ROOM_IMAGE_BYTES,
  MAX_TOKEN_IMAGE_BYTES,
  imageBytesOf,
  isAnimatedImageDataUrl,
  parseDice,
  rollDice,
  validateColor,
  validateCoordinates,
  validateImageDataUrl,
  validateLanternAngle,
  validateLanternRadius,
  validateMapName,
  validateMessage,
  validateName,
  validatePassword,
  validateRoomId,
  validateTokenName,
  validateTokenBoolean,
  validateTokenBorderWidth,
  validateTokenMass,
  validateTokenOpacity,
  validateTokenRenderMode,
  validateTokenRotation,
  validateTokenSize,
  uniqueImageBytes,
};
