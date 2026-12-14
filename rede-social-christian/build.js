"use strict";

const fs = require("fs");
const path = require("path");
const vm = require("vm");

const base = __dirname;
const dataPath = path.join(base, "data.js");
const cssPath = path.join(base, "styles.css");
const appPath = path.join(base, "app.js");
const fontPath = path.join(base, "assets", "fonts", "Inter-400.woff2");
const faviconPath = path.join(base, "assets", "favicon.svg");

const ctx = { window: {} };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(dataPath, "utf8"), ctx);

const site = ctx.window.FIO;
const { profile, users, posts } = site;
const number = new Intl.NumberFormat("pt-BR");

const escapeHtml = (value) =>
  String(value).replace(/[&<>"']/g, (char) => {
    switch (char) {
      case "&":
        return "&amp;";
      case "<":
        return "&lt;";
      case ">":
        return "&gt;";
      case '"':
        return "&quot;";
      default:
        return "&#39;";
    }
  });

const formatNumber = (value) => number.format(value);

const countComments = (comment) =>
  1 + comment.replies.reduce((sum, reply) => sum + countComments(reply), 0);

const countPostComments = (post) =>
  post.comments.reduce((sum, comment) => sum + countComments(comment), 0);

const totalComments = posts.reduce(
  (sum, post) => sum + countPostComments(post),
  0
);

const icon = (name, className = "") => {
  const paths = {
    user: '<path d="M20 21a8 8 0 0 0-16 0"/><circle cx="12" cy="7" r="4"/>',
    calendar:
      '<rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M8 3v4M16 3v4M3.5 10h17"/>',
    comment:
      '<path d="M21 11.5a8.5 8.5 0 0 1-12.6 7.5L4 20.5l1.4-4.2A8.5 8.5 0 1 1 21 11.5Z"/>',
    repeat:
      '<path d="m17 2 4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15"/><path d="m7 22-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/>',
    heart:
      '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.6l-1-1a5.5 5.5 0 0 0-7.8 7.8l1 1L12 21l7.8-7.6 1-1a5.5 5.5 0 0 0 0-7.8Z"/>',
    share:
      '<path d="M12 3v12"/><path d="m7 8 5-5 5 5"/><path d="M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6"/>',
    eye: '<path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z"/><circle cx="12" cy="12" r="3"/>',
    chevron: '<path d="m6 9 6 6 6-6"/>',
    close: '<path d="m6 6 12 12M18 6 6 18"/>',
    settings:
      '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>',
    mail: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="m3.5 7 8.5 6 8.5-6"/>',
    lock: '<rect x="4.5" y="10.5" width="15" height="10" rx="2.5"/><path d="M8 10.5V7.5a4 4 0 0 1 8 0v3"/>',
    check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  };

  return `<svg class="${className}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths[name]}</svg>`;
};

const brandMark = (className = "brand-mark") => `
  <svg class="${className}" viewBox="0 0 36 36" aria-hidden="true" focusable="false">
    <rect width="36" height="36" rx="10" fill="#0f1419"/>
    <path d="M9 24.5c0-7.2 4-12 9-12s9 4.8 9 12" fill="none" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round"/>
    <circle cx="9" cy="24.5" r="2.4" fill="#ffffff"/>
    <circle cx="27" cy="24.5" r="2.4" fill="#ffffff"/>
    <circle cx="18" cy="12.5" r="2.4" fill="#ffffff"/>
  </svg>`;

