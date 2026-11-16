'use strict';

const byId = (id) => document.getElementById(id);
const sessionKey = 'vtt.session-token';
const pendingJoinKey = 'vtt.pending-join';
const desktop = window.vttDesktop || null;
const boardCamera = window.VttBoardCamera;
const inviteUrlTools = window.VttInviteUrl;
const visionTools = window.VttVision;
const socket = io({
  auth: { sessionToken: sessionStorage.getItem(sessionKey) || undefined },
  reconnection: true,
  reconnectionAttempts: Infinity,
  reconnectionDelay: 500,
  reconnectionDelayMax: 5000,
});

let sessionReconnectTimer = null;
let sessionReconnectDelay = 1000;

let connectionInfo = null;
let roomState = null;
let selectedTokenId = null;
let camera = { x: 0, y: 0, zoom: 1 };
let cameraCentered = false;
let interaction = null;
let dragPosition = null;
let lastMoveSentAt = 0;
let activePointers = new Map();
let spaceHeld = false;
let drawQueued = false;
let visionMaskState = null;
let visionMaskCanvas = null;
let currentBackground = null;
let backgroundImage = null;
const tokenImages = new Map();
let noticeTimer = null;
let dicePanelStateKey = '';
let editingDiceButtonId = null;
let voiceDesired = false;
let voiceJoined = false;
let localAudioStream = null;
let voiceMeter = null;
let voiceMeterFrame = null;
const voicePeers = new Map();
const pendingIceCandidates = new Map();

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
  if (socket.connected || socket.active) return;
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
    resumeSocketIfNeeded();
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

async function joinWithRecovery(payload) {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    await waitForSocketConnection(Math.min(15000, deadline - Date.now()));
    try {
      return await emitAck('sala:entrar', payload);
    } catch (error) {
      if (!['SESSION_ALREADY_ACTIVE', 'ACK_TIMEOUT'].includes(error.code)) throw error;
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      await new Promise((resolve) => window.setTimeout(resolve, Math.min(2000, remaining)));
    }
  }
  throw new Error('A entrada ainda está sendo recuperada. Verifique sua conexão e tente novamente.');
}

function setConnectionBadge(label, online) {
  const badge = byId('connection-badge');
  badge.lastElementChild.textContent = label;
  badge.querySelector('.status-dot').classList.toggle('muted', !online);
}

function updateConnection(info) {
  if (!info) return;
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
  const tunnel = info.statusTunel || {};
  const isOnline = tunnel.status === 'online';
  byId('public-link').textContent = info.linkPublico || 'Desativado';
  byId('table-public-link').textContent = info.linkPublico || 'Desativado';
  const tunnelLabel = isOnline ? `Ativo${tunnel.provider ? ` · ${tunnel.provider}` : ''}` : tunnel.status === 'starting' ? 'Iniciando…' : tunnel.status === 'unavailable' ? 'Indisponível' : 'Desativado';
  for (const id of ['tunnel-status', 'table-tunnel-status']) {
    const status = byId(id);
    status.replaceChildren();
    const dot = document.createElement('span');
    dot.className = `status-dot${isOnline ? '' : ' muted'}`;
    status.append(dot, document.createTextNode(` ${tunnelLabel}`));
  }
  if (desktop && roomState?.mestre?.memberId === roomState.meuMemberId) {
    const tunnelButton = byId('tunnel-toggle');
    tunnelButton.hidden = false;
    tunnelButton.disabled = tunnel.status === 'starting';
    tunnelButton.textContent = isOnline ? 'Desativar link público' : tunnel.status === 'starting' ? 'Iniciando túnel…' : 'Ativar link público';
  }
  renderShareButtons();
  if (roomState) renderVoiceStatus();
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

function emitAck(eventName, payload) {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      const error = new Error('O servidor demorou para responder.');
      error.code = 'ACK_TIMEOUT';
      reject(error);
    }, 8000);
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
  const previousMembers = previous?.memberRevision;
  const previousMessages = previous?.messageRevision;
  const previousDiceButtons = JSON.stringify(previous?.diceButtons || []);
  const previousDiceMethod = previous?.diceMethod;
  const oldTokens = new Map((previous?.tokens || []).map((token) => [token.id, token]));
  const tokens = state.tokens.map((token) => Object.hasOwn(token, 'image')
    ? token
    : { ...token, image: oldTokens.get(token.id)?.image || null });
  roomState = {
    ...previous,
    ...state,
    tokens,
    fundo: Object.hasOwn(state, 'fundo') ? state.fundo : previous?.fundo || null,
  };
  const liveTokenIds = new Set(tokens.map((token) => token.id));
  for (const tokenId of tokenImages.keys()) if (!liveTokenIds.has(tokenId)) tokenImages.delete(tokenId);
  if (!roomState.tokens.some((token) => token.id === selectedTokenId)) selectedTokenId = null;
  if (previousRoomId !== state.id) {
    cameraCentered = false;
    selectedTokenId = null;
  }
  if (Object.hasOwn(state, 'fundo') && state.fundo !== currentBackground) setBackground(state.fundo);
  byId('lobby-screen').hidden = true;
  byId('table-screen').hidden = false;
  if (!cameraCentered) centerCamera();
  byId('room-label').textContent = state.id;
  const isMaster = state.mestre?.memberId === state.meuMemberId;
  byId('role-label').textContent = isMaster ? 'Mestre' : 'Jogador';
  byId('background-button').hidden = !isMaster;
  byId('movement-mode').disabled = !isMaster;
  byId('vision-admin-controls').hidden = !isMaster;
  byId('fog-enabled').checked = roomState.fog?.enabled === true;
  byId('mist-enabled').checked = roomState.mistEnabled === true;
  byId('token-master-properties').hidden = !isMaster;
  byId('save-acm').hidden = !desktop || !isMaster;
  byId('load-acm').hidden = !desktop || !isMaster;
  byId('movement-mode').value = roomState.snapToGrid === false ? 'free' : 'snap';
  byId('token-name').disabled = false;
  byId('add-token').disabled = false;
  if (connectionInfo) updateConnection(connectionInfo);
  if (previousMembers !== roomState.memberRevision || previousRoomId !== state.id) {
    renderMembers();
    renderVoiceStatus();
  }
  if (previousMessages !== roomState.messageRevision || previousRoomId !== state.id) renderChat();
  const diceKey = JSON.stringify([roomState.diceButtons || [], roomState.diceMethod || 'escrita', isMaster, state.id]);
  if (previousDiceButtons !== JSON.stringify(roomState.diceButtons || []) || previousDiceMethod !== roomState.diceMethod
    || dicePanelStateKey !== diceKey) {
    dicePanelStateKey = diceKey;
    renderDicePanel();
  }
  updateTokenControls(roomState.tokens.find((token) => token.id === selectedTokenId), false);
  if (voiceJoined && previousMembers !== roomState.memberRevision) syncVoicePeers();
  queueDraw();
  const visibleTokenCount = roomState.tokens.filter(tokenVisibleToMe).length;
  const tokenCount = `${visibleTokenCount} ${visibleTokenCount === 1 ? 'token visível' : 'tokens visíveis'}`;
  if (byId('token-count').textContent !== tokenCount) byId('token-count').textContent = tokenCount;
}

