'use strict';

const MAX_IMAGE_BYTES = 20 * 1024 * 1024;
const byId = (id) => document.getElementById(id);
const sessionKey = 'vtt.session-token';
const pendingJoinKey = 'vtt.pending-join';
const desktop = window.vttDesktop || null;
const boardCamera = window.VttBoardCamera;
const mapControls = window.VttMapControls;
const rulerTools = window.VttRuler;
const stateMerge = window.VttStateMerge;
const revTools = window.VttRevSequence;
const joinPolicy = window.VttJoinPolicy;
const connectionStatus = window.VttConnectionStatus;
const animationScheduler = window.VttAnimationScheduler;
const gifAnimation = window.VttGifAnimation;
const inviteUrlTools = window.VttInviteUrl;
const visionTools = window.VttVision;
const wallTools = window.VttWalls;
const movementTools = window.VttMovement;
const editorShortcuts = window.VttEditorShortcuts;
const tokenRenderTools = window.VttTokenRender;
const socket = io({
  auth: { sessionToken: sessionStorage.getItem(sessionKey) || undefined },
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 500,
  reconnectionDelayMax: 5000,
});

let sessionReconnectTimer = null;
let sessionReconnectDelay = 1000;
let sessionReplaced = false;

let connectionInfo = null;
let roomState = null;
let selectedTokenId = null;
let camera = { x: 0, y: 0, zoom: 1 };
let cameraCentered = false;
// Camera and zoom are personal view state, remembered per map.
const cameraByMap = new Map();
let interaction = null;
let dragPosition = null;
let lastMoveSentAt = 0;
let activePointers = new Map();
let spaceHeld = false;
let drawQueued = false;
let fogOverlayKey = null;
let fogOverlayCanvas = null;
let darknessCanvas = null;
let masterFogKey = null;
let masterFogCanvas = null;
const rotationPreviews = new Map();
const rotationSends = new Map();
let wallDraft = null;
let selectedWallId = null;
let polylineAnchor = null;
let clipboard = null;
let lastPointerCell = null;
let wallHandleDrag = null;
let hoveredDoorId = null;
let lastDoorAction = null;
let lastTouchTap = null;
let touchStart = null;
let selectedCharacterId = null;
let characterTab = 'sheet';
let selectedHandoutId = null;
let selectedHandoutInstanceId = null;
let pendingHandoutId = null;
let pendingHandoutInstanceId = null;
let handoutDrag = null;
const doorAnimations = new Map();
const pushAnimations = new Map();
let currentBackground = null;
let backgroundImage = null;
let serverGridSpacing = boardCamera.CELL_SIZE;
let pendingGridSpacing = null;
let gridSendTimer = null;
let tokenSizeSend = null;
let rulerActive = false;
let rulerMeasurement = null;
let ctrlHeld = false;
let metaHeld = false;
let lastRev = null;
let syncPending = false;
const bufferedDeltas = new Map();
const tokenImages = new Map();
const tokenImageBounds = new Map();
let noticeTimer = null;
let fogQueue = [];
let fogFlushTimer = null;
let dicePanelStateKey = '';
let editingDiceButtonId = null;

function showDicePopup({ label, groups, total }) {
  const container = byId('dice-popups');
  if (!container) return;
  const card = document.createElement('div');
  card.className = 'dice-popup';
  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'icon-button';
  close.textContent = '×';
  close.setAttribute('aria-label', 'Fechar resultado');
  close.addEventListener('click', () => card.remove());
  const title = document.createElement('strong');
  title.textContent = label || 'Rolagem';
  const detail = document.createElement('div');
  detail.textContent = Array.isArray(groups) && groups.length
    ? groups.map((group) => `${group.count}d${group.sides} [${group.rolls.join(', ')}]`).join(' + ')
    : 'Resultado';
  const totalLine = document.createElement('div');
  totalLine.className = 'dice-popup-total';
  totalLine.textContent = `Total: ${total}`;
  card.append(close, title, detail, totalLine);
  container.append(card);
  while (container.children.length > 3) container.firstElementChild.remove();
  setTimeout(() => card.remove(), 6000);
}

function notify(message, isError = false) {
  const notice = byId('notice');
  notice.textContent = message;
  notice.classList.toggle('error', isError);
  notice.classList.add('visible');
  clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => notice.classList.remove('visible'), 3200);
}

function scheduleSessionReconnect() {
  if (sessionReconnectTimer !== null || socket.connected) return;
  sessionReconnectTimer = window.setTimeout(() => {
    sessionReconnectTimer = null;
    if (!socket.connected && !socket.active) socket.connect();
  }, sessionReconnectDelay);
  sessionReconnectDelay = Math.min(sessionReconnectDelay * 2, 5000);
}

function resumeSocketIfNeeded() {
  if (sessionReplaced || socket.connected || socket.active) return;
  clearTimeout(sessionReconnectTimer);
  sessionReconnectTimer = null;
  socket.connect();
}

function waitForSocketConnection(timeoutMs = 15000) {
  if (socket.connected) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const finish = (callback, value) => {
      clearTimeout(timer);
      socket.off('connect', onConnect);
      callback(value);
    };
    const onConnect = () => finish(resolve);
    const timer = window.setTimeout(() => finish(reject, new Error('O VTT ainda está reconectando. Verifique sua conexão e tente novamente.')), timeoutMs);
    socket.once('connect', onConnect);
    if (socket.connected) finish(resolve);
    else resumeSocketIfNeeded();
  });
}

function pendingJoinRequestId(roomId, name) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(pendingJoinKey) || 'null');
    if (saved?.roomId === roomId && saved?.name === name && /^[a-f0-9]{64}$/u.test(saved.id)) return saved.id;
  } catch { /* A new request id replaces invalid session data. */ }
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  const id = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  sessionStorage.setItem(pendingJoinKey, JSON.stringify({ roomId, name, id }));
  return id;
}

function setJoinStatus(message) {
  const status = byId('join-status');
  if (status) status.textContent = message;
}

const delay = (ms) => new Promise((resolve) => window.setTimeout(resolve, Math.max(0, ms)));

async function joinWithRecovery(payload) {
  const started = Date.now();
  const deadline = started + joinPolicy.MAX_JOIN_WAIT_MS;
  while (Date.now() < deadline) {
    await waitForSocketConnection(Math.min(15000, deadline - Date.now()));
    try {
      const response = await emitAck('sala:entrar', payload, {
        timeoutMs: Math.min(joinPolicy.INITIAL_ACK_TIMEOUT_MS, Math.max(1000, deadline - Date.now())),
      });
      if (response?.pending) {
        // The server is still delivering the previous identical request.
        // Do not resend binaries: wait for it to drain and retry lightly.
        setJoinStatus('Carregando a mesa…');
        const wait = joinPolicy.retryDelay({ errorCode: 'PENDING', elapsedMs: Date.now() - started });
        if (wait === null) break;
        await delay(wait);
        continue;
      }
      return response;
    } catch (error) {
      const wait = joinPolicy.retryDelay({
        errorCode: error.code, socketConnected: socket.connected, elapsedMs: Date.now() - started,
      });
      if (wait === null) {
        if (error.code === 'ACK_TIMEOUT') break;
        throw error;
      }
      // While connected, extend the wait instead of immediately resending the
      // full entry. A retry only happens after this controlled pause.
      setJoinStatus(socket.connected ? 'Carregando a mesa…' : 'Reconectando…');
      await delay(wait);
    }
  }
  throw new Error('A entrada demorou mais de 90 segundos. Verifique sua conexão e tente novamente.');
}

function setConnectionBadge(label, online) {
  const badge = byId('connection-badge');
  badge.lastElementChild.textContent = label;
  badge.querySelector('.status-dot').classList.toggle('muted', !online);
}

function updateConnection(info) {
  if (!info) return;
  const previousConnection = connectionInfo;
  connectionInfo = info;
  byId('local-ip').textContent = info.ipLocal || '—';
  byId('local-port').textContent = info.porta || '—';
  const localLink = byId('local-link');
  localLink.textContent = info.linkLocal || 'Indisponível';
  localLink.href = info.linkLocal ? `${info.linkLocal}/` : '#';
  byId('table-local-ip').textContent = info.ipLocal || '—';
  byId('table-local-port').textContent = info.porta || '—';
  byId('table-local-link').textContent = info.linkLocal || 'Indisponível';
  byId('table-local-link').href = info.linkLocal ? `${info.linkLocal}/` : '#';
  const previousTunnel = previousConnection?.statusTunel;
  const previousPublicLink = previousConnection?.linkPublico;
  const tunnel = info.statusTunel || {};
  const tunnelStatus = tunnel.status || 'stopped';
  const isOnline = tunnelStatus === 'online';
  const isDegraded = tunnelStatus === 'degraded';
  const isStarting = tunnelStatus === 'starting';
  byId('public-link').textContent = info.linkPublico || 'Desativado';
  byId('table-public-link').textContent = info.linkPublico || 'Desativado';
  const tunnelLabel = isOnline ? `Ativo${tunnel.provider ? ` · ${tunnel.provider}` : ''}`
    : isDegraded ? `Degradado${tunnel.provider ? ` · ${tunnel.provider}` : ''}`
      : isStarting ? 'Iniciando…'
        : tunnelStatus === 'unavailable' ? 'Indisponível' : 'Desativado';
  const timeLabel = (value) => (value
    ? new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(value))
    : '—');
  const notes = [];
  if (tunnel.error) notes.push(tunnel.error);
  if (tunnelStatus !== 'stopped') {
    notes.push(`Provedor: ${tunnel.provider || '—'} · Estado: ${tunnelStatus} · Última verificação: ${timeLabel(tunnel.lastCheckAt)} · Falhas consecutivas: ${tunnel.consecutiveFailures || 0}`);
    if (tunnel.providerChangedAt) notes.push(`Provedor alterado às ${timeLabel(tunnel.providerChangedAt)}.`);
    if (tunnel.urlChangedAt) notes.push(`URL alterada às ${timeLabel(tunnel.urlChangedAt)}; convites antigos podem não funcionar.`);
  }
  if (tunnel.provider === 'localtunnel') {
    notes.push('Recomendado instalar o cloudflared para um túnel mais estável: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/');
  }
  const tunnelHelp = byId('tunnel-help');
  tunnelHelp.hidden = notes.length === 0;
  tunnelHelp.textContent = notes.join(' ');
  if (previousTunnel?.provider && tunnel.provider && previousTunnel.provider !== tunnel.provider) {
    notify(`O provedor do túnel mudou para ${tunnel.provider}.`);
  }
  if (previousPublicLink && info.linkPublico && previousPublicLink !== info.linkPublico) {
    notify('A URL pública mudou. Convites antigos podem não funcionar.', true);
  }
  for (const id of ['tunnel-status', 'table-tunnel-status']) {
    const status = byId(id);
    status.replaceChildren();
    const dot = document.createElement('span');
    dot.className = `status-dot${isOnline ? '' : isDegraded || isStarting ? ' warn' : ' muted'}`;
    status.append(dot, document.createTextNode(` ${tunnelLabel}`));
  }
  renderDiagnostics();
  if (desktop && roomState?.mestre?.memberId === roomState.meuMemberId) {
    const tunnelButton = byId('tunnel-toggle');
    tunnelButton.hidden = false;
    tunnelButton.disabled = tunnel.status === 'starting';
    tunnelButton.textContent = isOnline ? 'Desativar link público' : tunnel.status === 'starting' ? 'Iniciando túnel…' : 'Ativar link público';
  }
  renderShareButtons();
}

async function refreshConnection() {
  try {
    const response = await fetch('/api/status', { cache: 'no-store' });
    if (response.ok) updateConnection(await response.json());
    if (desktop) updateConnection(await desktop.getConnectionInfo());
  } catch {
    setConnectionBadge('Sem conexão', false);
  }
}

function emitAck(eventName, payload, { timeoutMs = 8000 } = {}) {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      const error = new Error('O servidor demorou para responder.');
      error.code = 'ACK_TIMEOUT';
      reject(error);
    }, timeoutMs);
    socket.emit(eventName, payload, (response) => {
      clearTimeout(timer);
      if (!response?.ok) {
        const error = new Error(response?.error || 'Ação não concluída.');
        error.code = response?.code;
        reject(error);
      }
      else resolve(response);
    });
  });
}

function showTable(state) {
  if (!state) return;
  const previous = roomState;
  const previousRoomId = previous?.id;
  if (previousRoomId !== state.id) {
    lastRev = null;
    bufferedDeltas.clear();
    syncPending = false;
    cameraByMap.clear();
  }
  // A late snapshot must never roll a newer delta sequence back.
  if (!revTools.acceptSnapshot(state.rev, lastRev)) return;
  if (Number.isInteger(state.rev)) lastRev = state.rev;
  const previousMembers = previous?.memberRevision;
  const previousCharacters = previous?.characterRevision;
  const previousHandouts = previous?.handoutRevision;
  const previousMessages = previous?.messageRevision;
  const previousMaps = previous?.mapsRevision;
  const previousDiceButtons = JSON.stringify(previous?.diceButtons || []);
  const previousDiceMethod = previous?.diceMethod;
  const oldTokens = new Map((previous?.tokens || []).map((token) => [token.id, token]));
  const tokens = state.tokens.map((token) => Object.hasOwn(token, 'image')
    ? token
    : { ...token, image: oldTokens.get(token.id)?.image || null });
  const oldCharacters = new Map((previous?.characters || []).map((character) => [character.id, character]));
  // Inventory images are merged by character + item id (ids are unique only
  // inside one character), never by array position.
  const oldItemImages = stateMerge.inventoryImageIndex(previous?.characters || []);
  const characters = (state.characters || []).map((character) => {
    const merged = {
      ...character,
      inventory: stateMerge.mergeInventoryImages(oldItemImages, character.id, character.inventory),
    };
    return Object.hasOwn(character, 'image')
      ? merged
      : { ...merged, image: oldCharacters.get(character.id)?.image || null };
  });
  const oldHandouts = new Map((previous?.handouts || []).map((handout) => [handout.id, handout]));
  const handouts = (state.handouts || []).map((handout) => Object.hasOwn(handout, 'image')
    ? handout
    : { ...handout, image: oldHandouts.get(handout.id)?.image || null });
  const oldAssets = new Map((previous?.handoutAssets || []).map((asset) => [asset.id, asset]));
  const handoutAssets = (state.handoutAssets || []).map((asset) => Object.hasOwn(asset, 'image')
    ? asset
    : { ...asset, image: oldAssets.get(asset.id)?.image || null });
  let presentedHandout = state.presentedHandout;
  if (presentedHandout && !Object.hasOwn(presentedHandout, 'image')) {
    presentedHandout = {
      ...presentedHandout,
      image: oldAssets.get(presentedHandout.id)?.image || previous?.presentedHandout?.image || null,
    };
  }
  roomState = {
    ...previous,
    ...state,
    tokens,
    characters,
    handouts,
    handoutAssets,
    presentedHandout,
    walls: Object.hasOwn(state, 'walls') ? state.walls : previous?.walls || [],
    fundo: Object.hasOwn(state, 'fundo') ? state.fundo : previous?.fundo || null,
  };
  const liveTokenIds = new Set(tokens.map((token) => token.id));
  for (const tokenId of tokenImages.keys()) if (!liveTokenIds.has(tokenId)) tokenImages.delete(tokenId);
  for (const tokenId of rotationPreviews.keys()) if (!liveTokenIds.has(tokenId)) rotationPreviews.delete(tokenId);
  for (const tokenId of pushAnimations.keys()) if (!liveTokenIds.has(tokenId)) pushAnimations.delete(tokenId);
  for (const token of tokens) {
    const preview = rotationPreviews.get(token.id);
    if (preview !== undefined && Math.abs(preview - token.rotation) < 0.01) rotationPreviews.delete(token.id);
  }
  const previousWalls = new Map((previous?.walls || []).map((wall) => [wall.id, wall]));
  for (const wall of roomState.walls || []) {
    const old = previousWalls.get(wall.id);
    if (wall.kind === 'porta' && old && old.open !== wall.open) {
      const from = doorAngle(old);
      doorAnimations.set(wall.id, { from, to: wall.open ? (wall.openAngle ?? 90) : 0, startedAt: performance.now() });
    }
  }
  for (const id of doorAnimations.keys()) {
    if (!(roomState.walls || []).some((wall) => wall.id === id)) doorAnimations.delete(id);
  }
  if (!roomState.tokens.some((token) => token.id === selectedTokenId)) selectedTokenId = null;
  serverGridSpacing = state.gridSpacing ?? boardCamera.CELL_SIZE;
  const nextGridSpacing = pendingGridSpacing ?? serverGridSpacing;
  roomState.gridSpacing = nextGridSpacing;
  syncGridControls(nextGridSpacing);
  if (tokenSizeSend) {
    const preview = roomState.tokens.find((token) => token.id === tokenSizeSend.tokenId);
    if (preview) preview.size = tokenSizeSend.size;
  }
  if (previousRoomId !== state.id) {
    releaseAllTokenAnimations();
    cameraCentered = false;
    selectedTokenId = null;
    selectedWallId = null;
    selectedCharacterId = null;
    selectedHandoutId = null;
    wallDraft = null;
    pendingGridSpacing = null;
    clearTimeout(gridSendTimer);
    gridSendTimer = null;
    tokenSizeSend = null;
    rulerMeasurement = null;
    byId('wall-tool').value = 'none';
  }
  const mapChanged = Boolean(previous?.activeMapId && state.activeMapId && previous.activeMapId !== state.activeMapId);
  let restoredMapCamera = false;
  if (mapChanged) {
    // Camera and zoom belong to the viewer: keep one per map and restore it.
    cameraByMap.set(previous.activeMapId, { camera, centered: cameraCentered });
    const saved = cameraByMap.get(state.activeMapId);
    if (saved) {
      camera = saved.camera;
      cameraCentered = saved.centered;
      restoredMapCamera = true;
    } else {
      cameraCentered = false;
    }
    releaseAllTokenAnimations();
    fogQueue = [];
    pushAnimations.clear();
    doorAnimations.clear();
  }
  if (Object.hasOwn(state, 'fundo') && state.fundo !== currentBackground) {
    setBackground(state.fundo, { preserveCamera: mapChanged && restoredMapCamera });
  }
  byId('lobby-screen').hidden = true;
  byId('table-screen').hidden = false;
  if (!cameraCentered) centerCamera();
  byId('room-label').textContent = state.id;
  const isMaster = state.mestre?.memberId === state.meuMemberId;
  byId('role-label').textContent = isMaster ? 'Mestre' : 'Jogador';
  byId('background-button').hidden = !isMaster;
  byId('remove-background').hidden = !isMaster;
  byId('token-tools').hidden = !isMaster;
  for (const element of document.querySelectorAll('.grid-control')) element.hidden = !isMaster;
  byId('background-status').textContent = roomState.fundo ? 'Fundo carregado' : 'Sem fundo';
  byId('movement-mode').disabled = !isMaster;
  byId('vision-admin-controls').hidden = !isMaster;
  byId('wall-admin-controls').hidden = !isMaster;
  syncField('fog-enabled', 'checked', roomState.fog?.enabled === true);
  syncField('mist-enabled', 'checked', roomState.mistEnabled === true);
  syncField('fog-color', 'value', roomState.fog?.color || '#000000');
  syncField('fog-opacity', 'value', String(roomState.fog?.opacity ?? 1));
  syncField('mist-opacity', 'value', String(roomState.mistOpacity ?? 0.3));
  syncField('ambient-mode', 'value', roomState.ambient?.mode || 'dia');
  syncField('ambient-level', 'value', String(roomState.ambient?.level ?? 1));
  syncField('doors-interactive', 'checked', roomState.doorsInteractive === true);
  syncVisionLabels();
  if (!isMaster) selectedWallId = null;
  if (selectedWallId && !(roomState.walls || []).some((wall) => wall.id === selectedWallId)) selectedWallId = null;
  updateWallControls();
  byId('token-master-properties').hidden = !isMaster;
  byId('save-acm').hidden = !desktop || !isMaster;
  byId('load-acm').hidden = !desktop || !isMaster;
  byId('movement-mode').value = roomState.snapToGrid === false ? 'free' : 'snap';
  byId('token-name').disabled = false;
  byId('add-token').disabled = false;
  if (previousMembers !== roomState.memberRevision || previousRoomId !== state.id) {
    renderMembers();
  }
  if (previousMaps !== roomState.mapsRevision || previousRoomId !== state.id) renderMaps();
  if (previousCharacters !== roomState.characterRevision || previousRoomId !== state.id) renderCharacters();
  if (previousHandouts !== roomState.handoutRevision || previousRoomId !== state.id) renderHandouts();
  if (previousMessages !== roomState.messageRevision || previousRoomId !== state.id) renderChat();
  const diceKey = JSON.stringify([roomState.diceButtons || [], roomState.diceMethod || 'escrita', isMaster, state.id]);
  if (previousDiceButtons !== JSON.stringify(roomState.diceButtons || []) || previousDiceMethod !== roomState.diceMethod
    || dicePanelStateKey !== diceKey) {
    dicePanelStateKey = diceKey;
    renderDicePanel();
  }
  updateTokenControls(roomState.tokens.find((token) => token.id === selectedTokenId), false);
  const selected = roomState.tokens.find((token) => token.id === selectedTokenId);
  if (selected) {
    syncField('token-rotation', 'value', String(tokenRotation(selected)));
    byId('token-rotation-value').textContent = `${Math.round(tokenRotation(selected))}°`;
  }
  queueDraw();
  const visibleTokenCount = roomState.tokens.filter(tokenVisibleToMe).length;
  const tokenCount = `${visibleTokenCount} ${visibleTokenCount === 1 ? 'token visível' : 'tokens visíveis'}`;
  if (byId('token-count').textContent !== tokenCount) byId('token-count').textContent = tokenCount;
  const ownLanternOn = !isMaster && roomState.tokens.some((token) => token.lantern === true && token.ownerId === roomState.meuMemberId);
  const visionHint = byId('vision-hint');
  visionHint.hidden = !ownLanternOn;
  visionHint.textContent = ownLanternOn ? 'Lanterna ligada: a visão fica limitada ao cone. Pressione L para alternar.' : '';
  drainBufferedDeltas();
}

function syncField(id, property, value) {
  const element = byId(id);
  if (document.activeElement === element) return;
  if (element[property] !== value) element[property] = value;
}

function syncVisionLabels() {
  byId('fog-opacity-value').textContent = `${Math.round(Number(byId('fog-opacity').value) * 100)}%`;
  byId('mist-opacity-value').textContent = `${Math.round(Number(byId('mist-opacity').value) * 100)}%`;
  byId('ambient-level-value').textContent = `${Math.round(Number(byId('ambient-level').value) * 100)}%`;
}

