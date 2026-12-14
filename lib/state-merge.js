(function expose(root) {
'use strict';

// Inventory item ids are unique inside one character, not across the room, so
// the cache key includes the character id. Images are matched by id, never by
// array position.
function inventoryImageIndex(characters = []) {
  const index = new Map();
  for (const character of characters) {
    for (const item of character?.inventory || []) {
      if (item?.id && item.image) index.set(`${character.id}:${item.id}`, item.image);
    }
  }
  return index;
}

function mergeInventoryImages(index, characterId, inventory = []) {
  return inventory.map((item) => {
    if (Object.hasOwn(item, 'image')) return item;
    const { hasImage, ...rest } = item;
    const cached = index.get(`${characterId}:${item.id}`);
    return { ...rest, image: hasImage === false ? null : cached || null };
  });
}

const api = { inventoryImageIndex, mergeInventoryImages };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VttStateMerge = api;
})(globalThis);