function setBackground(dataUrl) {
  currentBackground = dataUrl;
  if (!dataUrl) {
    backgroundImage = null;
    drawBoard();
    return;
  }
  const image = new Image();
  image.onload = () => {
    if (currentBackground === dataUrl) {
      backgroundImage = image;
      drawBoard();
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
    const voice = document.createElement('span');
    voice.className = `member-voice${member.speaking ? ' talking' : ''}`;
    voice.textContent = member.inVoice ? (member.speaking ? '◖' : '♬') : '';
    voice.title = member.inVoice ? (member.speaking ? 'Falando' : 'Conectado à voz') : '';
    voice.setAttribute('aria-label', voice.title);
    item.append(avatar, name, role, voice, status);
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
        body.textContent = `🎲 ${message.buttonName ? `${message.buttonName} · ` : ''}${message.expressao}: [${message.rolagens.join(', ')}]${modifier} = ${message.total}`;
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
        try { await emitAck('dados:botao:rolar', { buttonId: diceButton.id }); }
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

function boardSize() {
  const canvas = byId('board');
  return { width: canvas.clientWidth, height: canvas.clientHeight, cell: boardCamera.CELL_SIZE };
}

function queueDraw() {
  if (drawQueued) return;
  drawQueued = true;
  requestAnimationFrame(() => {
    drawQueued = false;
    drawBoard();
  });
}

function centerCamera() {
  const { width, height, cell } = boardSize();
  if (!width || !height) return;
  const worldSize = (boardCamera.MAX_CELL + 1) * cell;
  camera = { zoom: 0.75, x: width / 2 - worldSize * 0.375, y: height / 2 - worldSize * 0.375 };
  cameraCentered = true;
  updateZoomLevel();
  queueDraw();
}

function updateZoomLevel() {
  byId('zoom-level').textContent = `${Math.round(camera.zoom * 100)}%`;
}

function zoomBy(factor, point) {
  const { width, height } = boardSize();
  camera = boardCamera.zoomAt(camera, point || { x: width / 2, y: height / 2 }, factor);
  updateZoomLevel();
  queueDraw();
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

  const worldSize = (boardCamera.MAX_CELL + 1) * cell;
  context.setTransform(ratio * camera.zoom, 0, 0, ratio * camera.zoom, ratio * camera.x, ratio * camera.y);
  context.fillStyle = light ? '#e8e4da' : '#171923';
  context.fillRect(0, 0, worldSize, worldSize);
  if (backgroundImage?.complete && backgroundImage.naturalWidth) context.drawImage(backgroundImage, 0, 0, worldSize, worldSize);
  context.strokeStyle = light ? 'rgb(54 48 43 / 12%)' : 'rgb(232 225 242 / 12%)';
  context.lineWidth = 1 / camera.zoom;
  const visible = boardCamera.visibleCellRange(camera, { width, height }, cell);
  context.beginPath();
  for (let column = visible.left; column <= visible.right; column += 1) {
    const x = column * cell;
    context.moveTo(x, visible.top * cell);
    context.lineTo(x, visible.bottom * cell);
  }
  for (let row = visible.top; row <= visible.bottom; row += 1) {
    const y = row * cell;
    context.moveTo(visible.left * cell, y);
    context.lineTo(visible.right * cell, y);
  }
  context.stroke();

  for (const token of roomState?.tokens || []) {
    const position = dragPosition?.tokenId === token.id ? dragPosition : token;
    const centerX = (position.x + .5) * cell;
    const centerY = (position.y + .5) * cell;
    const radius = cell * .38 * (token.size || 1);
    const image = getTokenImage(token);
    const side = cell * (token.size || 1);
    const bodyMode = token.renderMode === 'body' && Boolean(image);
    const flipped = token.flipX === true;
    context.save();
    context.translate(centerX, centerY);
    context.rotate((token.rotation || 0) * Math.PI / 180);
    if (flipped) context.scale(-1, 1);
    context.globalAlpha = token.opacity ?? 1;
    context.fillStyle = token.color;
    if (bodyMode) {
      const scale = Math.min(side / image.naturalWidth, side / image.naturalHeight);
      const drawWidth = image.naturalWidth * scale;
      const drawHeight = image.naturalHeight * scale;
      context.drawImage(image, -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight);
      if (token.borderWidth > 0) {
        context.lineWidth = token.borderWidth / camera.zoom;
        context.strokeStyle = token.borderColor || '#141017';
        context.strokeRect(-side / 2, -side / 2, side, side);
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
        context.drawImage(image, -image.naturalWidth * scale / 2, -image.naturalHeight * scale / 2,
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
      if (bodyMode) context.rect(centerX - side / 2, centerY - side / 2, side, side);
      else context.arc(centerX, centerY, radius + 2 / camera.zoom, 0, Math.PI * 2);
      context.lineWidth = 2 / camera.zoom;
      context.strokeStyle = light ? '#30243b' : '#fff4d4';
      context.stroke();
    }
    if (token.showName !== false) {
      context.fillStyle = light ? '#292530' : '#eeeaf4';
      context.font = `${10 / camera.zoom}px system-ui, sans-serif`;
      context.textAlign = 'center';
      context.fillText(token.name, centerX, centerY + radius + 11 / camera.zoom, cell * 1.8);
    }
  }

  const visionMask = getVisionMask();
  if (visionMask) {
    context.save();
    context.imageSmoothingEnabled = false;
    context.drawImage(visionMask, 0, 0, worldSize, worldSize);
    context.restore();
  }
}

function getVisionMask() {
  if (!roomState || !visionTools) return null;
  const isMaster = roomState.mestre?.memberId === roomState.meuMemberId;
  const fogEnabled = roomState.fog?.enabled === true;
  const mistEnabled = roomState.mistEnabled === true;
  if (isMaster || (!fogEnabled && !mistEnabled)) return null;
  if (visionMaskState === roomState && visionMaskCanvas) return visionMaskCanvas;
  const canvas = document.createElement('canvas');
  canvas.width = visionTools.GRID_SIDE;
  canvas.height = visionTools.GRID_SIDE;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const imageData = context.createImageData(visionTools.GRID_SIDE, visionTools.GRID_SIDE);
  const lights = roomState.tokens.filter((token) => token.lantern === true).map((token) => ({
    ownerId: token.ownerId, x: token.x, y: token.y, radius: 3,
  }));
  const visibility = visionTools.buildVisibilityGrid({
    fogEnabled, mistEnabled, fogMask: roomState.fog?.revealedMask,
    role: 'jogador', memberId: roomState.meuMemberId, lights,
  });
  for (let y = 0; y < visionTools.GRID_SIDE; y += 1) {
    for (let x = 0; x < visionTools.GRID_SIDE; x += 1) {
      const index = y * visionTools.GRID_SIDE + x;
      const offset = index * 4;
      imageData.data[offset] = 8;
      imageData.data[offset + 1] = 9;
      imageData.data[offset + 2] = 14;
      imageData.data[offset + 3] = visibility[index] ? 0 : 255;
    }
  }
  context.putImageData(imageData, 0, 0);
  visionMaskState = roomState;
  visionMaskCanvas = canvas;
  return canvas;
}

function getTokenImage(token) {
  if (!token.image) {
    tokenImages.delete(token.id);
    return null;
  }
  let cached = tokenImages.get(token.id);
  if (cached?.src !== token.image) {
    const image = new Image();
    cached = { src: token.image, image };
    tokenImages.set(token.id, cached);
    image.onload = queueDraw;
    image.src = token.image;
  }
  return cached.image.complete && cached.image.naturalWidth ? cached.image : null;
}

function canvasPoint(event) {
  const bounds = byId('board').getBoundingClientRect();
  return { x: event.clientX - bounds.left, y: event.clientY - bounds.top };
}

function pointerWorld(point) {
  return boardCamera.screenToWorld(point, camera);
}

function paintFogAt(point) {
  if (!roomState || roomState.mestre?.memberId !== roomState.meuMemberId || interaction?.type !== 'fog-paint') return;
  const brush = byId('fog-brush').value;
  if (brush !== 'reveal' && brush !== 'hide') return;
  const world = pointerWorld(point);
  const x = Math.floor(world.x / boardCamera.CELL_SIZE);
  const y = Math.floor(world.y / boardCamera.CELL_SIZE);
  if (x < 0 || y < 0 || x > boardCamera.MAX_CELL || y > boardCamera.MAX_CELL) return;
  const cell = `${x}:${y}`;
  if (interaction.lastCell === cell) return;
  interaction.lastCell = cell;
  socket.emit('visao:fog:pintar', { x, y, revealed: brush === 'reveal' }, (result) => {
    if (result && !result.ok) notify(result.error || 'Não foi possível alterar o Fog of War.', true);
  });
}

function tokenAt(point) {
  const world = pointerWorld(point);
  return [...(roomState?.tokens || [])].reverse().find((token) => {
    if (!tokenVisibleToMe(token)) return false;
    const dx = world.x - (token.x + .5) * boardCamera.CELL_SIZE;
    const dy = world.y - (token.y + .5) * boardCamera.CELL_SIZE;
    const radians = -(token.rotation || 0) * Math.PI / 180;
    const rotatedX = dx * Math.cos(radians) - dy * Math.sin(radians);
    const rotatedY = dx * Math.sin(radians) + dy * Math.cos(radians);
    const localX = token.flipX ? -rotatedX : rotatedX;
    if (token.renderMode === 'body' && token.image) {
      const half = boardCamera.CELL_SIZE * (token.size || 1) / 2;
      return Math.abs(localX) <= half && Math.abs(rotatedY) <= half;
    }
    const radius = boardCamera.CELL_SIZE * .42 * (token.size || 1);
    return rotatedX * rotatedX + rotatedY * rotatedY <= radius * radius;
  }) || null;
}

function tokenVisibleToMe(token) {
  if (!roomState || roomState.mestre?.memberId === roomState.meuMemberId) return true;
  return visionTools.isCellVisible({
    fogEnabled: roomState.fog?.enabled === true,
    mistEnabled: roomState.mistEnabled === true,
    fogMask: roomState.fog?.revealedMask,
    role: 'jogador',
    memberId: roomState.meuMemberId,
    lights: roomState.tokens.filter((item) => item.lantern === true)
      .map((item) => ({ ownerId: item.ownerId, x: item.x, y: item.y, radius: 3 })),
  }, Math.floor(token.x), Math.floor(token.y));
}

function updateTokenControls(token, syncFields = false) {
  const canEdit = Boolean(token && ownedByMe(token));
  byId('token-update').disabled = !canEdit;
  byId('token-image-button').disabled = !canEdit;
  byId('remove-token').disabled = !canEdit;
  byId('token-properties').style.opacity = canEdit ? '1' : '.55';
  byId('token-properties-grid').querySelectorAll('input, select').forEach((control) => { control.disabled = !canEdit; });
  byId('token-master-properties').disabled = !canEdit;
  if (syncFields && token) {
    byId('token-name').value = token.name;
    byId('token-color').value = token.color;
    byId('token-size').value = String(token.size || 1);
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
  }
}

function renderVoiceStatus() {
  const button = byId('voice-toggle');
  const status = byId('voice-status');
  const voiceCount = roomState?.voiceMembers?.length || 0;
  const waiting = voiceDesired && !voiceJoined;
  const unavailable = voiceUnavailableReason();
  button.disabled = !roomState || waiting || !socket.connected || Boolean(unavailable);
  button.textContent = voiceJoined ? 'Sair da voz' : waiting ? 'Reconectando…' : 'Entrar na voz';
  button.setAttribute('aria-pressed', String(voiceJoined));
  const mic = byId('mic-toggle');
  const micEnabled = Boolean(localAudioStream?.getAudioTracks().some((track) => track.enabled));
  mic.disabled = !voiceJoined;
  mic.textContent = micEnabled ? 'Silenciar' : 'Ativar mic.';
  mic.setAttribute('aria-pressed', String(micEnabled));
  status.textContent = voiceJoined
    ? `${micEnabled ? 'Microfone ligado' : 'Microfone silenciado'} · ${voiceCount} ${voiceCount === 1 ? 'participante' : 'participantes'} na voz`
    : waiting ? 'Reconectando à voz…' : unavailable || 'Microfone desligado';
  status.classList.toggle('active', voiceJoined);
  status.classList.toggle('error', !voiceJoined && !waiting && Boolean(unavailable));
}

function voiceUnavailableReason() {
  const loopback = /^(?:localhost|(?:.+\.)?localhost|127(?:\.\d{1,3}){3}|\[::1\])$/iu.test(window.location.hostname);
  const secureOrigin = window.isSecureContext === true
    && (window.location.protocol === 'https:' || loopback);
  if (!secureOrigin) {
    const publicLink = connectionInfo?.linkPublico;
    if (publicLink?.startsWith('https://')) {
      return `A voz exige HTTPS ou localhost seguro. Este endereço HTTP não permite microfone. Abra o link público HTTPS: ${publicLink}`;
    }
    if (publicLink) return 'A voz exige HTTPS ou localhost seguro. O túnel atual não está em HTTPS; peça ao Mestre para ativar o Cloudflared.';
    return 'A voz exige HTTPS ou localhost seguro. Este endereço HTTP não permite microfone. Peça ao Mestre para ativar o Cloudflared e compartilhar o convite HTTPS.';
  }
  if (typeof navigator.mediaDevices?.getUserMedia !== 'function') return 'Este navegador não oferece acesso compatível ao microfone.';
  if (typeof window.RTCPeerConnection !== 'function') return 'Este navegador não oferece suporte a WebRTC.';
  return '';
}

function voicePermissionError(error) {
  if (!window.isSecureContext) return voiceUnavailableReason();
  if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') {
    return 'O microfone foi bloqueado. Permita o acesso ao microfone nas configurações deste site ou do sistema e tente novamente.';
  }
  if (error?.name === 'NotFoundError' || error?.name === 'DevicesNotFoundError') return 'Nenhum microfone foi encontrado neste dispositivo.';
  if (error?.name === 'NotReadableError' || error?.name === 'AbortError') return 'O microfone não pôde ser aberto. Verifique se outro aplicativo está usando o dispositivo.';
  return error?.message || 'Não foi possível iniciar o microfone.';
}

function setVoiceError(message) {
  const status = byId('voice-status');
  status.textContent = message;
  status.classList.remove('active');
  status.classList.add('error');
}

function sendVoiceSignal(targetMemberId, data) {
  if (!socket.connected) return;
  socket.emit('voz:sinal', { targetMemberId, data }, (response) => {
    if (!response?.ok) console.warn('Sinal de voz não enviado:', response?.error || 'erro de conexão');
  });
}

function createVoicePeer(memberId) {
  const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] });
  const audio = document.createElement('audio');
  audio.autoplay = true;
  audio.playsInline = true;
  audio.dataset.memberId = memberId;
  byId('remote-audio').append(audio);
  const entry = { pc, audio };
  voicePeers.set(memberId, entry);
  for (const track of localAudioStream?.getAudioTracks() || []) pc.addTrack(track, localAudioStream);
  pc.onicecandidate = (event) => {
    if (event.candidate) sendVoiceSignal(memberId, { kind: 'candidate', candidate: event.candidate.toJSON() });
  };
  pc.ontrack = (event) => {
    const [stream] = event.streams;
    if (stream) audio.srcObject = new MediaStream(stream.getAudioTracks());
    audio.play().catch(() => notify('Toque na página para habilitar a reprodução de áudio.', true));
  };
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') {
      closeVoicePeer(memberId);
      if (voiceJoined && roomState?.meuMemberId < memberId) {
        setTimeout(() => { if (voiceJoined && roomState?.voiceMembers?.includes(memberId)) void sendVoiceOffer(memberId); }, 1000);
      }
      notify('A conexão direta de voz caiu. Tentando reconectar…', true);
    }
  };
  return entry;
}

