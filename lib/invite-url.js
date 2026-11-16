(function expose(root) {
'use strict';

function createInviteUrl(base, currentUrl, roomId) {
  if (typeof roomId !== 'string' || !roomId) throw new TypeError('ID da sala inválido.');
  const current = new URL(currentUrl);
  const invite = new URL(base || current.origin, current.origin);
  invite.pathname = '/';
  invite.search = '';
  for (const [key, value] of current.searchParams) {
    if (key !== 'sala') invite.searchParams.append(key, value);
  }
  invite.searchParams.set('sala', roomId);
  invite.hash = current.hash;
  return invite.toString();
}

const api = { createInviteUrl };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
else root.VttInviteUrl = api;
})(globalThis);
