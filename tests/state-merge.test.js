'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { inventoryImageIndex, mergeInventoryImages } = require('../lib/state-merge');

const previous = [{
  id: 'aaaaaaaaaaaaaaaa',
  inventory: [
    { id: '000000000001', name: 'Espada', image: 'img-espada' },
    { id: '000000000002', name: 'Poção', image: 'img-pocao' },
  ],
}, {
  id: 'bbbbbbbbbbbbbbbb',
  inventory: [{ id: '000000000001', name: 'Escudo', image: 'img-escudo' }],
}];

test('imagens do inventário são preservadas pelo ID do item, mesmo reordenadas', () => {
  const index = inventoryImageIndex(previous);
  const incoming = [
    { id: '000000000002', name: 'Poção', quantity: 1, hasImage: true },
    { id: '000000000001', name: 'Espada', quantity: 1, hasImage: true },
  ];
  const merged = mergeInventoryImages(index, 'aaaaaaaaaaaaaaaa', incoming);
  assert.deepEqual(merged.map((item) => [item.id, item.image]), [
    ['000000000002', 'img-pocao'],
    ['000000000001', 'img-espada'],
  ]);
});

test('mesmo ID em personagens diferentes não associa a imagem errada', () => {
  const index = inventoryImageIndex(previous);
  assert.deepEqual(mergeInventoryImages(index, 'bbbbbbbbbbbbbbbb', [{ id: '000000000001', hasImage: true }]),
    [{ id: '000000000001', image: 'img-escudo' }]);
});

test('item removido desaparece, item novo entra e nada de imagem antiga reaparece', () => {
  const index = inventoryImageIndex(previous);
  const merged = mergeInventoryImages(index, 'aaaaaaaaaaaaaaaa', [
    { id: '000000000001', hasImage: false },
    { id: '000000000003', name: 'Novo', hasImage: true },
  ]);
  assert.deepEqual(merged, [
    { id: '000000000001', image: null },
    { id: '000000000003', name: 'Novo', image: null },
  ]);
});

test('imagem substituída prevalece sobre a versão anterior', () => {
  const index = inventoryImageIndex(previous);
  const merged = mergeInventoryImages(index, 'aaaaaaaaaaaaaaaa', [
    { id: '000000000001', image: 'img-nova' },
  ]);
  assert.deepEqual(merged, [{ id: '000000000001', image: 'img-nova' }]);
});