function closeVoicePeer(memberId) {
  const entry = voicePeers.get(memberId);
  if (!entry) return;
  entry.pc.onicecandidate = null;
  entry.pc.ontrack = null;
  entry.pc.close();
  entry.audio.srcObject = null;
  entry.audio.remove();
  voicePeers.delete(memberId);
  pendingIceCandidates.delete(memberId);
}

async function sendVoiceOffer(memberId) {
  if (!voiceJoined || voicePeers.has(memberId)) return;
  try {
    const entry = createVoicePeer(memberId);
    const offer = await entry.pc.createOffer();
    await entry.pc.setLocalDescription(offer);
    sendVoiceSignal(memberId, { kind: 'description', description: { type: offer.type, sdp: offer.sdp } });
  } catch (error) {
    closeVoicePeer(memberId);
    notify(`Não foi possível iniciar a voz: ${error.message}`, true);
  }
}

function syncVoicePeers() {
  if (!voiceJoined || !roomState) return;
  const peers = (roomState.voiceMembers || []).filter((memberId) => memberId !== roomState.meuMemberId);
  const current = new Set(peers);
  for (const memberId of voicePeers.keys()) if (!current.has(memberId)) closeVoicePeer(memberId);
  for (const memberId of peers) {
    if (roomState.meuMemberId < memberId && !voicePeers.has(memberId)) void sendVoiceOffer(memberId);
  }
}

