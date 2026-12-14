(function expose(root) {
'use strict';

function transportName(name) {
  if (name === 'websocket') return 'WebSocket';
  if (name === 'polling') return 'polling';
  return null;
}

function connectionErrorLabel(error) {
  const code = error?.data?.code;
  if (code === 'SESSION_INVALID') return 'Sua sessão expirou. Entre novamente.';
  if (code === 'SESSION_ALREADY_ACTIVE') return 'A mesa está reconectando…';
  const message = String(error?.message || '');
  if (/xhr poll error|websocket error|transport error|econnrefused|network|failed/i.test(message)) {
    return 'Não foi possível conectar ao servidor. Tentando novamente…';
  }
  return 'Conexão interrompida. Tentando reconectar…';
}

const api = { connectionErrorLabel, transportName };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VttConnectionStatus = api;
})(globalThis);