function setBackground(dataUrl, { preserveCamera = false } = {}) {
  currentBackground = dataUrl;
  if (!dataUrl) {
    backgroundImage = null;
    if (preserveCamera) clampCameraToViewport();
    else centerCamera();
    return;
  }
  const image = new Image();
  image.onload = () => {
    if (currentBackground === dataUrl) {
      backgroundImage = image;
      // A new image can change the map rectangle (aspect ratio), so refit the
      // camera instead of keeping a zoom/pan calculated for the old map.
      // When switching maps the per-map camera was just restored: keep it and
      // only clamp it to the new limits.
      if (preserveCamera) clampCameraToViewport();
      else centerCamera();
    }
  };
  image.onerror = () => notify('O fundo recebido não pôde ser exibido.', true);
  image.src = dataUrl;
}

function formatTime(value) {
  return new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' }).format(new Date(value));
}

function renderMembers() {
  if (!roomState) return;
  const list = byId('member-list');
  list.replaceChildren();
  byId('member-count').textContent = roomState.members.length;
  const isMaster = roomState.mestre.memberId === roomState.meuMemberId;
  for (const member of roomState.members) {
    const item = document.createElement('li');
    item.className = 'member-item';
    const avatar = document.createElement('span');
    avatar.className = 'member-avatar';
    avatar.textContent = Array.from(member.name)[0]?.toUpperCase() || '?';
    const name = document.createElement('span');
    name.className = 'member-name';
    name.textContent = member.name;
    const role = document.createElement('span');
    role.className = 'member-role';
    role.textContent = member.role === 'mestre' ? 'Mestre' : 'Jogador';
    const status = document.createElement('span');
    status.className = `member-online${member.connected ? '' : ' offline'}`;
    status.title = member.connected ? 'Conectado' : 'Desconectado';
    item.dataset.memberId = member.memberId;
    item.append(avatar, name, role, status);
    if (isMaster && member.role === 'jogador') {
      const kick = document.createElement('button');
      kick.type = 'button';
      kick.className = 'kick-button';
      kick.textContent = 'Remover';
      kick.setAttribute('aria-label', `Remover ${member.name} da sala`);
      kick.addEventListener('click', async () => {
        try { await emitAck('sala:expulsar', { memberId: member.memberId }); }
        catch (error) { notify(error.message, true); }
      });
      item.append(kick);
    }
    list.append(item);
  }
}

let renamingMapId = null;

function renderMaps() {
  const list = byId('map-list');
  if (!list) return;
  const maps = [...(roomState?.maps || [])].sort((left, right) => left.order - right.order);
  const active = maps.find((map) => map.id === roomState?.activeMapId);
  byId('map-active-name').textContent = active?.name || 'Mapa';
  byId('map-admin-actions').hidden = !isMasterView();
  list.replaceChildren();
  for (const map of maps) {
    const item = document.createElement('li');
    item.className = `map-item${map.id === roomState?.activeMapId ? ' active' : ''}`;
    item.dataset.mapId = map.id;
    if (renamingMapId === map.id) {
      const input = document.createElement('input');
      input.className = 'map-rename-input';
      input.value = map.name;
      input.maxLength = 40;
      input.setAttribute('aria-label', `Novo nome do mapa ${map.name}`);
      const finish = (save) => {
        if (renamingMapId !== map.id) return;
        renamingMapId = null;
        const name = input.value.trim();
        if (save && name && name !== map.name) {
          emitAck('mapa:renomear', { mapId: map.id, name }).catch((error) => notify(error.message, true));
        } else {
          renderMaps();
        }
      };
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') { event.preventDefault(); finish(true); }
        if (event.key === 'Escape') { event.preventDefault(); finish(false); }
      });
      input.addEventListener('blur', () => finish(true));
      item.append(input);
      list.append(item);
      setTimeout(() => { input.focus(); input.select(); }, 0);
      continue;
    }
    const name = document.createElement('span');
    name.className = 'map-name';
    name.textContent = map.name;
    item.append(name);
    if (map.id === roomState?.activeMapId) {
      const badge = document.createElement('span');
      badge.className = 'map-badge';
      badge.textContent = 'na mesa';
      item.append(badge);
    }
    if (isMasterView()) {
      const action = (label, title, handler, disabled = false) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'map-action';
        button.textContent = label;
        button.title = title;
        button.disabled = disabled;
        button.addEventListener('click', () => Promise.resolve(handler()).catch((error) => notify(error.message, true)));
        item.append(button);
      };
      action('Apresentar', 'Mostrar este mapa para todos', () => emitAck('mapa:ativar', { mapId: map.id }), map.id === roomState?.activeMapId);
      action('↑', 'Mover para cima', () => emitAck('mapa:reordenar', { mapId: map.id, direction: 'up' }));
      action('↓', 'Mover para baixo', () => emitAck('mapa:reordenar', { mapId: map.id, direction: 'down' }));
      action('✎', 'Renomear mapa', () => { renamingMapId = map.id; renderMaps(); });
      action('×', 'Excluir mapa', () => emitAck('mapa:excluir', { mapId: map.id }), maps.length <= 1);
    }
    list.append(item);
  }
}

byId('map-create').addEventListener('click', () => {
  emitAck('mapa:criar', {}).catch((error) => notify(error.message, true));
});
byId('map-export').addEventListener('click', async () => {
  if (!desktop) return notify('Exportar mapa exige o aplicativo Electron.', true);
  try {
    const result = await desktop.exportMapAcm(socket.id, roomState?.activeMapId);
    if (!result.canceled) notify(`Mapa exportado: ${result.fileName}.`);
  } catch (error) { notify(error.message, true); }
});
byId('map-import').addEventListener('click', async () => {
  if (!desktop) return notify('Importar mapa exige o aplicativo Electron.', true);
  try {
    const result = await desktop.importMapAcm(socket.id);
    if (!result.canceled) notify(`${result.maps.length} mapa(s) importado(s).`);
  } catch (error) { notify(error.message, true); }
});
if (!desktop) {
  byId('map-export').hidden = true;
  byId('map-import').hidden = true;
}

const CHARACTER_VISIBILITY_LABELS = { public: 'Todos', owner: 'Dono', master: 'Mestre' };

function selectedCharacter() {
  return (roomState?.characters || []).find((character) => character.id === selectedCharacterId) || null;
}

function characterFieldRow(field, editable) {
  const row = document.createElement('div');
  row.className = 'character-field';
  if (field.id) row.dataset.fieldId = field.id;
  const key = document.createElement('input');
  key.value = field.key || '';
  key.placeholder = 'chave';
  key.maxLength = 32;
  const label = document.createElement('input');
  label.value = field.label || '';
  label.placeholder = 'rótulo';
  label.maxLength = 48;
  const type = document.createElement('select');
  for (const [value, text] of [['text', 'Texto'], ['number', 'Número'], ['formula', 'Fórmula'], ['longtext', 'Texto longo']]) {
    type.append(new Option(text, value));
  }
  type.value = field.type || 'text';
  const valueCell = document.createElement('div');
  valueCell.className = 'character-field-value';
  const buildValue = (typeName, currentValue) => {
    valueCell.replaceChildren();
    row.classList.toggle('wide', typeName === 'longtext');
    if (typeName === 'longtext') {
      const area = document.createElement('textarea');
      area.rows = 4;
      area.value = String(currentValue ?? '');
      area.disabled = !editable;
      valueCell.append(area);
    } else {
      const input = document.createElement('input');
      input.type = typeName === 'number' ? 'number' : 'text';
      if (typeName === 'number') input.step = 'any';
      input.value = String(currentValue ?? '');
      input.disabled = !editable;
      valueCell.append(input);
    }
  };
  buildValue(type.value, field.value);
  type.addEventListener('change', () => {
    const previous = valueCell.querySelector('input, textarea')?.value ?? '';
    buildValue(type.value, previous);
  });
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'quiet-button character-field-remove';
  remove.textContent = '×';
  remove.setAttribute('aria-label', 'Remover campo');
  remove.addEventListener('click', () => row.remove());
  for (const element of [key, label, type, remove]) element.disabled = !editable;
  row.append(key, label, type, valueCell, remove);
  return row;
}

function inventoryRow(item, editable) {
  const card = document.createElement('div');
  card.className = 'inventory-card';
  if (item.id) card.dataset.itemId = item.id;
  // Only a locally uploaded data URL may be echoed back. Stored images are
  // asset URLs; the server keeps them when `image` is omitted.
  if (item.image?.startsWith('data:')) card.dataset.image = item.image;
  if (item.handoutId) card.dataset.handoutId = item.handoutId;

  const row = document.createElement('div');
  row.className = 'inventory-row';
  const type = document.createElement('select');
  type.className = 'inventory-type';
  for (const [value, label] of [['item', 'Item'], ['weapon', 'Arma'], ['equipment', 'Equipamento'], ['consumable', 'Consumível'], ['document', 'Documento/pista'], ['custom', 'Personalizado']]) {
    type.append(new Option(label, value));
  }
  type.value = item.type || 'item';
  const name = document.createElement('input');
  name.className = 'inventory-name';
  name.placeholder = 'Item';
  name.value = item.name || '';
  const quantity = document.createElement('input');
  quantity.className = 'inventory-quantity';
  quantity.type = 'number';
  quantity.min = '1';
  quantity.max = '9999';
  quantity.value = String(item.quantity ?? 1);
  const up = document.createElement('button');
  up.type = 'button';
  up.className = 'quiet-button';
  up.textContent = '↑';
  up.setAttribute('aria-label', 'Mover item para cima');
  up.addEventListener('click', () => { if (card.previousElementSibling) card.parentNode.insertBefore(card, card.previousElementSibling); });
  const down = document.createElement('button');
  down.type = 'button';
  down.className = 'quiet-button';
  down.textContent = '↓';
  down.setAttribute('aria-label', 'Mover item para baixo');
  down.addEventListener('click', () => { if (card.nextElementSibling) card.parentNode.insertBefore(card.nextElementSibling, card); });
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'quiet-button';
  remove.textContent = '×';
  remove.setAttribute('aria-label', 'Remover item');
  remove.addEventListener('click', () => card.remove());
  row.append(type, name, quantity, up, down, remove);

  const details = document.createElement('details');
  details.className = 'inventory-details';
  const summary = document.createElement('summary');
  summary.textContent = 'Detalhes';
  details.append(summary);
  const description = document.createElement('input');
  description.className = 'inventory-description';
  description.placeholder = 'Descrição';
  description.value = item.description || '';
  const extra = document.createElement('input');
  extra.className = 'inventory-extra';
  extra.placeholder = 'Informação extra';
  extra.value = item.extra || '';
  const properties = document.createElement('textarea');
  properties.className = 'inventory-properties';
  properties.rows = 2;
  properties.placeholder = 'Propriedades: chave=valor por linha';
  properties.value = (item.properties || []).map((property) => `${property.key}=${property.value}`).join('\n');
  details.append(description, extra);

  const weapon = document.createElement('div');
  weapon.className = 'inventory-weapon';
  const weaponInput = (className, placeholder, value) => {
    const input = document.createElement('input');
    input.className = className;
    input.placeholder = placeholder;
    input.value = value || '';
    return input;
  };
  weapon.append(
    weaponInput('inventory-attack', 'Ataque: 1d20+3', item.weapon?.attack),
    weaponInput('inventory-damage', 'Dano: 1d8+2', item.weapon?.damage),
    weaponInput('inventory-damage-type', 'Tipo de dano', item.weapon?.damageType),
    weaponInput('inventory-range', 'Alcance', item.weapon?.range),
    weaponInput('inventory-crit', 'Crítico', item.weapon?.crit),
  );
  const roll = (kind, label) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'quiet-button';
    button.textContent = label;
    button.disabled = !item.id;
    button.addEventListener('click', async () => {
      if (!selectedCharacterId || !item.id) return notify('Salve a ficha antes de rolar.', true);
      try {
        const response = await emitAck('personagem:rolar-item', { characterId: selectedCharacterId, itemId: item.id, kind });
        showDicePopup({ label: `${item.name} (${kind === 'attack' ? 'ataque' : 'dano'})`, groups: response.grupos, total: response.total });
      } catch (error) { notify(error.message, true); }
    });
    return button;
  };
  weapon.append(roll('attack', 'Atacar'), roll('damage', 'Dano'));
  details.append(weapon, properties);
  if (item.handoutId) {
    const share = document.createElement('button');
    share.type = 'button';
    share.className = 'quiet-button';
    share.textContent = 'Compartilhar';
    share.disabled = !item.id;
    share.addEventListener('click', async () => {
      if (!selectedCharacterId || !item.id) return notify('Salve a ficha antes de compartilhar.', true);
      share.disabled = true;
      try {
        await emitAck('handout:compartilhar', { characterId: selectedCharacterId, itemId: item.id });
        notify('Handout compartilhado novamente com a mesa.');
      } catch (error) { notify(error.message, true); }
      finally { share.disabled = false; }
    });
    details.append(share);
  }

  const syncType = () => {
    weapon.hidden = type.value !== 'weapon';
    properties.hidden = ['item', 'weapon', 'document'].includes(type.value);
  };
  type.addEventListener('change', syncType);
  syncType();

  for (const element of [type, name, quantity, up, down, remove, description, extra, properties, ...weapon.querySelectorAll('input')]) {
    element.disabled = !editable;
  }
  card.append(row, details);
  return card;
}

function characterDieRow(button, editable) {
  const row = document.createElement('div');
  row.className = 'character-die-row';
  if (button.id) row.dataset.buttonId = button.id;
  const name = document.createElement('input');
  name.placeholder = 'Nome (ex.: Percepção)';
  name.value = button.name || '';
  const formula = document.createElement('input');
  formula.placeholder = 'Fórmula (ex.: 1d20+3)';
  formula.value = button.formula || '';
  const roll = document.createElement('button');
  roll.type = 'button';
  roll.className = 'quiet-button';
  roll.textContent = 'Rolar';
  roll.disabled = !button.id;
  roll.addEventListener('click', async () => {
    if (!selectedCharacterId || !row.dataset.buttonId) return notify('Salve a ficha antes de rolar.', true);
    try {
      const response = await emitAck('personagem:rolar', { characterId: selectedCharacterId, buttonId: row.dataset.buttonId });
      showDicePopup({ label: name.value || 'Rolagem', groups: response.grupos, total: response.total });
    } catch (error) { notify(error.message, true); }
  });
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'quiet-button';
  remove.textContent = '×';
  remove.setAttribute('aria-label', 'Remover botão de dados');
  remove.addEventListener('click', () => row.remove());
  for (const element of [name, formula, remove]) element.disabled = !editable;
  row.append(name, formula, roll, remove);
  return row;
}

function collectInventory() {
  return [...byId('character-inventory').children].map((card) => {
    const value = (selector) => card.querySelector(selector)?.value ?? '';
    const type = value('.inventory-type');
    const properties = value('.inventory-properties').split('\n').map((line) => line.trim()).filter(Boolean)
      .map((line) => {
        const index = line.indexOf('=');
        return index < 0
          ? { key: line, value: '' }
          : { key: line.slice(0, index).trim(), value: line.slice(index + 1).trim() };
      });
    return {
      ...(card.dataset.itemId ? { id: card.dataset.itemId } : {}),
      ...(card.dataset.image ? { image: card.dataset.image } : {}),
      ...(card.dataset.handoutId ? { handoutId: card.dataset.handoutId } : {}),
      type,
      name: value('.inventory-name'),
      quantity: Number(value('.inventory-quantity')),
      description: value('.inventory-description'),
      extra: value('.inventory-extra'),
      attack: value('.inventory-attack'),
      damage: value('.inventory-damage'),
      damageType: value('.inventory-damage-type'),
      range: value('.inventory-range'),
      crit: value('.inventory-crit'),
      properties,
    };
  });
}

function collectCharacterDiceButtons() {
  return [...byId('character-dice-buttons').children].map((row) => {
    const [name, formula] = row.querySelectorAll('input');
    return {
      ...(row.dataset.buttonId ? { id: row.dataset.buttonId } : {}),
      name: name.value,
      formula: formula.value,
    };
  });
}

function collectCharacterFields() {
  return [...byId('character-fields').children].map((row) => {
    const [key, label, type, value] = row.querySelectorAll('input, select, textarea');
    return {
      ...(row.dataset.fieldId ? { id: row.dataset.fieldId } : {}),
      key: key.value,
      label: label.value,
      type: type.value,
      value: type.value === 'number' ? Number(value.value) : value.value,
    };
  });
}

function showCharacterTab(tab) {
  characterTab = tab;
  for (const button of document.querySelectorAll('.character-tab')) {
    const active = button.dataset.characterTab === tab;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
  }
  for (const [name, id] of [['sheet', 'character-pane-sheet'], ['inventory', 'character-pane-inventory'], ['dice', 'character-pane-dice'], ['token', 'character-pane-token']]) {
    byId(id).hidden = name !== tab;
  }
}

function renderCharacterEditor() {
  const editor = byId('character-editor');
  const character = selectedCharacter();
  if (!character) {
    editor.hidden = true;
    return;
  }
  editor.hidden = false;
  const master = isMasterView();
  const owner = character.ownerId === roomState.meuMemberId;
  const editable = master || (owner && roomState.characterConfig?.allowOwnerEdit === true);
  byId('character-editor-title').textContent = character.name;
  byId('character-name').value = character.name;
  byId('character-name').disabled = !editable;
  byId('character-visibility').value = character.visibility;
  byId('character-visibility').disabled = !master;
  const ownerSelect = byId('character-owner');
  ownerSelect.replaceChildren(new Option('Sem dono', ''));
  for (const member of roomState.members) {
    ownerSelect.append(new Option(member.role === 'mestre' ? `${member.name} (Mestre)` : member.name, member.memberId));
  }
  ownerSelect.value = character.ownerId || '';
  ownerSelect.disabled = !master;
  const container = byId('character-fields');
  container.replaceChildren();
  for (const field of character.fields) container.append(characterFieldRow(field, editable));
  byId('character-add-field').disabled = !editable;
  const inventory = byId('character-inventory');
  inventory.replaceChildren();
  for (const item of character.inventory || []) inventory.append(inventoryRow(item, editable));
  byId('character-add-item').disabled = !editable;
  const dice = byId('character-dice-buttons');
  dice.replaceChildren();
  for (const button of character.diceButtons || []) dice.append(characterDieRow(button, editable));
  byId('character-add-die').disabled = !editable;
  showCharacterTab(characterTab);
  byId('character-save').disabled = !editable;
  byId('character-duplicate').disabled = !editable;
  byId('character-remove').disabled = !(master || owner);
  const linked = character.tokenId ? (roomState.tokens || []).find((token) => token.id === character.tokenId) : null;
  byId('character-token-color').value = character.tokenConfig?.color || '#d7a95b';
  setSelectValue(byId('character-token-size'), character.tokenConfig?.size ?? 1);
  byId('character-token-render').value = character.tokenConfig?.renderMode || 'circle';
  for (const id of ['character-token-color', 'character-token-size', 'character-token-render', 'character-token-image']) {
    byId(id).disabled = !editable;
  }
  byId('character-token-place').disabled = !editable;
  byId('character-token-sync').disabled = !editable || !linked;
  byId('character-token-remove').disabled = !editable || !linked;
  byId('character-token-status').textContent = linked
    ? `No mapa como token “${linked.name}”.`
    : 'Fora do mapa. Imagem e propriedades ficam salvas no personagem.';
  byId('character-editor-note').textContent = editable
    ? 'As alterações são validadas pelo servidor.'
    : owner ? 'O Mestre desativou a edição da ficha pelos jogadores.' : 'Você só pode visualizar esta ficha.';
}

function renderCharacters() {
  if (!roomState) return;
  const master = isMasterView();
  const characters = roomState.characters || [];
  if (selectedCharacterId && !characters.some((character) => character.id === selectedCharacterId)) selectedCharacterId = null;
  const list = byId('character-list');
  list.replaceChildren();
  byId('character-count').textContent = characters.length;
  const canCreate = master || roomState.characterConfig?.allowPlayerCreate === true;
  byId('character-add').hidden = !canCreate;
  byId('character-add').disabled = !canCreate;
  for (const element of document.querySelectorAll('.master-only')) element.hidden = !master;
  byId('character-allow-create').checked = roomState.characterConfig?.allowPlayerCreate === true;
  byId('character-allow-edit').checked = roomState.characterConfig?.allowOwnerEdit === true;
  if (!characters.length) {
    const empty = document.createElement('p');
    empty.className = 'character-empty';
    empty.textContent = master ? 'Nenhum personagem na campanha.' : 'Nenhum personagem visível para você.';
    list.append(empty);
  }
  for (const character of characters) {
    const item = document.createElement('button');
    item.type = 'button';
    item.className = `character-item${character.id === selectedCharacterId ? ' selected' : ''}`;
    const name = document.createElement('span');
    name.textContent = character.name;
    const badge = document.createElement('span');
    badge.className = 'character-badge';
    badge.textContent = CHARACTER_VISIBILITY_LABELS[character.visibility] || '?';
    const owner = document.createElement('span');
    owner.className = 'character-owner';
    owner.textContent = character.ownerName || 'Sem dono';
    item.append(name, badge, owner);
    item.addEventListener('click', () => {
      selectedCharacterId = character.id;
      renderCharacters();
    });
    list.append(item);
  }
  renderCharacterEditor();
}

