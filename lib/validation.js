'use strict';

const { randomInt } = require('node:crypto');

const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_TOKEN_IMAGE_BYTES = 1024 * 1024;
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

function validateCoordinates(x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > 200 || y > 200) {
    throw new Error('Coordenadas inválidas.');
  }
  return { x: Math.round(x * 100) / 100, y: Math.round(y * 100) / 100 };
}

function validateTokenSize(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0.5 || value > 3 || Math.round(value * 4) !== value * 4) {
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

function parseDice(expression) {
  if (typeof expression !== 'string' || expression.length > 24) throw new Error('Comando de dados inválido.');
  const match = /^\s*(\d{1,2})\s*d\s*(\d{1,4})\s*([+-]\s*\d{1,4})?\s*$/iu.exec(expression);
  if (!match) throw new Error('Use /r NdS ou /r NdS+M, por exemplo: /r 2d6+3.');
  const count = Number(match[1]);
  const sides = Number(match[2]);
  const modifier = match[3] ? Number(match[3].replaceAll(' ', '')) : 0;
  if (count < 1 || count > 50 || sides < 2 || sides > 1000 || Math.abs(modifier) > 10000) {
    throw new Error('Limites: até 50 dados, d2 até d1000 e modificador de -10000 a 10000.');
  }
  return { count, sides, modifier };
}

function rollDice(expression, rng = randomInt) {
  const { count, sides, modifier } = parseDice(expression);
  const rolls = Array.from({ length: count }, () => rng(1, sides + 1));
  return { rolls, modifier, total: rolls.reduce((sum, roll) => sum + roll, modifier) };
}

function validateImageDataUrl(value, maxBytes = MAX_IMAGE_BYTES) {
  if (!Number.isInteger(maxBytes) || maxBytes < 1 || typeof value !== 'string' || value.length > Math.ceil(maxBytes * 4 / 3) + 64) {
    throw new Error(`Imagem maior que ${Math.round(maxBytes / 1024 / 1024 * 100) / 100} MB.`);
  }
  const match = /^data:image\/(png|jpeg|webp);base64,([a-z0-9+/]*={0,2})$/iu.exec(value);
  if (!match || match[2].length % 4 !== 0) throw new Error('Envie uma imagem PNG, JPEG ou WebP válida.');
  const mime = `image/${match[1].toLowerCase()}`;
  const bytes = Buffer.from(match[2], 'base64');
  if (!bytes.length || bytes.length > maxBytes || bytes.toString('base64') !== match[2]) {
    throw new Error(`Imagem inválida ou maior que ${Math.round(maxBytes / 1024 / 1024 * 100) / 100} MB.`);
  }
  const png = bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  const jpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  const webp = bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
  if (!(mime === 'image/png' && png) && !(mime === 'image/jpeg' && jpeg) && !(mime === 'image/webp' && webp)) {
    throw new Error('O conteúdo do arquivo não corresponde ao tipo da imagem.');
  }
  return `data:${mime};base64,${bytes.toString('base64')}`;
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
  MAX_TOKEN_IMAGE_BYTES,
  parseDice,
  rollDice,
  validateColor,
  validateCoordinates,
  validateImageDataUrl,
  validateLanternAngle,
  validateLanternRadius,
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
};
