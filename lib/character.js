'use strict';

const crypto = require('node:crypto');
const {
  parseDice, validateColor, validateImageDataUrl, validateTokenRenderMode, validateTokenSize,
} = require('./validation');

const VISIBILITIES = ['public', 'owner', 'master'];
const FIELD_TYPES = ['text', 'number', 'formula', 'longtext'];
const SYSTEMS = ['universal'];
const MAX_CHARACTERS = 64;
const MAX_FIELDS = 60;
const MAX_TEXT_VALUE = 500;
const MAX_LONG_TEXT_VALUE = 5000;
const MAX_INVENTORY_ITEMS = 100;
const MAX_CHARACTER_DICE_BUTTONS = 20;
const ITEM_TYPES = ['item', 'weapon', 'equipment', 'consumable', 'document', 'custom'];
const MAX_ITEM_PROPERTIES = 12;
const MAX_ITEM_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_CHARACTER_IMAGE_BYTES = 20 * 1024 * 1024;
const MAX_CHARACTER_IMAGE_BYTES_PER_ROOM = Number.POSITIVE_INFINITY;
const DEFAULT_TOKEN_CONFIG = Object.freeze({ color: '#D7A95B', size: 1, renderMode: 'circle' });

function boundedText(value, label, max, min = 1) {
  if (typeof value !== 'string') throw new Error(`${label} inválido.`);
  const result = value.normalize('NFC').trim();
  const length = Array.from(result).length;
  if (length < min || length > max) throw new Error(`${label} deve ter entre ${min} e ${max} caracteres.`);
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u.test(result)) throw new Error(`${label} inválido.`);
  return result;
}

function validateCharacterName(value) {
  return boundedText(value, 'Nome do personagem', 32);
}

function validateVisibility(value) {
  if (!VISIBILITIES.includes(value)) throw new Error('Visibilidade do personagem inválida.');
  return value;
}

function validateSystem(value) {
  if (!SYSTEMS.includes(value)) throw new Error('Sistema de ficha inválido.');
  return value;
}

function validateField(input, seenIds, seenKeys) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Campo de ficha inválido.');
  const key = boundedText(input.key, 'Chave do campo', 32);
  if (!/^[\p{L}\p{N}_ .-]+$/u.test(key)) throw new Error('Chave do campo inválida.');
  if (seenKeys.has(key)) throw new Error('Chave de campo repetida.');
  seenKeys.add(key);
  const label = boundedText(input.label === undefined ? key : input.label, 'Rótulo do campo', 48);
  const type = FIELD_TYPES.includes(input.type) ? input.type : 'text';
  let value;
  if (type === 'number') {
    if (typeof input.value !== 'number' || !Number.isFinite(input.value)) throw new Error('Valor numérico do campo inválido.');
    value = input.value;
  } else {
    if (typeof input.value !== 'string') throw new Error('Valor do campo inválido.');
    const max = type === 'longtext' ? MAX_LONG_TEXT_VALUE : MAX_TEXT_VALUE;
    if (Array.from(input.value).length > max) throw new Error(`Valor do campo excede ${max} caracteres.`);
    value = input.value;
  }
  let id = typeof input.id === 'string' && /^[a-f\d]{12}$/iu.test(input.id) ? input.id.toLowerCase() : crypto.randomBytes(6).toString('hex');
  if (seenIds.has(id)) id = crypto.randomBytes(6).toString('hex');
  seenIds.add(id);
  return { id, key, label, type, value };
}

function validateFields(fields) {
  if (!Array.isArray(fields) || fields.length > MAX_FIELDS) throw new Error(`A ficha aceita até ${MAX_FIELDS} campos.`);
  const seenIds = new Set();
  const seenKeys = new Set();
  return fields.map((field) => validateField(field, seenIds, seenKeys));
}

function defaultFields() {
  return validateFields([
    { key: 'nivel', label: 'Nível', type: 'number', value: 1 },
    { key: 'pv', label: 'Pontos de Vida', type: 'number', value: 10 },
    { key: 'defesa', label: 'Defesa', type: 'number', value: 10 },
    { key: 'notas', label: 'Anotações', type: 'longtext', value: '' },
  ]);
}

function validateItemProperties(properties) {
  if (properties === undefined || properties === null) return [];
  if (!Array.isArray(properties) || properties.length > MAX_ITEM_PROPERTIES) throw new Error('Propriedades do item inválidas.');
  return properties.map((property) => ({
    key: boundedText(property?.key, 'Chave da propriedade', 32),
    value: boundedText(property?.value, 'Valor da propriedade', 200, 0),
  }));
}

function optionalFormula(value, label) {
  if (value === undefined || value === null || value === '') return '';
  const formula = boundedText(value, label, 24);
  parseDice(formula);
  return formula;
}

