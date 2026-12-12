(function expose(root) {
'use strict';

// Single source of truth for the editor shortcuts: the keyboard handler and
// the help panel both read this list.
const SHORTCUTS = [
  { id: 'ortho', category: 'Ferramentas', keys: 'Ctrl + O', description: 'Ativar/desativar desenho ortogonal' },
  { id: 'walls', category: 'Ferramentas', keys: 'Ctrl + P', description: 'Selecionar ferramenta de paredes' },
  { id: 'doors', category: 'Ferramentas', keys: 'Ctrl + D', description: 'Selecionar ferramenta de portas' },
  { id: 'continuous', category: 'Ferramentas', keys: 'Ctrl + R', description: 'Ativar/desativar desenho contínuo' },
  { id: 'copy', category: 'Edição', keys: 'Ctrl + C', description: 'Copiar elemento selecionado' },
  { id: 'paste', category: 'Edição', keys: 'Ctrl + V', description: 'Colar elemento copiado' },
  { id: 'delete', category: 'Edição', keys: 'Delete', description: 'Excluir elemento selecionado' },
  { id: 'undo', category: 'Edição', keys: 'Ctrl + Z', description: 'Desfazer última ação' },
  { id: 'redo', category: 'Edição', keys: 'Ctrl + Shift + Z', description: 'Refazer ação' },
  { id: 'redo', category: 'Edição', keys: 'Ctrl + Y', description: 'Refazer ação (alternativo)' },
  { id: 'escape', category: 'Edição', keys: 'Escape', description: 'Cancelar operação atual' },
  { id: 'pointer', category: 'Desenho', keys: 'Clique do mouse', description: 'Definir pontos da parede', displayOnly: true },
  { id: 'enter', category: 'Desenho', keys: 'Enter', description: 'Finalizar desenho contínuo' },
  { id: 'escape', category: 'Desenho', keys: 'Escape', description: 'Cancelar desenho atual' },
  { id: 'ortho', category: 'Desenho', keys: 'F8', description: 'Alternativa para restringir a horizontal/vertical' },
];

const CATEGORIES = ['Ferramentas', 'Edição', 'Desenho'];

function normalizeKey(value) {
  const key = String(value || '').toLowerCase();
  return { del: 'delete', esc: 'escape' }[key] || key;
}

function resolve(event) {
  if (!event) return null;
  const key = normalizeKey(event.key);
  const ctrl = event.ctrlKey === true || event.metaKey === true;
  const alt = event.altKey === true;
  if (ctrl && !alt) {
    if (key === 'o') return 'ortho';
    if (key === 'p') return 'walls';
    if (key === 'd') return 'doors';
    if (key === 'r') return 'continuous';
    if (key === 'c') return 'copy';
    if (key === 'v') return 'paste';
    if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
    if (key === 'y') return 'redo';
    return null;
  }
  if (alt) return null;
  if (key === 'delete') return 'delete';
  if (key === 'escape') return 'escape';
  if (key === 'enter') return 'enter';
  if (key === 'f8') return 'ortho';
  return null;
}

// Parses a display label such as "Ctrl + Shift + Z" into a synthetic event.
function eventFor(keys) {
  const parts = keys.split('+').map((part) => part.trim().toLowerCase());
  const key = parts.at(-1);
  return {
    key,
    ctrlKey: parts.includes('ctrl'),
    metaKey: false,
    altKey: parts.includes('alt'),
    shiftKey: parts.includes('shift'),
  };
}

const api = { CATEGORIES, SHORTCUTS, eventFor, resolve };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VttEditorShortcuts = api;
})(globalThis);
