'use strict';

function tokensOverlap(first, second) {
  if (first?.collision !== true || second?.collision !== true) return false;
  const halfWidth = (first.size + second.size) / 2;
  return Math.abs(first.x - second.x) < halfWidth && Math.abs(first.y - second.y) < halfWidth;
}

module.exports = { tokensOverlap };
