'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { CATEGORIES, SHORTCUTS, eventFor, resolve } = require('../lib/editor-shortcuts');

test('todos os atalhos exibidos (exceto clique) resolvem para a ação anunciada', () => {
  const seen = new Set();
  for (const shortcut of SHORTCUTS) {
    if (shortcut.displayOnly) continue;
    const key = `${shortcut.id}:${shortcut.keys}`;
    if (seen.has(key)) continue;
    seen.add(key);
    assert.equal(resolve(eventFor(shortcut.keys)), shortcut.id, `${shortcut.keys} → ${shortcut.id}`);
  }
});

test('Ctrl+O/P/D/R mapeiam ferramentas', () => {
  assert.equal(resolve(eventFor('Ctrl + O')), 'ortho');
  assert.equal(resolve(eventFor('Ctrl + P')), 'walls');
  assert.equal(resolve(eventFor('Ctrl + D')), 'doors');
  assert.equal(resolve(eventFor('Ctrl + R')), 'continuous');
});

test('atalhos básicos de edição continuam mapeados', () => {
  assert.equal(resolve(eventFor('Ctrl + C')), 'copy');
  assert.equal(resolve(eventFor('Ctrl + V')), 'paste');
  assert.equal(resolve(eventFor('Delete')), 'delete');
  assert.equal(resolve(eventFor('Ctrl + Z')), 'undo');
  assert.equal(resolve(eventFor('Ctrl + Shift + Z')), 'redo');
  assert.equal(resolve(eventFor('Ctrl + Y')), 'redo');
  assert.equal(resolve(eventFor('Escape')), 'escape');
  assert.equal(resolve(eventFor('Enter')), 'enter');
  assert.equal(resolve(eventFor('F8')), 'ortho');
});

test('teclas sem atalho e combinações com Alt não são capturadas', () => {
  assert.equal(resolve(eventFor('A')), null);
  assert.equal(resolve({ key: 'p', ctrlKey: true, altKey: true }), null);
  assert.equal(resolve({ key: 'r', ctrlKey: false }), null);
});

test('categorias do painel de ajuda são estáveis', () => {
  assert.deepEqual(CATEGORIES, ['Ferramentas', 'Edição', 'Desenho']);
  for (const category of CATEGORIES) {
    assert.ok(SHORTCUTS.some((shortcut) => shortcut.category === category));
  }
});