async function handleVoiceSignal({ fromMemberId, data }) {
  if (!voiceDesired || !localAudioStream || !roomState?.voiceMembers?.includes(fromMemberId)) return;
  let entry = voicePeers.get(fromMemberId);
  if (!entry) entry = createVoicePeer(fromMemberId);
  try {
    if (data.kind === 'candidate') {
      if (entry.pc.remoteDescription) await entry.pc.addIceCandidate(data.candidate);
      else {
        const pending = pendingIceCandidates.get(fromMemberId) || [];
        if (pending.length < 64) pending.push(data.candidate);
        pendingIceCandidates.set(fromMemberId, pending);
      }
      return;
    }
    await entry.pc.setRemoteDescription(data.description);
    const pending = pendingIceCandidates.get(fromMemberId) || [];
    pendingIceCandidates.delete(fromMemberId);
    for (const candidate of pending) await entry.pc.addIceCandidate(candidate);
    if (data.description.type === 'offer') {
      const answer = await entry.pc.createAnswer();
      await entry.pc.setLocalDescription(answer);
      sendVoiceSignal(fromMemberId, { kind: 'description', description: { type: answer.type, sdp: answer.sdp } });
    }
  } catch (error) {
    closeVoicePeer(fromMemberId);
    notify(`A negociação de voz falhou: ${error.message}`, true);
  }
}