byId('character-add').addEventListener('click', async () => {
  try {
    const result = await emitAck('personagem:criar', { name: 'Novo personagem' });
    selectedCharacterId = result.characterId;
    renderCharacters();
  } catch (error) { notify(error.message, true); }
});
byId('character-close').addEventListener('click', () => {
  selectedCharacterId = null;
  renderCharacters();
});
byId('character-add-field').addEventListener('click', () => {
  byId('character-fields').append(characterFieldRow({ key: '', label: '', type: 'text', value: '' }, true));
});
for (const button of document.querySelectorAll('.character-tab')) {
  button.addEventListener('click', () => showCharacterTab(button.dataset.characterTab));
}
byId('character-add-item').addEventListener('click', () => {
  byId('character-inventory').append(inventoryRow({ name: '', quantity: 1, description: '', extra: '' }, true));
});
byId('character-add-die').addEventListener('click', () => {
  byId('character-dice-buttons').append(characterDieRow({ name: '', formula: '1d20' }, true));
});
byId('character-save').addEventListener('click', async () => {
  const character = selectedCharacter();
  if (!character) return;
  const visibility = byId('character-visibility').value;
  const ownerValue = byId('character-owner').value;
  try {
    await emitAck('personagem:atualizar', {
      characterId: character.id,
      name: byId('character-name').value,
      fields: collectCharacterFields(),
      inventory: collectInventory(),
      diceButtons: collectCharacterDiceButtons(),
      tokenConfig: {
        color: byId('character-token-color').value,
        size: Number(byId('character-token-size').value),
        renderMode: byId('character-token-render').value,
      },
    });
    if (isMasterView()) {
      if (visibility !== character.visibility) {
        await emitAck('personagem:atualizar', { characterId: character.id, visibility });
      }
      if ((character.ownerId || '') !== ownerValue) {
        await emitAck('personagem:atribuir', { characterId: character.id, memberId: ownerValue || null });
      }
    }
    if (character.tokenId) {
      await emitAck('personagem:token', { characterId: character.id, action: 'sync' })
        .catch((error) => notify(error.message, true));
    }
    notify('Ficha salva e sincronizada.');
  } catch (error) { notify(error.message, true); }
});
byId('character-duplicate').addEventListener('click', async () => {
  const character = selectedCharacter();
  if (!character) return;
  try {
    const result = await emitAck('personagem:duplicar', { characterId: character.id });
    selectedCharacterId = result.characterId;
    renderCharacters();
    notify('Personagem duplicado com ficha e imagem.');
  } catch (error) { notify(error.message, true); }
});
byId('character-remove').addEventListener('click', async () => {
  const character = selectedCharacter();
  if (!character) return;
  if (!window.confirm(`Excluir o personagem ${character.name}?`)) return;
  try {
    await emitAck('personagem:remover', { characterId: character.id });
    selectedCharacterId = null;
  } catch (error) { notify(error.message, true); }
});
for (const [id, key] of [['character-allow-create', 'allowPlayerCreate'], ['character-allow-edit', 'allowOwnerEdit']]) {
  byId(id).addEventListener('change', async (event) => {
    try { await emitAck('personagem:config', { [key]: event.target.checked }); }
    catch (error) { event.target.checked = !event.target.checked; notify(error.message, true); }
  });
}
byId('open-characters').addEventListener('click', () => {
  byId('characters-panel').hidden = false;
  renderCharacters();
});
byId('characters-close').addEventListener('click', () => { byId('characters-panel').hidden = true; });
byId('character-token-image').addEventListener('change', (event) => {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file || !selectedCharacterId) return;
  if (file.size > MAX_IMAGE_BYTES) return notify('A imagem do personagem deve ter no máximo 20 MiB.', true);
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) return notify('Use uma imagem PNG, JPEG, WebP ou GIF.', true);
  const characterId = selectedCharacterId;
  const reader = new FileReader();
  reader.onerror = () => notify('Não foi possível ler a imagem.', true);
  reader.onload = async () => {
    try {
      await emitAck('personagem:atualizar', { characterId, image: reader.result });
      const character = (roomState?.characters || []).find((item) => item.id === characterId);
      if (character?.tokenId) await emitAck('personagem:token', { characterId, action: 'sync' });
      notify('Imagem do personagem atualizada.');
    } catch (error) { notify(error.message, true); }
  };
  reader.readAsDataURL(file);
});
async function saveCharacterTokenConfig(characterId) {
  return emitAck('personagem:atualizar', {
    characterId,
    tokenConfig: {
      color: byId('character-token-color').value,
      size: Number(byId('character-token-size').value),
      renderMode: byId('character-token-render').value,
    },
  });
}

byId('character-token-place').addEventListener('click', async () => {
  const character = selectedCharacter();
  if (!character) return;
  const { width, height, cell } = boardSize();
  const center = boardCamera.screenToWorld({ x: width / 2, y: height / 2 }, camera);
  const point = boardCamera.cellPoint(
    { x: center.x / cell - 0.5, y: center.y / cell - 0.5 },
    roomState.snapToGrid !== false,
    Number(byId('character-token-size').value) || 1,
  );
  try {
    await saveCharacterTokenConfig(character.id);
    await emitAck('personagem:token', { characterId: character.id, action: 'place', x: point.x, y: point.y });
    notify('Token do personagem colocado no mapa.');
  } catch (error) { notify(error.message, true); }
});
byId('character-token-sync').addEventListener('click', async () => {
  const character = selectedCharacter();
  if (!character) return;
  try {
    await saveCharacterTokenConfig(character.id);
    await emitAck('personagem:token', { characterId: character.id, action: 'sync' });
    notify('Token atualizado a partir do personagem.');
  } catch (error) { notify(error.message, true); }
});
byId('character-token-remove').addEventListener('click', async () => {
  const character = selectedCharacter();
  if (!character) return;
  try {
    await emitAck('personagem:token', { characterId: character.id, action: 'remove' });
    notify('Token removido do mapa; o personagem continua salvo.');
  } catch (error) { notify(error.message, true); }
});

function selectedHandout() {
  return (roomState?.handouts || []).find((handout) => handout.id === selectedHandoutId) || null;
}

const handoutImageCache = new Map();
function getHandoutImage(src) {
  if (!src) return null;
  let cached = handoutImageCache.get(src);
  if (!cached) {
    const image = new Image();
    cached = { image };
    handoutImageCache.set(src, cached);
    image.onload = queueDraw;
    image.src = src;
  }
  return cached.image.complete && cached.image.naturalWidth ? cached.image : null;
}

function handoutAsset(id) {
  return (roomState?.handoutAssets || []).find((asset) => asset.id === id) || null;
}

function openHandoutViewer(handout) {
  if (!handout) return;
  byId('handout-viewer-title').textContent = handout.name || 'Handout';
  byId('handout-viewer-description').textContent = handout.note || '';
  const image = byId('handout-viewer-image');
  if (handout.image) {
    image.src = handout.image;
    image.hidden = false;
  } else {
    image.removeAttribute('src');
    image.hidden = true;
  }
  byId('handout-viewer-text').textContent = '';
  byId('handout-viewer').hidden = false;
}

function renderHandoutBanner() {
  const presented = roomState?.presentedHandout;
  const banner = byId('handout-table-banner');
  if (!presented) {
    banner.hidden = true;
    return;
  }
  banner.hidden = false;
  byId('handout-table-title').textContent = `Na mesa: ${presented.name}`;
  byId('handout-table-open').onclick = () => openHandoutViewer(presented);
}

function renderHandoutEditor() {
  const editor = byId('handout-editor');
  const handout = selectedHandout();
  if (!isMasterView() || !handout) {
    editor.hidden = true;
    return;
  }
  editor.hidden = false;
  byId('handout-editor-title').textContent = handout.name;
  byId('handout-name').value = handout.name;
  byId('handout-note').value = handout.note || '';
  byId('handout-note-status').textContent = handout.image
    ? 'Imagem carregada. Duplo clique na miniatura apresenta na mesa.'
    : 'Sem imagem: envie um PNG para usar no mapa.';
}

function renderHandouts() {
  if (!roomState) return;
  const master = isMasterView();
  const handouts = roomState.handouts || [];
  if (selectedHandoutId && !handouts.some((handout) => handout.id === selectedHandoutId)) selectedHandoutId = null;
  byId('handout-count').textContent = master ? handouts.length : (roomState.handoutInstances || []).length;
  byId('handout-add').hidden = !master;
  const list = byId('handout-list');
  list.className = master ? 'handout-library' : 'character-list';
  list.replaceChildren();
  if (master) {
    if (!handouts.length) {
      const empty = document.createElement('p');
      empty.className = 'character-empty';
      empty.textContent = 'Nenhum handout na biblioteca.';
      list.append(empty);
    }
    for (const handout of handouts) {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = `handout-thumb${handout.id === selectedHandoutId ? ' selected' : ''}`;
      if (handout.image) {
        const img = document.createElement('img');
        img.src = handout.image;
        img.alt = '';
        item.append(img);
      }
      const name = document.createElement('span');
      name.textContent = handout.name;
      item.append(name);
      item.addEventListener('click', () => {
        selectedHandoutId = handout.id;
        renderHandouts();
      });
      item.addEventListener('dblclick', () => {
        emitAck('handout:apresentar', { handoutId: handout.id, present: true })
          .catch((error) => notify(error.message, true));
      });
      list.append(item);
    }
  } else {
    const instances = roomState.handoutInstances || [];
    if (!instances.length) {
      const empty = document.createElement('p');
      empty.className = 'character-empty';
      empty.textContent = 'Nenhum handout no mapa.';
      list.append(empty);
    }
    for (const instance of instances) {
      const asset = handoutAsset(instance.handoutId);
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'character-item';
      const name = document.createElement('span');
      name.textContent = asset?.name || 'Handout';
      item.append(name);
      item.addEventListener('click', () => openHandoutViewer(asset));
      list.append(item);
    }
  }
  byId('handout-player-note').hidden = master;
  renderHandoutEditor();
  renderHandoutBanner();
}

function handoutInstanceAt(point) {
  const instances = roomState?.handoutInstances || [];
  for (let index = instances.length - 1; index >= 0; index -= 1) {
    const instance = instances[index];
    if (point.x >= instance.x && point.x <= instance.x + instance.width
      && point.y >= instance.y && point.y <= instance.y + instance.height) return instance;
  }
  return null;
}

function drawHandoutInstances(context, cell) {
  if (!roomState) return;
  const master = isMasterView();
  for (const instance of roomState.handoutInstances || []) {
    const geometry = handoutDrag?.instanceId === instance.id ? handoutDrag : instance;
    const asset = handoutAsset(instance.handoutId);
    const image = getHandoutImage(asset?.image);
    const x = geometry.x * cell;
    const y = geometry.y * cell;
    const width = geometry.width * cell;
    const height = geometry.height * cell;
    context.save();
    context.globalAlpha = instance.hidden ? 0.35 : 1;
    context.fillStyle = 'rgba(255, 244, 212, .08)';
    context.fillRect(x, y, width, height);
    if (image) context.drawImage(image, x, y, width, height);
    context.lineWidth = (instance.id === selectedHandoutInstanceId ? 2 : 1) / camera.zoom;
    context.strokeStyle = instance.id === selectedHandoutInstanceId
      ? '#fff4d4' : master ? 'rgba(215, 169, 91, .85)' : 'rgba(215, 169, 91, .45)';
    context.strokeRect(x, y, width, height);
    if (master && instance.id === selectedHandoutInstanceId) {
      const handle = 6 / camera.zoom;
      context.fillStyle = '#fff4d4';
      context.fillRect(x + width - handle / 2, y + height - handle / 2, handle, handle);
    }
    context.restore();
  }
}

function showHandoutActions(instance, point) {
  const asset = handoutAsset(instance.handoutId);
  if (!asset) return;
  pendingHandoutId = instance.handoutId;
  pendingHandoutInstanceId = instance.id;
  byId('handout-actions-title').textContent = asset.name || 'Handout';
  const master = isMasterView();
  const lock = byId('handout-actions-lock');
  lock.hidden = !master;
  lock.textContent = instance.locked ? 'Desbloquear' : 'Bloquear';
  const hide = byId('handout-actions-hide');
  hide.hidden = !master;
  hide.textContent = instance.hidden ? 'Mostrar' : 'Ocultar';
  byId('handout-actions-remove').hidden = !master;
  byId('handout-actions-delete').hidden = !master;
  const menu = byId('handout-actions');
  menu.dataset.openedAt = String(Date.now());
  menu.hidden = false;
  menu.style.left = `${Math.min(point.x + 8, Math.max(0, byId('board').clientWidth - 190))}px`;
  menu.style.top = `${Math.min(point.y + 8, Math.max(0, byId('board').clientHeight - 120))}px`;
}

byId('open-handouts').addEventListener('click', () => {
  byId('handouts-panel').hidden = false;
  renderHandouts();
});
byId('handouts-close').addEventListener('click', () => { byId('handouts-panel').hidden = true; });
byId('handout-add').addEventListener('click', async () => {
  try {
    const result = await emitAck('handout:criar', { name: 'Novo handout' });
    selectedHandoutId = result.handoutId;
    renderHandouts();
  } catch (error) { notify(error.message, true); }
});
byId('handout-save').addEventListener('click', async () => {
  const handout = selectedHandout();
  if (!handout) return;
  try {
    await emitAck('handout:atualizar', {
      handoutId: handout.id,
      name: byId('handout-name').value,
      note: byId('handout-note').value,
    });
    notify('Handout salvo.');
  } catch (error) { notify(error.message, true); }
});
byId('handout-image').addEventListener('change', (event) => {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file || !selectedHandoutId) return;
  if (file.size > MAX_IMAGE_BYTES) return notify('A imagem do handout deve ter no máximo 20 MiB.', true);
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return notify('Use uma imagem PNG, JPEG ou WebP.', true);
  const handoutId = selectedHandoutId;
  const reader = new FileReader();
  reader.onload = async () => {
    try { await emitAck('handout:atualizar', { handoutId, image: reader.result }); }
    catch (error) { notify(error.message, true); }
  };
  reader.readAsDataURL(file);
});
byId('handout-place').addEventListener('click', async () => {
  const handout = selectedHandout();
  if (!handout) return;
  const { width, height, cell } = boardSize();
  const center = boardCamera.screenToWorld({ x: width / 2, y: height / 2 }, camera);
  const image = getHandoutImage(handout.image);
  const aspect = image ? image.naturalWidth / image.naturalHeight : 1;
  const size = 8;
  try {
    await emitAck('handout:instancia:criar', {
      handoutId: handout.id,
      x: Math.max(0, center.x / cell - size / 2),
      y: Math.max(0, center.y / cell - size / 2),
      width: size,
      height: Math.max(1, Math.min(50, size / aspect)),
    });
    notify('Handout colocado no mapa.');
  } catch (error) { notify(error.message, true); }
});
byId('handout-remove').addEventListener('click', async () => {
  const handout = selectedHandout();
  if (!handout) return notify('Selecione um handout da biblioteca antes de excluir.', true);
  if (!window.confirm(`Excluir o handout ${handout.name}? As instâncias no mapa também serão removidas.`)) return;
  try {
    await emitAck('handout:remover', { handoutId: handout.id });
    selectedHandoutId = null;
    renderHandouts();
    notify('Handout excluído da biblioteca.');
  } catch (error) { notify(error.message, true); }
});
byId('handout-editor-close').addEventListener('click', () => {
  selectedHandoutId = null;
  renderHandouts();
});
byId('handout-viewer-close').addEventListener('click', () => { byId('handout-viewer').hidden = true; });
byId('handout-actions-open').addEventListener('click', () => {
  const asset = handoutAsset(pendingHandoutId);
  if (asset) openHandoutViewer(asset);
  byId('handout-actions').hidden = true;
});
byId('handout-actions-store').addEventListener('click', async () => {
  if (!selectedCharacterId) return notify('Abra seu personagem na área Morgan antes de guardar o handout.', true);
  try {
    await emitAck('handout:guardar', { handoutId: pendingHandoutId, characterId: selectedCharacterId });
    notify('Handout guardado no inventário do personagem.');
    byId('handout-actions').hidden = true;
  } catch (error) { notify(error.message, true); }
});
byId('handout-actions-share').addEventListener('click', async () => {
  try {
    await emitAck('handout:apresentar', { handoutId: pendingHandoutId, present: true });
    notify('Handout apresentado para a mesa.');
    byId('handout-actions').hidden = true;
  } catch (error) { notify(error.message, true); }
});
async function toggleHandoutInstance(field) {
  const instance = (roomState?.handoutInstances || []).find((item) => item.id === pendingHandoutInstanceId);
  if (!instance) return;
  try {
    await emitAck('handout:instancia:atualizar', { instanceId: instance.id, [field]: !instance[field] });
    byId('handout-actions').hidden = true;
  } catch (error) { notify(error.message, true); }
}
byId('handout-actions-lock').addEventListener('click', () => { void toggleHandoutInstance('locked'); });
byId('handout-actions-hide').addEventListener('click', () => { void toggleHandoutInstance('hidden'); });
byId('handout-actions-remove').addEventListener('click', async () => {
  if (!pendingHandoutInstanceId) return;
  try {
    await emitAck('handout:instancia:remover', { instanceId: pendingHandoutInstanceId });
    byId('handout-actions').hidden = true;
    notify('Handout retirado do mapa; a biblioteca foi preservada.');
  } catch (error) { notify(error.message, true); }
});
byId('handout-actions-delete').addEventListener('click', async () => {
  if (!pendingHandoutId) return;
  if (!window.confirm('Excluir definitivamente este handout e todas as suas instâncias?')) return;
  try {
    await emitAck('handout:remover', { handoutId: pendingHandoutId });
    byId('handout-actions').hidden = true;
    notify('Handout excluído da biblioteca.');
  } catch (error) { notify(error.message, true); }
});
document.addEventListener('pointerdown', (event) => {
  const menu = byId('handout-actions');
  if (menu.hidden || menu.contains(event.target)) return;
  if (Date.now() - Number(menu.dataset.openedAt || 0) < 250) return;
  menu.hidden = true;
});

function renderChat() {
  if (!roomState) return;
  const log = byId('chat-log');
  const wasNearBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 70;
  log.replaceChildren();
  for (const message of roomState.mensagens) {
    const entry = document.createElement('article');
    entry.className = `chat-entry${message.tipo === 'sistema' ? ' system' : ''}`;
    if (message.tipo === 'sistema') {
      entry.textContent = message.texto;
    } else {
      const meta = document.createElement('div');
      meta.className = 'chat-meta';
      const name = document.createElement('span');
      name.className = 'chat-name';
      name.textContent = message.nome;
      const time = document.createElement('time');
      time.className = 'chat-time';
      time.dateTime = new Date(message.criadoEm).toISOString();
      time.textContent = formatTime(message.criadoEm);
      meta.append(name, time);
      const body = document.createElement('p');
      body.className = `chat-text${message.tipo === 'dado' ? ' dice-result' : ''}`;
      if (message.tipo === 'dado') {
        const modifier = message.modificador ? ` ${message.modificador > 0 ? '+' : '−'} ${Math.abs(message.modificador)}` : '';
        const groups = Array.isArray(message.grupos) && message.grupos.length
          ? message.grupos.map((group) => `${group.count}d${group.sides} [${group.rolls.join(', ')}]`).join(' + ')
          : `[${message.rolagens.join(', ')}]`;
        body.textContent = `🎲 ${message.buttonName ? `${message.buttonName} · ` : ''}${message.expressao}: ${groups}${modifier} = ${message.total}`;
      } else if (message.tipo === 'dado-manual') {
        const resultStatus = message.status === 'confirmado' ? `Confirmado pelo Mestre ${message.avaliadoPor}.`
          : message.status === 'rejeitado' ? `Rejeitado pelo Mestre ${message.avaliadoPor}.` : 'Aguardando confirmação do Mestre.';
        body.textContent = `📋 ${message.buttonName} · ${message.expressao} — ${message.nome} informou ${message.resultadoInformado}. ${resultStatus}`;
      } else {
        body.textContent = message.texto;
      }
      entry.append(meta, body);
      if (message.tipo === 'dado-manual' && message.status === 'pendente'
        && roomState.mestre.memberId === roomState.meuMemberId) {
        const review = document.createElement('div');
        review.className = 'dice-manage-actions';
        for (const [approved, label] of [[true, `Confirmar ${message.resultadoInformado}`], [false, 'Rejeitar']]) {
          const action = document.createElement('button');
          action.type = 'button';
          action.className = 'quiet-button';
          action.textContent = label;
          action.addEventListener('click', async () => {
            try { await emitAck('dados:vida-real:avaliar', { reportId: message.id, approved }); }
            catch (error) { notify(error.message, true); }
          });
          review.append(action);
        }
        entry.append(review);
      }
    }
    log.append(entry);
  }
  if (wasNearBottom) log.scrollTop = log.scrollHeight;
}

function renderDicePanel() {
  if (!roomState) return;
  const method = roomState.diceMethod || 'escrita';
  const isMaster = roomState.mestre.memberId === roomState.meuMemberId;
  const list = byId('dice-button-list');
  byId('dice-method').value = method;
  byId('dice-admin').hidden = !isMaster;
  byId('dice-method-hint').textContent = method === 'escrita'
    ? 'Use /r NdS no chat. O servidor calcula o resultado.'
    : method === 'intuitivo'
      ? 'Escolha um botão disponível. O servidor calcula e publica o resultado.'
      : 'Role dados físicos e informe o resultado; o Mestre confirma o valor.';
  list.replaceChildren();
  const buttons = roomState.diceButtons || [];
  const visibleButtons = buttons.filter((button) => isMaster || button.enabled);
  list.hidden = method === 'escrita' && !isMaster;
  if (method === 'escrita' && !isMaster) return;
  if (!visibleButtons.length) {
    const empty = document.createElement('p');
    empty.className = 'dice-empty';
    empty.textContent = buttons.length ? 'Nenhum botão foi disponibilizado aos jogadores.' : 'O Mestre ainda não criou botões de rolagem.';
    list.append(empty);
    return;
  }
  for (const diceButton of visibleButtons) {
    const item = document.createElement('article');
    item.className = 'dice-action';
    const details = document.createElement('div');
    details.className = 'dice-action-details';
    const title = document.createElement('strong');
    title.textContent = diceButton.name;
    const formula = document.createElement('code');
    formula.textContent = diceButton.formula;
    details.append(title, formula);
    if (diceButton.description) {
      const description = document.createElement('p');
      description.textContent = diceButton.description;
      details.append(description);
    }
    if (method === 'vida-real') {
      const instruction = document.createElement('p');
      instruction.textContent = `Role ${diceButton.formula} com dados físicos e informe o resultado final ao Mestre.`;
      details.append(instruction);
    }
    item.append(details);

    if (method === 'intuitivo' && (diceButton.enabled || isMaster)) {
      const roll = document.createElement('button');
      roll.type = 'button';
      roll.className = 'quiet-button dice-action-button';
      roll.textContent = 'Rolar';
      roll.addEventListener('click', async () => {
        try {
          const response = await emitAck('dados:botao:rolar', { buttonId: diceButton.id });
          showDicePopup({ label: diceButton.name, groups: response.grupos, total: response.total });
        }
        catch (error) { notify(error.message, true); }
      });
      item.append(roll);
    } else if (method === 'vida-real' && (diceButton.enabled || isMaster)) {
      const report = document.createElement('form');
      report.className = 'dice-report-form';
      const result = document.createElement('input');
      result.type = 'number';
      result.min = '0';
      result.max = '100000';
      result.step = '1';
      result.required = true;
      result.placeholder = 'Resultado';
      result.setAttribute('aria-label', `Resultado físico de ${diceButton.name}`);
      const submit = document.createElement('button');
      submit.type = 'submit';
      submit.className = 'quiet-button';
      submit.textContent = 'Informar';
      report.append(result, submit);
      report.addEventListener('submit', async (event) => {
        event.preventDefault();
        try {
          await emitAck('dados:vida-real', { buttonId: diceButton.id, result: Number(result.value) });
          notify('Resultado enviado ao Mestre para confirmação.');
          result.value = '';
        } catch (error) { notify(error.message, true); }
      });
      item.append(report);
    }
    if (isMaster) {
      const manage = document.createElement('div');
      manage.className = 'dice-manage-actions';
      const availability = document.createElement('span');
      availability.className = `dice-availability-status${diceButton.enabled ? '' : ' unavailable'}`;
      availability.textContent = diceButton.enabled ? 'Disponível' : 'Só Mestre';
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'quiet-button';
      edit.textContent = 'Editar';
      edit.addEventListener('click', () => editDiceButton(diceButton));
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'quiet-button';
      remove.textContent = 'Excluir';
      remove.addEventListener('click', async () => {
        try { await emitAck('dados:botao:remover', { buttonId: diceButton.id }); }
        catch (error) { notify(error.message, true); }
      });
      manage.append(availability, edit, remove);
      item.append(manage);
    }
    list.append(item);
  }
}

