'use strict';

const crypto = require('node:crypto');
const dgram = require('node:dgram');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { Server } = require('socket.io');
const { TunnelManager } = require('./lib/tunnel');
const { cellPoint } = require('./lib/board-camera');
const { createFogMask, paintFogCells } = require('./lib/vision');
const { tokensOverlap } = require('./lib/token-collision');
const { createTravelCheck, firstTokenContact, maxTravel, pushDistance, resolveMove } = require('./lib/movement');
const {
  MAX_CHARACTERS,
  MAX_CHARACTER_IMAGE_BYTES_PER_ROOM,
  characterVisibleTo,
  defaultFields,
  validateCharacterDiceButtons,
  validateCharacterImage,
  validateCharacterName,
  validateFields,
  validateInventory,
  validateSystem,
  validateTokenConfig,
  validateVisibility,
} = require('./lib/character');
const {
  MAX_HANDOUTS,
  MAX_HANDOUT_IMAGE_BYTES_PER_ROOM,
  MAX_HANDOUT_INSTANCES,
  imageBytes: handoutImageBytes,
  validateHandoutImage,
  validateHandoutName,
  validateHandoutNote,
  validateInstanceGeometry,
} = require('./lib/handout');
const {
  MAX_WALLS, blockingSegments, doorSweepHitsToken, subtractSegment, tokenFootprintHitsWall, tokenPathHitsWall, validateWall,
} = require('./lib/walls');
const { createAcm, parseAcm } = require('./lib/acm');
const {
  AMBIENT_MODES,
  AMBIENT_PRESETS,
  parseDice,
  rollDice,
  MAX_TOKEN_IMAGE_BYTES,
  validateColor,
  validateCoordinates,
  validateImageDataUrl,
  validateLanternAngle,
  validateLanternRadius,
  validateMessage,
  validateName,
  validatePassword,
  validateRoomId,
  validateTokenName,
  validateTokenBoolean,
  validateTokenBorderWidth,
  validateTokenMass,
  validateTokenOpacity,
  validateTokenRenderMode,
  validateTokenRotation,
  validateTokenSize,
} = require('./lib/validation');

const PUBLIC_DIR = path.join(__dirname, 'public');
const MAX_ROOMS = 100;
const MAX_MEMBERS = 32;
const MAX_TOKENS = 100;
const MAX_MESSAGES = 100;
const MAX_TOKEN_IMAGE_BYTES_PER_ROOM = 2 * 1024 * 1024;
const MAX_VOICE_MEMBERS = 8;
const MAX_SOCKET_PAYLOAD = 32 * 1024 * 1024;
const MAX_DICE_BUTTONS = 30;

function scrypt(value, salt, length = 64) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(value, salt, length, (error, key) => error ? reject(error) : resolve(key));
  });
}

class RateLimiter {
  constructor() {
    this.buckets = new Map();
  }

  allow(key, limit, windowMs) {
    const now = Date.now();
    let bucket = this.buckets.get(key);
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + windowMs };
      this.buckets.set(key, bucket);
    }
    if (bucket.count >= limit) return false;
    bucket.count += 1;
    if (this.buckets.size > 5000) {
      for (const [bucketKey, value] of this.buckets) {
        if (now >= value.resetAt || this.buckets.size > 4000) this.buckets.delete(bucketKey);
        if (this.buckets.size <= 4000) break;
      }
    }
    return true;
  }
}

function getLocalIp() {
  const candidates = Object.entries(os.networkInterfaces()).flatMap(([name, items]) => (items || [])
    .filter((item) => !item.internal && (item.family === 'IPv4' || item.family === 4))
    .map((item) => ({ name, address: item.address })));
  const physical = candidates.filter(({ name }) => !/vpn|virtual|vmware|virtualbox|vbox|docker|wsl|hyper-v|teredo|loopback|radmin/iu.test(name));
  const preferred = physical.find(({ name }) => /wi-?fi|wlan|wireless/iu.test(name))
    || physical.find(({ name }) => /^ethernet$/iu.test(name) || /^(en|eth)\d*$/iu.test(name));
  const privateIp = (preferred ? [preferred] : physical).find(({ address }) => address.startsWith('192.168.') || address.startsWith('10.') || /^172\.(1[6-9]|2\d|3[01])\./u.test(address));
  return privateIp?.address || preferred?.address || physical[0]?.address || candidates[0]?.address || '127.0.0.1';
}

function getRoutedIp() {
  // An unbound UDP connect asks the OS to select the default route; no datagram is sent.
  return new Promise((resolve) => {
    const socket = dgram.createSocket('udp4');
    let settled = false;
    const finish = (address) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.close();
      resolve(address || getLocalIp());
    };
    const timer = setTimeout(() => finish(), 1000);
    timer.unref?.();
    socket.once('error', () => finish());
    socket.connect(9, '1.1.1.1', () => finish(socket.address().address));
  });
}

function publicError(error) {
  return {
    ok: false,
    error: error instanceof Error ? error.message : 'Não foi possível concluir a ação.',
    ...(typeof error?.code === 'string' ? { code: error.code } : {}),
  };
}

function sessionAlreadyActiveError() {
  const error = new Error('Esta sessão já está conectada em outra aba.');
  error.code = 'SESSION_ALREADY_ACTIVE';
  return error;
}

function validateVoiceSignal(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Sinal de voz inválido.');
  if (value.kind === 'description') {
    const description = value.description;
    if (!description || !['offer', 'answer'].includes(description.type) || typeof description.sdp !== 'string' || description.sdp.length > 128 * 1024) {
      throw new Error('Descrição WebRTC inválida.');
    }
    return { kind: 'description', description: { type: description.type, sdp: description.sdp } };
  }
  if (value.kind === 'candidate') {
    const candidate = value.candidate;
    if (!candidate || typeof candidate !== 'object' || typeof candidate.candidate !== 'string' || candidate.candidate.length > 4096) {
      throw new Error('Candidato ICE inválido.');
    }
    const sdpMid = candidate.sdpMid === null || candidate.sdpMid === undefined ? null : candidate.sdpMid;
    const sdpMLineIndex = candidate.sdpMLineIndex === null || candidate.sdpMLineIndex === undefined ? null : candidate.sdpMLineIndex;
    if ((sdpMid !== null && (typeof sdpMid !== 'string' || sdpMid.length > 128))
      || (sdpMLineIndex !== null && (!Number.isInteger(sdpMLineIndex) || sdpMLineIndex < 0 || sdpMLineIndex > 16))) {
      throw new Error('Candidato ICE inválido.');
    }
    return { kind: 'candidate', candidate: { candidate: candidate.candidate, sdpMid, sdpMLineIndex } };
  }
  throw new Error('Sinal WebRTC inválido.');
}

