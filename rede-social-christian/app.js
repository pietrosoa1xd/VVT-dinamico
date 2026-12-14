(() => {
  "use strict";

  const setExpanded = (button, expanded) => {
    const panelId = button.getAttribute("aria-controls");
    const panel = panelId ? document.getElementById(panelId) : null;
    if (!panel) return;

    panel.hidden = !expanded;
    button.setAttribute("aria-expanded", expanded ? "true" : "false");

    const count = Number(button.dataset.count || "0");
    const label = button.querySelector(".toggle-label");
    if (label) {
      const noun = count === 1 ? "resposta" : "respostas";
      label.textContent = `${expanded ? "Ocultar" : "Mostrar"} ${count} ${noun}`;
    }
  };

  document.addEventListener("click", (event) => {
    const button = event.target.closest(".thread-toggle");
    if (!button) return;

    const expanded = button.getAttribute("aria-expanded") === "true";
    setExpanded(button, !expanded);
  });

  const openAncestors = (target) => {
    let panel = target.closest(".replies");
    while (panel) {
      const button = document.querySelector(
        '.thread-toggle[aria-controls="' + panel.id + '"]'
      );
      if (button) setExpanded(button, true);
      panel = panel.parentElement
        ? panel.parentElement.closest(".replies")
        : null;
    }
  };

  let targetTimer = 0;
  const openHashTarget = () => {
    if (!window.location.hash.startsWith("#c-")) return;

    const target = document.getElementById(window.location.hash.slice(1));
    if (!target) return;

    openAncestors(target);
    window.clearTimeout(targetTimer);
    targetTimer = window.setTimeout(() => {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
      target.classList.add("is-target");
      window.setTimeout(() => target.classList.remove("is-target"), 1800);
    }, 30);
  };

  window.addEventListener("hashchange", openHashTarget);
  openHashTarget();

  document.querySelectorAll(".profile-dialog").forEach((dialog) => {
    dialog.addEventListener("click", (event) => {
      const link = event.target.closest("a");
      if (event.target === dialog || link) {
        dialog.close();
        if (link) window.setTimeout(openHashTarget, 0);
      }
    });
  });

  document.addEventListener("click", (event) => {
    const trigger = event.target.closest("[data-profile]");
    if (!trigger) return;
    const dialog = document.getElementById(`profile-${trigger.dataset.profile}`);
    if (!dialog) return;
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  });

  const navLinks = new Map(
    Array.from(document.querySelectorAll(".nav-item[href^='#']")).map((link) => [
      link.getAttribute("href").slice(1),
      link,
    ])
  );

  const marks = ["perfil", "sexta", "sabado", "domingo"]
    .map((id) => {
      const element = document.getElementById(id);
      return element && navLinks.has(id)
        ? { id, element, link: navLinks.get(id) }
        : null;
    })
    .filter(Boolean);

  if (marks.length) {
    let ticking = false;

    const updateActiveNav = () => {
      const line = window.scrollY + 132;
      let current = marks[0];

      for (const mark of marks) {
        const top = mark.element.getBoundingClientRect().top + window.scrollY;
        if (top <= line) current = mark;
      }

      for (const mark of marks) {
        mark.link.classList.toggle("is-active", mark.id === current.id);
      }

      ticking = false;
    };

    const requestUpdate = () => {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(updateActiveNav);
    };

    window.addEventListener("scroll", requestUpdate, { passive: true });
    window.addEventListener("resize", requestUpdate);
    updateActiveNav();
  }

  /* Player conversation ----------------------------------------------------- */

  const KEYS = {
    identity: "fio:identity:v1",
    usedAvatars: "fio:used-avatars:v1",
    comments: "fio:player-comments:v1",
    likes: "fio:likes:v1",
    conversation: "fio:conversation:v1",
    glitches: "fio:glitches:v1",
    corruption: "fio:corruption:v1",
  };

  const memoryStore = new Map();
  const storage = {
    get(key, fallback) {
      try {
        const raw = window.localStorage.getItem(key);
        if (raw !== null) return JSON.parse(raw);
      } catch (error) {
        /* localStorage may be unavailable (private mode, file://) */
      }
      return memoryStore.has(key) ? memoryStore.get(key) : fallback;
    },
    set(key, value) {
      memoryStore.set(key, value);
      try {
        window.localStorage.setItem(key, JSON.stringify(value));
      } catch (error) {
        /* keep the in-memory copy for the current session */
      }
    },
  };

  const normalize = (text) =>
    String(text)
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase();

  const slug = (name) =>
    normalize(name)
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 18) || "jogador";

  const numberFormat = new Intl.NumberFormat("pt-BR");
  const nowTime = () =>
    new Intl.DateTimeFormat("pt-BR", {
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date());

  const element = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  };

  const avatar = (src, className) => {
    const image = element("img", `avatar ${className}`);
    if (src) image.src = src;
    image.alt = "";
    image.width = 48;
    image.height = 48;
    image.decoding = "async";
    return image;
  };

  const christianAvatar = () => {
    const image = document.querySelector(
      '.post-head .avatar, [data-profile="chris_o_escritor"] img'
    );
    return image ? image.getAttribute("src") : "";
  };

  /* Identity ---------------------------------------------------------------- */

  const readIdentity = () => {
    const value = storage.get(KEYS.identity, null);
    if (!value || typeof value !== "object") return null;
    const name = String(value.name || "").trim().slice(0, 28);
    const avatarSrc = String(value.avatar || "");
    if (!avatarSrc) return null;
    return {
      name,
      avatar: avatarSrc,
      handle: name ? value.handle || `@${slug(name)}` : "",
    };
  };

  let identity = readIdentity();
  const hasPlayerName = () => Boolean(identity && identity.name);
  let identityPreview = null;

  const avatarPool = () => {
    const christian = christianAvatar();
    const seen = new Set();
    document
      .querySelectorAll(
        ".comment:not(.is-player) .avatar, .profile-dialog .dialog-avatar:not([data-settings-avatar]):not([data-dm-player-avatar])"
      )
      .forEach((image) => {
        const src = image.getAttribute("src");
        if (!src || src === christian) return;
        seen.add(src);
      });
    return Array.from(seen);
  };

  const pickAvatar = () => {
    const pool = avatarPool();
    if (!pool.length) return { src: "", used: null };
    const used = storage.get(KEYS.usedAvatars, []);
    let available = pool.filter((src) => !used.includes(src));
    let nextUsed = used;
    if (!available.length) {
      available = pool;
      nextUsed = [];
    }
    const src = available[Math.floor(Math.random() * available.length)];
    return { src, used: nextUsed.concat(src) };
  };

  const identitySlot = document.querySelector("[data-identity-slot]");

  const renderIdentityArea = () => {
    if (!identitySlot) return;
    identitySlot.innerHTML = "";

    if (conversation.blocked) {
      identitySlot.hidden = false;
      const banner = element("div", "blocked-banner");
      banner.appendChild(
        element("strong", "", "Você foi bloqueado por Christian.")
      );
      banner.appendChild(
        element(
          "span",
          "",
          "Você não pode mais enviar mensagens para esta conta, mas pode continuar lendo as publicações e os comentários públicos."
        )
      );
      identitySlot.appendChild(banner);
      if (hasPlayerName()) return;
    }

    if (hasPlayerName()) {
      identitySlot.hidden = true;
      return;
    }

    identitySlot.hidden = false;
    if (!identityPreview) {
      identityPreview = identity
        ? { src: identity.avatar, used: null }
        : pickAvatar();
    }

    const card = element("section", "identity-card");
    const preview = avatar(identityPreview.src, "identity-avatar");
    card.appendChild(preview);

    const body = element("div", "identity-body");
    body.appendChild(element("h3", "identity-title", "Como você quer aparecer?"));
    const form = element("form", "identity-form");
    form.setAttribute("data-identity-form", "");
    const label = element("label", "sr-only", "Seu nome");
    label.setAttribute("for", "identity-name");
    const input = element("input", "identity-input");
    input.id = "identity-name";
    input.maxLength = 28;
    input.placeholder = "Digite seu nome";
    input.autocomplete = "off";
    const submit = element("button", "identity-submit", "Confirmar");
    submit.type = "submit";
    form.append(label, input, submit);
    body.appendChild(form);
    body.appendChild(
      element(
        "p",
        "identity-note",
        identity
          ? "Seu avatar foi mantido. Informe um novo nome para continuar."
          : "Uma foto da coleção de memes será atribuída à sua conta."
      )
    );
    card.appendChild(body);
    identitySlot.appendChild(card);

    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const name = input.value.trim();
      if (!name) {
        input.classList.add("is-invalid");
        input.focus();
        return;
      }
      if (identity) {
        identity = { ...identity, name, handle: `@${slug(name)}` };
        storage.set(KEYS.identity, identity);
        applyIdentity();
      } else {
        saveIdentity(name, identityPreview.src, identityPreview.used);
      }
      identityPreview = null;
    });
  };

  const saveIdentity = (name, avatarSrc, usedAvatars) => {
    identity = { name, avatar: avatarSrc, handle: `@${slug(name)}` };
    storage.set(KEYS.identity, identity);
    if (usedAvatars) storage.set(KEYS.usedAvatars, usedAvatars);
    applyIdentity();
  };

  /* Likes -------------------------------------------------------------------- */

  const likedIds = new Set(storage.get(KEYS.likes, []));

  const syncLike = (button) => {
    const id = button.dataset.likeId;
    const base = Number(button.dataset.likeCount || "0");
    const label = button.dataset.likeLabel || "conteúdo";
    const liked = likedIds.has(id);
    button.setAttribute("aria-pressed", liked ? "true" : "false");
    button.setAttribute(
      "aria-label",
      `${liked ? "Descurtir" : "Curtir"} ${label}`
    );
    const count = button.querySelector(".like-count");
    if (count) count.textContent = numberFormat.format(base + (liked ? 1 : 0));
  };

  const syncAllLikes = (root = document) => {
    root.querySelectorAll(".like-button").forEach(syncLike);
  };

  const heartIcon = () =>
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.6l-1-1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8Z"/></svg>';

  const makeLikeButton = (id, base, label) => {
    const button = element("button", "metric like-button");
    button.type = "button";
    button.dataset.likeId = id;
    button.dataset.likeCount = String(base);
    button.dataset.likeLabel = label;
    button.setAttribute("aria-pressed", "false");
    button.innerHTML = heartIcon() + '<span class="like-count"></span>';
    syncLike(button);
    return button;
  };

  document.addEventListener("click", (event) => {
    const button = event.target.closest(".like-button");
    if (!button) return;
    const now = Date.now();
    if (now - Number(button.dataset.likeStamp || "0") < 220) return;
    button.dataset.likeStamp = String(now);

    const id = button.dataset.likeId;
    if (likedIds.has(id)) likedIds.delete(id);
    else likedIds.add(id);
    storage.set(KEYS.likes, Array.from(likedIds));
    syncLike(button);

    button.classList.remove("is-popping");
    void button.offsetWidth;
    button.classList.add("is-popping");
    button.addEventListener(
      "animationend",
      () => button.classList.remove("is-popping"),
      { once: true }
    );
  });

  /* Conversation content ----------------------------------------------------- */

  const NORMAL_REPLIES = [
    "KKKKKKKK vocês realmente não têm mais o que fazer? vão viver suas vidas.",
    "não vou perder meu tempo explicando minha vida pra desconhecidos da internet.",
    "vc tava lá sexta? não? então para de falar como se soubesse de alguma coisa.",
    "é impressionante como vcs conseguem pegar uma frase e inventar uma história inteira em cima dela.",
    "se querem falar de sexta, voltem e prestem atenção no que aconteceu na escola. vcs ignoraram metade da situação.",
  ];

  const SPECIAL_REPLY =
    "para de falar dela. PARA DE FALAR DA LUANA. vc n sabe nada, vc n tava lá, vc n viu o jeito q ela me olhou na frente de todo mundo como se eu fosse um lixo q ela podia simplesmente pisar e jogar fora depois de SEIS MESES. seis meses. eu fiz TUDO por ela. eu fui o único q ficou quando ela tava mal, eu segurei a mão dela, eu me humilhei por ela e ela... ela me tratou como se eu fosse o errado? como se EU fosse o problema? e agora todo mundo fala dela como se ela fosse uma santa q desapareceu do nada. ninguém pergunta o q ELA fez comigo. ninguém pergunta por que ela tava com aquele celular apontado pra minha cara. ela n tava me ajudando. ela n tava com medo. ela tava GRAVANDO. eu pedi pra ela parar. eu pedi. e ela continuou. vc sabe o q é ver a pessoa q vc amou sorrindo enquanto grava vc sendo humilhado? não sabe. ninguém sabe. e é por isso q eu n tenho q explicar nada. eu nem encostei nela. eu só... eu só tentei fazer ela parar de gravar. foi isso. EU SÓ TENTEI FAZER ELA PARAR. e msm assim eu sou o monstro da história. todo mundo acha q eu fiz alguma coisa com ela e ninguém, NINGUÉM, pergunta o que ela fez primeiro. eu vi o vídeo, tá? eu vi o vídeo inteiro depois. eu sei o q aparece nele. eu sei o q eu falei. e n é o q eles tão dizendo. n é. mas vcs preferem a versão fácil, a versão q eu sou o vilão. continuem. eu já falei demais.";

  const ACCUSATION_PUBLIC =
    "VOCÊ É IDIOTA??? QUE TIPO DE PESSOA VOCÊ PENSA QUE EU SOU??? EU NÃO FIZ NADA COM ELA. nada. eu tava lá? tava. todo mundo tava. mas a única coisa que eu fiz foi tentar conversar com ela e ela começou a gravar, igual uma covarde, pra me humilhar na frente da escola inteira. EU NÃO SEQUESTREI NINGUÉM. vc entendeu? ou vc é burro demais pra entender? VOCÊS NÃO CONSEGUEM SIMPLESMENTE PARAR DE INVENTAR HISTÓRIAS SOBRE MIM??? eu tô cansado. eu tô MUITO cansado de todo mundo olhar pra mim como se eu fosse algum monstro. vc n me conhece. vc n sabe de absolutamente nada. PARA DE ME ACUSAR DE UMA COISA DESSA. eu deveria nem responder. é isso q vcs querem, né? q eu fique quieto e aceite? NÃO. eu n vou aceitar. nunca.";

  const privateMessage = (name) =>
    `Escuta bem, ${name || "jogador"}. Você não sabe absolutamente nada sobre mim e acabou de ultrapassar um limite que deveria ter respeitado. Eu não faço ideia de quem você pensa que é para me acusar de uma coisa dessas, mas agora sei que você está interessado demais na minha vida. E isso me incomoda. Para de procurar meu nome. Para de falar de mim. E principalmente para de tentar descobrir coisas que não são da sua conta. Eu vejo quem pergunta. Eu leio tudo. Cada mensagem, cada nome, cada horário. Você queria chamar minha atenção? Conseguiu. Agora espero que tenha pensado muito bem antes de abrir a boca de novo, porque eu não esqueço quem me procura.`;

  const FRIDAY_TERMS = [
    "luana",
    "namorada",
    "namoro",
    "relacionamento",
    "termino",
    "terminou",
    "rejeit",
    "gravac",
    "gravou",
    "gravando",
    "filmou",
    "filmando",
    "video",
  ];

  const mentionsRelationship = (text) => {
    const flat = normalize(text);
    if (/\bex\b/.test(flat)) return true;
    return FRIDAY_TERMS.some((term) => flat.includes(term));
  };

  const ACCUSATION_PATTERNS = [
    /\b(voce|vc|tu)\b[^.!?]{0,70}\b(matou|matar|matando|assassinou|assassinar|acabou com|sequestrou|sequestrar|machucou|machucar|feriu|ferir|agrediu|agredir|violentou|estuprou|escondeu|esconder|prendeu|prender|manteve|mantendo|levou|carregou)\b/,
    /\b(matou|assassinou|sequestrou|machucou|feriu|agrediu|estuprou|escondeu|prendeu|levou)\b[^.!?]{0,45}\b(ela|luana|garota|menina)\b/,
    /\b(ela|luana|garota|menina)\b[^.!?]{0,45}\b(foi|esta|ta)\b[^.!?]{0,25}\b(machucada|ferida|agredida|sequestrada|morta|presa|escondida)\b[^.!?]{0,30}\b(por (voce|vc)|voce|vc)\b/,
    /\b(envolvid[oa]|culpad[oa]|responsavel)\b[^.!?]{0,45}\b(desaparecimento|sumico|sumiu|caso)\b/,
    /\b(desaparecimento|sumico)\b[^.!?]{0,45}\b(voce|vc)\b/,
    /\b(voce|vc)\b[^.!?]{0,45}\b(desaparecimento|sumico)\b/,
    /\bo que (voce|vc) fez\b/,
    /\b(voce|vc)\b[^.!?]{0,40}\b(fez|fazendo) (algo|alguma coisa)\b/,
    /\b(esta|ta|anda) (mantendo|prendendo|escondendo)\b/,
    /\b(voce|vc) (e|eh|foi) o (culpado|responsavel|monstro)\b/,
  ];

  const isAccusation = (text) => {
    const flat = normalize(text).replace(/\s+/g, " ").trim();
    return ACCUSATION_PATTERNS.some((pattern) => pattern.test(flat));
  };

  const detectTrigger = (text) => {
    if (isAccusation(text)) return "accusation";
    if (!conversation.specialUsed && mentionsRelationship(text)) return "special";
    return "normal";
  };

  const defaultConversation = () => ({
    normalCount: 0,
    specialUsed: false,
    blocked: false,
    blockedReason: "",
    privateMessages: [],
    dmUnread: 0,
    pendingDm: null,
    lastNormal: -1,
  });

  const conversation = Object.assign(
    defaultConversation(),
    storage.get(KEYS.conversation, {})
  );
  if (!Array.isArray(conversation.privateMessages)) {
    conversation.privateMessages = [];
  }

  const saveConversation = () => storage.set(KEYS.conversation, conversation);

  let normalBag = [];
  const pickNormalReply = () => {
    if (!normalBag.length) {
      normalBag = [0, 1, 2, 3, 4].filter(
        (index) => index !== conversation.lastNormal
      );
      for (let i = normalBag.length - 1; i > 0; i -= 1) {
        const j = Math.floor(Math.random() * (i + 1));
        [normalBag[i], normalBag[j]] = [normalBag[j], normalBag[i]];
      }
    }
    const index = normalBag.shift();
    conversation.lastNormal = index;
    saveConversation();
    return NORMAL_REPLIES[index];
  };

  const delayFor = (text) => {
    const range =
      text.length < 90
        ? [700, 1200]
        : text.length < 240
        ? [1000, 1800]
        : [1800, 2800];
    return range[0] + Math.round(Math.random() * (range[1] - range[0]));
  };

  /* Player comments ---------------------------------------------------------- */

  const storedComments = storage.get(KEYS.comments, {});
  const playerComments =
    storedComments &&
    typeof storedComments === "object" &&
    !Array.isArray(storedComments)
      ? storedComments
      : {};

  const persistComments = () => storage.set(KEYS.comments, playerComments);

  const makeId = (prefix, postId) =>
    `${prefix}-${postId}-${Date.now().toString(36)}-${Math.random()
      .toString(36)
      .slice(2, 6)}`;

  const commentHead = (name, badge, badgeClass, handle, time) => {
    const head = element("header", "comment-head");
    head.appendChild(element("span", "display-name", name));
    if (badge) head.appendChild(element("span", badgeClass, badge));
    head.appendChild(element("span", "handle", handle));
    head.appendChild(element("span", "comment-time", time));
    return head;
  };

  const buildChristianReply = (record) => {
    const reply = element(
      "article",
      `comment is-author is-christian-reply${
        record.reply.kind === "special" ? " is-special-reply" : ""
      }`
    );
    reply.id = `c-${record.id}-r1`;

    const main = element("div", "comment-main");
    main.appendChild(avatar(christianAvatar(), "avatar-comment"));

    const content = element("div", "comment-content");
    const surface = element("div", "comment-surface");
    surface.appendChild(
      commentHead(
        "Christian",
        "autor",
        "author-badge",
        "@chris_o_escritor",
        `agora · ${record.reply.time}`
      )
    );
    surface.appendChild(element("p", "comment-text", record.reply.text));

    const actions = element("div", "comment-actions");
    actions.appendChild(
      makeLikeButton(`like-${record.id}-r1`, 0, "resposta de Christian")
    );
    surface.appendChild(actions);

    content.appendChild(surface);
    main.appendChild(content);
    reply.appendChild(main);
    return reply;
  };

  const typingIndicator = () => {
    const wrap = element("div", "typing-indicator");
    wrap.setAttribute("role", "status");
    wrap.appendChild(avatar(christianAvatar(), "avatar-comment"));

    const bubble = element("div", "typing-bubble");
    const dots = element("span", "typing-dots");
    dots.setAttribute("aria-hidden", "true");
    dots.append(element("span"), element("span"), element("span"));
    bubble.appendChild(dots);
    bubble.appendChild(element("em", "typing-text", "Christian está digitando..."));
    wrap.appendChild(bubble);
    return wrap;
  };

  const buildPlayerThread = (postId, record, options = {}) => {
    if (!record || !record.id || !record.text) return null;
    const animate = Boolean(options.animate);
    const playerName = hasPlayerName() ? identity.name : "Você";
    const playerHandle = hasPlayerName() ? identity.handle : "@voce";
    const playerAvatar = identity ? identity.avatar : "";

    const article = element(
      "article",
      `comment is-player${animate ? " is-new" : ""}`
    );
    article.id = `c-${record.id}`;
    article.dataset.playerComment = record.id;

    const main = element("div", "comment-main");
    main.appendChild(avatar(playerAvatar, "avatar-comment player-avatar"));

    const content = element("div", "comment-content");
    const surface = element("div", "comment-surface");

    const head = commentHead(
      playerName,
      "jogador",
      "player-badge",
      playerHandle,
      `agora · ${record.time}`
    );
    head.querySelector(".display-name").classList.add("player-name");
    head.querySelector(".handle").classList.add("player-handle");
    surface.appendChild(head);
    surface.appendChild(element("p", "comment-text", record.text));

    const actions = element("div", "comment-actions");
    actions.appendChild(makeLikeButton(`like-${record.id}`, 0, "seu comentário"));
    const remove = element("button", "player-delete", "Excluir");
    remove.type = "button";
    remove.dataset.deleteComment = record.id;
    remove.setAttribute(
      "aria-label",
      "Excluir seu comentário e a resposta de Christian"
    );
    actions.appendChild(remove);
    surface.appendChild(actions);
    content.appendChild(surface);

    if (record.reply || record.pending) {
      const thread = element("div", "replies player-thread");
      thread.id = `replies-${record.id}`;
      if (record.reply) thread.appendChild(buildChristianReply(record));
      else thread.appendChild(typingIndicator());
      content.appendChild(thread);
    }

    main.appendChild(content);
    article.appendChild(main);
    return article;
  };

  const renderStoredComments = () => {
    document.querySelectorAll("[data-player-comments]").forEach((list) => {
      const records = playerComments[list.dataset.playerComments];
      if (!Array.isArray(records)) return;
      records.forEach((record) => {
        const thread = buildPlayerThread(list.dataset.playerComments, record);
        if (thread) list.appendChild(thread);
      });
    });
  };

  const updateThreadReply = (article, record) => {
    let thread = article.querySelector(".replies");
    if (!thread) {
      thread = element("div", "replies player-thread");
      thread.id = `replies-${record.id}`;
      const content = article.querySelector(".comment-content");
      if (content) content.appendChild(thread);
    }
    const typing = thread.querySelector(".typing-indicator");
    if (typing) typing.remove();
    const oldReply = thread.querySelector(".is-christian-reply");
    if (oldReply) oldReply.remove();
    const reply = buildChristianReply(record);
    reply.classList.add("is-new");
    thread.appendChild(reply);
  };

  const finalizeRecord = (record) => {
    if (!record.pending) return;
    record.reply = {
      text: record.pending.text,
      time: nowTime(),
      kind: record.pending.kind,
    };
    delete record.pending;
  };

  const applyReplyEffects = (kind) => {
    if (kind === "normal") {
      conversation.normalCount += 1;
    } else if (kind === "special") {
      conversation.specialUsed = true;
    }
    saveConversation();
    if (kind === "normal" && conversation.normalCount >= 5) {
      blockPlayer("limit");
    }
  };

  /* Private messages, blocking, notifications ------------------------------- */

  const dmList = document.querySelector("[data-dm-list]");
  const dmEmpty = document.querySelector("[data-dm-empty]");
  const dmLock = document.querySelector("[data-dm-lock]");
  const dmBadge = document.querySelector("[data-dm-badge]");
  const toastStack = document.querySelector("[data-toast-stack]");

  const updateDmBadge = () => {
    if (!dmBadge) return;
    const unread = Number(conversation.dmUnread || 0);
    dmBadge.hidden = unread === 0;
    dmBadge.textContent = String(unread);
  };

  const renderDms = () => {
    if (!dmList) return;
    dmList.innerHTML = "";
    conversation.privateMessages.forEach((message) => {
      const row = element("article", "dm-message");
      const head = element("div", "dm-head");
      head.appendChild(avatar(christianAvatar(), "avatar-comment"));
      const who = element("div", "dm-who");
      who.appendChild(element("strong", "", "Christian"));
      who.appendChild(
        element("span", "", `@chris_o_escritor · ${message.time}`)
      );
      head.appendChild(who);
      row.appendChild(head);
      row.appendChild(element("p", "dm-text", message.text));
      const status = element("span", "dm-status", "✓ recebida");
      row.appendChild(status);
      dmList.appendChild(row);
    });
    if (dmEmpty) dmEmpty.hidden = conversation.privateMessages.length > 0;
    if (dmLock) dmLock.hidden = !conversation.blocked;
    updateDmBadge();
  };

  const notify = (text, action) => {
    if (!toastStack) return;
    const toast = element("div", "toast");
    toast.appendChild(element("span", "toast-text", text));
    if (action) {
      const open = element("button", "toast-action", "Abrir");
      open.type = "button";
      open.addEventListener("click", () => {
        action();
        toast.remove();
      });
      toast.appendChild(open);
    }
    const close = element("button", "toast-close", "×");
    close.type = "button";
    close.setAttribute("aria-label", "Fechar notificação");
    close.addEventListener("click", () => toast.remove());
    toast.appendChild(close);
    toastStack.appendChild(toast);
    window.setTimeout(() => toast.remove(), 7000);
  };

  const openDialog = (id) => {
    const dialog = document.getElementById(id);
    if (!dialog || dialog.open) return;
    if (id === "dm-dialog") {
      const hadUnread = Number(conversation.dmUnread || 0) > 0;
      conversation.dmUnread = 0;
      saveConversation();
      updateDmBadge();
      if (hadUnread) window.setTimeout(runDmApexGlitch, 120);
    }
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  };

  const deliverPrivateMessage = (text) => {
    const dmDialog = document.getElementById("dm-dialog");
    conversation.privateMessages.push({
      id: `dm-${Date.now().toString(36)}`,
      text,
      time: nowTime(),
      received: true,
    });
    conversation.dmUnread =
      dmDialog && dmDialog.open ? 0 : Number(conversation.dmUnread || 0) + 1;
    saveConversation();
    renderDms();
    const dmNav = document.querySelector('[data-open-dialog="dm-dialog"]');
    transient(dmNav, "glitch-nav", 900);
    notify("Christian enviou uma mensagem privada.", () =>
      openDialog("dm-dialog")
    );
  };

  const deliverPendingDm = () => {
    const pending = conversation.pendingDm;
    if (!pending) return;
    conversation.pendingDm = null;
    saveConversation();
    deliverPrivateMessage(pending.text);
  };

  const schedulePrivateMessage = (text) => {
    const delay = 5000 + Math.floor(Math.random() * 7000);
    conversation.pendingDm = { text, dueAt: Date.now() + delay };
    saveConversation();
    window.setTimeout(deliverPendingDm, delay);
  };

  const restorePendingDm = () => {
    const pending = conversation.pendingDm;
    if (!pending || !pending.text) return;
    const remaining = Math.max(0, Number(pending.dueAt || 0) - Date.now());
    const wait = remaining > 0 ? remaining : 1200;
    window.setTimeout(deliverPendingDm, wait);
  };

  const blockPlayer = (reason) => {
    const wasBlocked = conversation.blocked;
    conversation.blocked = true;
    conversation.blockedReason = reason;
    saveConversation();
    busy.value = false;
    applyIdentity();
    renderDms();
    if (!wasBlocked && reason === "limit") {
      notify("Você não pode mais enviar mensagens para esta conta.");
    }
  };

  /* Composer state ----------------------------------------------------------- */

  const busy = { value: false };

  const updateComposers = () => {
    document.querySelectorAll("[data-composer]").forEach((form) => {
      const input = form.querySelector(".composer-input");
      const submit = form.querySelector(".composer-submit");
      const hint = form.querySelector("[data-composer-hint]");
      const status = form.querySelector("[data-composer-status]");
      const blocked = Boolean(conversation.blocked);
      const ready = hasPlayerName();
      const typing = busy.value;

      if (input) input.disabled = blocked || !ready || typing;
      if (submit) submit.disabled = blocked || !ready || typing;
      form.classList.toggle("is-blocked", blocked);

      if (hint) {
        hint.textContent = blocked
          ? "Conta bloqueada"
          : !ready
          ? "Escolha seu nome para participar"
          : typing
          ? "Christian está digitando…"
          : `${identity.name} · ${identity.handle}`;
      }
      if (status) {
        status.hidden = !blocked;
        status.textContent = blocked
          ? "Você não pode mais enviar mensagens para esta conta."
          : "";
      }
      if (input && !blocked && ready && !typing) {
        input.placeholder = "Escreva uma mensagem para Christian…";
      }
    });
  };

  const applyIdentity = () => {
    document.querySelectorAll(".composer-avatar").forEach((image) => {
      if (identity) image.src = identity.avatar;
    });
    document.querySelectorAll(".player-name").forEach((node) => {
      node.textContent = hasPlayerName() ? identity.name : "Você";
    });
    document.querySelectorAll(".player-handle").forEach((node) => {
      node.textContent = hasPlayerName() ? identity.handle : "@voce";
    });
    document.querySelectorAll(".player-avatar").forEach((image) => {
      if (identity) image.src = identity.avatar;
    });
    const settingsAvatar = document.querySelector("[data-settings-avatar]");
    if (settingsAvatar && identity) settingsAvatar.src = identity.avatar;
    const settingsName = document.querySelector("[data-settings-name]");
    if (settingsName) settingsName.value = hasPlayerName() ? identity.name : "";
    const settingsHandle = document.querySelector("[data-settings-handle]");
    if (settingsHandle) {
      settingsHandle.textContent = hasPlayerName() ? identity.handle : "@voce";
    }
    const dmAvatar = document.querySelector("[data-dm-player-avatar]");
    if (dmAvatar && identity) dmAvatar.src = identity.avatar;
    renderIdentityArea();
    updateComposers();
  };

  /* Sending ------------------------------------------------------------------ */

  const scheduleReply = (postId, record) => {
    const { text, kind, collapse } = record.pending;
    persistComments();
    busy.value = true;
    updateComposers();

    const startReply = () => {
      window.setTimeout(() => {
        finalizeRecord(record);
        persistComments();
        const article = document.getElementById(`c-${record.id}`);
        if (article) updateThreadReply(article, record);
        applyReplyEffects(record.reply.kind);

        if (record.reply.kind === "special") {
          runHeavyGlitch("special", article || document);
        } else if (record.reply.kind === "accusation") {
          runHeavyGlitch("accusation", document);
        }

        if (record.reply.kind === "accusation") {
          blockPlayer("accusation");
          schedulePrivateMessage(
            privateMessage(identity ? identity.name : "jogador")
          );
        } else {
          busy.value = false;
          updateComposers();
        }
      }, delayFor(text));
    };

    if (collapse) {
      runCollapseSequence().then(startReply);
    } else {
      startReply();
    }
  };

  document.addEventListener("submit", (event) => {
    const form = event.target.closest("[data-composer]");
    if (!form) return;
    event.preventDefault();

    if (conversation.blocked || busy.value) return;
    if (!hasPlayerName()) {
      renderIdentityArea();
      if (identitySlot) {
        identitySlot.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      return;
    }

    const postId = form.dataset.post;
    const input = form.querySelector(".composer-input");
    const text = input ? input.value.trim() : "";
    if (!text) {
      if (input) input.focus();
      return;
    }

    const record = {
      id: makeId("pc", postId),
      text,
      time: nowTime(),
      reply: null,
    };
    const kind = detectTrigger(text);
    record.pending = {
      text:
        kind === "accusation"
          ? ACCUSATION_PUBLIC
          : kind === "special"
          ? SPECIAL_REPLY
          : pickNormalReply(),
      kind,
      collapse: triggerCategories(text).size >= 2,
    };
    if (!Array.isArray(playerComments[postId])) playerComments[postId] = [];
    playerComments[postId].push(record);
    persistComments();

    const list = document.querySelector(`[data-player-comments="${postId}"]`);
    const thread = buildPlayerThread(postId, record, { animate: true });
    if (list && thread) list.appendChild(thread);

    input.value = "";
    input.style.height = "";
    scheduleReply(postId, record);
  });

  document.addEventListener("input", (event) => {
    const input = event.target.closest(".composer-input");
    if (!input) return;
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
  });

  document.addEventListener("keydown", (event) => {
    const input = event.target.closest(".composer-input");
    if (!input || !(event.ctrlKey || event.metaKey) || event.key !== "Enter") {
      return;
    }
    event.preventDefault();
    const form = input.closest("form");
    if (form) form.requestSubmit();
  });

  document.addEventListener("click", (event) => {
    const button = event.target.closest("[data-delete-comment]");
    if (!button) return;
    const id = button.dataset.deleteComment;
    const article = document.getElementById(`c-${id}`);
    const list = article ? article.closest("[data-player-comments]") : null;
    const postId = list ? list.dataset.playerComments : null;

    if (postId && Array.isArray(playerComments[postId])) {
      playerComments[postId] = playerComments[postId].filter(
        (record) => record.id !== id
      );
      if (!playerComments[postId].length) delete playerComments[postId];
      persistComments();
    }

    likedIds.delete(`like-${id}`);
    likedIds.delete(`like-${id}-r1`);
    storage.set(KEYS.likes, Array.from(likedIds));

    if (article) {
      article.classList.add("is-removing");
      const remove = () => article.remove();
      article.addEventListener("animationend", remove, { once: true });
      window.setTimeout(remove, 400);
    }
  });

  /* Dialogs, settings and reset ---------------------------------------------- */

  document.addEventListener("click", (event) => {
    const trigger = event.target.closest("[data-open-dialog]");
    if (!trigger) return;
    openDialog(trigger.dataset.openDialog);
  });

  document
    .querySelectorAll("[data-open-dialog]")
    .forEach((trigger) => trigger.setAttribute("aria-haspopup", "dialog"));

  const settingsForm = document.querySelector("[data-settings-form]");
  if (settingsForm) {
    settingsForm.addEventListener("submit", (event) => {
      event.preventDefault();
      const input = settingsForm.querySelector("[data-settings-name]");
      const name = input ? input.value.trim() : "";
      if (!name) {
        if (input) input.focus();
        return;
      }
      if (identity) {
        identity = { ...identity, name, handle: `@${slug(name)}` };
        storage.set(KEYS.identity, identity);
        applyIdentity();
      } else {
        const picked = pickAvatar();
        saveIdentity(name, picked.src, picked.used);
      }
      const note = document.querySelector("[data-settings-note]");
      if (note) note.textContent = "Nome salvo.";
    });
  }

  document.querySelector("[data-reset-name]")?.addEventListener("click", () => {
    const ok = window.confirm(
      "Reiniciar apenas o nome do jogador? Os comentários, curtidas, mensagens e o restante da sessão serão mantidos."
    );
    if (!ok) return;
    if (identity) {
      identity = { ...identity, name: "", handle: "" };
      storage.set(KEYS.identity, identity);
    }
    bumpCorruption("reset");
    window.location.reload();
  });

  /* Simulated instability ---------------------------------------------------- */

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const glitch = {
    enabled: Boolean(storage.get(KEYS.glitches, !reducedMotion.matches)),
    timer: 0,
    last: -1,
    crash: false,
    heavy: false,
  };

  const sessionStore = {
    get(key) {
      try {
        return window.sessionStorage.getItem(key);
      } catch (error) {
        return null;
      }
    },
    set(key, value) {
      try {
        window.sessionStorage.setItem(key, value);
      } catch (error) {
        /* sessionStorage may be unavailable */
      }
    },
  };

  const pickRandom = (list, exclude) => {
    if (!list.length) return null;
    const pool =
      list.length > 1 && exclude !== undefined
        ? list.filter((item) => item !== exclude)
        : list;
    const source = pool.length ? pool : list;
    return source[Math.floor(Math.random() * source.length)];
  };

  const transient = (target, className, duration) => {
    if (!target) return;
    target.classList.add(className);
    window.setTimeout(() => target.classList.remove(className), duration);
  };

  const overlayFor = (className, duration, text) => {
    const overlay = element("div", className);
    if (text) overlay.appendChild(element("span", "glitch-overlay-text", text));
    document.body.appendChild(overlay);
    window.setTimeout(() => overlay.remove(), duration);
  };

  const glitchEffects = [
    () => {
      const posts = Array.from(document.querySelectorAll(".post"));
      transient(pickRandom(posts, null), "glitch-flicker", 950);
    },
    () => {
      transient(document.querySelector(".day-section"), "glitch-feed", 800);
    },
    () => {
      const avatars = Array.from(
        document.querySelectorAll(
          ".comment .avatar, .profile-avatar, .account-avatar"
        )
      );
      transient(pickRandom(avatars, null), "glitch-avatar", 950);
    },
    () => overlayFor("glitch-interference", 650),
    () => {
      const toast = element("div", "toast toast-phantom");
      toast.appendChild(element("span", "toast-text", "conexão instável..."));
      (document.querySelector("[data-toast-stack]") || document.body).appendChild(
        toast
      );
      window.setTimeout(() => toast.remove(), 1500);
    },
    () => {
      transient(document.querySelector(".app"), "glitch-frozen", 1300);
    },
    () => overlayFor("glitch-blackout", 300),
    () => {
      const items = Array.from(
        document.querySelectorAll(".nav-item, .day-nav a, .rail-card")
      );
      transient(pickRandom(items, null), "glitch-displace", 700);
    },
  ];

  const canGlitch = () =>
    glitch.enabled &&
    !reducedMotion.matches &&
    !glitch.crash &&
    !glitch.heavy;

  const runRandomGlitch = () => {
    if (!canGlitch()) return false;
    const options = glitchEffects
      .map((effect, index) => index)
      .filter((index) => index !== glitch.last);
    const chosen = options[Math.floor(Math.random() * options.length)];
    glitch.last = chosen;
    glitchEffects[chosen]();
    return true;
  };

  const scheduleGlitch = () => {
    window.clearTimeout(glitch.timer);
    if (!canGlitch()) return;
    const delay = 30000 + Math.floor(Math.random() * 45000);
    glitch.timer = window.setTimeout(() => {
      if (!document.hidden && canGlitch()) runRandomGlitch();
      scheduleGlitch();
    }, delay);
  };

  const CRASH_SEEN = "fio:crash-seen:v1";
  let crashTimers = [];
  let crashOverlay = null;

  const clearCrashTimers = () => {
    crashTimers.forEach((timer) => window.clearTimeout(timer));
    crashTimers = [];
  };

  const crashStep = (delay, action) => {
    crashTimers.push(window.setTimeout(action, delay));
  };

  const endCrash = () => {
    clearCrashTimers();
    glitch.crash = false;
    document.querySelector(".app")?.classList.remove("glitch-frozen");
    if (crashOverlay) {
      const overlay = crashOverlay;
      crashOverlay = null;
      overlay.classList.add("is-leaving");
      window.setTimeout(() => overlay.remove(), 450);
    }
    scheduleGlitch();
  };

  const showCrashRestart = () => {
    if (!crashOverlay) return;
    crashOverlay.classList.add("is-restarting");
    const title = crashOverlay.querySelector("[data-crash-title]");
    const text = crashOverlay.querySelector("[data-crash-text]");
    const actions = crashOverlay.querySelector("[data-crash-actions]");
    if (title) title.textContent = "reiniciando fio…";
    if (text) text.textContent = "Recuperando a sessão. Nenhum dado será perdido.";
    if (actions) actions.hidden = true;
  };

  const runCrashSequence = ({ force = false } = {}) => {
    if (glitch.crash || reducedMotion.matches) return;
    if (!force && !glitch.enabled) return;
    if (!force && sessionStore.get(CRASH_SEEN)) return;
    sessionStore.set(CRASH_SEEN, "1");
    glitch.crash = true;
    window.clearTimeout(glitch.timer);
    document.querySelectorAll("dialog[open]").forEach((dialog) => dialog.close());

    crashOverlay = element("div", "crash-overlay");
    crashOverlay.setAttribute("role", "alertdialog");
    crashOverlay.setAttribute("aria-label", "Falha simulada da aplicação");
    crashOverlay.innerHTML = `
      <div class="crash-screen">
        <div class="crash-window">
          <header class="crash-titlebar">
            <span class="crash-dot" aria-hidden="true"></span>
            <span class="crash-dot" aria-hidden="true"></span>
            <span class="crash-dot" aria-hidden="true"></span>
            <strong>fio</strong>
          </header>
          <div class="crash-body">
            <div class="crash-spinner" aria-hidden="true"></div>
            <p class="crash-title" data-crash-title>Carregando a interface…</p>
            <p class="crash-text" data-crash-text>Isso pode levar alguns segundos.</p>
            <div class="crash-actions" data-crash-actions hidden>
              <button type="button" class="crash-secondary" data-crash-wait>Aguardar</button>
              <button type="button" class="crash-primary" data-crash-close>Fechar aplicativo</button>
            </div>
          </div>
        </div>
        <button type="button" class="crash-skip" data-crash-skip>pular sequência</button>
      </div>`;
    document.body.appendChild(crashOverlay);
    document.querySelector(".app")?.classList.add("glitch-frozen");

    crashOverlay
      .querySelector("[data-crash-skip]")
      ?.addEventListener("click", endCrash);
    crashOverlay
      .querySelector("[data-crash-wait]")
      ?.addEventListener("click", showCrashRestart);
    crashOverlay
      .querySelector("[data-crash-close]")
      ?.addEventListener("click", showCrashRestart);

    crashStep(900, () => {
      if (!crashOverlay) return;
      const title = crashOverlay.querySelector("[data-crash-title]");
      const text = crashOverlay.querySelector("[data-crash-text]");
      const actions = crashOverlay.querySelector("[data-crash-actions]");
      if (title) title.textContent = "A aplicação fio parou de responder";
      if (text) {
        text.textContent =
          "A janela não está respondendo. Aguarde ou feche o aplicativo.";
      }
      if (actions) actions.hidden = false;
    });
    crashStep(2400, showCrashRestart);
    crashStep(3800, endCrash);
  };

  /* Progressive corruption and cinematic glitches --------------------------- */

  const corruption = Object.assign(
    { visits: 0, resets: 0 },
    storage.get(KEYS.corruption, {})
  );
  corruption.visits = Math.min(Number(corruption.visits || 0) + 1, 60);
  storage.set(KEYS.corruption, corruption);
  const corruptionLevel = Math.min(
    Math.max(0, corruption.visits - 1) + Number(corruption.resets || 0),
    7
  );

  const bumpCorruption = (kind) => {
    if (kind === "reset") {
      corruption.resets = Number(corruption.resets || 0) + 1;
    }
    storage.set(KEYS.corruption, corruption);
  };

  const ZALGO_MARKS = [
    "\u0300", "\u0301", "\u0302", "\u0303", "\u0308", "\u030A", "\u0315",
    "\u0316", "\u0317", "\u0323", "\u0325", "\u0330", "\u0332", "\u0336",
    "\u0337", "\u0345", "\u0353", "\u0354", "\u0355", "\u0356",
  ];

  const zalgo = (text, intensity = 2) =>
    Array.from(String(text))
      .map((char) => {
        if (char === " ") return char;
        let out = char;
        for (let i = 0; i < intensity; i += 1) {
          out += ZALGO_MARKS[Math.floor(Math.random() * ZALGO_MARKS.length)];
        }
        return out;
      })
      .join("");

  const corruptTextTransient = (node, duration = 1600, intensity = 2) => {
    if (!node || node.dataset.corrupting === "1") return;
    const original = node.textContent;
    node.dataset.corrupting = "1";
    node.classList.add("is-corrupted");
    node.textContent = zalgo(original, intensity);
    window.setTimeout(() => {
      node.textContent = original;
      node.classList.remove("is-corrupted");
      delete node.dataset.corrupting;
    }, duration);
  };

  const corruptionTargets = () =>
    Array.from(
      document.querySelectorAll(
        ".topbar-title h1, .day-count, .day-date, .rail-card h2, .comments-head h3, .brand-word"
      )
    );

  const applyProgressiveCorruption = (level) => {
    if (level <= 0) return;
    document.body.classList.add(`corruption-${Math.min(level, 7)}`);

    const targets = corruptionTargets();
    const count = Math.min(1 + level, 5, targets.length);
    for (let i = 0; i < count; i += 1) {
      const node = targets[(i * 3 + level) % targets.length];
      window.setTimeout(
        () =>
          corruptTextTransient(
            node,
            1400 + level * 280,
            1 + Math.ceil(level / 2)
          ),
        2400 + i * 1200
      );
    }

    if (level >= 2) {
      window.setTimeout(() => {
        const toast = element("div", "toast toast-phantom");
        toast.appendChild(
          element("span", "toast-text", zalgo("conexão restabelecida", 3))
        );
        (document.querySelector("[data-toast-stack]") || document.body).appendChild(
          toast
        );
        window.setTimeout(() => toast.remove(), 1800);
      }, 3200);
    }

    if (level >= 3) {
      window.setTimeout(() => {
        const items = Array.from(
          document.querySelectorAll(".nav-item, .rail-card, .day-head")
        );
        transient(pickRandom(items, null), "glitch-displace", 900);
      }, 4000);
    }

    if (level >= 5) {
      window.setTimeout(() => {
        const avatars = Array.from(document.querySelectorAll(".comment .avatar"));
        transient(pickRandom(avatars, null), "glitch-avatar", 800);
      }, 5400);
    }
  };

  let startupTimer = 0;

  const runStartupGlitch = () => {
    if (!canGlitch()) return;
    const app = document.querySelector(".app");
    if (!app) return;
    app.classList.add("startup-glitch");
    document.body.classList.add("startup-scan");
    overlayFor("glitch-interference", 650);

    const posts = Array.from(document.querySelectorAll(".post"));
    transient(pickRandom(posts, null), "glitch-flicker", 700);
    transient(pickRandom(posts, null), "glitch-displace", 600);

    const avatars = Array.from(document.querySelectorAll(".comment .avatar"));
    transient(pickRandom(avatars, null), "glitch-avatar", 700);

    window.setTimeout(() => {
      app.classList.remove("startup-glitch");
      document.body.classList.remove("startup-scan");
    }, 2800);
  };

  const scheduleStartupGlitch = (delay = 2000, attempts = 0) => {
    window.clearTimeout(startupTimer);
    startupTimer = window.setTimeout(() => {
      if (!glitch.enabled || reducedMotion.matches) return;
      if (glitch.crash && attempts < 8) {
        scheduleStartupGlitch(900, attempts + 1);
        return;
      }
      runStartupGlitch();
    }, delay);
  };

  const HEAVY_DURATIONS = { special: 2600, accusation: 3800, dm: 5200 };
  let heavyCleanup = null;

  const runHeavyGlitch = (kind, scope) => {
    if (!glitch.enabled || reducedMotion.matches || glitch.crash) return;
    if (heavyCleanup) heavyCleanup();

    glitch.heavy = true;
    const duration = HEAVY_DURATIONS[kind] || 2600;
    const root = scope || document;
    document.body.classList.add(`heavy-${kind}`);

    const avatars = Array.from(root.querySelectorAll(".avatar")).slice(0, 12);
    const texts = Array.from(
      root.querySelectorAll(".comment-text, .post-text, .dm-text")
    );
    const cards = Array.from(
      root.querySelectorAll(".comment-surface, .post, .dm-message")
    ).slice(0, 4);

    avatars.forEach((node) => node.classList.add("glitch-avatar-strong"));
    texts.slice(0, 3).forEach((node) => node.classList.add("glitch-text-strong"));
    cards.forEach((node) => node.classList.add("glitch-card-strong"));

    const overlay = element("div", `heavy-overlay heavy-${kind}`);
    overlay.setAttribute("aria-hidden", "true");
    document.body.appendChild(overlay);

    const cleanup = () => {
      avatars.forEach((node) => node.classList.remove("glitch-avatar-strong"));
      texts.forEach((node) => node.classList.remove("glitch-text-strong"));
      cards.forEach((node) => node.classList.remove("glitch-card-strong"));
      overlay.remove();
      document.body.classList.remove(`heavy-${kind}`);
      glitch.heavy = false;
      heavyCleanup = null;
    };
    heavyCleanup = cleanup;
    window.setTimeout(cleanup, duration);
  };

  const runDmApexGlitch = () => {
    if (!glitch.enabled || reducedMotion.matches) return;
    const message = document.querySelector(".dm-message");
    const dialog = document.getElementById("dm-dialog");
    if (!message || !dialog) return;

    const name = message.querySelector(".dm-who strong");
    const originalName = name ? name.textContent : "";
    if (name) name.textContent = zalgo("Christian", 3);
    message.classList.add("dm-corrupt");
    dialog.classList.add("dm-dialog-glitch");

    runHeavyGlitch("dm", dialog);
    window.setTimeout(() => {
      message.classList.remove("dm-corrupt");
      dialog.classList.remove("dm-dialog-glitch");
      if (name) name.textContent = originalName;
    }, HEAVY_DURATIONS.dm);
  };

  const triggerCategories = (text) => {
    const flat = normalize(text);
    const categories = new Set();
    if (/(matou|matar|matando|assassin|acabou com|morta|morto)/.test(flat)) {
      categories.add("death");
    }
    if (/(machuc|feri|agred|violent|estupr)/.test(flat)) {
      categories.add("violence");
    }
    if (/(sequestr|presa|preso|prende|levou|carregou|escondeu|escondida|manteve|mantendo)/.test(flat)) {
      categories.add("kidnap");
    }
    if (/(desaparec|sumiu|sumico)/.test(flat)) {
      categories.add("disappearance");
    }
    if (mentionsRelationship(text)) categories.add("relationship");
    if (
      /\b(voce|vc)\b/.test(flat) &&
      /(fez|fazer|aconteceu)/.test(flat) &&
      /(luana|ela|garota|menina)/.test(flat)
    ) {
      categories.add("whatdid");
    }
    return categories;
  };

  const runCollapseSequence = () => {
    if (!canGlitch()) return Promise.resolve();
    const duration = 6000 + Math.floor(Math.random() * 4000);
    const main = document.querySelector(".main");
    const overlay = element("div", "collapse-overlay");
    overlay.setAttribute("aria-hidden", "true");
    document.body.appendChild(overlay);
    document.body.classList.add("collapse-active");
    if (main) main.classList.add("collapse-feed");

    return new Promise((resolve) => {
      const phase = (ratio, action) =>
        window.setTimeout(action, Math.round(duration * ratio));

      phase(0.12, () => main?.classList.add("collapse-cards"));
      phase(0.34, () => {
        main?.classList.add("collapse-text");
        overlay.appendChild(
          element("div", "collapse-corrupt-text", zalgo("está tudo normal", 4))
        );
      });
      phase(0.58, () => overlay.classList.add("is-dark"));
      phase(0.76, () => {
        overlay.classList.remove("is-dark");
        main?.classList.remove("collapse-cards", "collapse-text");
      });
      phase(0.9, () => {
        main?.classList.remove("collapse-feed");
        overlay.classList.remove("is-visible");
      });
      phase(1, () => {
        overlay.remove();
        document.body.classList.remove("collapse-active");
        main?.classList.remove("collapse-feed", "collapse-cards", "collapse-text");
        resolve();
      });
    });
  };

  /* Settings for the simulated effects */

  const glitchToggle = document.querySelector("[data-glitch-toggle]");
  if (glitchToggle) {
    glitchToggle.checked = glitch.enabled;
    glitchToggle.addEventListener("change", () => {
      glitch.enabled = glitchToggle.checked;
      storage.set(KEYS.glitches, glitch.enabled);
      if (glitch.enabled) scheduleGlitch();
      else window.clearTimeout(glitch.timer);
    });
  }

  document.querySelector("[data-test-glitch]")?.addEventListener("click", () => {
    if (glitch.enabled) runRandomGlitch();
  });

  document
    .querySelector("[data-simulate-crash]")
    ?.addEventListener("click", () => runCrashSequence({ force: true }));

  if (typeof reducedMotion.addEventListener === "function") {
    reducedMotion.addEventListener("change", () => {
      if (reducedMotion.matches) window.clearTimeout(glitch.timer);
      else scheduleGlitch();
    });
  }

  scheduleGlitch();
  window.setTimeout(() => runCrashSequence(), 350);
  scheduleStartupGlitch();
  window.setTimeout(() => {
    if (glitch.enabled && !reducedMotion.matches) {
      applyProgressiveCorruption(corruptionLevel);
    }
  }, 1200);

  /* Restore ------------------------------------------------------------------ */

  const resolvePendingOnLoad = () => {
    let accusation = false;
    Object.keys(playerComments).forEach((postId) => {
      const records = playerComments[postId];
      if (!Array.isArray(records)) return;
      records.forEach((record) => {
        if (record.pending) {
          finalizeRecord(record);
          if (record.reply.kind === "normal") conversation.normalCount += 1;
          else if (record.reply.kind === "special") conversation.specialUsed = true;
        }
        if (record.reply && record.reply.kind === "accusation") accusation = true;
      });
    });

    if (conversation.normalCount >= 5 && !conversation.blocked) {
      conversation.blocked = true;
      conversation.blockedReason = "limit";
    }
    if (accusation) {
      conversation.blocked = true;
      conversation.blockedReason = "accusation";
      if (!conversation.privateMessages.length && !conversation.pendingDm) {
        conversation.pendingDm = {
          text: privateMessage(identity ? identity.name : "jogador"),
          dueAt: Date.now() + 4000,
        };
      }
    }
    persistComments();
    saveConversation();
  };

  resolvePendingOnLoad();
  renderStoredComments();
  applyIdentity();
  renderDms();
  restorePendingDm();
  syncAllLikes();
})();