function validateInventory(items) {
  if (items === undefined || items === null) return [];
  if (!Array.isArray(items) || items.length > MAX_INVENTORY_ITEMS) {
    throw new Error(`O inventário aceita até ${MAX_INVENTORY_ITEMS} itens.`);
  }
  const ids = new Set();
  return items.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new Error('Item de inventário inválido.');
    const name = boundedText(item.name, 'Nome do item', 64);
    const description = item.description === undefined || item.description === null
      ? '' : boundedText(item.description, 'Descrição do item', 500, 0);
    const extra = item.extra === undefined || item.extra === null
      ? '' : boundedText(item.extra, 'Informação extra do item', 300, 0);
    const quantity = item.quantity === undefined ? 1 : item.quantity;
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 9999) throw new Error('Quantidade do item inválida.');
    let id = typeof item.id === 'string' && /^[a-f\d]{12}$/iu.test(item.id) ? item.id.toLowerCase() : crypto.randomBytes(6).toString('hex');
    if (ids.has(id)) id = crypto.randomBytes(6).toString('hex');
    ids.add(id);
    const type = ITEM_TYPES.includes(item.type) ? item.type : 'item';
    const weapon = type === 'weapon' ? {
      attack: optionalFormula(item.attack, 'Fórmula de ataque'),
      damage: optionalFormula(item.damage, 'Fórmula de dano'),
      damageType: item.damageType ? boundedText(item.damageType, 'Tipo de dano', 32) : '',
      range: item.range ? boundedText(item.range, 'Alcance', 32) : '',
      crit: item.crit ? boundedText(String(item.crit), 'Crítico', 16) : '',
    } : null;
    let image = null;
    if (item.image) image = validateImageDataUrl(item.image, MAX_ITEM_IMAGE_BYTES);
    const handoutId = typeof item.handoutId === 'string' && /^[a-f\d]{16}$/iu.test(item.handoutId)
      ? item.handoutId.toLowerCase() : null;
    return {
      id, type, name, description, quantity, extra, image, handoutId, weapon,
      properties: validateItemProperties(item.properties),
    };
  });
}

function validateCharacterDiceButtons(buttons) {
  if (buttons === undefined || buttons === null) return [];
  if (!Array.isArray(buttons) || buttons.length > MAX_CHARACTER_DICE_BUTTONS) {
    throw new Error(`A ficha aceita até ${MAX_CHARACTER_DICE_BUTTONS} botões de dados.`);
  }
  const ids = new Set();
  return buttons.map((button) => {
    if (!button || typeof button !== 'object' || Array.isArray(button)) throw new Error('Botão de dados inválido.');
    const name = boundedText(button.name, 'Nome do botão', 32);
    const formula = boundedText(button.formula, 'Fórmula do botão', 24);
    parseDice(formula);
    let id = typeof button.id === 'string' && /^[a-f\d]{12}$/iu.test(button.id) ? button.id.toLowerCase() : crypto.randomBytes(6).toString('hex');
    if (ids.has(id)) id = crypto.randomBytes(6).toString('hex');
    ids.add(id);
    return { id, name, formula };
  });
}

function validateTokenConfig(input) {
  if (input === undefined || input === null) return { ...DEFAULT_TOKEN_CONFIG };
  if (typeof input !== 'object' || Array.isArray(input)) throw new Error('Configuração do token do personagem inválida.');
  return {
    color: input.color === undefined ? DEFAULT_TOKEN_CONFIG.color : validateColor(input.color),
    size: input.size === undefined ? DEFAULT_TOKEN_CONFIG.size : validateTokenSize(input.size),
    renderMode: input.renderMode === undefined ? DEFAULT_TOKEN_CONFIG.renderMode : validateTokenRenderMode(input.renderMode),
  };
}

function validateCharacterImage(value) {
  if (value === null || value === undefined || value === '') return null;
  return validateImageDataUrl(value, MAX_CHARACTER_IMAGE_BYTES);
}

function characterVisibleTo(character, memberId, role) {
  if (!character) return false;
  if (role === 'mestre') return true;
  if (character.visibility === 'master') return false;
  if (character.ownerId === memberId) return true;
  return character.visibility === 'public';
}

module.exports = {
  DEFAULT_TOKEN_CONFIG,
  FIELD_TYPES,
  ITEM_TYPES,
  MAX_CHARACTERS,
  MAX_CHARACTER_DICE_BUTTONS,
  MAX_CHARACTER_IMAGE_BYTES,
  MAX_CHARACTER_IMAGE_BYTES_PER_ROOM,
  MAX_FIELDS,
  MAX_INVENTORY_ITEMS,
  MAX_LONG_TEXT_VALUE,
  MAX_TEXT_VALUE,
  SYSTEMS,
  VISIBILITIES,
  characterVisibleTo,
  defaultFields,
  validateCharacterDiceButtons,
  validateCharacterImage,
  validateCharacterName,
  validateField,
  validateFields,
  validateInventory,
  validateSystem,
  validateTokenConfig,
  validateVisibility,
};