function resetDiceButtonForm() {
  editingDiceButtonId = null;
  byId('dice-button-form').reset();
  byId('dice-button-enabled').checked = true;
  byId('dice-button-form').hidden = true;
}

function editDiceButton(button) {
  editingDiceButtonId = button.id;
  byId('dice-button-name').value = button.name;
  byId('dice-button-formula').value = button.formula;
  byId('dice-button-description').value = button.description || '';
  byId('dice-button-enabled').checked = button.enabled;
  byId('dice-button-form').hidden = false;
  byId('dice-button-name').focus();
}

// World coordinate unit: token positions, footprints, walls, fog and collision
// all use this value. The visual grid spacing is a separate setting.
function cellSize() {
  return boardCamera.CELL_SIZE;
}

function gridSpacing() {
  return roomState?.gridSpacing ?? boardCamera.CELL_SIZE;
}

function boardSize() {
  const canvas = byId('board');
  return { width: canvas.clientWidth, height: canvas.clientHeight, cell: cellSize() };
}

// The visible map follows the background aspect ratio; without an image the
// historical 201 x 201 world remains the map.
function currentMapSize() {
  const image = backgroundImage;
  if (image?.complete && image.naturalWidth && image.naturalHeight) {
    return boardCamera.mapSizeForImage(image.naturalWidth, image.naturalHeight);
  }
  return boardCamera.fullMapSize();
}

function currentCameraLimits() {
  const { width, height, cell } = boardSize();
  return boardCamera.cameraLimits(currentMapSize(), { width, height }, cell);
}

function syncGridControls(value) {
  const size = String(value ?? gridSpacing());
  if (byId('grid-size').value !== size) byId('grid-size').value = size;
  byId('grid-size-value').textContent = size;
}

// Spacing is purely visual: it never changes camera, token, wall or map
// geometry. Only the grid line positions are redrawn.
function setLocalGridSpacing(value, { announce = true } = {}) {
  if (!roomState || !Number.isFinite(value)) return;
  if (gridSpacing() === value) return;
  roomState.gridSpacing = value;
  syncGridControls(value);
  if (announce) showToolPopup(`Grade: ${value}`);
  queueDraw();
}

function sendGridSpacing() {
  gridSendTimer = null;
  if (!socket.connected || !roomState || !isMasterView()) {
    pendingGridSpacing = null;
    return;
  }
  const value = pendingGridSpacing ?? gridSpacing();
  emitAck('mapa:grade', { gridSpacing: value }).then(() => {
    if (pendingGridSpacing === value) pendingGridSpacing = null;
  }).catch((error) => {
    notify(error.message, true);
    pendingGridSpacing = null;
    setLocalGridSpacing(serverGridSpacing, { announce: false });
  });
}

function queueGridSpacing(value) {
  pendingGridSpacing = value;
  setLocalGridSpacing(value);
  clearTimeout(gridSendTimer);
  gridSendTimer = setTimeout(sendGridSpacing, 180);
}

function adjustGridSize(direction) {
  if (!roomState || !isMasterView()) return;
  const next = mapControls.nextGridSize(gridSpacing(), direction);
  if (next === gridSpacing()) return;
  queueGridSpacing(next);
}

function setSelectValue(select, value) {
  const text = String(value);
  if (![...select.options].some((option) => option.value === text)) {
    const option = document.createElement('option');
    option.value = text;
    option.textContent = text.replace('.', ',');
    select.append(option);
  }
  select.value = text;
}

function adjustTokenSize(token, direction) {
  if (!token) return;
  const current = token.size ?? 1;
  const next = mapControls.nextTokenSize(current, direction);
  if (next === current) return;
  const pending = tokenSizeSend?.tokenId === token.id
    ? tokenSizeSend : { tokenId: token.id, original: current, timer: null };
  token.size = next;
  pending.size = next;
  tokenSizeSend = pending;
  // A resize during an active drag must update the footprint used by the
  // local collision prediction, otherwise client and server disagree.
  if (interaction?.type === 'token' && interaction.tokenId === token.id) interaction.tokenSize = next;
  setSelectValue(byId('token-size'), next);
  showToolPopup(`Token: ${String(next).replace('.', ',')} células`);
  queueDraw();
  clearTimeout(pending.timer);
  pending.timer = setTimeout(async () => {
    if (tokenSizeSend !== pending) return;
    try {
      await emitAck('token:atualizar', { tokenId: pending.tokenId, size: pending.size });
      if (tokenSizeSend === pending) tokenSizeSend = null;
    } catch (error) {
      if (tokenSizeSend === pending) tokenSizeSend = null;
      const stored = roomState?.tokens.find((item) => item.id === pending.tokenId);
      if (stored) {
        stored.size = pending.original;
        setSelectValue(byId('token-size'), pending.original);
        if (interaction?.type === 'token' && interaction.tokenId === pending.tokenId) {
          interaction.tokenSize = pending.original;
        }
        queueDraw();
      }
      notify(error.message, true);
    }
  }, 180);
}

function rulerOptions() {
  return {
    snapToGrid: roomState?.snapToGrid !== false,
    // Distances use the world coordinate cell, the same unit as tokens,
    // walls and movement; the visual grid spacing is cosmetic.
    cellSize: cellSize(),
    unitPerCell: Math.max(0, Number(byId('ruler-meters').value) || 0),
  };
}

function rulerUnitLabel() {
  return (byId('ruler-unit').value.trim() || 'm').slice(0, 6);
}

function rulerWorldPoint(point) {
  return rulerTools.rulerPoint(pointerWorld(point), rulerOptions());
}

function toggleRuler(force) {
  rulerActive = force ?? !rulerActive;
  if (!rulerActive) {
    rulerMeasurement = null;
    if (interaction?.type === 'ruler') interaction = null;
  }
  byId('ruler-toggle').setAttribute('aria-pressed', String(rulerActive));
  byId('ruler-toggle').classList.toggle('active', rulerActive);
  byId('board').style.cursor = rulerActive ? 'crosshair' : '';
  queueDraw();
}

function cancelRuler() {
  rulerMeasurement = null;
  if (interaction?.type === 'ruler') interaction = null;
  byId('board').style.cursor = rulerActive ? 'crosshair' : '';
  queueDraw();
}

function saveRulerPrefs() {
  try {
    localStorage.setItem('vtt.ruler', JSON.stringify({
      unitPerCell: Math.max(0, Number(byId('ruler-meters').value) || 0),
      unitLabel: rulerUnitLabel(),
    }));
  } catch { /* storage may be unavailable */ }
}

function loadRulerPrefs() {
  try {
    const saved = JSON.parse(localStorage.getItem('vtt.ruler') || '{}');
    if (Number.isFinite(saved.unitPerCell) && saved.unitPerCell >= 0) byId('ruler-meters').value = String(saved.unitPerCell);
    if (typeof saved.unitLabel === 'string' && saved.unitLabel) byId('ruler-unit').value = saved.unitLabel;
  } catch { /* keep defaults */ }
}