async function createVttServer({ port = 3000, host = '0.0.0.0', tunnelTimeoutMs, onConnectionInfo, cloudflaredSpawn } = {}) {
  const app = express();
  const httpServer = http.createServer(app);
  const rooms = new Map();
  const sessions = new Map();
  const hostTickets = new Map();
  const limiter = new RateLimiter();
  let actualPort = null;
  let localIp = null;
  let closing = false;

  const tunnel = new TunnelManager({
    port: 0,
    cloudflaredTimeoutMs: tunnelTimeoutMs,
    spawnProcess: cloudflaredSpawn,
    onChange: () => onConnectionInfo?.(connectionInfo()),
  });

  app.disable('x-powered-by');
  app.use((request, response, next) => {
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'");
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Permissions-Policy', 'camera=(), microphone=(self), geolocation=()');
    next();
  });
  app.get('/api/status', (_request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.json(connectionInfo());
  });
  app.get('/board-camera.js', (_request, response) => response.sendFile(path.join(__dirname, 'lib', 'board-camera.js')));
  app.get('/invite-url.js', (_request, response) => response.sendFile(path.join(__dirname, 'lib', 'invite-url.js')));
  app.get('/vision.js', (_request, response) => response.sendFile(path.join(__dirname, 'lib', 'vision.js')));
  app.get('/walls.js', (_request, response) => response.sendFile(path.join(__dirname, 'lib', 'walls.js')));
  app.get('/movement.js', (_request, response) => response.sendFile(path.join(__dirname, 'lib', 'movement.js')));
  app.get('/editor-shortcuts.js', (_request, response) => response.sendFile(path.join(__dirname, 'lib', 'editor-shortcuts.js')));
  app.get('/token-render.js', (_request, response) => response.sendFile(path.join(__dirname, 'lib', 'token-render.js')));
  app.use(express.static(PUBLIC_DIR, { dotfiles: 'deny', index: 'index.html', fallthrough: true }));

  const io = new Server(httpServer, {
    maxHttpBufferSize: MAX_SOCKET_PAYLOAD,
    pingTimeout: 20_000,
    pingInterval: 25_000,
    allowRequest: (request, callback) => {
      const origin = request.headers.origin;
      if (!origin) return callback(null, true);
      try {
        callback(null, new URL(origin).host.toLowerCase() === String(request.headers.host).toLowerCase());
      } catch {
        callback(null, false);
      }
    },
  });

  function iceServers() {
    const servers = [{ urls: 'stun:stun.l.google.com:19302' }];
    const turnUrl = typeof process.env.VTT_TURN_URL === 'string' ? process.env.VTT_TURN_URL.trim() : '';
    if (/^turns?:[^\s]+$/u.test(turnUrl)) {
      servers.push({
        urls: turnUrl,
        username: process.env.VTT_TURN_USERNAME || '',
        credential: process.env.VTT_TURN_CREDENTIAL || '',
      });
    }
    return servers;
  }

  function connectionInfo() {
    const ipLocal = localIp || getLocalIp();
    const tunnelState = tunnel.getState();
    return {
      ipLocal,
      porta: actualPort,
      linkLocal: actualPort ? `http://${ipLocal}:${actualPort}` : null,
      linkPublico: tunnelState.status === 'online' ? tunnelState.url : null,
      statusTunel: { status: tunnelState.status, provider: tunnelState.provider, error: tunnelState.error },
      iceServers: iceServers(),
    };
  }

  function makeSession(room, name, role, joinRequestId = null) {
    const sessionToken = crypto.randomBytes(32).toString('base64url');
    const memberId = crypto.randomBytes(8).toString('hex');
    const session = { sessionToken, roomId: room.id, memberId, role, name, joinRequestId, activeSocketId: null };
    sessions.set(sessionToken, session);
    room.members.set(memberId, { memberId, name, role, connected: false, sessionToken, diceMethod: 'escrita' });
    return session;
  }

  function snapshot(room, memberId, { includeBackground = true, includeTokenImages = true, includeWalls = true, includeCharacterImages = true, includeHandoutImages = true } = {}) {
    const state = {
      id: room.id,
      mestre: { memberId: room.masterMemberId, name: room.members.get(room.masterMemberId)?.name || room.masterName },
      members: [...room.members.values()].map(({ memberId: id, name, role, connected }) => ({
        memberId: id, name, role, connected,
        inVoice: room.voiceMembers.has(id), speaking: room.voiceMembers.get(id)?.speaking || false,
      })),
      characters: [...room.characters.values()]
        .filter((character) => characterVisibleTo(character, memberId, room.members.get(memberId)?.role))
        .map((character) => ({
          id: character.id,
          name: character.name,
          ownerId: character.ownerId,
          ownerName: character.ownerName,
          systemId: character.systemId,
          visibility: character.visibility,
          fields: character.fields.map((field) => ({ ...field })),
          inventory: character.inventory.map((item) => ({ ...item })),
          diceButtons: character.diceButtons.map((button) => ({ ...button })),
          tokenId: character.tokenId,
          ...(includeCharacterImages ? { image: character.image } : {}),
          tokenConfig: { ...character.tokenConfig },
          updatedAt: character.updatedAt,
        })),
      characterConfig: { ...room.characterConfig },
      characterRevision: room.characterRevision,
      handouts: room.members.get(memberId)?.role === 'mestre'
        ? [...room.handouts.values()].map((handout) => ({
          id: handout.id,
          name: handout.name,
          note: handout.note,
          ...(includeHandoutImages ? { image: handout.image } : {}),
          updatedAt: handout.updatedAt,
        }))
        : [],
      handoutAssets: (() => {
        const ids = new Set([...room.handoutInstances.values()].map((instance) => instance.handoutId));
        if (room.presentedHandout) ids.add(room.presentedHandout.id);
        return [...ids].map((id) => {
          const handout = room.handouts.get(id);
          const presented = room.presentedHandout?.id === id ? room.presentedHandout : null;
          const instance = [...room.handoutInstances.values()].find((item) => item.handoutId === id);
          const source = handout || presented || (instance?.image ? { name: instance.name || 'Handout', image: instance.image } : null);
          if (!source) return null;
          return { id, name: source.name, ...(includeHandoutImages ? { image: source.image } : {}) };
        }).filter(Boolean);
      })(),
      handoutInstances: [...room.handoutInstances.values()].map(({ id, handoutId, x, y, width, height }) => (
        { id, handoutId, x, y, width, height }
      )),
      presentedHandout: room.presentedHandout
        ? {
          id: room.presentedHandout.id,
          name: room.presentedHandout.name,
          ...(includeHandoutImages ? { image: room.presentedHandout.image } : {}),
        }
        : null,
      handoutRevision: room.handoutRevision,
      tokens: [...room.tokens.values()].map(({ id, name, x, y, color, ownerId, ownerName, size, image,
        renderMode, rotation, flipX, opacity, showName, borderColor, borderWidth, locked, collision, lantern,
        lanternRadius, lanternAngle, mass }) => ({
        id, name, x, y, color, ownerId, ownerName, size,
        renderMode, rotation, flipX, opacity, showName, borderColor, borderWidth, locked, collision, lantern,
        lanternRadius, lanternAngle, mass,
        ...(includeTokenImages ? { image: image || null } : {}),
      })),
      snapToGrid: room.snapToGrid,
      fog: { ...room.fog },
      mistEnabled: room.mistEnabled,
      mistOpacity: room.mistOpacity,
      ambient: { ...room.ambient },
      doorsInteractive: room.doorsInteractive,
      canUndo: room.editHistory.past.length > 0,
      canRedo: room.editHistory.future.length > 0,
      ...(includeWalls ? { walls: room.walls.map((wall) => ({ ...wall })) } : {}),
      diceButtons: room.diceButtons.map((button) => ({ ...button })),
      diceMethod: room.members.get(memberId)?.diceMethod || 'escrita',
      voiceMembers: [...room.voiceMembers.keys()],
      mensagens: room.messages,
      meuMemberId: memberId,
      memberRevision: room.memberRevision,
      messageRevision: room.messageRevision,
    };
    if (includeBackground) state.fundo = room.background;
    return state;
  }

  function broadcastRoom(room, { includeBackground = false, includeTokenImages = false, exceptMemberId = null, includeWalls = false, includeCharacterImages = false, includeHandoutImages = false } = {}) {
    for (const member of room.members.values()) {
      if (member.memberId === exceptMemberId) continue;
      const session = sessions.get(member.sessionToken);
      if (!session?.activeSocketId) continue;
      io.sockets.sockets.get(session.activeSocketId)?.emit('sala:estado', snapshot(room, member.memberId, {
        includeBackground, includeTokenImages, includeWalls, includeCharacterImages, includeHandoutImages,
      }));
    }
  }

  function roomForSocket(socket) {
    const session = sessions.get(socket.data.sessionToken);
    if (!session || session.activeSocketId !== socket.id) throw new Error('Sessão inválida. Entre novamente na sala.');
    const room = rooms.get(session.roomId);
    if (!room) throw new Error('A sala não está mais disponível.');
    return { room, session };
  }

  function requireMaster(session) {
    if (session.role !== 'mestre') throw new Error('Apenas o Mestre pode realizar esta ação.');
  }

  function attachSocket(socket, session) {
    if (session.activeSocketId && session.activeSocketId !== socket.id) throw sessionAlreadyActiveError();
    const room = rooms.get(session.roomId);
    const member = room?.members.get(session.memberId);
    if (!room || !member) throw new Error('A sala ou a sessão não está mais disponível.');
    session.activeSocketId = socket.id;
    member.connected = true;
    room.memberRevision += 1;
    socket.data.sessionToken = session.sessionToken;
    socket.join(room.id);
    broadcastRoom(room, { exceptMemberId: session.memberId });
    const state = snapshot(room, session.memberId);
    socket.emit('sala:estado', state);
    return state;
  }

  function pushMessage(room, message) {
    room.messages.push(message);
    if (room.messages.length > MAX_MESSAGES) room.messages.splice(0, room.messages.length - MAX_MESSAGES);
    room.messageRevision += 1;
    broadcastRoom(room);
  }

  function rollForMember(room, session, expression, buttonName = null) {
    const result = rollDice(expression);
    const groups = result.groups.map(({ sides, count, rolls, total }) => ({ sides, count, rolls, total }));
    pushMessage(room, {
      id: crypto.randomUUID(), tipo: 'dado', memberId: session.memberId, nome: session.name,
      expressao: expression, rolagens: result.rolls, modificador: result.modifier,
      grupos: groups, total: result.total, ...(buttonName ? { buttonName } : {}), criadoEm: Date.now(),
    });
    return { total: result.total, grupos: groups };
  }

  function diceButtonText(value, label, max, min = 0) {
    if (typeof value !== 'string') throw new Error(`${label} inválido.`);
    const result = value.normalize('NFC').trim();
    const length = Array.from(result).length;
    if (length < min || length > max || /[\u0000-\u001f\u007f]/u.test(result)) throw new Error(`${label} inválido.`);
    return result;
  }

  function removeVoiceMember(room, memberId) {
    if (!room.voiceMembers.delete(memberId)) return false;
    room.memberRevision += 1;
    broadcastRoom(room);
    return true;
  }

  function releaseCharacters(room, memberId) {
    let changed = false;
    for (const character of room.characters.values()) {
      if (character.ownerId !== memberId) continue;
      character.ownerId = null;
      character.ownerName = null;
      character.updatedAt = Date.now();
      changed = true;
    }
    if (changed) room.characterRevision += 1;
  }

  function unlinkCharacterToken(room, tokenId) {
    let changed = false;
    for (const character of room.characters.values()) {
      if (character.tokenId !== tokenId) continue;
      character.tokenId = null;
      character.updatedAt = Date.now();
      changed = true;
    }
    if (changed) room.characterRevision += 1;
  }

  function removeTokenFromRoom(room, token) {
    if (!token || !room.tokens.has(token.id)) return 0;
    const bytes = token.image ? Buffer.byteLength(token.image.slice(token.image.indexOf(',') + 1), 'base64') : 0;
    room.tokens.delete(token.id);
    room.tokenImageBytes -= bytes;
    unlinkCharacterToken(room, token.id);
    return bytes;
  }

  const bytesOfImage = (value) => (value ? Buffer.byteLength(value.slice(value.indexOf(',') + 1), 'base64') : 0);

  // Derived from the real stored references instead of an incremental
  // counter: removing items/characters frees space and an identical image
  // shared by several objects counts once.
  function recomputeCharacterImageBytes(room) {
    const seen = new Set();
    let total = 0;
    const add = (value) => {
      if (!value || seen.has(value)) return;
      seen.add(value);
      total += bytesOfImage(value);
    };
    for (const character of room.characters.values()) {
      add(character.image);
      for (const item of character.inventory) add(item.image);
    }
    room.characterImageBytes = total;
    return total;
  }

  function pushEdit(room, undo, redo, tag = null) {
    room.editHistory.past.push({ undo, redo, tag, at: Date.now() });
    if (room.editHistory.past.length > 40) room.editHistory.past.shift();
    room.editHistory.future = [];
  }

  function pushFogEdit(room, before, after) {
    const last = room.editHistory.past.at(-1);
    if (last?.tag === 'fog' && Date.now() - last.at < 1000) {
      last.redo = () => { room.fog.hiddenMask = after; };
      last.at = Date.now();
      room.editHistory.future = [];
      return;
    }
    pushEdit(room, () => { room.fog.hiddenMask = before; }, () => { room.fog.hiddenMask = after; }, 'fog');
  }

  function applyEdit(room, direction) {
    const source = direction === 'undo' ? room.editHistory.past : room.editHistory.future;
    if (!source.length) throw new Error(direction === 'undo' ? 'Nada para desfazer.' : 'Nada para refazer.');
    const entry = source.pop();
    (direction === 'undo' ? entry.undo : entry.redo)();
    (direction === 'undo' ? room.editHistory.future : room.editHistory.past).push(entry);
    broadcastRoom(room, { includeBackground: true, includeTokenImages: true, includeWalls: true });
  }

  function commitWalls(room, nextWalls) {
    const previous = room.walls;
    const next = nextWalls;
    pushEdit(room,
      () => { room.walls = previous; },
      () => { room.walls = next; });
    room.walls = next;
    broadcastRoom(room, { includeWalls: true });
  }

  function wallById(room, id) {
    if (typeof id !== 'string') throw new Error('Parede inválida.');
    const wall = room.walls.find((item) => item.id === id);
    if (!wall) throw new Error('Parede não encontrada.');
    return wall;
  }

  function tokenCenters(room) {
    return [...room.tokens.values()].map((token) => ({ ...token, x: token.x + 0.5, y: token.y + 0.5 }));
  }

  function travelCheck(room, size, selfId = null, allowEscape = true) {
    return createTravelCheck({
      size, collision: true, walls: room.walls, tokens: tokenCenters(room), selfId, now: Date.now(), allowEscape,
    });
  }

  function assertNoWall(room, point, size, message = 'Posição bloqueada por parede ou porta fechada.') {
    const now = Date.now();
    for (const wall of room.walls) {
      for (const segment of blockingSegments(wall, now)) {
        if (tokenFootprintHitsWall(segment, point, size)) throw new Error(message);
      }
    }
  }

  function assertPositionClear(room, point, size, selfId, message = 'Posição ocupada por parede, porta ou outro token.') {
    if (!travelCheck(room, size, selfId, false)(point, point)) throw new Error(message);
  }

  function canPassWalls(room, from, to, size) {
    const now = Date.now();
    for (const wall of room.walls) {
      for (const segment of blockingSegments(wall, now)) {
        if (tokenFootprintHitsWall(segment, from, size)) continue;
        if (tokenPathHitsWall(segment, from, to, size)) return false;
      }
    }
    return true;
  }

  // Momentum push: the struck token is resolved against walls, doors and the
  // other tokens, and the whole displacement is one undoable operation.
  function pushToken(room, target, direction, distance) {
    if (!(distance >= 0.15)) return null;
    const now = Date.now();
    if (target.pushedAt && now - target.pushedAt < 250) return null;
    const from = { x: target.x + 0.5, y: target.y + 0.5 };
    const desired = { x: from.x + direction.x * distance, y: from.y + direction.y * distance };
    const canTravel = createTravelCheck({
      size: target.size, collision: true, walls: room.walls, tokens: tokenCenters(room), selfId: target.id, now,
    });
    const resolved = resolveMove({ from, desired, canTravel });
    const next = { x: resolved.x - 0.5, y: resolved.y - 0.5 };
    if (Math.hypot(next.x - target.x, next.y - target.y) < 0.05) return null;
    const previous = { x: target.x, y: target.y };
    Object.assign(target, next, { pushedAt: now });
    pushEdit(room,
      () => Object.assign(target, previous),
      () => Object.assign(target, next));
    return { tokenId: target.id, from: previous, to: { ...next } };
  }

  // Places a new token on the nearest free spot instead of failing in a crowd.
  function freeTokenPoint(room, requested, size) {
    const canOccupy = travelCheck(room, size, null, false);
    const center = (point) => ({ x: point.x + 0.5, y: point.y + 0.5 });
    if (canOccupy(center(requested), center(requested))) return requested;
    for (let ring = 1; ring <= 8; ring += 1) {
      for (let dy = -ring; dy <= ring; dy += 1) {
        for (let dx = -ring; dx <= ring; dx += 1) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          const candidate = cellPoint({ x: requested.x + dx, y: requested.y + dy }, room.snapToGrid, size);
          if (canOccupy(center(candidate), center(candidate))) return candidate;
        }
      }
    }
    throw new Error('Não há espaço livre para criar o token.');
  }

  function register(socket, eventName, handler) {
    socket.on(eventName, async (...args) => {
      const ack = typeof args.at(-1) === 'function' ? args.pop() : null;
      try {
        if (!limiter.allow(`events:${socket.id}`, 120, 1000)) throw new Error('Muitos eventos em pouco tempo.');
        const result = await handler(...args);
        ack?.({ ok: true, ...(result || {}) });
      } catch (error) {
        ack?.(publicError(error));
      }
    });
  }

  io.use((socket, next) => {
    const token = socket.handshake.auth?.sessionToken;
    if (token === undefined || token === null || token === '') return next();
    if (typeof token !== 'string' || token.length > 128) return next(new Error('Sessão inválida.'));
    const session = sessions.get(token);
    if (!session) {
      const error = new Error('Sessão inválida ou expirada.');
      error.data = { code: 'SESSION_INVALID' };
      return next(error);
    }
    if (session.activeSocketId) {
      const error = sessionAlreadyActiveError();
      error.data = { code: error.code };
      return next(error);
    }
    socket.data.sessionToken = token;
    next();
  });

  io.on('connection', (socket) => {
    const token = socket.data.sessionToken;
    if (token) {
      const session = sessions.get(token);
      if (session) attachSocket(socket, session);
    }

    register(socket, 'sala:criar', async (payload = {}) => {
      return createRoomForSocket(payload, socket.id, payload.hostTicket);
    });

    register(socket, 'sala:entrar', async (payload = {}) => {
      const ip = socket.handshake.address || 'unknown';
      const roomId = validateRoomId(payload.roomId);
      const name = validateName(payload.name);
      const joinRequestId = payload.joinRequestId === undefined ? null : payload.joinRequestId;
      if (joinRequestId !== null && (typeof joinRequestId !== 'string' || !/^[a-f0-9]{64}$/u.test(joinRequestId))) {
        throw new Error('Identificador de entrada inválido.');
      }
      const room = rooms.get(roomId);
      if (!room) {
        if (!limiter.allow(`join:${ip}`, 8, 60_000)) throw new Error('Muitas tentativas de entrada. Aguarde um minuto.');
        throw new Error('Sala não encontrada.');
      }
      const existingMember = joinRequestId && [...room.members.values()].find((member) => sessions.get(member.sessionToken)?.joinRequestId === joinRequestId);
      const existingSession = existingMember && sessions.get(existingMember.sessionToken);
      if (!existingSession && !limiter.allow(`join:${ip}`, 8, 60_000)) throw new Error('Muitas tentativas de entrada. Aguarde um minuto.');
      const password = existingSession ? '' : validatePassword(payload.password);
      if (!existingSession && room.passwordHash) {
        const candidate = await scrypt(password, room.passwordSalt);
        if (candidate.length !== room.passwordHash.length || !crypto.timingSafeEqual(candidate, room.passwordHash)) {
          throw new Error('Senha incorreta.');
        }
      }

      if (joinRequestId) {
        if (existingSession) {
          if (socket.data.sessionToken && socket.data.sessionToken !== existingSession.sessionToken) {
            throw new Error('Esta conexão já está autenticada em uma sala.');
          }
          if (existingSession.name !== name) throw new Error('Esta tentativa de entrada pertence a outro nome.');
          if (existingSession.activeSocketId && existingSession.activeSocketId !== socket.id) throw sessionAlreadyActiveError();
          if (existingSession.activeSocketId === socket.id) return { sessionToken: existingSession.sessionToken, state: snapshot(room, existingSession.memberId) };
          const state = attachSocket(socket, existingSession);
          return { sessionToken: existingSession.sessionToken, state };
        }
      }

      if (socket.data.sessionToken) throw new Error('Esta conexão já está autenticada em uma sala.');
      if (room.members.size >= MAX_MEMBERS) throw new Error('A sala atingiu o limite de participantes.');
      const session = makeSession(room, name, 'jogador', joinRequestId);
      const state = attachSocket(socket, session);
      pushMessage(room, { id: crypto.randomUUID(), tipo: 'sistema', texto: `${name} entrou na sala.`, criadoEm: Date.now() });
      return { sessionToken: session.sessionToken, state };
    });

    register(socket, 'token:add', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      if (!limiter.allow(`token:add:${session.memberId}`, 10, 60_000)) throw new Error('Muitos tokens criados. Tente novamente em um minuto.');
      if (room.tokens.size >= MAX_TOKENS) throw new Error('A sala atingiu o limite de tokens.');
      const name = validateTokenName(payload.name);
      const size = payload.size === undefined ? 1 : validateTokenSize(payload.size);
      const requested = cellPoint(validateCoordinates(payload.x, payload.y), room.snapToGrid, size);
      const { x, y } = freeTokenPoint(room, requested, size);
      const color = validateColor(payload.color);
      const token = {
        id: crypto.randomBytes(8).toString('hex'), name, x, y, color, size, image: null,
        renderMode: 'circle', rotation: 0, flipX: false, opacity: 1,
        showName: true, borderColor: '#141017', borderWidth: 1.5,
        locked: false, collision: false, lantern: false, lanternRadius: 3, lanternAngle: 90, mass: 1,
        ownerId: session.memberId,
        ownerName: session.name,
      };
      room.tokens.set(token.id, token);
      pushEdit(room, () => { room.tokens.delete(token.id); }, () => { room.tokens.set(token.id, token); });
      broadcastRoom(room);
      return { tokenId: token.id };
    });

    register(socket, 'token:mover', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      if (!limiter.allow(`token:move:${session.memberId}`, 30, 1000)) throw new Error('Movimentação rápida demais.');
      const token = room.tokens.get(payload.tokenId);
      if (!token) throw new Error('Token não encontrado.');
      if (session.role !== 'mestre' && token.locked) throw new Error('Este token está bloqueado pelo Mestre.');
      if (session.role !== 'mestre') {
        const linked = [...room.characters.values()].find((character) => character.tokenId === token.id);
        if (linked && !characterVisibleTo(linked, session.memberId, session.role)) {
          throw new Error('Este personagem não está visível para você.');
        }
      }
      const { x, y } = cellPoint(validateCoordinates(payload.x, payload.y), room.snapToGrid, token.size);
      const fromCenter = { x: token.x + 0.5, y: token.y + 0.5 };
      const desiredCenter = { x: x + 0.5, y: y + 0.5 };
      const now = Date.now();
      // One authoritative trajectory: the requested point is resolved by the
      // server against walls, doors and tokens. The client only predicts.
      const canTravel = createTravelCheck({
        size: token.size, collision: true, walls: room.walls, tokens: tokenCenters(room), selfId: token.id, now,
      });
      const resolved = resolveMove({ from: fromCenter, desired: desiredCenter, canTravel, snap: room.snapToGrid });
      const finalX = resolved.x - 0.5;
      const finalY = resolved.y - 0.5;
      const moved = Math.hypot(resolved.x - fromCenter.x, resolved.y - fromCenter.y);

      let pushed = null;
      if (moved > 0.02) {
        const contact = firstTokenContact({
          from: fromCenter, to: desiredCenter, size: token.size, tokens: tokenCenters(room), selfId: token.id,
        });
        if (contact) {
          const trajectoryLength = Math.hypot(desiredCenter.x - fromCenter.x, desiredCenter.y - fromCenter.y) || 1;
          const wallLimit = maxTravel(fromCenter, desiredCenter, (from, to) => canPassWalls(room, from, to, token.size));
          const wallT = Math.hypot(wallLimit.x - fromCenter.x, wallLimit.y - fromCenter.y) / trajectoryLength;
          const target = room.tokens.get(contact.tokenId);
          if (target && wallT >= contact.t - 1e-6) {
            const contactPoint = {
              x: fromCenter.x + (desiredCenter.x - fromCenter.x) * contact.t,
              y: fromCenter.y + (desiredCenter.y - fromCenter.y) * contact.t,
            };
            const targetCenter = { x: target.x + 0.5, y: target.y + 0.5 };
            const dx = targetCenter.x - contactPoint.x;
            const dy = targetCenter.y - contactPoint.y;
            const length = Math.hypot(dx, dy) || 1;
            const speed = Math.min(5, trajectoryLength);
            const distance = pushDistance({
              speed, moverMass: token.mass ?? 1, targetMass: target.mass ?? 1,
            });
            pushed = pushToken(room, target, { x: dx / length, y: dy / length }, distance);
          }
        }
      }
      const previousPosition = { x: token.x, y: token.y };
      Object.assign(token, { x: finalX, y: finalY });
      pushEdit(room, () => Object.assign(token, previousPosition), () => Object.assign(token, { x: finalX, y: finalY }));
      broadcastRoom(room);
      if (pushed) io.to(room.id).emit('token:empurrado', pushed);
      return { tokenId: token.id, x: finalX, y: finalY, ...(pushed ? { pushed: pushed.tokenId } : {}) };
    });

    register(socket, 'token:atualizar', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      const rotationOnly = Object.keys(payload).every((key) => key === 'tokenId' || key === 'rotation');
      const updateKey = rotationOnly ? `token:rotate:${session.memberId}` : `token:update:${session.memberId}`;
      if (!limiter.allow(updateKey, rotationOnly ? 60 : 20, 10_000)) throw new Error('Muitas alterações de token. Aguarde um pouco.');
      const token = room.tokens.get(payload.tokenId);
      if (!token) throw new Error('Token não encontrado.');
      if (session.role !== 'mestre' && token.ownerId !== session.memberId) throw new Error('Você só pode alterar seus próprios tokens.');
      if (session.role !== 'mestre' && token.locked) throw new Error('Este token está bloqueado pelo Mestre.');

      const masterOnly = ['locked', 'collision', 'lanternRadius', 'lanternAngle', 'mass'];
      if (session.role !== 'mestre' && masterOnly.some((field) => Object.hasOwn(payload, field))) {
        throw new Error('Apenas o Mestre pode alterar bloqueio, colisão e alcance/ângulo da lanterna.');
      }

      const updates = {};
      if (Object.hasOwn(payload, 'name')) updates.name = validateTokenName(payload.name);
      if (Object.hasOwn(payload, 'color')) updates.color = validateColor(payload.color);
      if (Object.hasOwn(payload, 'renderMode')) updates.renderMode = validateTokenRenderMode(payload.renderMode);
      if (Object.hasOwn(payload, 'rotation')) updates.rotation = validateTokenRotation(payload.rotation);
      if (Object.hasOwn(payload, 'flipX')) updates.flipX = validateTokenBoolean(payload.flipX, 'Inversão horizontal');
      if (Object.hasOwn(payload, 'opacity')) updates.opacity = validateTokenOpacity(payload.opacity);
      if (Object.hasOwn(payload, 'showName')) updates.showName = validateTokenBoolean(payload.showName, 'Visibilidade do nome');
      if (Object.hasOwn(payload, 'borderColor')) updates.borderColor = validateColor(payload.borderColor);
      if (Object.hasOwn(payload, 'borderWidth')) updates.borderWidth = validateTokenBorderWidth(payload.borderWidth);
      for (const field of ['locked', 'collision']) {
        if (Object.hasOwn(payload, field)) updates[field] = validateTokenBoolean(payload[field], field);
      }
      // The owner may toggle their own lantern; its range and aperture stay Master-only.
      if (Object.hasOwn(payload, 'lantern')) updates.lantern = validateTokenBoolean(payload.lantern, 'Lanterna');
      if (Object.hasOwn(payload, 'lanternRadius')) updates.lanternRadius = validateLanternRadius(payload.lanternRadius);
      if (Object.hasOwn(payload, 'lanternAngle')) updates.lanternAngle = validateLanternAngle(payload.lanternAngle);
      if (Object.hasOwn(payload, 'mass')) updates.mass = validateTokenMass(payload.mass);
      if (Object.hasOwn(payload, 'size')) {
        updates.size = validateTokenSize(payload.size);
        Object.assign(updates, cellPoint({ x: token.x, y: token.y }, room.snapToGrid, updates.size));
      }
      let nextImageBytes = room.tokenImageBytes;
      if (Object.hasOwn(payload, 'image')) {
        const bytesFromImage = (value) => value ? Buffer.byteLength(value.slice(value.indexOf(',') + 1), 'base64') : 0;
        updates.image = payload.image === null ? null : validateImageDataUrl(payload.image, MAX_TOKEN_IMAGE_BYTES);
        nextImageBytes = room.tokenImageBytes - bytesFromImage(token.image) + bytesFromImage(updates.image);
        if (nextImageBytes > MAX_TOKEN_IMAGE_BYTES_PER_ROOM) throw new Error('A sala atingiu o limite total de 2 MB em imagens de token.');
      }
      if (!Object.keys(updates).length) throw new Error('Nenhuma alteração informada.');
      if (updates.size !== undefined) {
        assertPositionClear(room, { x: (updates.x ?? token.x) + 0.5, y: (updates.y ?? token.y) + 0.5 }, updates.size, token.id,
          'Alteração rejeitada: o token ficaria sobre uma parede, porta ou outro token.');
      }
      const previousFields = {};
      for (const key of Object.keys(updates)) previousFields[key] = token[key];
      const previousImageBytes = room.tokenImageBytes;
      Object.assign(token, updates);
      room.tokenImageBytes = nextImageBytes;
      pushEdit(room,
        () => { Object.assign(token, previousFields); room.tokenImageBytes = previousImageBytes; },
        () => { Object.assign(token, updates); room.tokenImageBytes = nextImageBytes; });
      broadcastRoom(room, { includeTokenImages: Object.hasOwn(payload, 'image') });
      return { tokenId: token.id };
    });

    register(socket, 'token:remover', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      const token = room.tokens.get(payload.tokenId);
      if (!token) throw new Error('Token não encontrado.');
      if (session.role !== 'mestre' && token.ownerId !== session.memberId) throw new Error('Você só pode remover seus próprios tokens.');
      const removed = token;
      const removedBytes = token.image ? Buffer.byteLength(token.image.slice(token.image.indexOf(',') + 1), 'base64') : 0;
      room.tokens.delete(token.id);
      room.tokenImageBytes -= removedBytes;
      unlinkCharacterToken(room, token.id);
      pushEdit(room,
        () => { room.tokens.set(removed.id, removed); room.tokenImageBytes += removedBytes; },
        () => { room.tokens.delete(removed.id); room.tokenImageBytes -= removedBytes; });
      broadcastRoom(room);
      return { tokenId: token.id };
    });

    register(socket, 'fundo:definir', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      requireMaster(session);
      if (!limiter.allow(`background:${session.memberId}`, 4, 60_000)) throw new Error('Muitas alterações de fundo. Aguarde um minuto.');
      room.background = validateImageDataUrl(payload.dataUrl);
      broadcastRoom(room, { includeBackground: true });
    });

    register(socket, 'fundo:remover', async () => {
      const { room, session } = roomForSocket(socket);
      requireMaster(session);
      if (!limiter.allow(`background:${session.memberId}`, 4, 60_000)) throw new Error('Muitas alterações de fundo. Aguarde um minuto.');
      room.background = null;
      broadcastRoom(room, { includeBackground: true });
    });

    register(socket, 'mapa:modo', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      requireMaster(session);
      if (!limiter.allow(`map:mode:${session.memberId}`, 10, 60_000)) throw new Error('Muitas alterações no modo de movimento.');
      if (typeof payload.snapToGrid !== 'boolean') throw new Error('Modo de movimentação inválido.');
      if (room.snapToGrid === payload.snapToGrid) return { snapToGrid: room.snapToGrid };
      const tokens = [...room.tokens.values()];
      const candidates = payload.snapToGrid
        ? tokens.map((token) => ({ ...token, ...cellPoint({ x: token.x, y: token.y }, true, token.size) }))
        : tokens;
      for (let index = 0; index < candidates.length; index += 1) {
        if (candidates.slice(index + 1).some((other) => tokensOverlap(candidates[index], other))) {
          throw new Error('Modo rejeitado: o snap criaria sobreposição entre tokens.');
        }
      }
      if (payload.snapToGrid) {
        for (const candidate of candidates) {
          assertNoWall(room, { x: candidate.x + 0.5, y: candidate.y + 0.5 }, candidate.size,
            'Modo rejeitado: o snap colocaria um token sobre uma parede ou porta fechada.');
        }
      }
      room.snapToGrid = payload.snapToGrid;
      for (let index = 0; index < tokens.length; index += 1) Object.assign(tokens[index], { x: candidates[index].x, y: candidates[index].y });
      broadcastRoom(room);
      return { snapToGrid: room.snapToGrid };
    });

    register(socket, 'visao:configurar', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      requireMaster(session);
      if (!limiter.allow(`vision:config:${session.memberId}`, 20, 60_000)) throw new Error('Muitas alterações de visão. Aguarde um pouco.');
      const fogUpdates = {};
      let mistEnabled;
      let mistOpacity;
      let ambientMode;
      let ambientLevel;
      if (Object.hasOwn(payload, 'fogEnabled')) fogUpdates.enabled = validateTokenBoolean(payload.fogEnabled, 'Fog of War');
      if (Object.hasOwn(payload, 'fogColor')) fogUpdates.color = validateColor(payload.fogColor);
      if (Object.hasOwn(payload, 'fogOpacity')) fogUpdates.opacity = validateTokenOpacity(payload.fogOpacity);
      if (Object.hasOwn(payload, 'mistEnabled')) mistEnabled = validateTokenBoolean(payload.mistEnabled, 'Neblina');
      if (Object.hasOwn(payload, 'mistOpacity')) mistOpacity = validateTokenOpacity(payload.mistOpacity);
      if (Object.hasOwn(payload, 'ambientMode')) {
        if (!AMBIENT_MODES.includes(payload.ambientMode)) throw new Error('Modo de iluminação inválido.');
        ambientMode = payload.ambientMode;
      }
      if (Object.hasOwn(payload, 'ambientLevel')) ambientLevel = validateTokenOpacity(payload.ambientLevel);
      if (!Object.keys(fogUpdates).length && mistEnabled === undefined && mistOpacity === undefined
        && ambientMode === undefined && ambientLevel === undefined) {
        throw new Error('Nenhuma configuração de visão informada.');
      }
      Object.assign(room.fog, fogUpdates);
      if (mistEnabled !== undefined) room.mistEnabled = mistEnabled;
      if (mistOpacity !== undefined) room.mistOpacity = mistOpacity;
      if (ambientMode !== undefined) {
        room.ambient.mode = ambientMode;
        if (ambientMode !== 'personalizado') room.ambient.level = AMBIENT_PRESETS[ambientMode];
      }
      if (ambientLevel !== undefined) {
        room.ambient.level = ambientLevel;
        room.ambient.mode = 'personalizado';
      }
      broadcastRoom(room);
      return {
        fog: { ...room.fog }, mistEnabled: room.mistEnabled, mistOpacity: room.mistOpacity,
        ambient: { ...room.ambient },
      };
    });

    register(socket, 'visao:fog:pintar', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      requireMaster(session);
      if (!limiter.allow(`vision:paint:${session.memberId}`, 120, 10_000)) throw new Error('Muitas alterações no Fog of War.');
      // `hidden` is the current contract; `revealed` is accepted inverted so a
      // cached older renderer keeps working during a server restart.
      const hidden = typeof payload.hidden === 'boolean' ? payload.hidden
        : typeof payload.revealed === 'boolean' ? !payload.revealed : null;
      if (hidden === null) throw new Error('Área do Fog of War inválida.');
      const cells = Array.isArray(payload.cells) ? payload.cells : [{ x: payload.x, y: payload.y }];
      if (!cells.length || cells.length > 32) throw new Error('Área do Fog of War inválida.');
      const unique = new Map();
      for (const cell of cells) {
        if (!cell || !Number.isInteger(cell.x) || !Number.isInteger(cell.y)) throw new Error('Área do Fog of War inválida.');
        unique.set(`${cell.x}:${cell.y}`, { x: cell.x, y: cell.y });
      }
      // Paint into a local copy so an invalid cell never partially changes the room.
      const previousMask = room.fog.hiddenMask;
      room.fog.hiddenMask = paintFogCells(room.fog.hiddenMask, [...unique.values()], hidden);
      pushFogEdit(room, previousMask, room.fog.hiddenMask);
      broadcastRoom(room);
      return { count: unique.size, hidden };
    });

    register(socket, 'visao:fog:limpar', async () => {
      const { room, session } = roomForSocket(socket);
      requireMaster(session);
      if (!limiter.allow(`vision:clear:${session.memberId}`, 10, 60_000)) throw new Error('Muitas limpezas do Fog of War.');
      const previousMask = room.fog.hiddenMask;
      room.fog.hiddenMask = createFogMask();
      pushFogEdit(room, previousMask, room.fog.hiddenMask);
      broadcastRoom(room);
      return { cleared: true };
    });

    register(socket, 'paredes:adicionar', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      requireMaster(session);
      if (!limiter.allow(`wall:add:${session.memberId}`, 60, 60_000)) throw new Error('Muitas alterações de paredes.');
      if (room.walls.length >= MAX_WALLS) throw new Error('A sala atingiu o limite de paredes e portas.');
      const wall = { id: crypto.randomBytes(8).toString('hex'), ...validateWall(payload), openedAt: null };
      let nextWalls = [];
      if (wall.kind === 'porta') {
        // A door replaces the collinear wall stretch under it instead of
        // requiring the Master to erase the whole structure by hand.
        for (const existing of room.walls) {
          if (existing.kind !== 'parede') { nextWalls.push(existing); continue; }
          const pieces = subtractSegment(existing, wall);
          const unchanged = pieces.length === 1 && pieces[0].x1 === existing.x1 && pieces[0].y1 === existing.y1
            && pieces[0].x2 === existing.x2 && pieces[0].y2 === existing.y2;
          if (unchanged) nextWalls.push(existing);
          else for (const piece of pieces) nextWalls.push({ ...existing, ...piece, id: crypto.randomBytes(8).toString('hex') });
        }
      } else {
        nextWalls = [...room.walls];
      }
      if (nextWalls.length >= MAX_WALLS) throw new Error('A sala atingiu o limite de paredes e portas.');
      nextWalls.push(wall);
      commitWalls(room, nextWalls);
      return { wallId: wall.id, wall: { ...wall } };
    });

    register(socket, 'paredes:atualizar', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      requireMaster(session);
      if (!limiter.allow(`wall:update:${session.memberId}`, 60, 60_000)) throw new Error('Muitas alterações de paredes.');
      const wall = wallById(room, payload.id);
      const updated = { ...wall, ...validateWall({ ...wall, ...payload, kind: wall.kind }), id: wall.id };
      commitWalls(room, room.walls.map((item) => (item.id === wall.id ? updated : item)));
      return { wall: { ...updated } };
    });

    register(socket, 'paredes:remover', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      requireMaster(session);
      if (!limiter.allow(`wall:remove:${session.memberId}`, 60, 60_000)) throw new Error('Muitas alterações de paredes.');
      const wall = wallById(room, payload.id);
      commitWalls(room, room.walls.filter((item) => item.id !== wall.id));
      return { wallId: wall.id };
    });

    register(socket, 'paredes:limpar', async () => {
      const { room, session } = roomForSocket(socket);
      requireMaster(session);
      if (!limiter.allow(`wall:clear:${session.memberId}`, 10, 60_000)) throw new Error('Muitas limpezas de paredes.');
      if (!room.walls.length) return { cleared: false };
      commitWalls(room, []);
      return { cleared: true };
    });

    register(socket, 'historico:desfazer', async () => {
      const { room, session } = roomForSocket(socket);
      requireMaster(session);
      if (!limiter.allow(`history:undo:${session.memberId}`, 60, 60_000)) throw new Error('Muitas operações de histórico.');
      applyEdit(room, 'undo');
      return { canUndo: room.editHistory.past.length > 0, canRedo: room.editHistory.future.length > 0 };
    });

    register(socket, 'historico:refazer', async () => {
      const { room, session } = roomForSocket(socket);
      requireMaster(session);
      if (!limiter.allow(`history:redo:${session.memberId}`, 60, 60_000)) throw new Error('Muitas operações de histórico.');
      applyEdit(room, 'redo');
      return { canUndo: room.editHistory.past.length > 0, canRedo: room.editHistory.future.length > 0 };
    });

    register(socket, 'portas:interativas', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      requireMaster(session);
      if (typeof payload.enabled !== 'boolean') throw new Error('Configuração de portas inválida.');
      room.doorsInteractive = payload.enabled;
      broadcastRoom(room, { includeWalls: true });
      return { doorsInteractive: room.doorsInteractive };
    });

    register(socket, 'porta:estado', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      const wall = wallById(room, payload.id);
      if (wall.kind !== 'porta') throw new Error('O segmento selecionado não é uma porta.');
      if (session.role !== 'mestre' && !room.doorsInteractive) throw new Error('Apenas o Mestre pode alterar portas nesta mesa.');
      if (!limiter.allow(`door:${session.memberId}`, 30, 10_000)) throw new Error('Muitas alterações de porta.');
      if (typeof payload.open !== 'boolean') throw new Error('Estado da porta inválido.');
      if (!payload.open) {
        const now = Date.now();
        for (const token of room.tokens.values()) {
          if (doorSweepHitsToken(wall, now, { x: token.x + 0.5, y: token.y + 0.5 }, token.size)) {
            throw new Error('Não é possível fechar a porta: há um token na passagem.');
          }
        }
      }
      commitWalls(room, room.walls.map((item) => (
        item.id === wall.id ? { ...item, open: payload.open, openedAt: Date.now() } : item
      )));
      return { wallId: wall.id, open: payload.open };
    });

    register(socket, 'dados:metodo', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      if (!['escrita', 'intuitivo', 'vida-real'].includes(payload.method)) throw new Error('Método de rolagem inválido.');
      const member = room.members.get(session.memberId);
      if (member.diceMethod !== payload.method) {
        member.diceMethod = payload.method;
        broadcastRoom(room);
      }
      return { method: member.diceMethod };
    });

    register(socket, 'dados:botao:salvar', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      requireMaster(session);
      if (!limiter.allow(`dice-button:save:${session.memberId}`, 20, 60_000)) throw new Error('Muitas alterações nos botões de dados.');
      if (typeof payload.enabled !== 'boolean') throw new Error('Disponibilidade do botão inválida.');
      const name = diceButtonText(payload.name, 'Nome do botão', 32, 1);
      const formula = diceButtonText(payload.formula, 'Fórmula', 24, 1);
      parseDice(formula);
      const description = diceButtonText(payload.description || '', 'Descrição do botão', 120);
      let button;
      if (payload.id === undefined || payload.id === null || payload.id === '') {
        if (room.diceButtons.length >= MAX_DICE_BUTTONS) throw new Error('A sala permite até 30 botões de rolagem.');
        button = { id: crypto.randomUUID(), name, formula, description, enabled: payload.enabled };
        room.diceButtons.push(button);
      } else {
        if (typeof payload.id !== 'string') throw new Error('Botão de rolagem inválido.');
        button = room.diceButtons.find((item) => item.id === payload.id);
        if (!button) throw new Error('Botão de rolagem não encontrado.');
        Object.assign(button, { name, formula, description, enabled: payload.enabled });
      }
      broadcastRoom(room);
      return { buttonId: button.id, diceButtons: room.diceButtons.map((item) => ({ ...item })) };
    });

    register(socket, 'dados:botao:remover', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      requireMaster(session);
      if (!limiter.allow(`dice-button:delete:${session.memberId}`, 20, 60_000)) throw new Error('Muitas alterações nos botões de dados.');
      if (typeof payload.buttonId !== 'string') throw new Error('Botão de rolagem inválido.');
      const index = room.diceButtons.findIndex((item) => item.id === payload.buttonId);
      if (index < 0) throw new Error('Botão de rolagem não encontrado.');
      room.diceButtons.splice(index, 1);
      broadcastRoom(room);
      return { buttonId: payload.buttonId };
    });

    register(socket, 'dados:botao:rolar', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      if (room.members.get(session.memberId)?.diceMethod !== 'intuitivo') throw new Error('Selecione o método Intuitivo para usar os botões.');
      if (!limiter.allow(`dice:${session.memberId}`, 10, 10_000)) throw new Error('Você está rolando dados rápido demais.');
      const button = room.diceButtons.find((item) => item.id === payload.buttonId);
      if (!button || (!button.enabled && session.role !== 'mestre')) throw new Error('Botão de rolagem indisponível.');
      return rollForMember(room, session, button.formula, button.name);
    });

    register(socket, 'dados:vida-real', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      if (room.members.get(session.memberId)?.diceMethod !== 'vida-real') throw new Error('Selecione o método Vida Real para informar um resultado físico.');
      if (!limiter.allow(`dice:${session.memberId}`, 10, 10_000)) throw new Error('Você está enviando resultados rápido demais.');
      const button = room.diceButtons.find((item) => item.id === payload.buttonId);
      if (!button || (!button.enabled && session.role !== 'mestre')) throw new Error('Botão de rolagem indisponível.');
      if (!Number.isSafeInteger(payload.result) || payload.result < 0 || payload.result > 100_000) throw new Error('Informe um resultado inteiro entre 0 e 100000.');
      pushMessage(room, {
        id: crypto.randomUUID(), tipo: 'dado-manual', memberId: session.memberId, nome: session.name,
        buttonName: button.name, expressao: button.formula, resultadoInformado: payload.result,
        texto: 'Resultado informado pelo jogador.', status: 'pendente', criadoEm: Date.now(),
      });
      return { reported: true };
    });

    register(socket, 'dados:vida-real:avaliar', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      requireMaster(session);
      if (!limiter.allow(`dice:manual-review:${session.memberId}`, 30, 60_000)) throw new Error('Muitas avaliações de resultado.');
      if (typeof payload.reportId !== 'string' || typeof payload.approved !== 'boolean') throw new Error('Avaliação de resultado inválida.');
      const report = room.messages.find((message) => message.id === payload.reportId && message.tipo === 'dado-manual');
      if (!report || report.status !== 'pendente') throw new Error('Resultado físico pendente não encontrado.');
      report.status = payload.approved ? 'confirmado' : 'rejeitado';
      report.avaliadoPor = session.name;
      report.avaliadoEm = Date.now();
      room.messageRevision += 1;
      broadcastRoom(room);
      return { status: report.status };
    });

    register(socket, 'voz:entrar', async () => {
      const { room, session } = roomForSocket(socket);
      if (!limiter.allow(`voice:join:${session.memberId}`, 5, 10_000)) throw new Error('Muitas solicitações de entrada na voz.');
      if (!room.voiceMembers.has(session.memberId)) {
        if (room.voiceMembers.size >= MAX_VOICE_MEMBERS) throw new Error('A sala permite até 8 participantes na voz.');
        room.voiceMembers.set(session.memberId, { speaking: false });
        room.memberRevision += 1;
        broadcastRoom(room);
      }
      return { voiceMembers: [...room.voiceMembers.keys()] };
    });

    register(socket, 'voz:sair', async () => {
      const { room, session } = roomForSocket(socket);
      removeVoiceMember(room, session.memberId);
      return { voiceMembers: [...room.voiceMembers.keys()] };
    });

    register(socket, 'voz:falando', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      if (!limiter.allow(`voice:speaking:${session.memberId}`, 20, 10_000)) throw new Error('Muitas atualizações de voz.');
      if (typeof payload.speaking !== 'boolean' || !room.voiceMembers.has(session.memberId)) throw new Error('Estado de voz inválido.');
      const voiceMember = room.voiceMembers.get(session.memberId);
      if (voiceMember.speaking !== payload.speaking) {
        voiceMember.speaking = payload.speaking;
        room.memberRevision += 1;
        broadcastRoom(room);
      }
    });

    register(socket, 'voz:sinal', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      if (!limiter.allow(`voice:signal:${session.memberId}`, 120, 10_000)) throw new Error('Muitos sinais WebRTC.');
      if (!room.voiceMembers.has(session.memberId)) throw new Error('Entre na voz antes de sinalizar.');
      if (typeof payload.targetMemberId !== 'string' || payload.targetMemberId === session.memberId || !room.voiceMembers.has(payload.targetMemberId)) {
        throw new Error('Participante de voz inválido.');
      }
      const target = room.members.get(payload.targetMemberId);
      const targetSession = target ? sessions.get(target.sessionToken) : null;
      const targetSocket = targetSession?.activeSocketId ? io.sockets.sockets.get(targetSession.activeSocketId) : null;
      if (!targetSocket) throw new Error('O participante de voz desconectou.');
      targetSocket.emit('voz:sinal', { fromMemberId: session.memberId, data: validateVoiceSignal(payload.data) });
    });

    register(socket, 'chat', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      const rawMessage = payload?.message;
      const command = typeof rawMessage === 'string' && /^\/r(?:\s|$)/iu.test(rawMessage);
      const key = command ? `dice:${session.memberId}` : `chat:${session.memberId}`;
      const limit = command ? 10 : 8;
      if (!limiter.allow(key, limit, 10_000)) throw new Error('Você está enviando mensagens rápido demais.');
      const message = validateMessage(rawMessage);
      if (command) {
        if (room.members.get(session.memberId)?.diceMethod !== 'escrita') throw new Error('Selecione o método Escrita para usar /r.');
        const expression = message.replace(/^\/r\s*/iu, '');
        return rollForMember(room, session, expression);
      }
      pushMessage(room, {
        id: crypto.randomUUID(), tipo: 'mensagem', memberId: session.memberId,
        nome: session.name, texto: message, criadoEm: Date.now(),
      });
    });

    register(socket, 'personagem:criar', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      if (!limiter.allow(`char:create:${session.memberId}`, 10, 60_000)) throw new Error('Muitos personagens criados. Aguarde um pouco.');
      if (room.characters.size >= MAX_CHARACTERS) throw new Error('A sala atingiu o limite de personagens.');
      const isMaster = session.role === 'mestre';
      if (!isMaster && !room.characterConfig.allowPlayerCreate) throw new Error('O Mestre não permitiu que jogadores criem personagens.');
      let ownerId = session.memberId;
      if (isMaster && payload.ownerId !== undefined) {
        ownerId = payload.ownerId === null || payload.ownerId === '' ? null : String(payload.ownerId);
      }
      if (ownerId !== null && !room.members.has(ownerId)) throw new Error('Jogador inválido para o personagem.');
      const owner = ownerId ? room.members.get(ownerId) : null;
      const character = {
        id: crypto.randomBytes(8).toString('hex'),
        name: validateCharacterName(payload.name),
        ownerId,
        ownerName: owner?.name || null,
        systemId: payload.systemId === undefined ? 'universal' : validateSystem(payload.systemId),
        visibility: isMaster && payload.visibility !== undefined ? validateVisibility(payload.visibility) : 'owner',
        fields: payload.fields === undefined ? defaultFields() : validateFields(payload.fields),
        inventory: validateInventory(payload.inventory),
        diceButtons: validateCharacterDiceButtons(payload.diceButtons),
        tokenId: null,
        image: payload.image === undefined ? null : validateCharacterImage(payload.image),
        tokenConfig: validateTokenConfig(payload.tokenConfig),
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      room.characters.set(character.id, character);
      if (recomputeCharacterImageBytes(room) > MAX_CHARACTER_IMAGE_BYTES_PER_ROOM) {
        room.characters.delete(character.id);
        recomputeCharacterImageBytes(room);
        throw new Error('A sala atingiu o limite total de 4 MB em imagens de personagem/inventário.');
      }
      room.characterRevision += 1;
      broadcastRoom(room, { includeCharacterImages: true });
      return { characterId: character.id };
    });

    register(socket, 'personagem:atualizar', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      if (!limiter.allow(`char:update:${session.memberId}`, 40, 10_000)) throw new Error('Muitas alterações de personagem.');
      const character = room.characters.get(payload.characterId);
      if (!character) throw new Error('Personagem não encontrado.');
      const isMaster = session.role === 'mestre';
      const isOwner = character.ownerId === session.memberId;
      if (!isMaster && !isOwner) throw new Error('Você só pode alterar seu próprio personagem.');
      if (!isMaster && !room.characterConfig.allowOwnerEdit) throw new Error('O Mestre não permitiu que jogadores editem fichas.');
      const updates = {};
      if (payload.name !== undefined) updates.name = validateCharacterName(payload.name);
      if (payload.fields !== undefined) updates.fields = validateFields(payload.fields);
      if (payload.inventory !== undefined) updates.inventory = validateInventory(payload.inventory);
      if (payload.diceButtons !== undefined) updates.diceButtons = validateCharacterDiceButtons(payload.diceButtons);
      if (payload.tokenConfig !== undefined) updates.tokenConfig = validateTokenConfig(payload.tokenConfig);
      const touchesImages = payload.image !== undefined || payload.inventory !== undefined;
      if (payload.image !== undefined) updates.image = validateCharacterImage(payload.image);
      if (payload.visibility !== undefined) {
        if (!isMaster) throw new Error('Apenas o Mestre pode alterar a visibilidade do personagem.');
        updates.visibility = validateVisibility(payload.visibility);
      }
      if (!Object.keys(updates).length) throw new Error('Nenhuma alteração informada.');
      const previousImages = { image: character.image, inventory: character.inventory };
      Object.assign(character, updates, { updatedAt: Date.now() });
      if (touchesImages && recomputeCharacterImageBytes(room) > MAX_CHARACTER_IMAGE_BYTES_PER_ROOM) {
        Object.assign(character, previousImages);
        recomputeCharacterImageBytes(room);
        throw new Error('A sala atingiu o limite total de 4 MB em imagens de personagem/inventário.');
      }
      room.characterRevision += 1;
      broadcastRoom(room, { includeCharacterImages: true });
      return { characterId: character.id };
    });

    register(socket, 'personagem:atribuir', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      requireMaster(session);
      if (!limiter.allow(`char:assign:${session.memberId}`, 30, 60_000)) throw new Error('Muitas atribuições de personagem.');
      const character = room.characters.get(payload.characterId);
      if (!character) throw new Error('Personagem não encontrado.');
      const ownerId = payload.memberId === null || payload.memberId === '' ? null : String(payload.memberId);
      if (ownerId !== null && !room.members.has(ownerId)) throw new Error('Jogador inválido.');
      character.ownerId = ownerId;
      character.ownerName = ownerId ? room.members.get(ownerId).name : null;
      character.updatedAt = Date.now();
      if (character.tokenId && room.tokens.has(character.tokenId)) {
        const token = room.tokens.get(character.tokenId);
        token.ownerId = ownerId || room.masterMemberId;
        token.ownerName = room.members.get(token.ownerId)?.name || null;
      }
      room.characterRevision += 1;
      broadcastRoom(room, { includeCharacterImages: true });
      return { characterId: character.id, ownerId };
    });

    register(socket, 'personagem:token', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      if (!limiter.allow(`char:token:${session.memberId}`, 30, 10_000)) throw new Error('Muitas ações de token do personagem.');
      const character = room.characters.get(payload.characterId);
      if (!character) throw new Error('Personagem não encontrado.');
      const isMaster = session.role === 'mestre';
      const isOwner = character.ownerId === session.memberId;
      if (!isMaster && !isOwner) throw new Error('Você só pode gerenciar o token do seu personagem.');
      if (!isMaster && !room.characterConfig.allowOwnerEdit) throw new Error('O Mestre não permitiu que jogadores editem fichas.');
      if (!['place', 'remove', 'sync'].includes(payload.action)) throw new Error('Ação de token inválida.');
      const linked = character.tokenId ? room.tokens.get(character.tokenId) : null;
      const imageBytes = (value) => (value ? Buffer.byteLength(value.slice(value.indexOf(',') + 1), 'base64') : 0);

      if (payload.action === 'remove') {
        if (linked) removeTokenFromRoom(room, linked);
        character.tokenId = null;
      } else if (!linked && payload.action === 'sync') {
        throw new Error('O personagem não tem token no mapa.');
      } else if (!linked) {
        if (room.tokens.size >= MAX_TOKENS) throw new Error('A sala atingiu o limite de tokens.');
        if (!character.ownerId && !isMaster) throw new Error('Apenas o Mestre pode posicionar o token de um personagem sem dono.');
        const owner = character.ownerId ? room.members.get(character.ownerId) : room.members.get(room.masterMemberId);
        if (!owner) throw new Error('O dono do personagem não está mais na sala.');
        if (room.tokenImageBytes + imageBytes(character.image) > MAX_TOKEN_IMAGE_BYTES_PER_ROOM) {
          throw new Error('A sala atingiu o limite total de 2 MB em imagens de token.');
        }
        const requested = cellPoint(
          validateCoordinates(payload.x === undefined ? 100 : payload.x, payload.y === undefined ? 100 : payload.y),
          room.snapToGrid, character.tokenConfig.size,
        );
        const position = freeTokenPoint(room, requested, character.tokenConfig.size);
        const token = {
          id: crypto.randomBytes(8).toString('hex'),
          name: character.name,
          x: position.x,
          y: position.y,
          color: character.tokenConfig.color,
          size: character.tokenConfig.size,
          image: character.image,
          renderMode: character.tokenConfig.renderMode,
          rotation: 0, flipX: false, opacity: 1, showName: true,
          borderColor: '#141017', borderWidth: 1.5, locked: false, collision: false,
          lantern: false, lanternRadius: 3, lanternAngle: 90, mass: 1,
          ownerId: owner.memberId, ownerName: owner.name,
        };
        room.tokens.set(token.id, token);
        room.tokenImageBytes += imageBytes(token.image);
        character.tokenId = token.id;
      } else {
        const nextBytes = room.tokenImageBytes - imageBytes(linked.image) + imageBytes(character.image);
        if (nextBytes > MAX_TOKEN_IMAGE_BYTES_PER_ROOM) throw new Error('A sala atingiu o limite total de 2 MB em imagens de token.');
        assertPositionClear(room, { x: linked.x + 0.5, y: linked.y + 0.5 }, character.tokenConfig.size, linked.id,
          'O token do personagem não cabe na posição atual com esse tamanho.');
        Object.assign(linked, {
          name: character.name,
          color: character.tokenConfig.color,
          size: character.tokenConfig.size,
          renderMode: character.tokenConfig.renderMode,
          image: character.image,
        });
        room.tokenImageBytes = nextBytes;
      }
      character.updatedAt = Date.now();
      room.characterRevision += 1;
      broadcastRoom(room, { includeTokenImages: true, includeCharacterImages: true });
      return { characterId: character.id, tokenId: character.tokenId };
    });

    register(socket, 'personagem:rolar', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      if (!limiter.allow(`char:roll:${session.memberId}`, 20, 10_000)) throw new Error('Você está rolando dados rápido demais.');
      const character = room.characters.get(payload.characterId);
      if (!character) throw new Error('Personagem não encontrado.');
      if (!characterVisibleTo(character, session.memberId, session.role)) throw new Error('Este personagem não está visível para você.');
      const isMaster = session.role === 'mestre';
      if (!isMaster && character.ownerId !== session.memberId) throw new Error('Você só pode rolar dados do seu personagem.');
      const button = character.diceButtons.find((item) => item.id === payload.buttonId);
      if (!button) throw new Error('Botão de dados não encontrado.');
      return rollForMember(room, session, button.formula, `${character.name} · ${button.name}`);
    });

    register(socket, 'personagem:rolar-item', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      if (!limiter.allow(`char:roll:${session.memberId}`, 20, 10_000)) throw new Error('Você está rolando dados rápido demais.');
      const character = room.characters.get(payload.characterId);
      if (!character) throw new Error('Personagem não encontrado.');
      if (!characterVisibleTo(character, session.memberId, session.role)) throw new Error('Este personagem não está visível para você.');
      if (session.role !== 'mestre' && character.ownerId !== session.memberId) throw new Error('Você só pode rolar dados do seu personagem.');
      const item = character.inventory.find((entry) => entry.id === payload.itemId);
      if (!item || item.type !== 'weapon' || !item.weapon) throw new Error('Arma não encontrada no inventário.');
      const kind = payload.kind === 'attack' ? 'attack' : payload.kind === 'damage' ? 'damage' : null;
      if (!kind) throw new Error('Tipo de rolagem da arma inválido.');
      const formula = item.weapon[kind];
      if (!formula) throw new Error(kind === 'attack' ? 'A arma não tem fórmula de ataque.' : 'A arma não tem fórmula de dano.');
      return rollForMember(room, session, formula, `${character.name} · ${item.name} (${kind === 'attack' ? 'ataque' : 'dano'})`);
    });

    register(socket, 'personagem:remover', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      if (!limiter.allow(`char:remove:${session.memberId}`, 20, 60_000)) throw new Error('Muitas remoções de personagem.');
      const character = room.characters.get(payload.characterId);
      if (!character) throw new Error('Personagem não encontrado.');
      if (session.role !== 'mestre' && character.ownerId !== session.memberId) throw new Error('Você só pode remover seu próprio personagem.');
      if (character.tokenId) {
        const linked = room.tokens.get(character.tokenId);
        if (linked) removeTokenFromRoom(room, linked);
      }
      if (character.image) room.characterImageBytes -= Buffer.byteLength(character.image.slice(character.image.indexOf(',') + 1), 'base64');
      room.characters.delete(character.id);
      recomputeCharacterImageBytes(room);
      room.characterRevision += 1;
      broadcastRoom(room, { includeTokenImages: true, includeCharacterImages: true });
      return { characterId: character.id };
    });

    register(socket, 'personagem:config', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      requireMaster(session);
      const updates = {};
      if (payload.allowPlayerCreate !== undefined) {
        if (typeof payload.allowPlayerCreate !== 'boolean') throw new Error('Configuração inválida.');
        updates.allowPlayerCreate = payload.allowPlayerCreate;
      }
      if (payload.allowOwnerEdit !== undefined) {
        if (typeof payload.allowOwnerEdit !== 'boolean') throw new Error('Configuração inválida.');
        updates.allowOwnerEdit = payload.allowOwnerEdit;
      }
      if (!Object.keys(updates).length) throw new Error('Nenhuma configuração informada.');
      Object.assign(room.characterConfig, updates);
      room.characterRevision += 1;
      broadcastRoom(room);
      return { characterConfig: { ...room.characterConfig } };
    });

    register(socket, 'handout:criar', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      requireMaster(session);
      if (!limiter.allow(`handout:create:${session.memberId}`, 30, 60_000)) throw new Error('Muitos handouts criados.');
      if (room.handouts.size >= MAX_HANDOUTS) throw new Error('A sala atingiu o limite de handouts.');
      const image = validateHandoutImage(payload.image);
      const bytes = handoutImageBytes(image);
      if (room.handoutImageBytes + bytes > MAX_HANDOUT_IMAGE_BYTES_PER_ROOM) throw new Error('A sala atingiu o limite de imagens de handout.');
      const handout = {
        id: crypto.randomBytes(8).toString('hex'),
        name: validateHandoutName(payload.name),
        note: validateHandoutNote(payload.note),
        image,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      room.handouts.set(handout.id, handout);
      room.handoutImageBytes += bytes;
      room.handoutRevision += 1;
      broadcastRoom(room, { includeHandoutImages: true });
      return { handoutId: handout.id };
    });

    register(socket, 'handout:atualizar', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      requireMaster(session);
      if (!limiter.allow(`handout:update:${session.memberId}`, 60, 60_000)) throw new Error('Muitas alterações de handout.');
      const handout = room.handouts.get(payload.handoutId);
      if (!handout) throw new Error('Handout não encontrado.');
      const updates = {};
      if (payload.name !== undefined) updates.name = validateHandoutName(payload.name);
      if (payload.note !== undefined) updates.note = validateHandoutNote(payload.note);
      if (payload.image !== undefined) {
        updates.image = validateHandoutImage(payload.image);
        const nextBytes = room.handoutImageBytes - handoutImageBytes(handout.image) + handoutImageBytes(updates.image);
        if (nextBytes > MAX_HANDOUT_IMAGE_BYTES_PER_ROOM) throw new Error('A sala atingiu o limite de imagens de handout.');
        room.handoutImageBytes = nextBytes;
      }
      if (!Object.keys(updates).length) throw new Error('Nenhuma alteração informada.');
      Object.assign(handout, updates, { updatedAt: Date.now() });
      if (room.presentedHandout?.id === handout.id) {
        room.presentedHandout = { id: handout.id, name: handout.name, image: handout.image };
      }
      room.handoutRevision += 1;
      broadcastRoom(room, { includeHandoutImages: true });
      return { handoutId: handout.id };
    });

    register(socket, 'handout:remover', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      requireMaster(session);
      if (!limiter.allow(`handout:remove:${session.memberId}`, 30, 60_000)) throw new Error('Muitas remoções de handout.');
      const handout = room.handouts.get(payload.handoutId);
      if (!handout) throw new Error('Handout não encontrado.');
      room.handouts.delete(handout.id);
      room.handoutImageBytes -= handoutImageBytes(handout.image);
      for (const [id, instance] of room.handoutInstances) {
        if (instance.handoutId === handout.id) room.handoutInstances.delete(id);
      }
      if (room.presentedHandout?.id === handout.id) room.presentedHandout = null;
      room.handoutRevision += 1;
      broadcastRoom(room, { includeHandoutImages: true });
      return { handoutId: handout.id };
    });

    register(socket, 'handout:instancia:criar', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      requireMaster(session);
      if (!limiter.allow(`handout:instance:${session.memberId}`, 60, 60_000)) throw new Error('Muitas ações de handout.');
      const handout = room.handouts.get(payload.handoutId);
      if (!handout) throw new Error('Handout não encontrado.');
      if (room.handoutInstances.size >= MAX_HANDOUT_INSTANCES) throw new Error('A sala atingiu o limite de handouts no mapa.');
      const instance = { id: crypto.randomBytes(8).toString('hex'), handoutId: handout.id, ...validateInstanceGeometry(payload) };
      room.handoutInstances.set(instance.id, instance);
      room.handoutRevision += 1;
      broadcastRoom(room, { includeHandoutImages: true });
      return { instanceId: instance.id };
    });

    register(socket, 'handout:instancia:atualizar', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      requireMaster(session);
      if (!limiter.allow(`handout:instance:${session.memberId}`, 60, 60_000)) throw new Error('Muitas ações de handout.');
      const instance = room.handoutInstances.get(payload.instanceId);
      if (!instance) throw new Error('Handout no mapa não encontrado.');
      Object.assign(instance, validateInstanceGeometry(payload));
      room.handoutRevision += 1;
      broadcastRoom(room, { includeHandoutImages: true });
      return { instanceId: instance.id };
    });

    register(socket, 'handout:instancia:remover', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      requireMaster(session);
      if (!limiter.allow(`handout:instance:${session.memberId}`, 60, 60_000)) throw new Error('Muitas ações de handout.');
      const instance = room.handoutInstances.get(payload.instanceId);
      if (!instance) throw new Error('Handout no mapa não encontrado.');
      room.handoutInstances.delete(instance.id);
      room.handoutRevision += 1;
      broadcastRoom(room, { includeHandoutImages: true });
      return { instanceId: instance.id };
    });

    register(socket, 'handout:apresentar', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      if (!limiter.allow(`handout:present:${session.memberId}`, 60, 60_000)) throw new Error('Muitas ações de handout.');
      if (typeof payload.present !== 'boolean') throw new Error('Estado de apresentação inválido.');
      if (!payload.present) {
        if (session.role !== 'mestre' && room.presentedHandout?.id !== payload.handoutId) {
          throw new Error('Você não tem permissão para retirar este handout da mesa.');
        }
        room.presentedHandout = null;
      } else {
        const handoutId = String(payload.handoutId);
        let source = room.handouts.get(handoutId);
        if (!source) {
          const own = [...room.characters.values()].find((character) => (
            character.ownerId === session.memberId
            && character.inventory.some((item) => item.handoutId === handoutId && item.image)
          ));
          if (!own) throw new Error('Handout não encontrado.');
          const item = own.inventory.find((entry) => entry.handoutId === handoutId && entry.image);
          source = { id: handoutId, name: item.name, image: item.image };
        }
        room.presentedHandout = { id: handoutId, name: source.name, image: source.image };
      }
      room.handoutRevision += 1;
      broadcastRoom(room, { includeHandoutImages: true });
      return { presented: room.presentedHandout?.id || null };
    });

    register(socket, 'handout:guardar', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      if (!limiter.allow(`handout:store:${session.memberId}`, 20, 10_000)) throw new Error('Muitas ações de handout.');
      const character = room.characters.get(payload.characterId);
      if (!character) throw new Error('Personagem não encontrado.');
      const isMaster = session.role === 'mestre';
      if (!isMaster && character.ownerId !== session.memberId) throw new Error('Você só pode guardar no seu personagem.');
      if (!isMaster && !room.characterConfig.allowOwnerEdit) throw new Error('O Mestre não permitiu edição da ficha.');
      const handoutId = String(payload.handoutId);
      const instances = [...room.handoutInstances.values()].filter((item) => item.handoutId === handoutId);
      let source = room.handouts.get(handoutId);
      if (!source && instances.length) {
        source = room.handouts.get(instances[0].handoutId)
          || (instances[0].image ? { id: handoutId, name: instances[0].name || 'Handout', image: instances[0].image } : null);
      }
      if (!source || !source.image) throw new Error('Handout não encontrado ou sem imagem.');
      if (!isMaster && !instances.length) throw new Error('Este handout não está mais no mapa.');
      const inventory = validateInventory([
        ...character.inventory,
        { type: 'document', name: source.name, description: 'Handout encontrado', quantity: 1, image: source.image, handoutId: source.id },
      ]);
      const previousInventory = character.inventory;
      character.inventory = inventory;
      character.updatedAt = Date.now();
      if (recomputeCharacterImageBytes(room) > MAX_CHARACTER_IMAGE_BYTES_PER_ROOM) {
        character.inventory = previousInventory;
        recomputeCharacterImageBytes(room);
        throw new Error('A sala atingiu o limite de imagens de personagem/inventário.');
      }
      // Remoção do mapa + cópia no inventário na mesma operação síncrona.
      for (const instance of instances) room.handoutInstances.delete(instance.id);
      room.handoutRevision += 1;
      room.characterRevision += 1;
      broadcastRoom(room, { includeCharacterImages: true, includeHandoutImages: true });
      return { characterId: character.id, items: inventory.length, removed: instances.length };
    });

    register(socket, 'handout:compartilhar', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      if (!limiter.allow(`handout:share:${session.memberId}`, 20, 10_000)) throw new Error('Muitas ações de handout.');
      const character = room.characters.get(payload.characterId);
      if (!character) throw new Error('Personagem não encontrado.');
      const isMaster = session.role === 'mestre';
      if (!isMaster && character.ownerId !== session.memberId) throw new Error('Você só pode compartilhar do seu personagem.');
      const item = character.inventory.find((entry) => entry.id === payload.itemId && entry.handoutId);
      if (!item) throw new Error('Handout não encontrado no inventário.');
      if (room.handoutInstances.size >= MAX_HANDOUT_INSTANCES) throw new Error('A sala atingiu o limite de handouts no mapa.');
      const instance = {
        id: crypto.randomBytes(8).toString('hex'),
        handoutId: item.handoutId,
        ...validateInstanceGeometry({ x: 90, y: 90, width: 8, height: 8 }),
      };
      if (!room.handouts.has(item.handoutId)) {
        instance.image = item.image;
        instance.name = item.name;
      }
      room.handoutInstances.set(instance.id, instance);
      room.handoutRevision += 1;
      broadcastRoom(room, { includeHandoutImages: true });
      return { instanceId: instance.id };
    });

    register(socket, 'sala:expulsar', async (payload = {}) => {
      const { room, session } = roomForSocket(socket);
      requireMaster(session);
      if (!limiter.allow(`kick:${session.memberId}`, 10, 60_000)) throw new Error('Muitas remoções de participantes.');
      const target = room.members.get(payload.memberId);
      if (!target || target.role === 'mestre') throw new Error('Participante inválido.');
      const targetSession = sessions.get(target.sessionToken);
      const targetSocket = targetSession?.activeSocketId ? io.sockets.sockets.get(targetSession.activeSocketId) : null;
      if (targetSession) {
        targetSession.activeSocketId = null;
        sessions.delete(targetSession.sessionToken);
      }
      room.voiceMembers.delete(target.memberId);
      room.members.delete(target.memberId);
      releaseCharacters(room, target.memberId);
      for (const [tokenId, token] of room.tokens) {
        if (token.ownerId !== target.memberId) continue;
        if (token.image) room.tokenImageBytes -= Buffer.byteLength(token.image.slice(token.image.indexOf(',') + 1), 'base64');
        room.tokens.delete(tokenId);
        unlinkCharacterToken(room, tokenId);
      }
      room.memberRevision += 1;
      pushMessage(room, {
        id: crypto.randomUUID(), tipo: 'sistema', texto: `${target.name} foi removido da sala.`, criadoEm: Date.now(),
      });
      if (targetSocket) {
        await new Promise((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve();
          };
          const timer = setTimeout(finish, 1000);
          targetSocket.emit('sala:removido', { motivo: 'O Mestre removeu sua participação.' }, finish);
        });
        targetSocket.disconnect(true);
      }
      return { memberId: target.memberId };
    });

    register(socket, 'sala:sair', async () => {
      const { room, session } = roomForSocket(socket);
      if (session.role === 'mestre') {
        for (const member of room.members.values()) {
          const memberSession = sessions.get(member.sessionToken);
          if (memberSession) sessions.delete(memberSession.sessionToken);
          if (member.memberId === session.memberId) continue;
          const memberSocket = memberSession?.activeSocketId ? io.sockets.sockets.get(memberSession.activeSocketId) : null;
          memberSocket?.emit('sala:removido', { motivo: 'O Mestre encerrou a sala.' });
          memberSocket?.disconnect(true);
        }
        room.members.clear();
        room.tokens.clear();
        room.tokenImageBytes = 0;
        room.voiceMembers.clear();
        rooms.delete(room.id);
        socket.data.sessionToken = null;
        return { encerrada: true };
      }
      sessions.delete(session.sessionToken);
      removeVoiceMember(room, session.memberId);
      room.members.delete(session.memberId);
      releaseCharacters(room, session.memberId);
      for (const [tokenId, token] of room.tokens) {
        if (token.ownerId !== session.memberId) continue;
        if (token.image) room.tokenImageBytes -= Buffer.byteLength(token.image.slice(token.image.indexOf(',') + 1), 'base64');
        room.tokens.delete(tokenId);
        unlinkCharacterToken(room, tokenId);
      }
      room.memberRevision += 1;
      socket.data.sessionToken = null;
      pushMessage(room, { id: crypto.randomUUID(), tipo: 'sistema', texto: `${session.name} saiu da sala.`, criadoEm: Date.now() });
      return { encerrada: false };
    });

    socket.on('disconnect', () => {
      const session = sessions.get(socket.data.sessionToken);
      if (!session || session.activeSocketId !== socket.id) return;
      session.activeSocketId = null;
      const room = rooms.get(session.roomId);
      const member = room?.members.get(session.memberId);
      if (member) {
        member.connected = false;
        room.memberRevision += 1;
        removeVoiceMember(room, session.memberId);
        pushMessage(room, { id: crypto.randomUUID(), tipo: 'sistema', texto: `${session.name} desconectou.`, criadoEm: Date.now() });
      }
    });
  });

  async function createRoom({ name: inputName, password: inputPassword = '' } = {}) {
    if (!limiter.allow('room:create:desktop', 3, 5 * 60_000)) throw new Error('Muitas salas criadas. Aguarde alguns minutos.');
    if (rooms.size >= MAX_ROOMS) throw new Error('O servidor atingiu o limite de salas em memória.');
    const name = validateName(inputName);
    const password = validatePassword(inputPassword);
    const id = crypto.randomBytes(6).toString('hex').toUpperCase();
    const room = {
      id,
      masterName: name,
      masterMemberId: null,
      passwordSalt: password ? crypto.randomBytes(16) : null,
      passwordHash: null,
      members: new Map(),
      tokens: new Map(),
      tokenImageBytes: 0,
      background: null,
      snapToGrid: true,
      fog: { enabled: false, hiddenMask: createFogMask(), color: '#000000', opacity: 1 },
      mistEnabled: false,
      mistOpacity: 0.3,
      ambient: { mode: 'dia', level: AMBIENT_PRESETS.dia },
      walls: [],
      doorsInteractive: false,
      editHistory: { past: [], future: [] },
      diceButtons: [],
      voiceMembers: new Map(),
      characters: new Map(),
      characterConfig: { allowPlayerCreate: true, allowOwnerEdit: true },
      characterImageBytes: 0,
      characterRevision: 0,
      handouts: new Map(),
      handoutInstances: new Map(),
      presentedHandout: null,
      handoutImageBytes: 0,
      handoutRevision: 0,
      memberRevision: 0,
      messageRevision: 0,
      messages: [],
    };
    if (password) room.passwordHash = await scrypt(password, room.passwordSalt);
    const session = makeSession(room, name, 'mestre');
    room.masterMemberId = session.memberId;
    rooms.set(id, room);
    return { roomId: id, sessionToken: session.sessionToken, memberId: session.memberId };
  }

  function issueHostTicket(socketId) {
    const socket = io.sockets.sockets.get(socketId);
    if (!socket || socket.data.sessionToken) throw new Error('Conexão do Mestre inválida.');
    const now = Date.now();
    for (const [ticket, record] of hostTickets) if (now >= record.expiresAt) hostTickets.delete(ticket);
    if (hostTickets.size >= 32) throw new Error('Muitas solicitações de criação simultâneas.');
    const ticket = crypto.randomBytes(32).toString('base64url');
    hostTickets.set(ticket, { socketId, expiresAt: now + 30_000 });
    return ticket;
  }

  async function createRoomForSocket(payload, socketId, ticket) {
    const socket = io.sockets.sockets.get(socketId);
    if (!socket || socket.data.sessionToken) throw new Error('Conexão do Mestre inválida.');
    const ticketRecord = typeof ticket === 'string' ? hostTickets.get(ticket) : null;
    if (!ticketRecord) throw new Error('Criação de sala não autorizada pelo aplicativo desktop.');
    hostTickets.delete(ticket);
    if (ticketRecord.socketId !== socketId || Date.now() >= ticketRecord.expiresAt) {
      throw new Error('Autorização de criação inválida ou expirada.');
    }
    const result = await createRoom(payload);
    const session = sessions.get(result.sessionToken);
    try {
      const state = attachSocket(socket, session);
      return { ...result, state };
    } catch (error) {
      sessions.delete(result.sessionToken);
      rooms.delete(result.roomId);
      throw error;
    }
  }

  function getSocket(socketId) {
    return io.sockets.sockets.get(socketId) || null;
  }

  function exportAcm(socketId) {
    const socket = getSocket(socketId);
    if (!socket) throw new Error('Conexão do Mestre inválida.');
    const { room, session } = roomForSocket(socket);
    requireMaster(session);
    return createAcm({
      background: room.background,
      tokens: [...room.tokens.values()],
      snapToGrid: room.snapToGrid,
      diceButtons: room.diceButtons,
      walls: room.walls,
      doorsInteractive: room.doorsInteractive,
      characters: [...room.characters.values()],
      characterConfig: room.characterConfig,
      handouts: [...room.handouts.values()],
      handoutInstances: [...room.handoutInstances.values()],
      vision: {
        fogEnabled: room.fog.enabled,
        fogColor: room.fog.color,
        fogOpacity: room.fog.opacity,
        hiddenMask: room.fog.hiddenMask,
        mistEnabled: room.mistEnabled,
        mistOpacity: room.mistOpacity,
        ambientMode: room.ambient.mode,
        ambientLevel: room.ambient.level,
      },
    });
  }

  function importAcm(socketId, archive) {
    const socket = getSocket(socketId);
    if (!socket) throw new Error('Conexão do Mestre inválida.');
    const { room, session } = roomForSocket(socket);
    requireMaster(session);
    const restored = parseAcm(archive);
    const membersByName = new Map();
    for (const member of room.members.values()) {
      if (member.role !== 'jogador') continue;
      if (!membersByName.has(member.name)) membersByName.set(member.name, []);
      membersByName.get(member.name).push(member);
    }
    const tokens = restored.tokens.map((token) => {
      const owners = membersByName.get(token.ownerName) || [];
      const owner = owners.length === 1 ? owners[0] : room.members.get(room.masterMemberId);
      return {
        ...token,
        ...cellPoint({ x: token.x, y: token.y }, restored.snapToGrid, token.size),
        ownerId: owner.memberId,
        ownerName: owner.name,
      };
    });
    // Legacy ACMs may have stacked tokens from when collision was optional.
    // Separate them deterministically instead of refusing the archive.
    const placed = [];
    for (const token of tokens) {
      let candidate = { ...token };
      let attempts = 0;
      while (placed.some((other) => tokensOverlap(candidate, other)) && attempts < 400) {
        attempts += 1;
        const ring = Math.ceil(Math.sqrt(attempts));
        const angle = attempts * 2.399963229728653;
        candidate = {
          ...token,
          ...cellPoint({ x: token.x + Math.cos(angle) * ring, y: token.y + Math.sin(angle) * ring }, restored.snapToGrid, token.size),
        };
      }
      placed.push(candidate);
    }
    // The full archive is validated before this atomic replacement.
    room.background = restored.background;
    room.tokens = new Map(placed.map((token) => [token.id, token]));
    room.tokenImageBytes = restored.tokenImageBytes;
    room.snapToGrid = restored.snapToGrid;
    room.diceButtons = restored.diceButtons;
    room.fog = {
      enabled: restored.vision.fogEnabled,
      hiddenMask: restored.vision.hiddenMask,
      color: restored.vision.fogColor,
      opacity: restored.vision.fogOpacity,
    };
    room.mistEnabled = restored.vision.mistEnabled;
    room.mistOpacity = restored.vision.mistOpacity;
    room.ambient = { mode: restored.vision.ambientMode, level: restored.vision.ambientLevel };
    room.walls = restored.walls.map((wall) => ({ ...wall }));
    room.doorsInteractive = restored.doorsInteractive;
    room.editHistory = { past: [], future: [] };
    const characters = new Map();
    for (const character of restored.characters) {
      const owners = character.ownerName ? (membersByName.get(character.ownerName) || []) : [];
      const owner = owners.length === 1 ? owners[0] : null;
      characters.set(character.id, {
        ...character,
        ownerId: owner?.memberId || null,
        ownerName: owner?.name || null,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
    }
    for (const character of characters.values()) {
      if (character.tokenId && !room.tokens.has(character.tokenId)) character.tokenId = null;
    }
    room.characters = characters;
    recomputeCharacterImageBytes(room);
    room.characterConfig = { ...restored.characterConfig };
    room.characterRevision += 1;
    room.handouts = new Map(restored.handouts.map((handout) => [handout.id, {
      ...handout, createdAt: Date.now(), updatedAt: Date.now(),
    }]));
    room.handoutInstances = new Map(restored.handoutInstances.map((instance) => [instance.id, { ...instance }]));
    room.presentedHandout = null;
    room.handoutImageBytes = [...room.handouts.values()].reduce((sum, handout) => (
      sum + (handout.image ? Buffer.byteLength(handout.image.slice(handout.image.indexOf(',') + 1), 'base64') : 0)
    ), 0);
    room.handoutRevision += 1;
    broadcastRoom(room, { includeBackground: true, includeTokenImages: true, includeWalls: true });
    return snapshot(room, session.memberId);
  }

  function listenOn(portToUse) {
    return new Promise((resolve, reject) => {
      const onError = (error) => {
        httpServer.off('listening', onListening);
        reject(error);
      };
      const onListening = () => {
        httpServer.off('error', onError);
        actualPort = httpServer.address().port;
        tunnel.port = actualPort;
        resolve();
      };
      httpServer.once('error', onError);
      httpServer.once('listening', onListening);
      httpServer.listen(portToUse, host);
    });
  }

  try {
    await listenOn(port);
  } catch (error) {
    if (error.code !== 'EADDRINUSE' || port === 0) throw error;
    await listenOn(0);
  }
  // Tunnel starts after listen(), so pass the real port when 3000 was busy.
  tunnel.port = actualPort;
  // Prefer a physical LAN interface for the local invite: the routed address
  // can be a VPN interface, which phones on the same Wi-Fi cannot reach.
  const lanIp = getLocalIp();
  localIp = lanIp === '127.0.0.1' ? await getRoutedIp() : lanIp;
  onConnectionInfo?.(connectionInfo());

  return {
    app,
    io,
    rooms,
    sessions,
    port: actualPort,
    host,
    createRoom,
    createRoomForSocket,
    issueHostTicket,
    getSocket,
    exportAcm,
    importAcm,
    getConnectionInfo: connectionInfo,
    startTunnel: () => tunnel.start(),
    stopTunnel: () => tunnel.stop(),
    async close() {
      if (closing) return;
      closing = true;
      await tunnel.stop();
      await new Promise((resolve) => io.close(resolve));
    },
  };
}

if (require.main === module) {
  createVttServer().then((server) => {
    const { ipLocal, porta } = server.getConnectionInfo();
    process.stdout.write(`VTT Dinâmico disponível em http://${ipLocal}:${porta}\n`);
    const close = async () => {
      await server.close();
      process.exit(0);
    };
    process.once('SIGINT', close);
    process.once('SIGTERM', close);
  }).catch((error) => {
    process.stderr.write(`Falha ao iniciar o VTT: ${error.message}\n`);
    process.exitCode = 1;
  });
}

module.exports = { createVttServer, RateLimiter, getLocalIp, getRoutedIp };
