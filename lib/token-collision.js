'use strict';

// Every token is physically solid. The legacy `collision` property is kept for
// ACM compatibility but no longer disables contact between characters.
function tokensOverlap(first, second) {
  if (!first || !second) return false;
  const halfWidth = ((first.size || 1) + (second.size || 1)) / 2;
  return Math.abs(first.x - second.x) < halfWidth && Math.abs(first.y - second.y) < halfWidth;
}

module.exports = { tokensOverlap };