function startVoiceMeter() {
  const AudioContextClass = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextClass || !localAudioStream) return;
  const context = new AudioContextClass();
  const source = context.createMediaStreamSource(localAudioStream);
  const analyser = context.createAnalyser();
  analyser.fftSize = 256;
  source.connect(analyser);
  const samples = new Float32Array(analyser.fftSize);
  voiceMeter = { context, source, analyser, samples, speaking: false };
  const sample = () => {
    if (!voiceMeter || !voiceJoined) return;
    analyser.getFloatTimeDomainData(samples);
    const energy = Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
    const micEnabled = localAudioStream?.getAudioTracks().some((track) => track.enabled);
    const speaking = Boolean(micEnabled && energy > 0.035);
    if (speaking !== voiceMeter.speaking) {
      voiceMeter.speaking = speaking;
      socket.emit('voz:falando', { speaking }, () => {});
    }
    voiceMeterFrame = requestAnimationFrame(sample);
  };
  context.resume().catch(() => {});
  voiceMeterFrame = requestAnimationFrame(sample);
}

function stopVoiceMedia() {
  if (voiceMeterFrame !== null) cancelAnimationFrame(voiceMeterFrame);
  voiceMeterFrame = null;
  if (voiceMeter) {
    voiceMeter.source.disconnect();
    voiceMeter.context.close().catch(() => {});
    voiceMeter = null;
  }
  for (const track of localAudioStream?.getTracks() || []) track.stop();
  localAudioStream = null;
  for (const memberId of voicePeers.keys()) closeVoicePeer(memberId);
  pendingIceCandidates.clear();
  voiceJoined = false;
  renderVoiceStatus();
}

