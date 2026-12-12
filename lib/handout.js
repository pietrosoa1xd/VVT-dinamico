'use strict';

const { validateImageDataUrl } = require('./validation');

const MAX_HANDOUTS = 100;
const MAX_HANDOUT_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_HANDOUT_IMAGE_BYTES_PER_ROOM = Number.POSITIVE_INFINITY;
const MAX_HANDOUT_NOTE = 2000;
const MAX_HANDOUT_INSTANCES = 50;
const MAX_INSTANCE_SIDE = 50;

function boundedText(value, label, max, min = 0) {
  if (typeof value !== 'string') throw new Error(`${label} inválido.`);
  const result = value.normalize('NFC');
  const length = Array.from(result).length;
  if (length < min || length > max) throw new Error(`${label} deve ter entre ${min} e ${max} caracteres.`);
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(result)) throw new Error(`${label} inválido.`);
  return result;
}

function validateHandoutName(value) {
  return boundedText(value, 'Nome do handout', 64, 1).trim();
}

function validateHandoutNote(value) {
  return value === undefined || value === null ? '' : boundedText(value, 'Nota do handout', MAX_HANDOUT_NOTE);
}

function validateHandoutImage(value) {
  if (value === null || value === undefined || value === '') return null;
  return validateImageDataUrl(value, MAX_HANDOUT_IMAGE_BYTES);
}

function coordinate(value, label, max) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max) throw new Error(`${label} inválido.`);
  return Math.round(value * 100) / 100;
}

function validateInstanceGeometry(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Geometria do handout inválida.');
  const x = coordinate(input.x === undefined ? 90 : input.x, 'X do handout', 201);
  const y = coordinate(input.y === undefined ? 90 : input.y, 'Y do handout', 201);
  const width = coordinate(input.width === undefined ? 8 : input.width, 'Largura do handout', MAX_INSTANCE_SIDE);
  const height = coordinate(input.height === undefined ? 8 : input.height, 'Altura do handout', MAX_INSTANCE_SIDE);
  if (width < 1 || height < 1) throw new Error('O handout precisa ter pelo menos 1 célula.');
  return { x, y, width, height };
}

function imageBytes(value) {
  return value ? Buffer.byteLength(value.slice(value.indexOf(',') + 1), 'base64') : 0;
}

module.exports = {
  MAX_HANDOUTS,
  MAX_HANDOUT_IMAGE_BYTES,
  MAX_HANDOUT_IMAGE_BYTES_PER_ROOM,
  MAX_HANDOUT_INSTANCES,
  MAX_HANDOUT_NOTE,
  MAX_INSTANCE_SIDE,
  imageBytes,
  validateHandoutImage,
  validateHandoutName,
  validateHandoutNote,
  validateInstanceGeometry,
};