function drawRuler(context, ratio) {
  const readout = byId('ruler-readout');
  if (!rulerMeasurement) {
    readout.hidden = true;
    return;
  }
  const { from, to } = rulerMeasurement;
  const distance = rulerTools.measure(from, to, rulerOptions());
  context.save();
  context.setTransform(ratio * camera.zoom, 0, 0, ratio * camera.zoom, ratio * camera.x, ratio * camera.y);
  context.beginPath();
  context.moveTo(from.x, from.y);
  context.lineTo(to.x, to.y);
  context.strokeStyle = '#ffd166';
  context.lineWidth = 2 / camera.zoom;
  context.setLineDash([6 / camera.zoom, 4 / camera.zoom]);
  context.stroke();
  context.setLineDash([]);
  context.fillStyle = '#ffd166';
  for (const point of [from, to]) {
    context.beginPath();
    context.arc(point.x, point.y, 4 / camera.zoom, 0, Math.PI * 2);
    context.fill();
  }
  context.restore();
  const midpoint = boardCamera.worldToScreen({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, camera);
  readout.hidden = false;
  readout.textContent = rulerTools.formatDistance(distance, { unitLabel: rulerUnitLabel(), showSquares: true });
  readout.style.left = `${Math.min(Math.max(midpoint.x + 12, 4), Math.max(4, byId('board').clientWidth - 190))}px`;
  readout.style.top = `${Math.min(Math.max(midpoint.y + 12, 4), Math.max(4, byId('board').clientHeight - 40))}px`;
}

function queueDraw() {
  if (drawQueued) return;
  drawQueued = true;
  requestAnimationFrame(() => {
    drawQueued = false;
    drawBoard();
    if (pushAnimations.size || [...doorAnimations.values()].some((animation) => performance.now() - animation.startedAt < (wallTools?.DOOR_DURATION || 260))) queueDraw();
    tokenAnimation?.sync();
  });
}

// Chromium animates GIFs inside their HTMLImageElement; the Canvas receives
// the current frame on drawImage. A single throttled loop redraws the board
// while at least one animated token is visible, and stops entirely otherwise
// (hidden tab, no GIF on screen, or token removed), so each token never owns a
// requestAnimationFrame loop of its own.
const tokenAnimation = animationScheduler?.createAnimationScheduler({
  isActive: hasVisibleAnimatedTokens,
  draw: queueDraw,
  intervalMs: 80,
});

function tokenWithinViewport(token) {
  const { width, height, cell } = boardSize();
  if (!width || !height) return false;
  const center = boardCamera.worldToScreen({
    x: (token.x + .5) * cell,
    y: (token.y + .5) * cell,
  }, camera);
  const margin = cell * (token.size || 1);
  return center.x + margin >= 0 && center.y + margin >= 0
    && center.x - margin <= width && center.y - margin <= height;
}

function hasVisibleAnimatedTokens() {
  if (!roomState || document.hidden) return false;
  const manualFrames = typeof window.ImageDecoder === 'function' && Boolean(gifAnimation);
  return roomState.tokens.some((token) => {
    if (token.imageAnimated !== true || !tokenVisibleToMe(token) || !tokenWithinViewport(token)) return false;
    if (manualFrames) return tokenAnimations.get(token.id)?.ready === true;
    const cached = tokenImages.get(token.id);
    return Boolean(cached?.image.complete && cached.image.naturalWidth);
  });
}

document.addEventListener('visibilitychange', () => {
  if (!tokenAnimation) return;
  if (document.hidden) tokenAnimation.stop();
  else tokenAnimation.sync();
});

function centerCamera() {
  const { width, height, cell } = boardSize();
  if (!width || !height) return;
  const map = currentMapSize();
  const limits = boardCamera.cameraLimits(map, { width, height }, cell);
  // Keep the familiar initial zoom when it is inside the viewport limits;
  // otherwise use the limit that still frames the whole map.
  const zoom = Math.max(limits.minZoom, Math.min(0.75, limits.maxZoom));
  camera = boardCamera.centerMapInViewport(map, { width, height }, zoom, cell);
  cameraCentered = true;
  updateZoomLevel();
  queueDraw();
}

function updateZoomLevel() {
  byId('zoom-level').textContent = `${Math.round(camera.zoom * 100)}%`;
}

function zoomBy(factor, point) {
  const { width, height } = boardSize();
  camera = boardCamera.zoomAt(camera, point || { x: width / 2, y: height / 2 }, factor, currentCameraLimits());
  updateZoomLevel();
  queueDraw();
}

// Window/viewport changes update the zoom limits without touching the user's
// pan. If the viewport grew enough that the map would be too small, zoom in
// around the viewport center.
function clampCameraToViewport() {
  const { width, height } = boardSize();
  if (!width || !height) return;
  const limits = currentCameraLimits();
  if (camera.zoom < limits.minZoom || camera.zoom > limits.maxZoom) {
    const target = Math.max(limits.minZoom, Math.min(limits.maxZoom, camera.zoom));
    camera = boardCamera.zoomAt(camera, { x: width / 2, y: height / 2 }, target / camera.zoom, limits);
  }
  updateZoomLevel();
}

function handleBoardResize() {
  clampCameraToViewport();
  drawBoard();
}

function drawBoard() {
  const canvas = byId('board');
  if (!canvas) return;
  const { width, height, cell } = boardSize();
  if (!width || !height) return;
  const ratio = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  const context = canvas.getContext('2d');
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.clearRect(0, 0, width, height);
  const light = document.body.dataset.theme === 'light';
  context.fillStyle = light ? '#e8e4da' : '#171923';
  context.fillRect(0, 0, width, height);

  const map = currentMapSize();
  const mapWidth = map.width * cell;
  const mapHeight = map.height * cell;
  context.setTransform(ratio * camera.zoom, 0, 0, ratio * camera.zoom, ratio * camera.x, ratio * camera.y);
  context.fillStyle = light ? '#e8e4da' : '#171923';
  context.fillRect(0, 0, mapWidth, mapHeight);
  if (backgroundImage?.complete && backgroundImage.naturalWidth) {
    // The map rectangle already has the image aspect ratio, so this never
    // stretches or crops the background.
    context.drawImage(backgroundImage, 0, 0, mapWidth, mapHeight);
  }
  context.strokeStyle = light ? 'rgb(54 48 43 / 12%)' : 'rgb(232 225 242 / 12%)';
  context.lineWidth = 1 / camera.zoom;
  const spacing = gridSpacing();
  const visible = boardCamera.visibleGridRange(camera, { width, height }, map, spacing);
  context.save();
  context.beginPath();
  context.rect(0, 0, mapWidth, mapHeight);
  context.clip();
  context.beginPath();
  for (let column = visible.left; column <= visible.right; column += 1) {
    const x = column * spacing;
    context.moveTo(x, visible.top * spacing);
    context.lineTo(x, visible.bottom * spacing);
  }
  for (let row = visible.top; row <= visible.bottom; row += 1) {
    const y = row * spacing;
    context.moveTo(visible.left * spacing, y);
    context.lineTo(visible.right * spacing, y);
  }
  context.stroke();
  context.restore();
  // Exact map boundary, including the partial edge cell when the image does
  // not end on a cell multiple.
  context.strokeRect(0, 0, mapWidth, mapHeight);

  drawMist(context, mapWidth, mapHeight, light);
  drawWalls(context, cell);
  drawHandoutInstances(context, cell);
  const isMaster = isMasterView();

  for (const token of roomState?.tokens || []) {
    const position = dragPosition?.tokenId === token.id ? dragPosition : (pushPosition(token) || token);
    const centerX = (position.x + .5) * cell;
    const centerY = (position.y + .5) * cell;
    const radius = cell * .38 * (token.size || 1);
    const image = getTokenImage(token);
    const animatedFrame = image ? animatedFrameFor(token) : null;
    const paintedImage = animatedFrame || image;
    const side = cell * (token.size || 1);
    const bodyMode = token.renderMode === 'body' && Boolean(image);
    const bodyBounds = bodyMode ? getImageVisibleBounds(token.image, image) : null;
    const bodyRect = bodyMode
      ? tokenRenderTools.bodyImageRect(bodyBounds.sw, bodyBounds.sh, side)
      : null;
    const flipped = token.flipX === true;
    context.save();
    context.translate(centerX, centerY);
    context.rotate(tokenRotation(token) * Math.PI / 180);
    if (flipped) context.scale(-1, 1);
    context.globalAlpha = token.opacity ?? 1;
    context.fillStyle = token.color;
    if (bodyMode) {
      context.drawImage(paintedImage, bodyBounds.sx, bodyBounds.sy, bodyBounds.sw, bodyBounds.sh,
        -bodyRect.width / 2, -bodyRect.height / 2, bodyRect.width, bodyRect.height);
      if (token.borderWidth > 0) {
        context.lineWidth = token.borderWidth / camera.zoom;
        context.strokeStyle = token.borderColor || '#141017';
        context.strokeRect(-bodyRect.width / 2, -bodyRect.height / 2, bodyRect.width, bodyRect.height);
      }
    } else {
      context.beginPath();
      context.arc(0, 0, radius, 0, Math.PI * 2);
      context.fill();
      if (image) {
        context.save();
        context.beginPath();
        context.arc(0, 0, radius, 0, Math.PI * 2);
        context.clip();
        const scale = Math.max(radius * 2 / image.naturalWidth, radius * 2 / image.naturalHeight);
        context.drawImage(paintedImage, -image.naturalWidth * scale / 2, -image.naturalHeight * scale / 2,
          image.naturalWidth * scale, image.naturalHeight * scale);
        context.restore();
      } else {
        context.fillStyle = '#1a1720';
        context.font = `700 ${10 / camera.zoom}px system-ui, sans-serif`;
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        context.fillText(Array.from(token.name)[0]?.toUpperCase() || '?', 0, .5);
      }
      if (token.borderWidth > 0) {
        context.beginPath();
        context.arc(0, 0, radius, 0, Math.PI * 2);
        context.lineWidth = token.borderWidth / camera.zoom;
        context.strokeStyle = token.borderColor || '#141017';
        context.stroke();
      }
    }
    context.restore();
    if (token.id === selectedTokenId) {
      context.beginPath();
      if (bodyMode) context.rect(centerX - bodyRect.width / 2, centerY - bodyRect.height / 2, bodyRect.width, bodyRect.height);
      else context.arc(centerX, centerY, radius + 2 / camera.zoom, 0, Math.PI * 2);
      context.lineWidth = 2 / camera.zoom;
      context.strokeStyle = light ? '#30243b' : '#fff4d4';
      context.stroke();
    }
    if (token.showName !== false) {
      context.fillStyle = light ? '#292530' : '#eeeaf4';
      context.font = `${10 / camera.zoom}px system-ui, sans-serif`;
      context.textAlign = 'center';
      const nameOffset = bodyMode ? bodyRect.height / 2 : radius;
      context.fillText(token.name, centerX, centerY + nameOffset + 11 / camera.zoom, cell * 1.8);
    }
  }

  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  if (!isMaster) {
    const darkness = buildDarknessOverlay(width, height, ratio);
    if (darkness) context.drawImage(darkness, 0, 0, width, height);
    drawFogLayer(context, getFogOverlay(), map, cell);
  } else {
    for (const token of roomState?.tokens || []) {
      if (token.lantern === true) drawLanternCone(context, token);
    }
    drawFogLayer(context, getMasterFogPreview(), map, cell);
  }
  drawRuler(context, ratio);
}

// The fog bitmap is always 201 x 201 cells, one pixel per cell. Draw it at the
// same world scale as the grid and clip to the map, so mask cell (0,0) stays on
// world cell (0,0) instead of stretching the bitmap over a smaller map.
function drawFogLayer(context, canvas, map, cell) {
  if (!canvas) return;
  context.save();
  context.imageSmoothingEnabled = false;
  context.beginPath();
  context.rect(camera.x, camera.y, map.width * cell * camera.zoom, map.height * cell * camera.zoom);
  context.clip();
  context.drawImage(canvas, camera.x, camera.y,
    visionTools.GRID_SIDE * cell * camera.zoom, visionTools.GRID_SIDE * cell * camera.zoom);
  context.restore();
}

function tokenRotation(token) {
  return rotationPreviews.has(token.id) ? rotationPreviews.get(token.id) : (token.rotation || 0);
}

function pushPosition(token) {
  const animation = pushAnimations.get(token.id);
  if (!animation) return null;
  const t = Math.min(1, (performance.now() - animation.startedAt) / 220);
  if (t >= 1) {
    pushAnimations.delete(token.id);
    return null;
  }
  const eased = t * t * (3 - 2 * t);
  return {
    x: animation.from.x + (animation.to.x - animation.from.x) * eased,
    y: animation.from.y + (animation.to.y - animation.from.y) * eased,
  };
}

function hexToRgb(value) {
  const match = /^#([0-9a-f]{6})$/iu.exec(value || '');
  if (!match) return [0, 0, 0];
  const number = Number.parseInt(match[1], 16);
  return [(number >> 16) & 255, (number >> 8) & 255, number & 255];
}

function isMasterView() {
  return Boolean(roomState && roomState.mestre?.memberId === roomState.meuMemberId);
}

function lanternLights() {
  return (roomState?.tokens || []).filter((token) => token.lantern === true).map((token) => ({
    ownerId: token.ownerId,
    // Vision works in cell-index coordinates: an integer is the center of
    // that cell. Drawing adds the +0.5 when converting to world units.
    x: token.x,
    y: token.y,
    // Configured in visual grid cells; the vision bitmap uses world cells.
    radius: visionTools.lanternRadiusForGrid(token.lanternRadius ?? 3, gridSpacing()),
    angle: token.lanternAngle ?? 360,
    rotation: tokenRotation(token),
  }));
}

function ownLanternLights() {
  if (!roomState) return [];
  return lanternLights().filter((light) => light.ownerId === roomState.meuMemberId);
}

function ownLanternOn() {
  return ownLanternLights().length > 0;
}

function drawMist(context, mapWidth, mapHeight, lightTheme) {
  if (roomState?.mistEnabled !== true) return;
  // A lit lantern clears the atmospheric mist for that viewer only.
  if (!isMasterView() && ownLanternOn()) return;
  const opacity = roomState.mistOpacity ?? 0.3;
  if (!(opacity > 0)) return;
  context.save();
  context.globalAlpha = opacity;
  context.fillStyle = lightTheme ? '#f3efe6' : '#9aa6bd';
  context.fillRect(0, 0, mapWidth, mapHeight);
  context.restore();
}

// Adds a lantern's circular sector in screen coordinates. 0 degrees points
// up/north and rotation grows clockwise, matching the token rotation.
function addConePath(context, light) {
  const cell = cellSize();
  const center = boardCamera.worldToScreen({ x: (light.x + .5) * cell, y: (light.y + .5) * cell }, camera);
  const radius = light.radius * cell * camera.zoom;
  const aperture = light.angle * Math.PI / 180;
  const facing = (light.rotation - 90) * Math.PI / 180;
  if (aperture >= Math.PI * 2) {
    context.moveTo(center.x + radius, center.y);
    context.arc(center.x, center.y, radius, 0, Math.PI * 2);
  } else {
    context.moveTo(center.x, center.y);
    context.arc(center.x, center.y, radius, facing - aperture / 2, facing + aperture / 2);
    context.closePath();
  }
}

// Adds a lantern's circular sector in world coordinates, used by the Master
// preview while the canvas is under the world transform.
function addConePathWorld(context, light, cell) {
  const center = { x: (light.x + .5) * cell, y: (light.y + .5) * cell };
  const radius = light.radius * cell;
  const aperture = light.angle * Math.PI / 180;
  const facing = (light.rotation - 90) * Math.PI / 180;
  if (aperture >= Math.PI * 2) {
    context.moveTo(center.x + radius, center.y);
    context.arc(center.x, center.y, radius, 0, Math.PI * 2);
  } else {
    context.moveTo(center.x, center.y);
    context.arc(center.x, center.y, radius, facing - aperture / 2, facing + aperture / 2);
    context.closePath();
  }
}

function drawLanternCone(context, token) {
  const light = {
    x: token.x,
    y: token.y,
    radius: visionTools.lanternRadiusForGrid(token.lanternRadius ?? 3, gridSpacing()),
    angle: token.lanternAngle ?? 360,
    rotation: tokenRotation(token),
  };
  context.save();
  context.beginPath();
  addConePathWorld(context, light, cellSize());
  context.fillStyle = 'rgba(255, 209, 128, 0.12)';
  context.fill();
  context.strokeStyle = 'rgba(255, 209, 128, 0.38)';
  context.lineWidth = 1 / camera.zoom;
  context.stroke();
  context.restore();
}

function wallToolValue() {
  return byId('wall-tool')?.value || 'none';
}

function toCellPoint(point) {
  const cell = cellSize();
  return { x: point.x / cell, y: point.y / cell };
}

function clampCellPoint(point) {
  const max = wallTools?.MAX_COORD || 201;
  return { x: Math.max(0, Math.min(max, point.x)), y: Math.max(0, Math.min(max, point.y)) };
}

function nearestWall(point, { doorsOnly = false, maxDistance = 0.5 } = {}) {
  let best = null;
  let bestDistance = maxDistance;
  for (const wall of roomState?.walls || []) {
    if (doorsOnly && wall.kind !== 'porta') continue;
    const distance = wallTools.pointSegmentDistance(point, { x: wall.x1, y: wall.y1 }, { x: wall.x2, y: wall.y2 });
    if (distance <= bestDistance) { best = wall; bestDistance = distance; }
  }
  return best;
}

function updateWallControls() {
  const wall = (roomState?.walls || []).find((item) => item.id === selectedWallId) || null;
  byId('wall-delete').disabled = !wall;
  byId('door-toggle').disabled = !wall || wall.kind !== 'porta';
  byId('walls-undo').disabled = !roomState?.canUndo;
  byId('walls-redo').disabled = !roomState?.canRedo;
  const doorControls = !wall || wall.kind !== 'porta';
  for (const id of ['door-hinge', 'door-direction', 'door-angle']) byId(id).disabled = doorControls;
  if (wall?.kind === 'porta') {
    syncField('door-hinge', 'value', wall.hinge || 'start');
    syncField('door-direction', 'value', String(wall.openDirection ?? 1));
    syncField('door-angle', 'value', String(wall.openAngle ?? 90));
    byId('door-angle-value').textContent = `${wall.openAngle ?? 90}°`;
  }
  byId('wall-selection-info').textContent = wall
    ? `${wall.kind === 'porta' ? 'Porta' : 'Parede'} selecionada · espessura ${wall.thickness.toFixed(2)}${wall.kind === 'porta' ? ` · ${wall.open ? 'aberta' : 'fechada'}` : ''}`
    : 'Arraste no mapa para desenhar. Paredes e portas são invisíveis aos jogadores.';
}

function doorAngle(wall, now = performance.now()) {
  if (!wall || wall.kind !== 'porta') return 0;
  const target = wall.open ? (wall.openAngle ?? 90) : 0;
  const animation = doorAnimations.get(wall.id);
  if (!animation) return target;
  const duration = wallTools.DOOR_DURATION || 260;
  const t = Math.min(1, (now - animation.startedAt) / duration);
  const eased = t * t * (3 - 2 * t);
  if (t >= 1) doorAnimations.delete(wall.id);
  return animation.from + (animation.to - animation.from) * eased;
}

function drawWalls(context, cell) {
  if (!roomState) return;
  const master = isMasterView();
  const editing = master && wallToolValue() !== 'none';
  const showDoors = master || roomState.doorsInteractive === true;
  for (const wall of roomState.walls || []) {
    const isDoor = wall.kind === 'porta';
    if (isDoor ? !showDoors : !editing) continue;
    const selected = wall.id === selectedWallId;
    context.save();
    if (isDoor) {
      context.beginPath();
      context.moveTo(wall.x1 * cell, wall.y1 * cell);
      context.lineTo(wall.x2 * cell, wall.y2 * cell);
      context.lineWidth = Math.max(1 / camera.zoom, 1);
      context.strokeStyle = selected ? 'rgba(255,244,212,.8)' : 'rgba(165,160,179,.4)';
      context.setLineDash([4 / camera.zoom, 4 / camera.zoom]);
      context.stroke();
      const leaf = wallTools.doorLeaf(wall, doorAngle(wall));
      if (leaf) {
        context.beginPath();
        context.moveTo(leaf.x1 * cell, leaf.y1 * cell);
        context.lineTo(leaf.x2 * cell, leaf.y2 * cell);
        context.lineCap = 'round';
        context.setLineDash([]);
        context.lineWidth = Math.max(wall.thickness * cell, 2 / camera.zoom);
        context.strokeStyle = wall.id === hoveredDoorId
          ? 'rgba(255, 244, 212, .95)'
          : wall.open ? 'rgba(117, 206, 158, .9)' : 'rgba(236, 129, 124, .9)';
        if (wall.id === hoveredDoorId) {
          context.shadowColor = 'rgba(255, 244, 212, .8)';
          context.shadowBlur = 6 / camera.zoom;
        }
        context.stroke();
      }
    } else {
      context.beginPath();
      context.moveTo(wall.x1 * cell, wall.y1 * cell);
      context.lineTo(wall.x2 * cell, wall.y2 * cell);
      context.lineCap = 'round';
      context.lineWidth = Math.max(wall.thickness * cell, 2 / camera.zoom);
      context.strokeStyle = selected ? '#fff4d4' : 'rgba(215, 169, 91, .8)';
      context.stroke();
    }
    context.restore();
  }
  if (wallDraft) {
    context.save();
    context.beginPath();
    context.moveTo(wallDraft.start.x * cell, wallDraft.start.y * cell);
    context.lineTo(wallDraft.current.x * cell, wallDraft.current.y * cell);
    context.lineWidth = Math.max(Number(byId('wall-thickness').value) * cell, 2 / camera.zoom);
    context.strokeStyle = wallDraft.kind === 'porta' ? 'rgba(117, 206, 158, .9)' : 'rgba(215, 169, 91, .9)';
    context.setLineDash([6 / camera.zoom, 4 / camera.zoom]);
    context.stroke();
    context.restore();
  }
  const selected = master && selectedWallId ? (roomState.walls || []).find((item) => item.id === selectedWallId) : null;
  if (selected) {
    const dragging = wallHandleDrag?.id === selected.id;
    const preview = dragging ? {
      ...selected,
      ...(wallHandleDrag.end === 'start'
        ? { x1: wallHandleDrag.current.x, y1: wallHandleDrag.current.y }
        : { x2: wallHandleDrag.current.x, y2: wallHandleDrag.current.y }),
    } : selected;
    if (dragging) {
      context.save();
      context.beginPath();
      context.moveTo(preview.x1 * cell, preview.y1 * cell);
      context.lineTo(preview.x2 * cell, preview.y2 * cell);
      context.lineWidth = Math.max(preview.thickness * cell, 2 / camera.zoom);
      context.strokeStyle = 'rgba(255, 244, 212, .9)';
      context.setLineDash([5 / camera.zoom, 4 / camera.zoom]);
      context.stroke();
      context.restore();
    }
    const handleSize = 7 / camera.zoom;
    for (const point of [{ x: preview.x1, y: preview.y1 }, { x: preview.x2, y: preview.y2 }]) {
      context.save();
      context.fillStyle = 'rgba(255, 244, 212, .95)';
      context.strokeStyle = 'rgba(20, 16, 23, .9)';
      context.lineWidth = 1 / camera.zoom;
      context.fillRect(point.x * cell - handleSize / 2, point.y * cell - handleSize / 2, handleSize, handleSize);
      context.strokeRect(point.x * cell - handleSize / 2, point.y * cell - handleSize / 2, handleSize, handleSize);
      context.restore();
    }
  }
}

async function finishWallDraft() {
  const draft = wallDraft;
  wallDraft = null;
  if (!draft) return;
  const start = clampCellPoint(draft.start);
  const end = clampCellPoint(draft.current);
  if (Math.hypot(end.x - start.x, end.y - start.y) < 0.15) { queueDraw(); return; }
  try {
    const result = await emitAck('paredes:adicionar', {
      kind: draft.kind,
      x1: start.x, y1: start.y, x2: end.x, y2: end.y,
      thickness: Number(byId('wall-thickness').value),
    });
    selectedWallId = result.wallId;
    polylineAnchor = byId('wall-polyline').checked ? end : null;
    updateWallControls();
  } catch (error) { notify(error.message, true); }
  queueDraw();
}

async function toggleDoor(wall) {
  try {
    await emitAck('porta:estado', { id: wall.id, open: wall.open !== true });
    selectedWallId = wall.id;
    updateWallControls();
  } catch (error) { notify(error.message, true); }
}

function doorUnderPoint(point) {
  if (!roomState) return null;
  const cell = toCellPoint(pointerWorld(point));
  let best = null;
  let bestDistance = 0.5;
  for (const wall of roomState.walls || []) {
    if (wall.kind !== 'porta') continue;
    const leaf = wallTools.doorLeaf(wall, doorAngle(wall));
    const segments = [{ x1: wall.x1, y1: wall.y1, x2: wall.x2, y2: wall.y2 }];
    if (leaf) segments.push(leaf);
    for (const segment of segments) {
      const distance = wallTools.pointSegmentDistance(cell,
        { x: segment.x1, y: segment.y1 }, { x: segment.x2, y: segment.y2 });
      if (distance <= bestDistance) {
        best = wall;
        bestDistance = distance;
      }
    }
  }
  return best;
}

function doorPermission(door) {
  if (!door) return { allowed: false, reason: '' };
  if (isMasterView() || roomState?.doorsInteractive === true) return { allowed: true, reason: '' };
  return { allowed: false, reason: 'O Mestre não liberou a interação com portas.' };
}

function doorSweepBlocked(door) {
  if (!roomState || door.kind !== 'porta' || door.open !== true) return false;
  const now = Date.now();
  for (const token of roomState.tokens) {
    if (wallTools.doorSweepHitsToken(door, now, { x: token.x + 0.5, y: token.y + 0.5 }, token.size)) return true;
  }
  return false;
}

function updateDoorHover(point) {
  const door = doorUnderPoint(point);
  const previousDoorId = hoveredDoorId;
  hoveredDoorId = door?.id || null;
  if (hoveredDoorId !== previousDoorId) queueDraw();
  const tooltip = byId('door-tooltip');
  if (!door) {
    tooltip.hidden = true;
    byId('board').style.cursor = '';
    return;
  }
  const permission = doorPermission(door);
  const blocked = doorSweepBlocked(door);
  tooltip.textContent = !permission.allowed
    ? `Porta ${door.open ? 'aberta' : 'fechada'} · ${permission.reason}`
    : blocked
      ? 'Porta aberta · há um token na trajetória, não é possível fechar'
      : door.open ? 'Porta aberta · duplo clique para fechar' : 'Porta fechada · duplo clique para abrir';
  const board = byId('board');
  tooltip.style.left = `${Math.min(point.x + 14, Math.max(0, board.clientWidth - 230))}px`;
  tooltip.style.top = `${Math.min(point.y + 14, Math.max(0, board.clientHeight - 44))}px`;
  tooltip.hidden = false;
  board.style.cursor = permission.allowed && !blocked ? 'pointer' : 'not-allowed';
}

function interactWithDoor(door, source) {
  if (!door) return;
  const permission = doorPermission(door);
  if (!permission.allowed) {
    if (source === 'dblclick') notify(permission.reason, true);
    return;
  }
  if (doorSweepBlocked(door)) {
    notify('Não é possível fechar: há um token na trajetória da porta.', true);
    return;
  }
  const now = Date.now();
  if (lastDoorAction && lastDoorAction.id === door.id && now - lastDoorAction.at < 250) return;
  lastDoorAction = { id: door.id, at: now };
  void toggleDoor(door);
}

// Screen-space darkness. Ambient night dims everything; an own lantern carves
// its real cone out of the darkness instead of a quantized cell mask.
function buildDarknessOverlay(width, height, ratio) {
  if (!roomState) return null;
  const ambientDark = Math.max(0, Math.min(1, 1 - (roomState.ambient?.level ?? 1))) * 0.9;
  const lights = ownLanternLights();
  const lanternOn = lights.length > 0;
  const outsideAlpha = Math.max(ambientDark, lanternOn ? 0.88 : 0);
  if (outsideAlpha <= 0.001) return null;
  const pixelWidth = Math.round(width * ratio);
  const pixelHeight = Math.round(height * ratio);
  if (!darknessCanvas) darknessCanvas = document.createElement('canvas');
  if (darknessCanvas.width !== pixelWidth || darknessCanvas.height !== pixelHeight) {
    darknessCanvas.width = pixelWidth;
    darknessCanvas.height = pixelHeight;
  }
  const context = darknessCanvas.getContext('2d');
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.globalCompositeOperation = 'source-over';
  context.globalAlpha = 1;
  context.clearRect(0, 0, pixelWidth, pixelHeight);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
  context.fillStyle = `rgba(3, 4, 8, ${outsideAlpha.toFixed(3)})`;
  context.fillRect(0, 0, width, height);

  context.globalCompositeOperation = 'destination-out';
  const insideAlpha = lanternOn ? ambientDark * 0.25 : ambientDark;
  const erase = lanternOn ? Math.max(0, 1 - insideAlpha / outsideAlpha) : 0;
  if (lanternOn && erase > 0) {
    context.globalAlpha = erase;
    context.beginPath();
    for (const light of lights) addConePath(context, light);
    context.fill();
  }
  // Keep each own token readable even at night or with a narrow cone.
  context.globalAlpha = 1;
  const cell = cellSize();
  for (const token of roomState.tokens) {
    if (token.ownerId !== roomState.meuMemberId) continue;
    const center = boardCamera.worldToScreen({ x: (token.x + .5) * cell, y: (token.y + .5) * cell }, camera);
    context.beginPath();
    context.arc(center.x, center.y, Math.max(6, 0.42 * (token.size || 1) * cell * camera.zoom), 0, Math.PI * 2);
    context.fill();
  }
  context.globalCompositeOperation = 'source-over';
  return darknessCanvas;
}

function createMaskCanvas(pixelForIndex) {
  const canvas = document.createElement('canvas');
  canvas.width = visionTools.GRID_SIDE;
  canvas.height = visionTools.GRID_SIDE;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const imageData = context.createImageData(visionTools.GRID_SIDE, visionTools.GRID_SIDE);
  for (let index = 0; index < visionTools.CELL_COUNT; index += 1) {
    const pixel = pixelForIndex(index);
    if (!pixel) continue;
    const offset = index * 4;
    imageData.data[offset] = pixel[0];
    imageData.data[offset + 1] = pixel[1];
    imageData.data[offset + 2] = pixel[2];
    imageData.data[offset + 3] = pixel[3];
  }
  context.putImageData(imageData, 0, 0);
  return canvas;
}

function getFogOverlay() {
  if (!roomState || !visionTools || roomState.fog?.enabled !== true) return null;
  const fogColor = roomState.fog.color || '#000000';
  const fogOpacity = roomState.fog.opacity ?? 1;
  const key = [roomState.id, fogColor, fogOpacity, roomState.fog.hiddenMask].join('|');
  if (fogOverlayKey === key && fogOverlayCanvas) return fogOverlayCanvas;
  const bits = visionTools.decodeFogMask(roomState.fog.hiddenMask);
  const [red, green, blue] = hexToRgb(fogColor);
  const alpha = Math.round(Math.max(0, Math.min(1, fogOpacity)) * 255);
  fogOverlayCanvas = createMaskCanvas((index) => (
    bits[index >> 3] & (1 << (index & 7)) ? [red, green, blue, alpha] : null
  ));
  fogOverlayKey = key;
  return fogOverlayCanvas;
}

function getMasterFogPreview() {
  if (!roomState || !visionTools || roomState.fog?.enabled !== true) return null;
  const fogColor = roomState.fog.color || '#000000';
  const fogOpacity = roomState.fog.opacity ?? 1;
  const key = [roomState.id, fogColor, fogOpacity, roomState.fog.hiddenMask].join('|');
  if (masterFogKey === key && masterFogCanvas) return masterFogCanvas;
  const bits = visionTools.decodeFogMask(roomState.fog.hiddenMask);
  const [red, green, blue] = hexToRgb(fogColor);
  const alpha = Math.round(Math.max(0, Math.min(1, fogOpacity)) * 255 * 0.4);
  masterFogCanvas = createMaskCanvas((index) => (
    bits[index >> 3] & (1 << (index & 7)) ? [red, green, blue, alpha] : null
  ));
  masterFogKey = key;
  return masterFogCanvas;
}

function getTokenImage(token) {
  if (!token.image) {
    tokenImages.delete(token.id);
    releaseTokenAnimation(token.id);
    return null;
  }
  let cached = tokenImages.get(token.id);
  if (cached?.src !== token.image) {
    releaseTokenAnimation(token.id);
    const image = new Image();
    cached = { src: token.image, image };
    tokenImages.set(token.id, cached);
    image.onload = queueDraw;
    image.src = token.image;
  }
  return cached.image.complete && cached.image.naturalWidth ? cached.image : null;
}

// Animated token images. Chromium's ImageDecoder decodes each GIF frame and we
// draw the frame for the elapsed time, so animation does not depend on the
// browser advancing an <img> on its own (some Chromium builds do not). The
// centralized scheduler only runs while a visible token has decoded frames;
// decoders and bitmaps are released with the token and bounded in memory.
const MAX_ANIMATED_FRAMES = 160;
const MAX_ANIMATED_ASSET_BYTES = 16 * 1024 * 1024;
const MAX_ANIMATED_ASSETS = 8;
const tokenAnimations = new Map();
let animatedFrameBytes = 0;

function releaseTokenAnimation(tokenId) {
  const entry = tokenAnimations.get(tokenId);
  if (!entry) return;
  tokenAnimations.delete(tokenId);
  entry.closed = true;
  for (const frame of entry.frames) {
    animatedFrameBytes -= frame.bytes;
    frame.bitmap.close();
  }
  entry.frames = [];
  entry.decoder?.close?.();
  entry.decoder = null;
}

function releaseAllTokenAnimations() {
  for (const tokenId of [...tokenAnimations.keys()]) releaseTokenAnimation(tokenId);
}

function pruneTokenAnimations() {
  const byId = new Map((roomState?.tokens || []).map((token) => [token.id, token]));
  for (const tokenId of [...tokenAnimations.keys()]) if (!byId.has(tokenId)) releaseTokenAnimation(tokenId);
  if (tokenAnimations.size <= MAX_ANIMATED_ASSETS) return;
  // Evict least recently used animations that are off-screen first; visible
  // tokens keep their frames so a busy scene never thrashes decode/release.
  const excess = [...tokenAnimations.entries()]
    .filter(([tokenId]) => !tokenWithinViewport(byId.get(tokenId)))
    .sort((left, right) => left[1].lastUsed - right[1].lastUsed)
    .slice(0, tokenAnimations.size - MAX_ANIMATED_ASSETS);
  for (const [tokenId] of excess) releaseTokenAnimation(tokenId);
}

async function loadTokenAnimation(entry) {
  const response = await fetch(entry.src);
  if (!response.ok) throw new Error('Asset da animação indisponível.');
  const data = await response.arrayBuffer();
  if (entry.closed) return;
  const decoder = new ImageDecoder({ data, type: 'image/gif' });
  entry.decoder = decoder;
  await decoder.tracks.ready;
  await decoder.completed;
  if (entry.closed) return;
  const track = decoder.tracks.selectedTrack;
  const probe = await decoder.decode({ frameIndex: 0 });
  const width = probe.image.displayWidth;
  const height = probe.image.displayHeight;
  probe.image.close();
  if (!gifAnimation.framesFitBudget({
    width, height, frameCount: track.frameCount,
    maxBytes: MAX_ANIMATED_ASSET_BYTES, maxFrames: MAX_ANIMATED_FRAMES,
  })) {
    throw new Error('Animação grande demais para decodificar; usando a imagem nativa.');
  }
  const durations = [];
  const bytes = width * height * 4;
  for (let index = 0; index < track.frameCount; index += 1) {
    const { image } = await decoder.decode({ frameIndex: index });
    if (entry.closed) {
      image.close();
      return;
    }
    const bitmap = await createImageBitmap(image);
    durations.push((image.duration || 0) / 1000);
    image.close();
    entry.frames.push({ bitmap, bytes });
    animatedFrameBytes += bytes;
  }
  entry.timeline = gifAnimation.timelineFromDurations(durations);
  entry.startedAt = performance.now();
  entry.ready = true;
  // The bitmaps are self-contained; free the compressed data and decoder.
  entry.decoder?.close?.();
  entry.decoder = null;
  queueDraw();
}

function animatedFrameFor(token) {
  if (token.imageAnimated !== true || typeof window.ImageDecoder !== 'function' || !gifAnimation) return null;
  // Off-screen or fogged-out tokens must not decode frames in the background.
  if (!tokenVisibleToMe(token) || !tokenWithinViewport(token)) return null;
  let entry = tokenAnimations.get(token.id);
  if (entry && entry.src !== token.image) {
    releaseTokenAnimation(token.id);
    entry = null;
  }
  if (!entry) {
    entry = {
      src: token.image, frames: [], timeline: null, startedAt: 0,
      decoder: null, closed: false, ready: false, failed: false, lastUsed: performance.now(),
    };
    tokenAnimations.set(token.id, entry);
    loadTokenAnimation(entry).catch(() => {
      if (entry.closed) return;
      entry.failed = true;
      entry.decoder?.close?.();
      entry.decoder = null;
      queueDraw();
    });
  }
  entry.lastUsed = performance.now();
  pruneTokenAnimations();
  if (!entry.ready) return null;
  const index = gifAnimation.frameIndexAt(entry.timeline, performance.now() - entry.startedAt);
  return entry.frames[Math.min(index, entry.frames.length - 1)]?.bitmap || null;
}

// Trims only fully transparent margins of body art (alpha <= 8), so no visible
// pixel is ever cut. Scans a reduced copy and maps the box back to the source.
function getImageVisibleBounds(src, image) {
  const cached = tokenImageBounds.get(src);
  if (cached) return cached;
  const naturalWidth = image.naturalWidth;
  const naturalHeight = image.naturalHeight;
  const full = { sx: 0, sy: 0, sw: naturalWidth, sh: naturalHeight };
  const scale = Math.min(1, 512 / Math.max(naturalWidth, naturalHeight));
  const width = Math.max(1, Math.round(naturalWidth * scale));
  const height = Math.max(1, Math.round(naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(image, 0, 0, width, height);
  const data = context.getImageData(0, 0, width, height).data;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] <= 8) continue;
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  let bounds = full;
  if (maxX >= 0) {
    const sx = Math.floor(minX / scale);
    const sy = Math.floor(minY / scale);
    const ex = Math.min(naturalWidth, Math.ceil((maxX + 1) / scale));
    const ey = Math.min(naturalHeight, Math.ceil((maxY + 1) / scale));
    bounds = { sx, sy, sw: Math.max(1, ex - sx), sh: Math.max(1, ey - sy) };
  }
  if (tokenImageBounds.size >= 100) tokenImageBounds.delete(tokenImageBounds.keys().next().value);
  tokenImageBounds.set(src, bounds);
  return bounds;
}

function canvasPoint(event) {
  const bounds = byId('board').getBoundingClientRect();
  return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
}

function pointerWorld(point) {
  return boardCamera.screenToWorld(point, camera);
}

function flushFogQueue() {
  if (fogFlushTimer !== null) clearTimeout(fogFlushTimer);
  fogFlushTimer = null;
  if (!fogQueue.length || !socket.connected) return;
  const batch = fogQueue.splice(0, 32);
  const hidden = batch[0].hidden;
  const cells = batch.filter((cell) => cell.hidden === hidden).map(({ x, y }) => ({ x, y }));
  const rest = batch.filter((cell) => cell.hidden !== hidden);
  if (rest.length) fogQueue.unshift(...rest);
  socket.emit('visao:fog:pintar', { cells, hidden }, (result) => {
    if (result && !result.ok) notify(result.error || 'Não foi possível alterar o Fog of War.', true);
  });
  if (fogQueue.length) fogFlushTimer = window.setTimeout(flushFogQueue, 100);
}

function queueFogCells(cells, hidden) {
  if (!cells.length) return;
  for (const cell of cells) fogQueue.push({ ...cell, hidden });
  if (fogQueue.length >= 32) flushFogQueue();
  else if (fogFlushTimer === null) fogFlushTimer = window.setTimeout(flushFogQueue, 100);
}

function paintFogAt(point) {
  if (!roomState || roomState.mestre?.memberId !== roomState.meuMemberId || interaction?.type !== 'fog-paint') return;
  const brush = byId('fog-brush').value;
  if (brush !== 'reveal' && brush !== 'hide') return;
  const world = pointerWorld(point);
  const cell = cellSize();
  const x = Math.floor(world.x / cell);
  const y = Math.floor(world.y / cell);
  if (x < 0 || y < 0 || x > boardCamera.MAX_CELL || y > boardCamera.MAX_CELL) {
    interaction.lastCell = null;
    return;
  }
  if (interaction.lastCell?.x === x && interaction.lastCell?.y === y) return;
  const cells = interaction.lastCell ? visionTools.lineCells(interaction.lastCell, { x, y }).slice(1) : [{ x, y }];
  interaction.lastCell = { x, y };
  queueFogCells(cells, brush === 'hide');
}

function tokenAt(point) {
  const world = pointerWorld(point);
  const cell = cellSize();
  return [...(roomState?.tokens || [])].reverse().find((token) => {
    if (!tokenVisibleToMe(token)) return false;
    const dx = world.x - (token.x + .5) * cell;
    const dy = world.y - (token.y + .5) * cell;
    const radians = -tokenRotation(token) * Math.PI / 180;
    const rotatedX = dx * Math.cos(radians) - dy * Math.sin(radians);
    const rotatedY = dx * Math.sin(radians) + dy * Math.cos(radians);
    const localX = token.flipX ? -rotatedX : rotatedX;
    if (token.renderMode === 'body' && token.image) {
      const bodyImage = getTokenImage(token);
      if (bodyImage) {
        const bounds = getImageVisibleBounds(token.image, bodyImage);
        return tokenRenderTools.bodyHitTest(bounds.sw, bounds.sh,
          cell * (token.size || 1), localX, rotatedY);
      }
      const half = cell * (token.size || 1) / 2;
      return Math.abs(localX) <= half && Math.abs(rotatedY) <= half;
    }
    const radius = cell * .42 * (token.size || 1);
    return rotatedX * rotatedX + rotatedY * rotatedY <= radius * radius;
  }) || null;
}

function tokenVisibleToMe(token) {
  if (!roomState || roomState.mestre?.memberId === roomState.meuMemberId) return true;
  // Exact token position: fog uses the containing cell, but the lantern cone
  // must not reject the token because of a fractional drag position. The
  // selected token and the player's own tokens ignore the cone: moving or
  // lighting must not make a token lose its own interaction.
  const ignoresCone = mapControls.ignoresLanternCone({
    tokenId: token.id, selectedTokenId, tokenOwnerId: token.ownerId, memberId: roomState.meuMemberId,
  });
  const lights = ignoresCone ? [] : lanternLights();
  return visionTools.isPointVisible({
    fogEnabled: roomState.fog?.enabled === true,
    hiddenMask: roomState.fog?.hiddenMask,
    role: 'jogador',
    memberId: roomState.meuMemberId,
    lights,
  }, token.x, token.y);
}

function updateTokenControls(token, syncFields = false) {
  const isMaster = roomState?.mestre?.memberId === roomState?.meuMemberId;
  const canEdit = Boolean(token && ownedByMe(token) && (isMaster || !token.locked));
  byId('token-update').disabled = !canEdit;
  byId('toggle-lantern').disabled = !canEdit;
  byId('token-image-button').disabled = !canEdit;
  byId('remove-token').disabled = !canEdit;
  byId('token-properties').style.opacity = canEdit ? '1' : '.55';
  byId('token-properties-grid').querySelectorAll('input, select').forEach((control) => { control.disabled = !canEdit; });
  byId('token-master-properties').disabled = !canEdit;
  if (syncFields && token) {
    byId('token-name').value = token.name;
    byId('token-color').value = token.color;
    setSelectValue(byId('token-size'), token.size || 1);
    byId('token-render-mode').value = token.renderMode || 'circle';
    byId('token-rotation').value = String(token.rotation || 0);
    byId('token-rotation-value').textContent = `${token.rotation || 0}°`;
    byId('token-opacity').value = String(token.opacity ?? 1);
    byId('token-opacity-value').textContent = `${Math.round((token.opacity ?? 1) * 100)}%`;
    byId('token-flip-x').checked = token.flipX === true;
    byId('token-show-name').checked = token.showName !== false;
    byId('token-border-color').value = token.borderColor || '#141017';
    byId('token-border-width').value = String(token.borderWidth ?? 1.5);
    byId('token-border-width-value').textContent = `${token.borderWidth ?? 1.5} px`;
    byId('token-locked').checked = token.locked === true;
    byId('token-collision').checked = token.collision === true;
    byId('token-lantern').checked = token.lantern === true;
    byId('token-lantern-radius').value = String(token.lanternRadius ?? 3);
    byId('token-lantern-radius-value').textContent = `${token.lanternRadius ?? 3} célula${(token.lanternRadius ?? 3) === 1 ? '' : 's'}`;
    byId('token-lantern-angle').value = String(token.lanternAngle ?? 360);
    byId('token-lantern-angle-value').textContent = `${token.lanternAngle ?? 360}°`;
    byId('token-mass').value = String(token.mass ?? 1);
  }
}

function ownedByMe(token) {
  return roomState?.mestre.memberId === roomState?.meuMemberId || token.ownerId === roomState?.meuMemberId;
}

function startPinch() {
  const points = [...activePointers.entries()].slice(0, 2);
  if (points.length < 2) return false;
  const midpoint = { x: (points[0][1].x + points[1][1].x) / 2, y: (points[0][1].y + points[1][1].y) / 2 };
  const distance = Math.hypot(points[0][1].x - points[1][1].x, points[0][1].y - points[1][1].y);
  interaction = {
    type: 'pinch',
    pointerIds: points.map(([id]) => id),
    startZoom: camera.zoom,
    startDistance: Math.max(distance, 1),
    anchor: pointerWorld(midpoint),
  };
  dragPosition = null;
  byId('board').style.cursor = 'grabbing';
  queueDraw();
  return true;
}

function beginTokenDrag(token, point, pointerId) {
  const world = pointerWorld(point);
  interaction = {
    type: 'token',
    tokenId: token.id,
    pointerId,
    tokenSize: token.size || 1,
    offsetX: world.x - (token.x + .5) * cellSize(),
    offsetY: world.y - (token.y + .5) * cellSize(),
    moved: false,
  };
  dragPosition = { tokenId: token.id, x: token.x, y: token.y };
  byId('board').style.cursor = 'grabbing';
}

function updateTokenDrag(point) {
  if (interaction?.type !== 'token' || !dragPosition) return;
  const world = pointerWorld(point);
  const snap = roomState?.snapToGrid !== false;
  const desired = boardCamera.cellPoint({
    x: (world.x - interaction.offsetX) / cellSize() - .5,
    y: (world.y - interaction.offsetY) / cellSize() - .5,
  }, snap, interaction.tokenSize);
  const token = roomState?.tokens.find((item) => item.id === interaction.tokenId);
  let next = desired;
  if (token && movementTools) {
    const canTravel = movementTools.createTravelCheck({
      size: interaction.tokenSize,
      collision: true,
      walls: roomState.walls || [],
      tokens: roomState.tokens.map((item) => ({ ...item, x: item.x + 0.5, y: item.y + 0.5 })),
      selfId: token.id,
      doorAngleFor: (wall) => doorAngle(wall),
    });
    const resolved = movementTools.resolveMove({
      from: { x: dragPosition.x + 0.5, y: dragPosition.y + 0.5 },
      desired: { x: desired.x + 0.5, y: desired.y + 0.5 },
      canTravel,
      snap,
    });
    next = { x: resolved.x - 0.5, y: resolved.y - 0.5 };
  }
  interaction.moved ||= next.x !== dragPosition.x || next.y !== dragPosition.y;
  interaction.intent = desired;
  dragPosition = { tokenId: interaction.tokenId, x: next.x, y: next.y };
  const now = performance.now();
  if (interaction.moved && now - lastMoveSentAt >= 70) {
    lastMoveSentAt = now;
    const tokenId = interaction.tokenId;
    socket.emit('token:mover', { tokenId, x: desired.x, y: desired.y }, (response) => {
      if (response?.ok || interaction?.type !== 'token' || interaction.tokenId !== tokenId) return;
      // Stop a drag the server refused instead of leaving it visually stuck.
      notify(response?.error || 'Movimento não confirmado pelo servidor.', true);
      interaction = null;
      dragPosition = null;
      byId('board').style.cursor = '';
      queueDraw();
    });
  }
  queueDraw();
}

async function finishTokenDrag(cancelled = false) {
  const active = interaction;
  if (!active || active.type !== 'token') return;
  interaction = null;
  byId('board').style.cursor = '';
  const move = active.moved && !cancelled && active.intent
    ? { tokenId: active.tokenId, x: active.intent.x, y: active.intent.y }
    : null;
  if (!move) {
    dragPosition = null;
    queueDraw();
    return;
  }
  const finalDrag = dragPosition;
  try {
    await emitAck('token:mover', move);
  } catch (error) {
    notify(error.message || 'Movimento não confirmado pelo servidor.', true);
  } finally {
    // Keep the predicted position until the server confirms (or refuses) so
    // an intermediate broadcast cannot snap the token backwards.
    if (dragPosition === finalDrag) dragPosition = null;
    queueDraw();
  }
}

byId('board').addEventListener('pointerdown', (event) => {
  if (!roomState) return;
  const point = canvasPoint(event);
  activePointers.set(event.pointerId, point);
  byId('board').setPointerCapture(event.pointerId);
  if (event.pointerType === 'touch' && activePointers.size >= 2) {
    startPinch();
    event.preventDefault();
    return;
  }
  if (rulerActive) {
    if (event.button === 2) {
      cancelRuler();
      event.preventDefault();
      return;
    }
    if (event.button === 0) {
      const start = rulerWorldPoint(point);
      rulerMeasurement = { from: start, to: start, active: true };
      interaction = { type: 'ruler', pointerId: event.pointerId };
      event.preventDefault();
      return;
    }
  }

  const hit = tokenAt(point);
  const forcedPan = event.button === 1 || (event.button === 0 && spaceHeld);
  const fogBrush = byId('fog-brush').value;
  const isMaster = roomState.mestre?.memberId === roomState.meuMemberId;
  if (isMaster && selectedWallId && ['none', 'selecionar'].includes(wallToolValue())) {
    const wall = (roomState.walls || []).find((item) => item.id === selectedWallId);
    if (wall) {
      const cell = toCellPoint(pointerWorld(point));
      const distance = (target) => Math.hypot(cell.x - target.x, cell.y - target.y);
      const end = distance({ x: wall.x1, y: wall.y1 }) <= 0.4 ? 'start'
        : distance({ x: wall.x2, y: wall.y2 }) <= 0.4 ? 'end' : null;
      if (end) {
        wallHandleDrag = {
          id: wall.id,
          end,
          pointerId: event.pointerId,
          current: end === 'start' ? { x: wall.x1, y: wall.y1 } : { x: wall.x2, y: wall.y2 },
        };
        interaction = { type: 'wall-handle', pointerId: event.pointerId };
        event.preventDefault();
        return;
      }
    }
  }
  if (isMaster && wallToolValue() !== 'none' && event.button === 0) {
    const cell = toCellPoint(pointerWorld(point));
    if (wallToolValue() === 'selecionar') {
      const wall = nearestWall(cell);
      selectedWallId = wall?.id || null;
      updateWallControls();
      queueDraw();
      event.preventDefault();
      return;
    }
    wallDraft = {
      kind: wallToolValue(),
      start: byId('wall-polyline').checked && polylineAnchor ? polylineAnchor : cell,
      current: cell,
    };
    interaction = { type: 'wall-draw', pointerId: event.pointerId };
    byId('board').style.cursor = 'crosshair';
    queueDraw();
    event.preventDefault();
    return;
  }
  if (isMaster && fogBrush !== 'none' && event.button === 0) {
    interaction = { type: 'fog-paint', pointerId: event.pointerId, lastCell: null };
    byId('board').style.cursor = 'crosshair';
    paintFogAt(point);
    queueDraw();
    event.preventDefault();
    return;
  }
  if (event.pointerType === 'touch') touchStart = { x: point.x, y: point.y, at: Date.now(), pointerId: event.pointerId };
  if (!hit && event.button === 0) {
    const cell = toCellPoint(pointerWorld(point));
    const instance = handoutInstanceAt(cell);
    if (instance) {
      selectedHandoutInstanceId = instance.id;
      // Handouts follow the global token rule: anyone moves a visible,
      // unlocked instance; only the Master administers content/lock/visibility.
      const movable = isMaster || (!instance.locked && !instance.hidden);
      if (movable) {
        const corner = { x: instance.x + instance.width, y: instance.y + instance.height };
        const resizing = Math.hypot(cell.x - corner.x, cell.y - corner.y) <= 0.6;
        handoutDrag = {
          instanceId: instance.id,
          mode: resizing ? 'resize' : 'move',
          startX: cell.x,
          startY: cell.y,
          x: instance.x,
          y: instance.y,
          width: instance.width,
          height: instance.height,
          aspect: instance.width / instance.height,
          anchorX: cell.x,
          anchorY: cell.y,
          moved: false,
          lastPoint: point,
        };
        interaction = { type: 'handout', pointerId: event.pointerId };
        queueDraw();
      } else {
        showHandoutActions(instance, point);
      }
      event.preventDefault();
      return;
    }
  }
  if (event.pointerType !== 'touch' && forcedPan) {
    interaction = { type: 'pan', pointerId: event.pointerId, lastPoint: point };
    byId('board').style.cursor = 'grabbing';
  } else if (hit) {
    selectedTokenId = hit.id;
    updateTokenControls(hit, true);
    // Moving is not editing: any participant may move a visible, unlocked
    // token. Ownership only matters for the edit controls.
    if (event.button === 0 && (isMaster || !hit.locked)) beginTokenDrag(hit, point, event.pointerId);
    else interaction = { type: 'blocked', pointerId: event.pointerId };
  } else {
    selectedTokenId = null;
    updateTokenControls(null);
    interaction = { type: 'pan', pointerId: event.pointerId, lastPoint: point };
    byId('board').style.cursor = 'grabbing';
  }
  queueDraw();
  event.preventDefault();
});

byId('board').addEventListener('pointermove', (event) => {
  const point = canvasPoint(event);
  lastPointerCell = toCellPoint(pointerWorld(point));
  if (!interaction && roomState && (isMasterView() ? ['none', 'selecionar'].includes(wallToolValue()) : true)) {
    updateDoorHover(point);
  } else if (interaction) {
    hoveredDoorId = null;
    byId('door-tooltip').hidden = true;
  }
  if (activePointers.has(event.pointerId)) activePointers.set(event.pointerId, point);
  if (interaction?.type === 'pinch' && interaction.pointerIds.includes(event.pointerId)) {
    const first = activePointers.get(interaction.pointerIds[0]);
    const second = activePointers.get(interaction.pointerIds[1]);
    if (!first || !second) return;
    const midpoint = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
    const distance = Math.max(Math.hypot(first.x - second.x, first.y - second.y), 1);
    const limits = currentCameraLimits();
    const zoom = Math.max(limits.minZoom, Math.min(limits.maxZoom, interaction.startZoom * distance / interaction.startDistance));
    camera = { zoom, x: midpoint.x - interaction.anchor.x * zoom, y: midpoint.y - interaction.anchor.y * zoom };
    updateZoomLevel();
    queueDraw();
    return;
  }
  if (interaction?.pointerId !== event.pointerId) return;
  if (interaction.type === 'ruler') {
    if (rulerMeasurement) {
      rulerMeasurement.to = rulerWorldPoint(point);
      queueDraw();
    }
    return;
  }
  if (interaction.type === 'wall-draw') {
    if (!wallDraft) return;
    const cell = toCellPoint(pointerWorld(point));
    wallDraft.current = byId('wall-ortho').checked ? wallTools.applyOrtho(wallDraft.start, cell) : cell;
    queueDraw();
    return;
  }
  if (interaction.type === 'wall-handle') {
    if (wallHandleDrag) {
      wallHandleDrag.current = toCellPoint(pointerWorld(point));
      queueDraw();
    }
    return;
  }
  if (interaction.type === 'handout') {
    if (!handoutDrag) return;
    const cell = toCellPoint(pointerWorld(point));
    const dx = cell.x - handoutDrag.startX;
    const dy = cell.y - handoutDrag.startY;
    if (Math.hypot(cell.x - handoutDrag.anchorX, cell.y - handoutDrag.anchorY) > 0.05) handoutDrag.moved = true;
    handoutDrag.lastPoint = point;
    if (handoutDrag.mode === 'move') {
      handoutDrag.x = Math.max(0, Math.min(201 - handoutDrag.width, handoutDrag.x + dx));
      handoutDrag.y = Math.max(0, Math.min(201 - handoutDrag.height, handoutDrag.y + dy));
    } else {
      const width = Math.max(1, Math.min(50, handoutDrag.width + dx));
      const height = Math.max(1, Math.min(50, width / (handoutDrag.aspect || 1)));
      handoutDrag.width = Math.round(width * 100) / 100;
      handoutDrag.height = Math.round(height * 100) / 100;
    }
    handoutDrag.startX = cell.x;
    handoutDrag.startY = cell.y;
    queueDraw();
    return;
  }
  if (interaction.type === 'token') return updateTokenDrag(point);
  if (interaction.type === 'fog-paint') return paintFogAt(point);
  if (interaction.type === 'pan') {
    camera = boardCamera.panBy(camera, point.x - interaction.lastPoint.x, point.y - interaction.lastPoint.y);
    interaction.lastPoint = point;
    cameraCentered = true;
    queueDraw();
  }
});

function endPointer(event, cancelled = false) {
  if (event) activePointers.delete(event.pointerId);
  if (event?.pointerType === 'touch' && touchStart && touchStart.pointerId === event.pointerId) {
    const point = canvasPoint(event);
    const moved = Math.hypot(point.x - touchStart.x, point.y - touchStart.y);
    const duration = Date.now() - touchStart.at;
    if (moved < 12 && duration < 350) {
      const door = doorUnderPoint(point);
      if (door) {
        const now = Date.now();
        if (lastTouchTap && lastTouchTap.doorId === door.id && now - lastTouchTap.at < 400) {
          lastTouchTap = null;
          interactWithDoor(door, 'tap');
        } else {
          lastTouchTap = { doorId: door.id, at: now };
        }
      }
    }
    touchStart = null;
  }
  if (interaction?.type === 'pinch') {
    if (activePointers.size === 1) {
      const [pointerId, point] = activePointers.entries().next().value;
      interaction = { type: 'pan', pointerId, lastPoint: point };
    } else if (!activePointers.size) interaction = null;
    queueDraw();
    return;
  }
  if (interaction?.pointerId !== event?.pointerId) return;
  if (interaction.type === 'ruler') {
    if (rulerMeasurement) rulerMeasurement.active = false;
    interaction = null;
    byId('board').style.cursor = rulerActive ? 'crosshair' : '';
    queueDraw();
    return;
  }
  if (interaction.type === 'token') void finishTokenDrag(cancelled);
  else if (interaction.type === 'wall-draw') {
    if (cancelled) wallDraft = null;
    else {
      if (wallDraft && event) {
        const cell = toCellPoint(pointerWorld(canvasPoint(event)));
        wallDraft.current = byId('wall-ortho').checked ? wallTools.applyOrtho(wallDraft.start, cell) : cell;
      }
      void finishWallDraft();
    }
    interaction = null;
    byId('board').style.cursor = wallToolValue() === 'none' ? '' : 'crosshair';
    queueDraw();
  } else if (interaction.type === 'wall-handle') {
    const drag = wallHandleDrag;
    wallHandleDrag = null;
    interaction = null;
    if (drag && !cancelled) {
      const geometry = drag.end === 'start'
        ? { x1: drag.current.x, y1: drag.current.y }
        : { x2: drag.current.x, y2: drag.current.y };
      emitAck('paredes:atualizar', { id: drag.id, ...geometry }).catch((error) => notify(error.message, true));
    }
    queueDraw();
  } else if (interaction.type === 'handout') {
    const drag = handoutDrag;
    handoutDrag = null;
    interaction = null;
    if (drag && !cancelled && drag.moved) {
      emitAck('handout:instancia:atualizar', {
        instanceId: drag.instanceId, x: drag.x, y: drag.y, width: drag.width, height: drag.height,
      }).catch((error) => notify(error.message, true));
    } else if (drag && !cancelled) {
      // A click without movement keeps the existing actions menu.
      const instance = (roomState?.handoutInstances || []).find((item) => item.id === drag.instanceId);
      if (instance) showHandoutActions(instance, drag.lastPoint);
    }
    queueDraw();
  } else {
    if (interaction.type === 'fog-paint') flushFogQueue();
    interaction = null;
    byId('board').style.cursor = '';
    queueDraw();
  }
}
byId('board').addEventListener('pointerup', (event) => endPointer(event));
byId('board').addEventListener('pointercancel', (event) => endPointer(event, true));
byId('board').addEventListener('lostpointercapture', (event) => endPointer(event, true));
byId('board').addEventListener('dblclick', (event) => {
  if (!roomState) return;
  if (isMasterView() && !['none', 'selecionar'].includes(wallToolValue())) return;
  const door = doorUnderPoint(canvasPoint(event));
  if (!door) return;
  event.preventDefault();
  interactWithDoor(door, 'dblclick');
});
byId('board').addEventListener('pointerleave', () => {
  hoveredDoorId = null;
  byId('door-tooltip').hidden = true;
  byId('board').style.cursor = rulerActive ? 'crosshair' : '';
});
byId('board').addEventListener('contextmenu', (event) => {
  if (!rulerActive) return;
  event.preventDefault();
  cancelRuler();
});
function queueRotationSend(tokenId) {
  if (rotationSends.has(tokenId)) clearTimeout(rotationSends.get(tokenId));
  rotationSends.set(tokenId, window.setTimeout(async () => {
    rotationSends.delete(tokenId);
    const value = rotationPreviews.get(tokenId);
    if (value === undefined || !socket.connected) return;
    try {
      await emitAck('token:atualizar', { tokenId, rotation: value });
    } catch (error) {
      if (rotationPreviews.get(tokenId) === value) rotationPreviews.delete(tokenId);
      queueDraw();
      notify(error.message, true);
    }
  }, 180));
}

window.addEventListener('keydown', (event) => {
  if (event.key === 'Control') ctrlHeld = true;
  else if (event.key === 'Meta') metaHeld = true;
});
window.addEventListener('keyup', (event) => {
  if (event.key === 'Control') ctrlHeld = false;
  else if (event.key === 'Meta') metaHeld = false;
});
window.addEventListener('blur', () => { ctrlHeld = false; metaHeld = false; });

byId('board').addEventListener('wheel', (event) => {
  event.preventDefault();
  const point = canvasPoint(event);
  const modifierKey = event.ctrlKey || event.metaKey;
  // Pinch on a trackpad is a wheel event with ctrlKey, but the Ctrl key is not
  // physically held. It must keep zooming instead of editing grid/token.
  if (mapControls.isPinchWheel({ ctrlKey: modifierKey, modifierHeld: ctrlHeld || metaHeld })) {
    zoomBy(Math.exp(-event.deltaY * 0.0015), point);
    return;
  }
  const selected = roomState?.tokens.find((token) => token.id === selectedTokenId);
  const isMaster = roomState?.mestre?.memberId === roomState?.meuMemberId;
  const tokenEditable = Boolean(selected && ownedByMe(selected) && (isMaster || !selected.locked));
  const hit = selected ? tokenAt(point) : null;
  const action = mapControls.wheelAction({
    ctrlKey: modifierKey,
    canEditGrid: isMaster,
    tokenTarget: Boolean(selected && hit && hit.id === selected.id),
    tokenSelected: Boolean(selected),
    tokenEditable,
  });
  const direction = event.deltaY < 0 ? 1 : -1;
  if (action === 'grid') {
    adjustGridSize(direction);
    return;
  }
  if (action === 'token') {
    adjustTokenSize(selected, direction);
    return;
  }
  if (action === 'rotate') {
    const step = event.deltaY < 0 ? -5 : 5;
    const next = ((tokenRotation(selected) + step) % 360 + 360) % 360;
    rotationPreviews.set(selected.id, Math.round(next * 100) / 100);
    queueDraw();
    queueRotationSend(selected.id);
    return;
  }
  zoomBy(Math.exp(-event.deltaY * 0.0015), point);
}, { passive: false });

byId('zoom-in').addEventListener('click', () => zoomBy(1.2));
byId('zoom-out').addEventListener('click', () => zoomBy(1 / 1.2));
byId('zoom-reset').addEventListener('click', () => centerCamera());
byId('grid-size').addEventListener('input', () => {
  if (!isMasterView()) return;
  queueGridSize(Number(byId('grid-size').value));
});
byId('grid-size').addEventListener('wheel', (event) => {
  if (!isMasterView()) return;
  event.preventDefault();
  adjustGridSize(event.deltaY < 0 ? 1 : -1);
}, { passive: false });
byId('ruler-toggle').addEventListener('click', () => toggleRuler());
byId('ruler-meters').addEventListener('input', () => { saveRulerPrefs(); queueDraw(); });
byId('ruler-unit').addEventListener('input', () => { saveRulerPrefs(); queueDraw(); });
window.addEventListener('keydown', (event) => {
  if (event.code !== 'Space' || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/u.test(document.activeElement?.tagName || '')) return;
  spaceHeld = true;
  if (byId('table-screen').hidden) return;
  event.preventDefault();
});
async function toggleSelectedLantern() {
  if (!roomState) return;
  const token = roomState.tokens.find((item) => item.id === selectedTokenId);
  if (!token || !ownedByMe(token)) return;
  const isMaster = roomState.mestre?.memberId === roomState.meuMemberId;
  if (!isMaster && token.locked) return;
  try { await emitAck('token:atualizar', { tokenId: token.id, lantern: token.lantern !== true }); }
  catch (error) { notify(error.message, true); }
}

window.addEventListener('keyup', (event) => { if (event.code === 'Space') spaceHeld = false; });
window.addEventListener('blur', () => { spaceHeld = false; });
function isTypingTarget(target) {
  if (!target) return false;
  if (target.isContentEditable) return true;
  if (target.tagName === 'TEXTAREA') return true;
  if (target.tagName !== 'INPUT') return false;
  const type = (target.type || 'text').toLowerCase();
  return ['text', 'search', 'password', 'email', 'number', 'tel', 'url', 'date', 'datetime-local', 'month', 'week', 'time'].includes(type);
}

function clampMapPoint(point) {
  return { x: Math.max(0, Math.min(201, point.x)), y: Math.max(0, Math.min(201, point.y)) };
}

function assetIdFromUrl(value) {
  const match = /^\/assets\/[A-Z0-9]+\/([a-f0-9]{64})\?/u.exec(value || '');
  return match ? match[1] : null;
}

function copySelection() {
  const wall = (roomState?.walls || []).find((item) => item.id === selectedWallId);
  if (wall) {
    clipboard = { type: 'wall', data: { ...wall } };
    notify(wall.kind === 'porta' ? 'Porta copiada.' : 'Parede copiada.');
    return true;
  }
  const token = roomState?.tokens.find((item) => item.id === selectedTokenId);
  if (token) {
    clipboard = { type: 'token', data: { ...token } };
    notify('Token copiado.');
    return true;
  }
  return false;
}

async function pasteClipboard() {
  if (!clipboard) return;
  try {
    if (clipboard.type === 'wall') {
      if (!isMasterView()) return;
      const source = clipboard.data;
      const target = lastPointerCell
        ? clampMapPoint(lastPointerCell)
        : clampMapPoint({ x: (source.x1 + source.x2) / 2 + 1, y: (source.y1 + source.y2) / 2 + 1 });
      const dx = target.x - (source.x1 + source.x2) / 2;
      const dy = target.y - (source.y1 + source.y2) / 2;
      const result = await emitAck('paredes:adicionar', {
        kind: source.kind,
        x1: source.x1 + dx, y1: source.y1 + dy, x2: source.x2 + dx, y2: source.y2 + dy,
        thickness: source.thickness, open: source.open === true,
        hinge: source.hinge, openDirection: source.openDirection, openAngle: source.openAngle,
      });
      selectedWallId = result.wallId;
      updateWallControls();
      notify('Elemento colado.');
    } else {
      const source = clipboard.data;
      const point = lastPointerCell
        ? clampMapPoint({ x: lastPointerCell.x - 0.5, y: lastPointerCell.y - 0.5 })
        : clampMapPoint({ x: source.x + 1, y: source.y + 1 });
      const created = await emitAck('token:add', {
        name: source.name, color: source.color, size: source.size, x: point.x, y: point.y,
      });
      const isMaster = isMasterView();
      const sourceAsset = assetIdFromUrl(source.image);
      await emitAck('token:atualizar', {
        tokenId: created.tokenId,
        renderMode: source.renderMode, rotation: source.rotation, flipX: source.flipX, opacity: source.opacity,
        showName: source.showName, borderColor: source.borderColor, borderWidth: source.borderWidth,
        ...(sourceAsset ? { imageAsset: sourceAsset } : source.image?.startsWith('data:') ? { image: source.image } : {}),
        ...(isMaster ? {
          locked: source.locked, lantern: source.lantern,
          lanternRadius: source.lanternRadius, lanternAngle: source.lanternAngle,
        } : {}),
      }).catch((error) => notify(error.message, true));
      selectedTokenId = created.tokenId;
      updateTokenControls(roomState?.tokens.find((token) => token.id === created.tokenId), true);
      notify('Token colado.');
    }
  } catch (error) { notify(error.message, true); }
}

async function deleteSelection() {
  const wall = (roomState?.walls || []).find((item) => item.id === selectedWallId);
  if (wall && isMasterView()) {
    try {
      await emitAck('paredes:remover', { id: wall.id });
      selectedWallId = null;
      updateWallControls();
    } catch (error) { notify(error.message, true); }
    return;
  }
  const token = roomState?.tokens.find((item) => item.id === selectedTokenId);
  if (token && ownedByMe(token)) {
    try {
      await emitAck('token:remover', { tokenId: token.id });
      selectedTokenId = null;
      updateTokenControls(null);
    } catch (error) { notify(error.message, true); }
  }
}

async function undoEdit() {
  if (!isMasterView()) return;
  try { await emitAck('historico:desfazer', {}); } catch (error) { notify(error.message, true); }
}

async function redoEdit() {
  if (!isMasterView()) return;
  try { await emitAck('historico:refazer', {}); } catch (error) { notify(error.message, true); }
}

function showToolPopup(message) {
  const popup = byId('tool-popup');
  if (!popup) return;
  popup.textContent = message;
  popup.hidden = false;
  clearTimeout(showToolPopup.timer);
  showToolPopup.timer = setTimeout(() => { popup.hidden = true; }, 1800);
}

function applyToolShortcut(action) {
  if (action === 'ortho') {
    const box = byId('wall-ortho');
    box.checked = !box.checked;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    showToolPopup(`Desenho ortogonal: ${box.checked ? 'ATIVADO' : 'DESATIVADO'}`);
    return;
  }
  if (action === 'walls' || action === 'doors') {
    const select = byId('wall-tool');
    select.value = action === 'walls' ? 'parede' : 'porta';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    showToolPopup(action === 'walls' ? 'Ferramenta de paredes ativada' : 'Ferramenta de portas ativada');
    return;
  }
  if (action === 'continuous') {
    const box = byId('wall-polyline');
    box.checked = !box.checked;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    showToolPopup(`Desenho contínuo: ${box.checked ? 'ATIVADO' : 'DESATIVADO'}`);
  }
}

window.addEventListener('keydown', (event) => {
  if (byId('table-screen').hidden) return;
  if (isTypingTarget(event.target)) return;
  const action = editorShortcuts?.resolve(event);
  if (!action) return;
  if (action === 'escape') {
    event.preventDefault();
    if (!byId('handout-actions').hidden) {
      byId('handout-actions').hidden = true;
      return;
    }
    if (!byId('handout-viewer').hidden) {
      byId('handout-viewer').hidden = true;
      return;
    }
    if (!byId('handouts-panel').hidden) {
      byId('handouts-panel').hidden = true;
      return;
    }
    if (!byId('characters-panel').hidden) {
      byId('characters-panel').hidden = true;
      return;
    }
    if (rulerMeasurement || rulerActive) {
      if (rulerMeasurement) cancelRuler();
      else toggleRuler(false);
      return;
    }
    polylineAnchor = null;
    selectedWallId = null;
    selectedTokenId = null;
    updateWallControls();
    updateTokenControls(null);
    if (interaction?.type === 'wall-draw') {
      wallDraft = null;
      interaction = null;
    }
    queueDraw();
    return;
  }
  if (action === 'enter') {
    if (wallDraft || polylineAnchor) {
      event.preventDefault();
      wallDraft = null;
      polylineAnchor = null;
      interaction = null;
      byId('board').style.cursor = '';
      queueDraw();
    }
    return;
  }
  if (action === 'delete') {
    event.preventDefault();
    void deleteSelection();
    return;
  }
  if (action === 'copy') { if (copySelection()) event.preventDefault(); return; }
  if (action === 'paste') { event.preventDefault(); void pasteClipboard(); return; }
  if (action === 'undo' || action === 'redo') {
    event.preventDefault();
    if (action === 'undo') void undoEdit();
    else void redoEdit();
    return;
  }
  if (['ortho', 'walls', 'doors', 'continuous'].includes(action)) {
    if (!isMasterView() || event.repeat) return;
    event.preventDefault();
    applyToolShortcut(action);
  }
});
window.addEventListener('keydown', (event) => {
  if (event.code !== 'KeyL' || event.repeat) return;
  if (/^(INPUT|TEXTAREA|SELECT|BUTTON)$/u.test(document.activeElement?.tagName || '') || document.activeElement?.isContentEditable) return;
  if (byId('table-screen').hidden || !roomState) return;
  event.preventDefault();
  void toggleSelectedLantern();
});

byId('join-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button[type=submit]');
  button.disabled = true;
  sessionReplaced = false;
  setJoinStatus('Carregando a mesa…');
  try {
    if (sessionStorage.getItem(sessionKey)) throw new Error('Esta aba já está vinculada a uma sala. Recarregue a página para entrar em outra.');
    const name = byId('join-name').value;
    const roomId = byId('join-room').value;
    const result = await joinWithRecovery({
      name,
      roomId,
      password: byId('join-password').value,
      joinRequestId: pendingJoinRequestId(roomId, name),
    });
    sessionStorage.setItem(sessionKey, result.sessionToken);
    sessionStorage.removeItem(pendingJoinKey);
    socket.auth.sessionToken = result.sessionToken;
    showTable(result.state);
    setJoinStatus('');
  } catch (error) {
    setJoinStatus('');
    notify(error.message, true);
  } finally {
    button.disabled = false;
  }
});