async function joinVoice() {
  if (!roomState || voiceJoined || !socket.connected) return;
  const unavailable = voiceUnavailableReason();
  if (unavailable) {
    setVoiceError(unavailable);
    notify(unavailable, true);
    return;
  }
  voiceDesired = true;
  renderVoiceStatus();
  try {
    if (desktop) await desktop.requestVoicePermission();
    localAudioStream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false });
    await emitAck('voz:entrar', {});
    voiceJoined = true;
    renderVoiceStatus();
    startVoiceMeter();
    syncVoicePeers();
  } catch (error) {
    voiceDesired = false;
    stopVoiceMedia();
    const message = voicePermissionError(error);
    setVoiceError(message);
    notify(message, true);
  }
}

async function leaveVoice() {
  voiceDesired = false;
  try {
    if (voiceJoined && socket.connected) await emitAck('voz:sair', {});
  } catch (error) { notify(error.message, true); }
  stopVoiceMedia();
}

byId('voice-toggle').addEventListener('click', () => {
  if (voiceJoined) void leaveVoice();
  else void joinVoice();
});

byId('mic-toggle').addEventListener('click', () => {
  const tracks = localAudioStream?.getAudioTracks() || [];
  if (!tracks.length) return;
  const enabled = !tracks.some((track) => track.enabled);
  for (const track of tracks) track.enabled = enabled;
  if (!enabled) socket.emit('voz:falando', { speaking: false }, () => {});
  renderVoiceStatus();
});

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
    offsetX: world.x - (token.x + .5) * boardCamera.CELL_SIZE,
    offsetY: world.y - (token.y + .5) * boardCamera.CELL_SIZE,
    moved: false,
  };
  dragPosition = { tokenId: token.id, x: token.x, y: token.y };
  byId('board').style.cursor = 'grabbing';
}

