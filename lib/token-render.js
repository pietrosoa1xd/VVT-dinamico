(function expose(root) {
'use strict';

function positive(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new Error(`${label} inválido.`);
  return value;
}

// Fits the whole image inside the token footprint without cropping or
// deforming it. The limiting dimension fills the footprint; the other keeps
// the original aspect ratio.
function bodyImageRect(imageWidth, imageHeight, footprint) {
  positive(imageWidth, 'Largura da imagem');
  positive(imageHeight, 'Altura da imagem');
  positive(footprint, 'Tamanho do token');
  const scale = Math.min(footprint / imageWidth, footprint / imageHeight);
  return { width: imageWidth * scale, height: imageHeight * scale, scale };
}

function bodyHitTest(imageWidth, imageHeight, footprint, localX, localY) {
  const rect = bodyImageRect(imageWidth, imageHeight, footprint);
  return Math.abs(localX) <= rect.width / 2 && Math.abs(localY) <= rect.height / 2;
}

const api = { bodyHitTest, bodyImageRect };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VttTokenRender = api;
})(globalThis);