const build = ({ inlineAssets = false } = {}) => {
  const assetCache = new Map();

  const assetUrl = (relativePath) => {
    if (!inlineAssets || /^(?:data:|https?:)/.test(relativePath)) {
      return relativePath;
    }
    if (!assetCache.has(relativePath)) {
      const absolute = path.join(base, relativePath);
      const extension = path.extname(relativePath).toLowerCase();
      const mime =
        extension === ".svg"
          ? "image/svg+xml"
          : extension === ".png"
          ? "image/png"
          : extension === ".webp"
          ? "image/webp"
          : "image/jpeg";
      const data = fs.readFileSync(absolute).toString("base64");
      assetCache.set(relativePath, `data:${mime};base64,${data}`);
    }
    return assetCache.get(relativePath);
  };

  const userAvatar = (handle, className) => {
    const user = users[handle];
    if (!user) throw new Error(`Usuário sem cadastro: ${handle}`);
    return `<img class="avatar ${className}" src="${assetUrl(
      user.avatar
    )}" alt="Avatar de ${escapeHtml(
      user.name
    )}" width="48" height="48" decoding="async">`;
  };

  const profileButton = (handle, inner, className = "") => {
    const user = users[handle];
    if (!user) throw new Error(`Usuário sem cadastro: ${handle}`);
    return `<button type="button" class="user-link ${className}" data-profile="${handle}" aria-haspopup="dialog" aria-label="Abrir perfil de ${escapeHtml(
      user.name
    )}">${inner}</button>`;
  };

  const likeButton = (id, count, label) => `
    <button class="metric like-button" type="button" data-like-id="${escapeHtml(
      id
    )}" data-like-count="${count}" data-like-label="${escapeHtml(
    label
  )}" aria-pressed="false" aria-label="Curtir ${escapeHtml(label)}">
      ${icon("heart")}<span class="like-count">${formatNumber(count)}</span>
    </button>`;

  const composer = (post) => `
    <div class="player-comments" data-player-comments="${post.id}" aria-live="polite"></div>
    <form class="composer" data-composer data-post="${post.id}">
      <img class="avatar composer-avatar" src="${assetUrl(
        "assets/avatar-voce.svg"
      )}" alt="" width="36" height="36" decoding="async">
      <div class="composer-body">
        <label class="sr-only" for="composer-${post.id}">Escreva um comentário na publicação de Christian</label>
        <textarea class="composer-input" id="composer-${post.id}" rows="1" maxlength="500" placeholder="Defina seu nome para responder…" disabled></textarea>
        <div class="composer-foot">
          <span class="composer-hint" data-composer-hint>Escolha seu nome para participar</span>
          <button class="composer-submit" type="submit" disabled>Responder</button>
        </div>
        <p class="composer-status" data-composer-status hidden></p>
      </div>
    </form>`;

  const renderComment = (comment) => {
    const user = users[comment.author];
    if (!user) throw new Error(`Usuário sem cadastro: ${comment.author}`);

    const isAuthor = comment.author === "chris_o_escritor";
    const replyCount = comment.replies.length;
    const replyNoun = replyCount === 1 ? "resposta" : "respostas";
    const repliesId = `replies-${comment.id}`;

    return `
      <article class="comment${isAuthor ? " is-author" : ""}" id="c-${comment.id}">
        <div class="comment-main">
          ${profileButton(comment.author, userAvatar(comment.author, "avatar-comment"), "avatar-link")}
          <div class="comment-content">
            <div class="comment-surface">
              <header class="comment-head">
                ${profileButton(comment.author, escapeHtml(user.name), "display-name")}
                ${isAuthor ? '<span class="author-badge">autor</span>' : ""}
                ${profileButton(comment.author, escapeHtml(user.handle), "handle")}
                <a class="comment-time" href="#c-${
                  comment.id
                }" aria-label="Link para o comentário de ${escapeHtml(
      user.name
    )} às ${comment.time}">${comment.time}</a>
              </header>
              <p class="comment-text">${escapeHtml(comment.text)}</p>
              <div class="comment-actions">
                <span class="metric" title="Respostas">
                  ${icon("comment")}<span class="sr-only">Respostas: </span>${replyCount}
                </span>
                ${likeButton(
                  `comment-${comment.id}`,
                  comment.likes,
                  `comentário de ${user.name}`
                )}
              </div>
              ${
                replyCount
                  ? `<button class="thread-toggle" type="button" aria-expanded="false" aria-controls="${repliesId}" data-count="${replyCount}">
                      ${icon("chevron")}
                      <span class="toggle-label">Mostrar ${replyCount} ${replyNoun}</span>
                    </button>`
                  : ""
              }
            </div>
            ${
              replyCount
                ? `<div class="replies" id="${repliesId}" hidden>
                    ${comment.replies.map(renderComment).join("")}
                  </div>`
                : ""
            }
          </div>
        </div>
      </article>`;
  };

  const renderPost = (post) => {
    const commentCount = countPostComments(post);
    const date = `${post.shortDate} de 2026`;

    return `
      <article class="post" id="post-${post.id}">
        <header class="post-head">
          ${profileButton("chris_o_escritor", userAvatar("chris_o_escritor", "avatar-post"), "avatar-link")}
          <div class="post-identity">
            <div class="post-name-line">
              ${profileButton("chris_o_escritor", escapeHtml(profile.name), "display-name")}
              <span class="author-badge">autor</span>
            </div>
            <div class="post-sub">
              ${profileButton("chris_o_escritor", `@${escapeHtml(profile.handle)}`, "handle")}
              <span class="dot-sep" aria-hidden="true">·</span>
              <a class="post-time" href="#post-${post.id}" aria-label="Link para a publicação de ${escapeHtml(
      date
    )} às ${post.time}">${post.time} · ${escapeHtml(date)}</a>
            </div>
          </div>
        </header>

        <p class="post-text">${escapeHtml(post.text)}</p>

        <div class="post-views">
          ${icon("eye")}
          <span>${formatNumber(post.views)} visualizações</span>
        </div>

        <div class="post-actions" aria-label="Métricas da publicação">
          <span class="metric" title="Comentários">
            ${icon("comment")}<span class="sr-only">Comentários: </span>${formatNumber(
      commentCount
    )}
          </span>
          <span class="metric" title="Reposts">
            ${icon("repeat")}<span class="sr-only">Reposts: </span>${formatNumber(
      post.reposts
    )}
          </span>
          ${likeButton(`post-${post.id}`, post.likes, "publicação de Christian")}
          <span class="metric" title="Compartilhar">
            ${icon("share")}<span class="sr-only">Compartilhar</span>
          </span>
        </div>

        <section class="comments" aria-labelledby="comments-${post.id}">
          <div class="comments-head">
            <h3 id="comments-${post.id}">Comentários</h3>
            <span>${formatNumber(commentCount)}</span>
          </div>
          <div class="comment-list">
            ${post.comments.map(renderComment).join("")}
          </div>
          ${composer(post)}
        </section>
      </article>`;
  };

  const allComments = [];
  posts.forEach((post) => {
    const walk = (comment) => {
      allComments.push({ comment, post });
      comment.replies.forEach(walk);
    };
    post.comments.forEach(walk);
  });

  const shorten = (text, max = 96) => {
    const flat = text.replace(/\s+/g, " ").trim();
    return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
  };

  const renderProfileDialogs = () =>
    Object.entries(users)
      .map(([handle, user]) => {
        const own = allComments.filter(({ comment }) => comment.author === handle);
        const ownPosts = handle === "chris_o_escritor" ? posts : [];
        const items = [
          ...ownPosts.map(
            (post) =>
              `<a class="dialog-item" href="#post-${post.id}"><span class="dialog-item-meta">${escapeHtml(
                post.dayLabel
              )} · ${escapeHtml(post.shortDate)} · publicação</span><span class="dialog-item-text">${escapeHtml(
                shorten(post.text)
              )}</span></a>`
          ),
          ...own.map(
            ({ comment, post }) =>
              `<a class="dialog-item" href="#c-${comment.id}"><span class="dialog-item-meta">${escapeHtml(
                post.dayLabel
              )} · ${escapeHtml(post.shortDate)} · ${comment.time}</span><span class="dialog-item-text">${escapeHtml(
                shorten(comment.text)
              )}</span></a>`
          ),
        ];
        const stats = [
          ownPosts.length
            ? `<span><strong>${ownPosts.length}</strong> ${
                ownPosts.length === 1 ? "publicação" : "publicações"
              }</span>`
            : "",
          `<span><strong>${own.length}</strong> ${
            own.length === 1 ? "comentário" : "comentários"
          }</span>`,
        ]
          .filter(Boolean)
          .join("");

        return `
        <dialog class="profile-dialog" id="profile-${handle}" aria-labelledby="profile-${handle}-name">
          <div class="dialog-shell">
            <form method="dialog" class="dialog-form">
              <button class="dialog-close" type="submit" aria-label="Fechar perfil">${icon(
                "close"
              )}</button>
            </form>
            <div class="dialog-head">
              <img class="dialog-avatar" src="${assetUrl(
                user.avatar
              )}" alt="Avatar de ${escapeHtml(user.name)}" width="76" height="76" decoding="async">
              <div>
                <h2 class="dialog-name" id="profile-${handle}-name">${escapeHtml(
          user.name
        )}</h2>
                <p class="dialog-handle">${escapeHtml(user.handle)}</p>
                <p class="dialog-stats">${stats}</p>
              </div>
            </div>
            <div class="dialog-list" aria-label="Participações neste perfil">
              ${items.join("") || '<p class="dialog-empty">Sem participações registradas.</p>'}
            </div>
          </div>
        </dialog>`;
      })
      .join("");

  const renderAccountDialogs = () => `
    <dialog class="profile-dialog settings-dialog" id="settings-dialog" aria-labelledby="settings-title">
      <div class="dialog-shell">
        <form method="dialog" class="dialog-form">
          <button class="dialog-close" type="submit" aria-label="Fechar configurações">${icon(
            "close"
          )}</button>
        </form>
        <div class="dialog-head">
          <img class="dialog-avatar" data-settings-avatar src="${assetUrl(
            "assets/avatar-voce.svg"
          )}" alt="" width="76" height="76" decoding="async">
          <div>
            <h2 class="dialog-name" id="settings-title">Configurações</h2>
            <p class="dialog-handle" data-settings-handle>@voce</p>
          </div>
        </div>
        <form class="settings-form" data-settings-form>
          <label for="settings-name">Como você quer aparecer?</label>
          <div class="settings-row">
            <input id="settings-name" data-settings-name maxlength="28" placeholder="Digite seu nome" autocomplete="off">
            <button type="submit">Salvar</button>
          </div>
          <p class="settings-note" data-settings-note>Seu nome e avatar ficam salvos neste navegador.</p>
        </form>
        <div class="settings-master">
          <h3>Área do mestre</h3>
          <label class="settings-switch">
            <input type="checkbox" data-glitch-toggle>
            <span>Efeitos de glitch e falhas simuladas</span>
          </label>
          <div class="settings-master-actions">
            <button class="settings-ghost" type="button" data-test-glitch>Testar efeito</button>
            <button class="settings-ghost" type="button" data-simulate-crash>Simular falha</button>
          </div>
          <p>Reinicia apenas o nome do jogador. Comentários, curtidas, mensagens, gatilhos e bloqueios são mantidos.</p>
          <button class="settings-reset" type="button" data-reset-name>Reiniciar nome do jogador</button>
        </div>
      </div>
    </dialog>

    <dialog class="profile-dialog dm-dialog" id="dm-dialog" aria-labelledby="dm-title">
      <div class="dialog-shell">
        <form method="dialog" class="dialog-form">
          <button class="dialog-close" type="submit" aria-label="Fechar mensagens">${icon(
            "close"
          )}</button>
        </form>
        <div class="dialog-head">
          <img class="dialog-avatar" src="${assetUrl(
            users.chris_o_escritor.avatar
          )}" alt="Avatar de Christian" width="76" height="76" decoding="async">
          <div>
            <h2 class="dialog-name" id="dm-title">Christian</h2>
            <p class="dialog-handle">@chris_o_escritor · mensagens privadas</p>
          </div>
        </div>
        <div class="dm-list" data-dm-list aria-live="polite"></div>
        <p class="dm-empty" data-dm-empty>Nenhuma mensagem privada.</p>
        <div class="dm-lock" data-dm-lock hidden>
          <img class="avatar dm-player-avatar" data-dm-player-avatar src="${assetUrl(
            "assets/avatar-voce.svg"
          )}" alt="" width="32" height="32" decoding="async">
          <span>Você não pode enviar mensagens para esta conta.</span>
        </div>
      </div>
    </dialog>`;

  const postsByDay = posts.reduce((map, post) => {
    const list = map.get(post.day) || [];
    list.push(post);
    map.set(post.day, list);
    return map;
  }, new Map());

  const dayOrder = ["sexta", "sabado", "domingo"];

  const renderDay = (day) => {
    const dayPosts = postsByDay.get(day) || [];
    if (!dayPosts.length) return "";
    const first = dayPosts[0];
    const dateText = first.dateLabel.split(", ")[1] || first.dateLabel;
    const postCount = dayPosts.length;
    const postNoun = postCount === 1 ? "publicação" : "publicações";

    return `
      <section class="day-section day-${day}" id="${day}" aria-labelledby="${day}-title">
        <header class="day-head">
          <div class="day-head-main">
            <span class="day-dot" aria-hidden="true"></span>
            <div>
              <h2 class="day-name" id="${day}-title">${escapeHtml(first.dayLabel)}</h2>
              <p class="day-date">${escapeHtml(dateText)} de 2026</p>
            </div>
          </div>
          <span class="day-count">${postCount} ${postNoun}</span>
        </header>
        ${dayPosts.map(renderPost).join("")}
      </section>`;
  };

  const profileAvatar = `<img class="profile-avatar" src="${assetUrl(
    profile.avatar
  )}" alt="Avatar de ${escapeHtml(
    profile.name
  )}" width="92" height="92" decoding="async">`;

  const sidebar = `
    <aside class="sidebar" aria-label="Navegação principal">
      <a class="brand" href="#topo" aria-label="fio, ir para o topo">
        ${brandMark()}
        <span class="brand-word">fio</span>
      </a>

      <nav class="nav" aria-label="Seções do perfil">
        <a class="nav-item is-active" href="#perfil">
          ${icon("user")}
          <span>Perfil</span>
        </a>
        <a class="nav-item" href="#sexta">
          ${icon("calendar")}
          <span>Sexta-feira</span>
          <span class="nav-date">11 dez</span>
        </a>
        <a class="nav-item" href="#sabado">
          ${icon("calendar")}
          <span>Sábado</span>
          <span class="nav-date">12 dez</span>
        </a>
        <a class="nav-item" href="#domingo">
          ${icon("calendar")}
          <span>Domingo</span>
          <span class="nav-date">13 dez</span>
        </a>
        <button class="nav-item nav-button" type="button" data-open-dialog="dm-dialog">
          ${icon("mail")}
          <span>Mensagens</span>
          <span class="nav-badge" data-dm-badge hidden>0</span>
        </button>
        <button class="nav-item nav-button" type="button" data-open-dialog="settings-dialog">
          ${icon("settings")}
          <span>Configurações</span>
        </button>
      </nav>

      <div class="sidebar-footer">
        <div>© 2026 fio</div>
        <div>11–13 de dezembro de 2026</div>
      </div>

      <a class="account" href="#perfil">
        <img class="account-avatar" src="${assetUrl(
          profile.avatar
        )}" alt="" width="38" height="38" decoding="async">
        <span class="account-text">
          <span class="account-name">${escapeHtml(profile.name)}</span>
          <span class="account-handle">@${escapeHtml(profile.handle)}</span>
        </span>
      </a>
    </aside>`;

  const topbar = `
    <header class="topbar">
      <div class="topbar-left">
        <a class="topbar-brand" href="#topo" aria-label="fio, ir para o topo">
          ${brandMark()}
          <span class="brand-word">fio</span>
        </a>
        <div class="topbar-title">
          <h1>Publicações</h1>
          <span class="count">${posts.length} posts</span>
        </div>
      </div>
      <div class="topbar-date">11–13 dez 2026</div>
    </header>`;

  const profileBlock = `
    <section class="profile" id="perfil" aria-labelledby="profile-name">
      <div class="profile-cover">
        <img src="${assetUrl(profile.cover)}" alt="" width="1800" height="600" decoding="async">
      </div>
      <div class="profile-body">
        ${profileAvatar}
        <div class="profile-info">
          <h2 class="profile-name" id="profile-name">${escapeHtml(
            profile.name
          )}</h2>
          <p class="profile-handle">@${escapeHtml(profile.handle)}</p>
          <p class="profile-meta">
            <span><strong>${posts.length}</strong> ${
    posts.length === 1 ? "publicação" : "publicações"
  }</span>
            <span><strong>${formatNumber(totalComments)}</strong> comentários</span>
            <span><strong>${formatNumber(
              profile.following
            )}</strong> seguindo</span>
            <span><strong>${formatNumber(
              profile.followers
            )}</strong> seguidores</span>
          </p>
        </div>
      </div>
    </section>`;

  const dayNav = `
    <nav class="day-nav" aria-label="Ir para um dia">
      <a href="#sexta"><span>Sex</span> 11</a>
      <a href="#sabado"><span>Sáb</span> 12</a>
      <a href="#domingo"><span>Dom</span> 13</a>
    </nav>`;

  const rail = `
    <aside class="rail" aria-label="Sobre o perfil">
      <section class="rail-card">
        <h2>Sobre</h2>
        <div class="rail-profile">
          <img class="rail-avatar" src="${assetUrl(
            profile.avatar
          )}" alt="" width="42" height="42" decoding="async">
          <div class="rail-profile-text">
            <div class="rail-name">${escapeHtml(profile.name)}</div>
            <div class="rail-handle">@${escapeHtml(profile.handle)}</div>
          </div>
        </div>
        <div class="rail-stats">
          <div class="rail-stat"><strong>${formatNumber(
            profile.following
          )}</strong><span>seguindo</span></div>
          <div class="rail-stat"><strong>${formatNumber(
            profile.followers
          )}</strong><span>seguidores</span></div>
          <div class="rail-stat"><strong>${posts.length}</strong><span>${
    posts.length === 1 ? "publicação" : "publicações"
  }</span></div>
          <div class="rail-stat"><strong>${formatNumber(
            totalComments
          )}</strong><span>comentários</span></div>
        </div>
        <p class="rail-note">Publicações de 11 a 13 de dezembro de 2026.</p>
      </section>

      <nav class="rail-card" aria-label="Nesta página">
        <h2>Nesta página</h2>
        <div class="rail-links">
          <a href="#sexta"><span>Sexta-feira</span><span>11 dez</span></a>
          <a href="#sabado"><span>Sábado</span><span>12 dez</span></a>
          <a href="#domingo"><span>Domingo</span><span>13 dez</span></a>
          <a href="#topo"><span>Voltar ao topo</span><span>↑</span></a>
        </div>
      </nav>
    </aside>`;

  const feed = dayOrder.map(renderDay).join("");

  const stylesTag = inlineAssets
    ? `<style>${fs
        .readFileSync(cssPath, "utf8")
        .replace(
          /url\("assets\/fonts\/Inter-400\.woff2"\)/g,
          `url("data:font/woff2;base64,${fs
            .readFileSync(fontPath)
            .toString("base64")}")`
        )}</style>`
    : '<link rel="stylesheet" href="styles.css">';

  const scriptTag = inlineAssets
    ? `<script>${fs.readFileSync(appPath, "utf8")}</script>`
    : '<script src="app.js"></script>';

  const favicon = inlineAssets
    ? `data:image/svg+xml;base64,${fs.readFileSync(faviconPath).toString("base64")}`
    : "assets/favicon.svg";

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="color-scheme" content="light">
  <meta name="theme-color" content="#ffffff">
  <meta name="robots" content="noindex, nofollow">
  <meta name="description" content="Perfil de Christian na rede social fictícia fio.">
  <title>Christian (@${escapeHtml(profile.handle)}) / fio</title>
  <link rel="icon" href="${favicon}" type="image/svg+xml">
  ${stylesTag}
</head>
<body>
  <a class="skip-link" href="#conteudo">Pular para o conteúdo</a>

  <div class="app" id="topo">
    ${sidebar}

    <div class="main">
      ${topbar}

      <main id="conteudo" tabindex="-1">
        ${profileBlock}
        <div class="identity-slot" data-identity-slot></div>
        ${dayNav}
        <noscript><p class="noscript-note">Ative o JavaScript para expandir e recolher as conversas.</p></noscript>
        ${feed}
        <footer class="feed-footer">
          <div>fio · perfil de Christian</div>
          <div>11–13 de dezembro de 2026</div>
        </footer>
      </main>
    </div>

    ${rail}
  </div>

  ${renderProfileDialogs()}
  ${renderAccountDialogs()}

  <div class="toast-stack" data-toast-stack aria-live="polite"></div>

  ${scriptTag}
</body>
</html>
`;
};

fs.writeFileSync(path.join(base, "index.html"), build({ inlineAssets: false }), "utf8");
fs.writeFileSync(
  path.join(base, "fio-christian.html"),
  build({ inlineAssets: true }),
  "utf8"
);

const size = (file) => fs.statSync(path.join(base, file)).size;
console.log("posts:", posts.length);
console.log("comments:", totalComments);
console.log("index.html:", size("index.html"), "bytes");
console.log("fio-christian.html:", size("fio-christian.html"), "bytes");