function updateTokenDrag(point) {
  if (interaction?.type !== 'token') return;
  const world = pointerWorld(point);
  const next = boardCamera.cellPoint({
    x: (world.x - interaction.offsetX) / boardCamera.CELL_SIZE - .5,
    y: (world.y - interaction.offsetY) / boardCamera.CELL_SIZE - .5,
  }, roomState.snapToGrid !== false, interaction.tokenSize);
  interaction.moved ||= next.x !== dragPosition.x || next.y !== dragPosition.y;
  dragPosition = { tokenId: interaction.tokenId, ...next };
  const now = performance.now();
  if (interaction.moved && now - lastMoveSentAt >= 70) {
    lastMoveSentAt = now;
    socket.emit('token:mover', dragPosition, () => {});
  }
  queueDraw();
}

async function finishTokenDrag(cancelled = false) {
  const active = interaction;
  if (!active || active.type !== 'token') return;
  interaction = null;
  byId('board').style.cursor = '';
  const move = active.moved && !cancelled ? { ...dragPosition } : null;
  dragPosition = null;
  if (move) {
    try { await emitAck('token:mover', move); }
    catch (error) { notify(error.message, true); }
  }
  queueDraw();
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

  const hit = tokenAt(point);
  const forcedPan = event.button === 1 || (event.button === 0 && spaceHeld);
  const fogBrush = byId('fog-brush').value;
  if (roomState.mestre?.memberId === roomState.meuMemberId && fogBrush !== 'none' && event.button === 0) {
    interaction = { type: 'fog-paint', pointerId: event.pointerId, lastCell: null };
    byId('board').style.cursor = 'crosshair';
    paintFogAt(point);
    queueDraw();
    event.preventDefault();
    return;
  }
  if (event.pointerType !== 'touch' && forcedPan) {
    interaction = { type: 'pan', pointerId: event.pointerId, lastPoint: point };
    byId('board').style.cursor = 'grabbing';
  } else if (hit) {
    selectedTokenId = hit.id;
    updateTokenControls(hit, true);
    const isMaster = roomState.mestre?.memberId === roomState.meuMemberId;
    if (ownedByMe(hit) && event.button === 0 && (isMaster || !hit.locked)) beginTokenDrag(hit, point, event.pointerId);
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
  if (activePointers.has(event.pointerId)) activePointers.set(event.pointerId, point);
  if (interaction?.type === 'pinch' && interaction.pointerIds.includes(event.pointerId)) {
    const first = activePointers.get(interaction.pointerIds[0]);
    const second = activePointers.get(interaction.pointerIds[1]);
    if (!first || !second) return;
    const midpoint = { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 };
    const distance = Math.max(Math.hypot(first.x - second.x, first.y - second.y), 1);
    const zoom = Math.max(boardCamera.MIN_ZOOM, Math.min(boardCamera.MAX_ZOOM, interaction.startZoom * distance / interaction.startDistance));
    camera = { zoom, x: midpoint.x - interaction.anchor.x * zoom, y: midpoint.y - interaction.anchor.y * zoom };
    updateZoomLevel();
    queueDraw();
    return;
  }
  if (interaction?.pointerId !== event.pointerId) return;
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
  if (interaction?.type === 'pinch') {
    if (activePointers.size === 1) {
      const [pointerId, point] = activePointers.entries().next().value;
      interaction = { type: 'pan', pointerId, lastPoint: point };
    } else if (!activePointers.size) interaction = null;
    queueDraw();
    return;
  }
  if (interaction?.pointerId !== event?.pointerId) return;
  if (interaction.type === 'token') void finishTokenDrag(cancelled);
  else {
    interaction = null;
    byId('board').style.cursor = '';
    queueDraw();
  }
}
byId('board').addEventListener('pointerup', (event) => endPointer(event));
byId('board').addEventListener('pointercancel', (event) => endPointer(event, true));
byId('board').addEventListener('lostpointercapture', (event) => endPointer(event, true));
byId('board').addEventListener('wheel', (event) => {
  event.preventDefault();
  const factor = Math.exp(-event.deltaY * 0.0015);
  zoomBy(factor, canvasPoint(event));
}, { passive: false });

byId('zoom-in').addEventListener('click', () => zoomBy(1.2));
byId('zoom-out').addEventListener('click', () => zoomBy(1 / 1.2));
byId('zoom-reset').addEventListener('click', () => centerCamera());
window.addEventListener('keydown', (event) => {
  if (event.code !== 'Space' || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/u.test(document.activeElement?.tagName || '')) return;
  spaceHeld = true;
  if (byId('table-screen').hidden) return;
  event.preventDefault();
});
window.addEventListener('keyup', (event) => { if (event.code === 'Space') spaceHeld = false; });
window.addEventListener('blur', () => { spaceHeld = false; });

byId('join-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = event.currentTarget.querySelector('button[type=submit]');
  button.disabled = true;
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
  } catch (error) {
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

async function changeVisionConfig(input, payload, previousValue) {
  input.disabled = true;
  try {
    await emitAck('visao:configurar', payload);
  } catch (error) {
    input.checked = previousValue;
    notify(error.message, true);
  } finally { input.disabled = false; }
}

byId('fog-enabled').addEventListener('change', (event) => {
  void changeVisionConfig(event.target, { fogEnabled: event.target.checked }, roomState?.fog?.enabled === true);
});
byId('mist-enabled').addEventListener('change', (event) => {
  void changeVisionConfig(event.target, { mistEnabled: event.target.checked }, roomState?.mistEnabled === true);
});
byId('fog-brush').addEventListener('change', () => {
  byId('board').style.cursor = byId('fog-brush').value === 'none' ? '' : 'crosshair';
});

byId('token-image-button').addEventListener('click', () => byId('token-image-file').click());
byId('token-image-file').addEventListener('change', (event) => {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file || !selectedTokenId) return;
  if (file.size > 1024 * 1024) return notify('A imagem do token deve ter no máximo 1 MB.', true);
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return notify('Use uma imagem PNG, JPEG ou WebP.', true);
  const reader = new FileReader();
  reader.onerror = () => notify('Não foi possível ler a imagem do token.', true);
  reader.onload = async () => {
    try {
      await emitAck('token:atualizar', { tokenId: selectedTokenId, image: reader.result });
      notify('Imagem do token atualizada para todos os participantes.');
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

byId('remove-token').addEventListener('click', async () => {
  if (!selectedTokenId) return;
  try {
    await emitAck('token:remover', { tokenId: selectedTokenId });
    selectedTokenId = null;
    byId('remove-token').disabled = true;
  } catch (error) { notify(error.message, true); }
});

byId('background-button').addEventListener('click', () => byId('background-file').click());
byId('background-file').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;
  if (file.size > 5 * 1024 * 1024) return notify('A imagem deve ter no máximo 5 MB.', true);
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
    await emitAck('chat', { message });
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
    voiceDesired = false;
    stopVoiceMedia();
    sessionStorage.removeItem(sessionKey);
    socket.auth.sessionToken = undefined;
    roomState = null;
    selectedTokenId = null;
    byId('table-screen').hidden = true;
    byId('lobby-screen').hidden = false;
    notify(result.encerrada ? 'Sala encerrada.' : 'Você saiu da sala.');
  }).catch((error) => notify(error.message, true));
});

byId('theme-toggle').addEventListener('click', () => {
  const next = document.body.dataset.theme === 'dark' ? 'light' : 'dark';
  document.body.dataset.theme = next;
  localStorage.setItem('vtt.theme', next);
  drawBoard();
});

const savedTheme = localStorage.getItem('vtt.theme');
if (savedTheme === 'light' || savedTheme === 'dark') document.body.dataset.theme = savedTheme;

socket.on('connect', () => {
  clearTimeout(sessionReconnectTimer);
  sessionReconnectTimer = null;
  sessionReconnectDelay = 1000;
  setConnectionBadge('Conectado', true);
  refreshConnection();
  if (voiceDesired && roomState) setTimeout(() => { if (voiceDesired && !voiceJoined) void joinVoice(); }, 250);
});
socket.on('disconnect', () => {
  setConnectionBadge('Reconectando', false);
  if (voiceDesired) stopVoiceMedia();
});
socket.on('connect_error', (error) => {
  if (error.data?.code === 'SESSION_ALREADY_ACTIVE') {
    setConnectionBadge('Reconectando', false);
    scheduleSessionReconnect();
    return;
  }
  setConnectionBadge('Sessão desconectada', false);
  if (error.message) notify(error.message, true);
});
socket.on('sala:estado', showTable);
socket.on('voz:sinal', (signal) => { void handleVoiceSignal(signal); });
socket.on('sala:removido', ({ motivo }, acknowledge) => {
  voiceDesired = false;
  stopVoiceMedia();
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

const resizeObserver = new ResizeObserver(drawBoard);
resizeObserver.observe(byId('board'));
window.addEventListener('resize', drawBoard);
window.addEventListener('online', resumeSocketIfNeeded);
window.addEventListener('pageshow', resumeSocketIfNeeded);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') resumeSocketIfNeeded();
});
refreshConnection();
setInterval(refreshConnection, 5000);
