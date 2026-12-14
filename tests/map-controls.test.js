'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  GRID_MAX_SIZE, GRID_MIN_SIZE, TOKEN_MAX_SIZE, TOKEN_MIN_SIZE,
  ignoresLanternCone, isPinchWheel, nextGridSize, nextTokenSize, wheelAction,
} = require('../lib/map-controls');

test('grade aumenta e diminui em passos controlados e respeita os limites', () => {
  assert.equal(nextGridSize(48, 1), 52);
  assert.equal(nextGridSize(48, -1), 44);
  assert.equal(nextGridSize(GRID_MAX_SIZE, 1), GRID_MAX_SIZE);
  assert.equal(nextGridSize(GRID_MIN_SIZE, -1), GRID_MIN_SIZE);
  assert.equal(nextGridSize(48, 1, { step: 8 }), 56);
});

test('token aumenta e diminui em quartos de célula e respeita os limites', () => {
  assert.equal(nextTokenSize(1, 1), 1.25);
  assert.equal(nextTokenSize(1, -1), 0.75);
  assert.equal(nextTokenSize(TOKEN_MAX_SIZE, 1), TOKEN_MAX_SIZE);
  assert.equal(nextTokenSize(TOKEN_MIN_SIZE, -1), TOKEN_MIN_SIZE);
  assert.equal(nextTokenSize(1.24, 1), 1.5, 'valor fora da grade é normalizado');
  assert.equal(nextTokenSize(3, 1), 3.25, 'o antigo teto de 3 não limita mais');
  assert.ok(TOKEN_MAX_SIZE > 3);
});

test('Ctrl + scroll escolhe exatamente um alvo: token sob o cursor, grade ou câmera', () => {
  assert.equal(wheelAction({ ctrlKey: true, tokenTarget: true, tokenSelected: true, tokenEditable: true }), 'token');
  assert.equal(wheelAction({ ctrlKey: true, canEditGrid: true, tokenTarget: true, tokenSelected: false, tokenEditable: true }), 'grid');
  assert.equal(wheelAction({ ctrlKey: true, canEditGrid: true, tokenSelected: true, tokenEditable: true }), 'grid');
  assert.equal(wheelAction({ ctrlKey: true, canEditGrid: true }), 'grid');
  assert.equal(wheelAction({ ctrlKey: true, tokenSelected: true, tokenEditable: false }), 'zoom');
});

test('scroll sem Ctrl mantém rotação do token e zoom quando não há token', () => {
  assert.equal(wheelAction({ tokenSelected: true, tokenEditable: true }), 'rotate');
  assert.equal(wheelAction({ tokenSelected: true, tokenEditable: false }), 'zoom');
  assert.equal(wheelAction({}), 'zoom');
});

test('token selecionado ou do próprio jogador não é ocultado pelo cone da lanterna', () => {
  assert.equal(ignoresLanternCone({ tokenId: 'a', selectedTokenId: 'a', tokenOwnerId: 'x', memberId: 'm' }), true);
  assert.equal(ignoresLanternCone({ tokenId: 'a', selectedTokenId: null, tokenOwnerId: 'm', memberId: 'm' }), true);
  assert.equal(ignoresLanternCone({ tokenId: 'a', selectedTokenId: 'b', tokenOwnerId: 'x', memberId: 'm' }), false);
  assert.equal(ignoresLanternCone({ tokenId: 'a', selectedTokenId: null, tokenOwnerId: null, memberId: 'm' }), false);
});

test('pinch do trackpad chega como wheel com ctrlKey e continua sendo zoom', () => {
  assert.equal(isPinchWheel({ ctrlKey: true, modifierHeld: false }), true);
  assert.equal(isPinchWheel({ ctrlKey: true, modifierHeld: true }), false);
  assert.equal(isPinchWheel({ ctrlKey: false }), false);
  // No pinch, o renderer força zoom mesmo com token selecionado.
  assert.equal(wheelAction({ ctrlKey: false, tokenSelected: true, tokenEditable: true }), 'rotate');
});
