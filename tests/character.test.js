'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  characterVisibleTo, defaultFields, validateCharacterDiceButtons, validateCharacterImage, validateCharacterName,
  validateFields, validateInventory, validateTokenConfig, validateVisibility,
} = require('../lib/character');
const { MAX_TOKEN_SIZE } = require('../lib/board-camera');

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jXXcAAAAASUVORK5CYII=';

test('nome e visibilidade do personagem são validados', () => {
  assert.equal(validateCharacterName('  Aria  '), 'Aria');
  assert.throws(() => validateCharacterName(''), /Nome do personagem/iu);
  assert.throws(() => validateCharacterName('x'.repeat(33)), /32/iu);
  assert.equal(validateVisibility('public'), 'public');
  assert.throws(() => validateVisibility('todos'), /visibilidade/iu);
});

test('ficha universal aceita texto, número e fórmula com ids e chaves únicos', () => {
  const fields = validateFields([
    { key: 'forca', label: 'Força', type: 'number', value: 3 },
    { key: 'classe', label: 'Classe', type: 'text', value: 'Guerreiro' },
    { key: 'ataque', label: 'Ataque', type: 'formula', value: '1d20+3' },
  ]);
  assert.equal(fields.length, 3);
  assert.equal(new Set(fields.map((field) => field.id)).size, 3);
  assert.equal(fields[0].value, 3);
  assert.throws(() => validateFields([{ key: 'a', value: '1' }, { key: 'a', value: '2' }]), /repetida/iu);
  assert.throws(() => validateFields([{ key: 'a', type: 'number', value: '1' }]), /numérico/iu);
  assert.throws(() => validateFields([{ key: 'a', value: 'x'.repeat(501) }]), /500/iu);
  assert.throws(() => validateFields('nope'), /ficha/iu);
});

test('ficha padrão é válida e reutilizável', () => {
  const fields = defaultFields();
  assert.ok(fields.length >= 4);
  assert.ok(fields.some((field) => field.key === 'pv' && field.type === 'number'));
  assert.equal(new Set(fields.map((field) => field.id)).size, fields.length);
});

test('configuração do token e imagem do personagem são validadas', () => {
  assert.deepEqual(validateTokenConfig(undefined), { color: '#D7A95B', size: 1, renderMode: 'circle' });
  assert.deepEqual(validateTokenConfig({ color: '#44aa77', size: 1.5, renderMode: 'body' }),
    { color: '#44AA77', size: 1.5, renderMode: 'body' });
  assert.throws(() => validateTokenConfig({ size: MAX_TOKEN_SIZE + 1 }), /tamanho/iu);
  assert.throws(() => validateTokenConfig({ size: 1.1 }), /tamanho/iu);
  assert.equal(validateTokenConfig({ size: 10 }).size, 10);
  assert.throws(() => validateTokenConfig({ renderMode: 'sprite' }), /exibição/iu);
  assert.equal(validateCharacterImage(null), null);
  assert.equal(validateCharacterImage(PNG), PNG);
  assert.throws(() => validateCharacterImage('data:image/png;base64,AAAA'), /imagem/iu);
});

test('inventário valida itens, quantidades e ids únicos', () => {
  const items = validateInventory([
    { name: 'Espada', quantity: 2, description: 'Corte', extra: '1d8' },
    { name: 'Poção' },
  ]);
  assert.equal(items.length, 2);
  assert.equal(items[0].quantity, 2);
  assert.equal(items[1].quantity, 1);
  assert.equal(new Set(items.map((item) => item.id)).size, 2);
  assert.throws(() => validateInventory([{ name: 'A', quantity: 0 }]), /quantidade/iu);
  assert.throws(() => validateInventory([{ name: 'A', quantity: 1.5 }]), /quantidade/iu);
  assert.throws(() => validateInventory([{ name: '' }]), /nome do item/iu);
  assert.throws(() => validateInventory('nope'), /inventário/iu);
});

test('botões de dados da ficha validam fórmula segura e limites', () => {
  const buttons = validateCharacterDiceButtons([{ name: 'Ataque', formula: '1d20+5' }, { name: 'Dano', formula: '2d6' }]);
  assert.equal(buttons.length, 2);
  assert.equal(new Set(buttons.map((button) => button.id)).size, 2);
  assert.throws(() => validateCharacterDiceButtons([{ name: 'X', formula: 'alert(1)' }]), /NdS/iu);
  assert.throws(() => validateCharacterDiceButtons([{ name: '', formula: '1d20' }]), /nome/iu);
});

test('visibilidade controla quem recebe o personagem', () => {
  const character = { ownerId: 'a', visibility: 'owner' };
  assert.equal(characterVisibleTo(character, 'a', 'jogador'), true);
  assert.equal(characterVisibleTo(character, 'b', 'jogador'), false);
  assert.equal(characterVisibleTo(character, 'b', 'mestre'), true);
  assert.equal(characterVisibleTo({ ...character, visibility: 'public' }, 'b', 'jogador'), true);
  assert.equal(characterVisibleTo({ ...character, visibility: 'master' }, 'a', 'jogador'), false);
});