byId('create-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!desktop) return notify('Crie a sala pelo aplicativo desktop.', true);
  const button = byId('create-room-button');
  button.disabled = true;
  try {
    if (!socket.connected) throw new Error('Aguarde a conexão com o servidor antes de criar a sala.');
    const hostTicket = await desktop.requestRoomCreation(socket.id);
    const result = await emitAck('sala:criar', {
      name: byId('master-name').value,
      password: byId('create-password').value,
      hostTicket,
    });
    sessionStorage.setItem(sessionKey, result.sessionToken);
    socket.auth.sessionToken = result.sessionToken;
    showTable(result.state);
    notify(`Sala ${result.roomId} criada. Compartilhe o convite com os jogadores.`);
  } catch (error) {
    notify(error.message || 'Não foi possível criar a sala.', true);
  } finally {
    button.disabled = false;
  }
});

byId('add-token').addEventListener('click', async () => {
  if (!roomState) return;
  const { width, height, cell } = boardSize();
  const center = boardCamera.screenToWorld({ x: width / 2, y: height / 2 }, camera);
  const size = Number(byId('token-size').value);
  const point = boardCamera.cellPoint({ x: center.x / cell - .5, y: center.y / cell - .5 }, roomState.snapToGrid !== false, size);
  try {
    const result = await emitAck('token:add', {
      name: byId('token-name').value,
      color: byId('token-color').value,
      size,
      ...point,
    });
    selectedTokenId = result.tokenId;
    updateTokenControls(roomState.tokens.find((token) => token.id === selectedTokenId), true);
  } catch (error) { notify(error.message, true); }
});

byId('token-update').addEventListener('click', async () => {
  if (!selectedTokenId) return;
  const isMaster = roomState?.mestre?.memberId === roomState?.meuMemberId;
  try {
    await emitAck('token:atualizar', {
      tokenId: selectedTokenId,
      name: byId('token-name').value,
      color: byId('token-color').value,
      size: Number(byId('token-size').value),
      renderMode: byId('token-render-mode').value,
      rotation: Number(byId('token-rotation').value),
      flipX: byId('token-flip-x').checked,
      opacity: Number(byId('token-opacity').value),
      showName: byId('token-show-name').checked,
      borderColor: byId('token-border-color').value,
      borderWidth: Number(byId('token-border-width').value),
      ...(isMaster ? {
        locked: byId('token-locked').checked,
        collision: byId('token-collision').checked,
        lantern: byId('token-lantern').checked,
        lanternRadius: Number(byId('token-lantern-radius').value),
        lanternAngle: Number(byId('token-lantern-angle').value),
        mass: Number(byId('token-mass').value),
      } : {}),
    });
    notify('Token atualizado para todos os participantes.');
  } catch (error) { notify(error.message, true); }
});

byId('token-rotation').addEventListener('input', (event) => {
  byId('token-rotation-value').textContent = `${Number(event.target.value)}°`;
});
byId('token-opacity').addEventListener('input', (event) => {
  byId('token-opacity-value').textContent = `${Math.round(Number(event.target.value) * 100)}%`;
});
byId('token-border-width').addEventListener('input', (event) => {
  byId('token-border-width-value').textContent = `${Number(event.target.value)} px`;
});
byId('token-lantern-radius').addEventListener('input', (event) => {
  const value = Number(event.target.value);
  byId('token-lantern-radius-value').textContent = `${value} célula${value === 1 ? '' : 's'}`;
});
byId('token-lantern-angle').addEventListener('input', (event) => {
  byId('token-lantern-angle-value').textContent = `${Number(event.target.value)}°`;
});
byId('token-lantern-radius').addEventListener('change', (event) => {
  if (!selectedTokenId || !isMasterView()) return;
  emitAck('token:atualizar', { tokenId: selectedTokenId, lanternRadius: Number(event.target.value) })
    .catch((error) => notify(error.message, true));
});
byId('token-lantern-angle').addEventListener('change', (event) => {
  if (!selectedTokenId || !isMasterView()) return;
  emitAck('token:atualizar', { tokenId: selectedTokenId, lanternAngle: Number(event.target.value) })
    .catch((error) => notify(error.message, true));
});

async function changeVisionConfig(input, payload, previousValue) {
  input.disabled = true;
  try {
    await emitAck('visao:configurar', payload);
  } catch (error) {
    if (input.type === 'checkbox') input.checked = previousValue;
    else input.value = String(previousValue);
    syncVisionLabels();
    notify(error.message, true);
  } finally { input.disabled = false; }
}

byId('fog-enabled').addEventListener('change', (event) => {
  void changeVisionConfig(event.target, { fogEnabled: event.target.checked }, roomState?.fog?.enabled === true);
});
byId('mist-enabled').addEventListener('change', (event) => {
  void changeVisionConfig(event.target, { mistEnabled: event.target.checked }, roomState?.mistEnabled === true);
});
byId('fog-color').addEventListener('change', (event) => {
  void changeVisionConfig(event.target, { fogColor: event.target.value }, roomState?.fog?.color || '#000000');
});
byId('fog-opacity').addEventListener('input', syncVisionLabels);
byId('fog-opacity').addEventListener('change', (event) => {
  void changeVisionConfig(event.target, { fogOpacity: Number(event.target.value) }, roomState?.fog?.opacity ?? 1);
});
byId('mist-opacity').addEventListener('input', syncVisionLabels);
byId('mist-opacity').addEventListener('change', (event) => {
  void changeVisionConfig(event.target, { mistOpacity: Number(event.target.value) }, roomState?.mistOpacity ?? 0.3);
});
byId('ambient-mode').addEventListener('change', (event) => {
  void changeVisionConfig(event.target, { ambientMode: event.target.value }, roomState?.ambient?.mode || 'dia');
});
byId('ambient-level').addEventListener('input', syncVisionLabels);
byId('ambient-level').addEventListener('change', (event) => {
  void changeVisionConfig(event.target, { ambientLevel: Number(event.target.value) }, roomState?.ambient?.level ?? 1);
});
byId('clear-fog').addEventListener('click', async () => {
  try {
    await emitAck('visao:fog:limpar', {});
    notify('Fog of War limpo para todos os participantes.');
  } catch (error) { notify(error.message, true); }
});
byId('fog-brush').addEventListener('change', () => {
  const brush = byId('fog-brush').value;
  if (brush !== 'none') byId('wall-tool').value = 'none';
  byId('board').style.cursor = brush === 'none' ? '' : 'crosshair';
});
byId('wall-tool').addEventListener('change', () => {
  const tool = wallToolValue();
  if (tool !== 'none') byId('fog-brush').value = 'none';
  polylineAnchor = null;
  byId('board').style.cursor = tool === 'none' ? '' : 'crosshair';
  queueDraw();
});
byId('wall-polyline').addEventListener('change', (event) => {
  if (!event.target.checked) polylineAnchor = null;
});
byId('wall-thickness').addEventListener('input', (event) => {
  byId('wall-thickness-value').textContent = Number(event.target.value).toFixed(2);
});
byId('wall-thickness').addEventListener('change', async (event) => {
  if (!selectedWallId) return;
  try { await emitAck('paredes:atualizar', { id: selectedWallId, thickness: Number(event.target.value) }); }
  catch (error) { notify(error.message, true); }
});
byId('wall-delete').addEventListener('click', async () => {
  if (!selectedWallId) return;
  try {
    await emitAck('paredes:remover', { id: selectedWallId });
    selectedWallId = null;
    updateWallControls();
  } catch (error) { notify(error.message, true); }
});
byId('door-toggle').addEventListener('click', () => {
  const wall = (roomState?.walls || []).find((item) => item.id === selectedWallId);
  if (wall) void toggleDoor(wall);
});
async function updateSelectedDoor(payload) {
  if (!selectedWallId) return;
  try { await emitAck('paredes:atualizar', { id: selectedWallId, ...payload }); }
  catch (error) { notify(error.message, true); }
}
byId('door-hinge').addEventListener('change', (event) => { void updateSelectedDoor({ hinge: event.target.value }); });
byId('door-direction').addEventListener('change', (event) => { void updateSelectedDoor({ openDirection: Number(event.target.value) }); });
byId('door-angle').addEventListener('input', (event) => {
  byId('door-angle-value').textContent = `${Number(event.target.value)}°`;
});
byId('door-angle').addEventListener('change', (event) => { void updateSelectedDoor({ openAngle: Number(event.target.value) }); });
byId('walls-undo').addEventListener('click', async () => {
  try { await emitAck('historico:desfazer', {}); } catch (error) { notify(error.message, true); }
});
byId('walls-redo').addEventListener('click', async () => {
  try { await emitAck('historico:refazer', {}); } catch (error) { notify(error.message, true); }
});
byId('doors-interactive').addEventListener('change', async (event) => {
  try { await emitAck('portas:interativas', { enabled: event.target.checked }); }
  catch (error) { event.target.checked = !event.target.checked; notify(error.message, true); }
});
function buildShortcutsPanel() {
  const content = byId('shortcuts-content');
  if (!content || !editorShortcuts) return;
  content.replaceChildren();
  for (const category of editorShortcuts.CATEGORIES) {
    const entries = editorShortcuts.SHORTCUTS.filter((shortcut) => shortcut.category === category);
    if (!entries.length) continue;
    const section = document.createElement('section');
    const heading = document.createElement('h3');
    heading.textContent = category;
    const list = document.createElement('dl');
    for (const entry of entries) {
      const term = document.createElement('dt');
      const key = document.createElement('kbd');
      key.textContent = entry.keys;
      term.append(key);
      const description = document.createElement('dd');
      description.textContent = entry.description;
      list.append(term, description);
    }
    section.append(heading, list);
    content.append(section);
  }
}

function toggleShortcutsPanel(force) {
  const panel = byId('shortcuts-panel');
  const show = force === undefined ? panel.hidden : force;
  panel.hidden = !show;
  byId('shortcuts-help').setAttribute('aria-expanded', String(show));
}

buildShortcutsPanel();
byId('shortcuts-help').addEventListener('click', () => toggleShortcutsPanel());
byId('shortcuts-close').addEventListener('click', () => toggleShortcutsPanel(false));
document.addEventListener('pointerdown', (event) => {
  const panel = byId('shortcuts-panel');
  if (panel.hidden) return;
  if (panel.contains(event.target) || byId('shortcuts-help').contains(event.target)) return;
  toggleShortcutsPanel(false);
});
// Capture phase: Escape closes the panel without cancelling the drawing.
window.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || byId('shortcuts-panel').hidden) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  toggleShortcutsPanel(false);
}, true);

byId('token-image-button').addEventListener('click', () => byId('token-image-file').click());
byId('token-image-file').addEventListener('change', (event) => {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file || !selectedTokenId) return;
  if (file.size > MAX_IMAGE_BYTES) return notify('A imagem do token deve ter no máximo 20 MiB.', true);
  if (!['image/png', 'image/jpeg', 'image/webp', 'image/gif'].includes(file.type)) return notify('Use uma imagem PNG, JPEG, WebP ou GIF.', true);
  const reader = new FileReader();
  reader.onerror = () => notify('Não foi possível ler a imagem do token.', true);
  reader.onload = async () => {
    try {
      await emitAck('token:atualizar', { tokenId: selectedTokenId, image: reader.result });
      const probe = new Image();
      probe.src = reader.result;
      await probe.decode().catch(() => {});
      const aspect = probe.naturalWidth / probe.naturalHeight;
      const hint = aspect && (aspect < 0.8 || aspect > 1.25) && byId('token-render-mode').value === 'circle'
        ? ' Imagem não quadrada: use Exibição → Corpo inteiro para não cortar.' : '';
      notify(`Imagem do token atualizada para todos os participantes.${hint}`);
    } catch (error) { notify(error.message, true); }
  };
  reader.readAsDataURL(file);
});

byId('movement-mode').addEventListener('change', async (event) => {
  const snapToGrid = event.target.value === 'snap';
  try {
    await emitAck('mapa:modo', { snapToGrid });
    notify(snapToGrid ? 'Movimento com snap à grade ativado.' : 'Movimento livre ativado.');
  } catch (error) {
    event.target.value = roomState?.snapToGrid === false ? 'free' : 'snap';
    notify(error.message, true);
  }
});

byId('save-acm').addEventListener('click', async () => {
  if (!desktop || !roomState) return;
  try {
    const result = await desktop.saveAcm(socket.id);
    if (!result.canceled) notify(`Mesa salva em ${result.fileName}.`);
  } catch (error) { notify(error.message || 'Não foi possível salvar o arquivo ACM.', true); }
});

byId('load-acm').addEventListener('click', async () => {
  if (!desktop || !roomState) return;
  try {
    const result = await desktop.loadAcm(socket.id);
    if (result.loaded) {
      showTable(result.state);
      notify(`Mesa carregada de ${result.fileName} e sincronizada com os participantes.`);
    }
  } catch (error) { notify(error.message || 'O arquivo ACM não pôde ser validado; a mesa atual foi mantida.', true); }
});

byId('dice-method').addEventListener('change', async (event) => {
  const method = event.target.value;
  try {
    await emitAck('dados:metodo', { method });
    roomState.diceMethod = method;
    dicePanelStateKey = '';
    renderDicePanel();
  } catch (error) {
    event.target.value = roomState?.diceMethod || 'escrita';
    notify(error.message, true);
  }
});

byId('dice-add-button').addEventListener('click', () => {
  resetDiceButtonForm();
  byId('dice-button-enabled').checked = true;
  byId('dice-button-form').hidden = false;
  byId('dice-button-name').focus();
});

byId('dice-cancel-button').addEventListener('click', resetDiceButtonForm);
byId('dice-button-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await emitAck('dados:botao:salvar', {
      ...(editingDiceButtonId ? { id: editingDiceButtonId } : {}),
      name: byId('dice-button-name').value,
      formula: byId('dice-button-formula').value,
      description: byId('dice-button-description').value,
      enabled: byId('dice-button-enabled').checked,
    });
    resetDiceButtonForm();
    notify('Botão de rolagem salvo e sincronizado com a mesa.');
  } catch (error) { notify(error.message, true); }
});

byId('toggle-lantern').addEventListener('click', () => { void toggleSelectedLantern(); });
byId('remove-token').addEventListener('click', async () => {  if (!selectedTokenId) return;
  try {
    await emitAck('token:remover', { tokenId: selectedTokenId });
    selectedTokenId = null;
    byId('remove-token').disabled = true;
  } catch (error) { notify(error.message, true); }
});

byId('background-button').addEventListener('click', () => byId('background-file').click());
byId('remove-background').addEventListener('click', async () => {
  try { await emitAck('fundo:remover', {}); notify('Fundo removido da mesa.'); }
  catch (error) { notify(error.message, true); }
});
byId('background-file').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;
  if (file.size > MAX_IMAGE_BYTES) return notify('A imagem deve ter no máximo 20 MiB.', true);
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return notify('Use uma imagem PNG, JPEG ou WebP.', true);
  const reader = new FileReader();
  reader.onerror = () => notify('Não foi possível ler o arquivo.', true);
  reader.onload = async () => {
    try { await emitAck('fundo:definir', { dataUrl: reader.result }); }
    catch (error) { notify(error.message, true); }
  };
  reader.readAsDataURL(file);
  event.target.value = '';
});

byId('chat-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = byId('chat-input');
  const message = input.value;
  try {
    const response = await emitAck('chat', { message });
    if (/^\/r(?:\s|$)/iu.test(message)) showDicePopup({ label: 'Rolagem', groups: response.grupos, total: response.total });
    input.value = '';
    input.focus();
  } catch (error) { notify(error.message, true); }
});

function inviteUrl(publicFirst = true) {
  if (!roomState) return '';
  const base = publicFirst && connectionInfo?.linkPublico ? connectionInfo.linkPublico : connectionInfo?.linkLocal || window.location.origin;
  return inviteUrlTools.createInviteUrl(base, window.location.href, roomState.id);
}

async function copyText(text) {
  if (typeof navigator.clipboard?.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch { /* Continue to the platform/browser fallbacks. */ }
  }
  if (desktop?.copyText) {
    await desktop.copyText(text);
    return;
  }
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.style.position = 'fixed';
  field.style.left = '-9999px';
  document.body.append(field);
  field.select();
  field.setSelectionRange(0, field.value.length);
  let copied = false;
  try { copied = document.execCommand('copy'); }
  finally { field.remove(); }
  if (!copied) throw new Error('O navegador recusou a cópia. Verifique a permissão da área de transferência.');
}

function renderShareButtons() {
  const publicAvailable = Boolean(connectionInfo?.linkPublico);
  const button = byId('tunnel-toggle');
  if (button && desktop && roomState?.mestre?.memberId === roomState?.meuMemberId) {
    const state = connectionInfo?.statusTunel?.status;
    button.hidden = false;
    button.disabled = state === 'starting';
    button.textContent = publicAvailable ? 'Desativar link público' : state === 'starting' ? 'Iniciando túnel…' : 'Ativar link público';
  }
}

byId('copy-room-link').addEventListener('click', async () => {
  const text = inviteUrl(true);
  try {
    if (!text) throw new Error('Entre em uma sala antes de copiar o convite.');
    await copyText(text);
    notify(connectionInfo?.linkPublico ? 'Convite público copiado.' : 'Convite local copiado. Ative o túnel para compartilhar pela internet.');
  } catch (error) {
    notify(`Não foi possível copiar o convite. ${error.message || 'Tente novamente.'} Link: ${text || 'indisponível'}`, true);
  }
});

byId('whatsapp-share').addEventListener('click', async () => {
  if (!connectionInfo?.linkPublico) return notify('Ative o link público antes de compartilhar pelo WhatsApp.', true);
  const link = inviteUrl(true);
  const message = `Entre na minha mesa de RPG no VTT Dinâmico: ${link}`;
  try {
    if (desktop) await desktop.shareWhatsApp(message);
    else window.open(`https://wa.me/?text=${encodeURIComponent(message)}`, '_blank', 'noopener,noreferrer');
  } catch (error) { notify(error.message || 'Não foi possível abrir o WhatsApp.', true); }
});

if (desktop) byId('open-logs').hidden = false;
byId('open-logs').addEventListener('click', async () => {
  try { await desktop.openLogs(); }
  catch (error) { notify(error.message || 'Não foi possível abrir a pasta de logs.', true); }
});

byId('tunnel-toggle').addEventListener('click', async () => {
  if (!desktop) return;
  const enabled = !connectionInfo?.linkPublico;
  byId('tunnel-toggle').disabled = true;
  byId('tunnel-toggle').textContent = enabled ? 'Iniciando túnel…' : 'Desativando…';
  try {
    updateConnection(await desktop.setTunnelEnabled(enabled));
    if (enabled && !connectionInfo?.linkPublico) notify(connectionInfo?.statusTunel?.error || 'Túnel indisponível. O link local continua ativo.', true);
  } catch (error) { notify(error.message, true); }
  finally { renderShareButtons(); }
});

byId('back-to-lobby').addEventListener('click', () => {
  emitAck('sala:sair', {}).then((result) => {
    releaseAllTokenAnimations();
    sessionStorage.removeItem(sessionKey);
    socket.auth.sessionToken = undefined;
    roomState = null;
    selectedTokenId = null;
    byId('table-screen').hidden = true;
    byId('lobby-screen').hidden = false;
    notify(result.encerrada ? 'Sala encerrada.' : 'Você saiu da sala.');
  }).catch((error) => notify(error.message, true));
});

async function toggleMobileGameMode() {
  const enabled = !document.body.classList.contains('mobile-game');
  document.body.classList.toggle('mobile-game', enabled);
  byId('mobile-game-toggle').textContent = enabled ? 'Sair do Modo de Jogo' : 'Modo de Jogo';
  try {
    if (enabled) {
      // Both APIs require this user gesture; failures fall back to the CSS.
      await document.documentElement.requestFullscreen?.();
      await screen.orientation?.lock?.('landscape');
    } else {
      screen.orientation?.unlock?.();
      if (document.fullscreenElement) await document.exitFullscreen();
    }
  } catch {
    // Fullscreen/orientation lock unavailable: the responsive layout remains.
  }
  queueDraw();
}
byId('mobile-game-toggle').addEventListener('click', toggleMobileGameMode);
document.addEventListener('fullscreenchange', () => queueDraw());
window.addEventListener('orientationchange', () => queueDraw());

byId('theme-toggle').addEventListener('click', () => {
  const next = document.body.dataset.theme === 'dark' ? 'light' : 'dark';
  document.body.dataset.theme = next;
  localStorage.setItem('vtt.theme', next);
  drawBoard();
});

const savedTheme = localStorage.getItem('vtt.theme');
if (savedTheme === 'light' || savedTheme === 'dark') document.body.dataset.theme = savedTheme;

function updateTransportBadge() {
  if (!socket.connected) return;
  const transport = connectionStatus.transportName(socket.io?.engine?.transport?.name);
  setConnectionBadge(transport ? `Conectado · ${transport}` : 'Conectado', true);
  renderDiagnostics();
}

let measuredRtt = null;
let diagnosticsTimer = null;

function renderDiagnostics() {
  if (!byId('diag-tunnel')) return;
  const tunnelState = connectionInfo?.statusTunel || {};
  const data = connectionInfo?.metricas;
  const transport = connectionStatus.transportName(socket.io?.engine?.transport?.name) || 'conectando';
  byId('diag-tunnel').textContent = `${tunnelState.provider || '—'} · ${tunnelState.status || '—'}`;
  byId('diag-transport').textContent = transport;
  // Only a real measured round trip is shown; never an estimated value.
  byId('diag-rtt').textContent = measuredRtt === null ? 'indisponível' : `${measuredRtt} ms (medido)`;
  byId('diag-health').textContent = tunnelState.lastCheckAt
    ? new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(tunnelState.lastCheckAt))
    : '—';
  byId('diag-deltas').textContent = String(data?.deltas?.count ?? 0);
  byId('diag-delta-avg').textContent = `${data?.deltas?.avgBytes ?? 0} B`;
  byId('diag-snapshots').textContent = String(data?.snapshots?.count ?? 0);
  byId('diag-snapshot-last').textContent = `${data?.snapshots?.last?.bytes ?? 0} B`;
  byId('diag-failures').textContent = String((tunnelState.consecutiveFailures || 0) + (data?.transportFailures || 0));
  const logs = connectionInfo?.logs;
  byId('diag-logger').textContent = logs
    ? (logs.enabled ? `ativo · ${logs.directory}` : `inativo${logs.error ? ` · ${logs.error}` : ''}`)
    : 'indisponível';
}

async function measureRoundTrip() {
  if (!socket.connected) {
    measuredRtt = null;
    renderDiagnostics();
    return;
  }
  const startedAt = performance.now();
  try {
    await emitAck('diagnostico:ping', {}, { timeoutMs: 5000 });
    measuredRtt = Math.round(performance.now() - startedAt);
  } catch {
    measuredRtt = null;
  }
  renderDiagnostics();
}

byId('diagnostics-panel').addEventListener('toggle', (event) => {
  clearInterval(diagnosticsTimer);
  diagnosticsTimer = null;
  if (!event.target.open) return;
  // On-demand refresh: only while the panel is open, never per movement.
  void refreshConnection().then(renderDiagnostics);
  void measureRoundTrip();
  diagnosticsTimer = setInterval(() => {
    void refreshConnection();
    void measureRoundTrip();
  }, 10_000);
});

socket.on('connect', () => {
  clearTimeout(sessionReconnectTimer);
  sessionReconnectTimer = null;
  sessionReconnectDelay = 1000;
  // A reconnect may reach a restarted server whose revisions began again.
  lastRev = null;
  bufferedDeltas.clear();
  syncPending = false;
  updateTransportBadge();
  // The transport can change from polling to WebSocket after connecting.
  socket.io.engine.on('upgrade', updateTransportBadge);
  refreshConnection();
});
socket.on('sessao:substituida', ({ motivo } = {}) => {
  sessionReplaced = true;
  sessionStorage.removeItem(sessionKey);
  socket.auth.sessionToken = undefined;
  roomState = null;
  selectedTokenId = null;
  byId('table-screen').hidden = true;
  byId('lobby-screen').hidden = false;
  notify(motivo || 'Sua sessão foi retomada em outra conexão.', true);
});
socket.on('disconnect', (reason) => {
  setConnectionBadge(reason === 'io client disconnect' ? 'Desconectado' : 'Reconectando', false);
  fogQueue = [];
  if (fogFlushTimer !== null) clearTimeout(fogFlushTimer);
  fogFlushTimer = null;
});
socket.on('connect_error', (error) => {
  if (error.data?.code === 'SESSION_ALREADY_ACTIVE') {
    setConnectionBadge('Reconectando', false);
    scheduleSessionReconnect();
    return;
  }
  if (error.data?.code === 'SESSION_INVALID') {
    sessionStorage.removeItem(sessionKey);
    sessionStorage.removeItem(pendingJoinKey);
    socket.auth.sessionToken = undefined;
    roomState = null;
    selectedTokenId = null;
    byId('table-screen').hidden = true;
    byId('lobby-screen').hidden = false;
    setConnectionBadge('Sessão expirada', false);
    notify('Sua sessão expirou (o servidor pode ter reiniciado). Entre novamente.', true);
    return;
  }
  console.warn('Falha de conexão:', error.message || error);
  setConnectionBadge('Desconectado', false);
  notify(connectionStatus.connectionErrorLabel(error), true);
});
function applyDelta(delta) {
  if (!roomState || !Array.isArray(delta?.moves)) return;
  // A delta from another environment must never move tokens of this map.
  if (delta.mapId && delta.mapId !== roomState.activeMapId) return;
  for (const move of delta.moves) {
    const token = roomState.tokens.find((item) => item.id === move.id);
    if (token) Object.assign(token, { x: move.x, y: move.y });
  }
  if (delta.hist) {
    roomState.canUndo = delta.hist.canUndo === true;
    roomState.canRedo = delta.hist.canRedo === true;
    byId('walls-undo').disabled = !roomState.canUndo;
    byId('walls-redo').disabled = !roomState.canRedo;
  }
  lastRev = delta.rev;
  queueDraw();
}

function drainBufferedDeltas() {
  if (!roomState || !Number.isInteger(lastRev)) return;
  lastRev = revTools.drain(bufferedDeltas, lastRev, applyDelta);
}

function requestSync() {
  if (syncPending || !socket.connected || !roomState) return;
  syncPending = true;
  const roomId = roomState.id;
  emitAck('sala:sincronizar', {}).then((response) => {
    syncPending = false;
    if (!response?.state || roomState?.id !== roomId) return;
    showTable(response.state);
    drainBufferedDeltas();
    // A delta newer than the snapshot may still be buffered behind a gap.
    if (bufferedDeltas.size) requestSync();
  }).catch((error) => {
    syncPending = false;
    notify(error.message || 'Não foi possível sincronizar a sala.', true);
  });
}

socket.on('tokens:delta', (delta) => {
  if (!roomState || !delta || !Number.isInteger(delta.rev)) return;
  if (delta.roomId && delta.roomId !== roomState.id) return;
  if (delta.mapId && delta.mapId !== roomState.activeMapId) return;
  if (delta.rev <= lastRev) return;
  if (lastRev === null) {
    // No baseline yet: keep it until the next snapshot arrives.
    revTools.buffer(bufferedDeltas, delta);
    requestSync();
    return;
  }
  if (revTools.classify(delta.rev, lastRev) === 'apply' && !syncPending) {
    applyDelta(delta);
    drainBufferedDeltas();
    return;
  }
  revTools.buffer(bufferedDeltas, delta);
  requestSync();
});
socket.on('sala:estado', showTable);
socket.on('token:empurrado', (payload) => {
  if (!payload || !payload.tokenId || !payload.from || !payload.to) return;
  pushAnimations.set(payload.tokenId, { from: payload.from, to: payload.to, startedAt: performance.now() });
  queueDraw();
});
socket.on('sala:removido', ({ motivo }, acknowledge) => {
  sessionStorage.removeItem(sessionKey);
  socket.auth.sessionToken = undefined;
  roomState = null;
  selectedTokenId = null;
  byId('table-screen').hidden = true;
  byId('lobby-screen').hidden = false;
  notify(motivo || 'Você foi removido da sala.', true);
  if (typeof acknowledge === 'function') acknowledge();
});

const params = new URLSearchParams(window.location.search);
const roomFromUrl = params.get('sala');
if (roomFromUrl) byId('join-room').value = roomFromUrl.toUpperCase();
if (!desktop) byId('desktop-hint').textContent = 'O Mestre precisa criar a sala pelo aplicativo desktop. Este navegador pode entrar como jogador.';

const resizeObserver = new ResizeObserver(handleBoardResize);
resizeObserver.observe(byId('board'));
window.addEventListener('resize', handleBoardResize);
window.addEventListener('online', resumeSocketIfNeeded);
window.addEventListener('pageshow', resumeSocketIfNeeded);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') resumeSocketIfNeeded();
});
loadRulerPrefs();
byId('grid-size').min = String(boardCamera.MIN_GRID_SPACING);
byId('grid-size').max = String(boardCamera.MAX_GRID_SPACING);
// The Master gets real connection/tunnel updates by push from the main
// process; no periodic /api/status polling.
desktop?.onConnectionInfo?.((info) => updateConnection(info));
refreshConnection();
