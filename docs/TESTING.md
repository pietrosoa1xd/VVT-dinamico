# Testes

## Rodada Morgan — Etapa 2: inventário, dados de ficha e handouts — 2026-12-12

- Automatizado: `node --test` → **136 testes, 136 aprovados**.
- `node --check` em todos os arquivos JavaScript: sem falhas.
- Novos testes: notas de texto longo, inventário e botões de dados (validação, limites, ids únicos, fórmula segura), rolagem de botão da ficha pelo sistema de dados existente, permissão de rolagem, handouts (criação pelo Mestre, privacidade até revelar, revelação, mesa, edição/exclusão, jogador sem permissão), movimento de token por jogador com personagem oculto protegido e round-trip ACM de inventário, botões e handouts.
- Navegador Chromium integrado, sessão real de Mestre:
  - Ficha abriu com abas Ficha/Inventário/Dados/Token; o campo de anotações é uma área multilinha.
  - Item de inventário criado e salvo (nome, quantidade, descrição, extra).
  - Botão de dados criado, salvo e rolado: mensagem no chat `🎲 Novo personagem · Percepção · 1d20+2: [2] + 2 = 4`.
  - Handout criado, editado, revelado e colocado na mesa; o banner “Na mesa: Carta antiga” apareceu e o visualizador exibiu título e texto.
  - Console sem erros.
- Ainda não validado: celular físico, toque, rede externa, áudio e diálogos nativos ACM no Electron.

## Rodada Morgan — reorganização da área e integração do token ao personagem — 2026-12-12

- Automatizado: `node --test` → **131 testes, 131 aprovados**.
- `node --check` em todos os arquivos JavaScript: sem falhas.
- Novos testes: configuração do token do personagem e imagem, ciclo de vida personagem ↔ token (colocar, sincronizar, remover pelo token e recolocar sem duplicar personagem), permissão de outro jogador negada, e round-trip ACM com imagem, `tokenConfig` e associação `tokenId`.
- Navegador Chromium integrado, sessão real de Mestre:
  - Botão **Personagens** abriu o painel dedicado; criar personagem abriu o editor.
  - Upload real de PNG, definição de cor/tamanho/exibição e **Colocar no mapa** criaram o token com imagem e propriedades.
  - Salvar o nome/configuração sincronizou o token existente sem duplicar o personagem.
  - **Tirar do mapa** removeu o token e manteve o personagem; **Colocar no mapa** criou um novo token para o mesmo personagem, com imagem e configuração preservadas.
  - Console sem erros.
- Ainda não validado: celular físico, toque, rede externa, áudio e diálogos nativos ACM do Electron.

## Rodada Morgan — fundação dos personagens e fichas — 2026-12-12

- Automatizado: `node --test` → **129 testes, 129 aprovados**.
- `node --check` em todos os arquivos JavaScript: sem falhas.
- Novos testes: validação de nome/visibilidade, fichas universais (texto, número, fórmula, ids/chaves únicos, limites), visibilidade por papel, criação por jogador com privacidade, atribuição e edição restritas ao Mestre, configuração de permissões, rejeição de ficha inválida sem alteração parcial, liberação do personagem ao sair e round-trip ACM de personagens/fichas/configuração com v1–v8 compatíveis.
- Navegador Chromium integrado, três sessões reais (Mestre, Ana e Beto):
  - Ana criou personagem, abriu a ficha, editou nome e PV e salvou.
  - Os controles de visibilidade/dono/configuração ficaram ocultos para Ana e visíveis para o Mestre.
  - Personagem privado não apareceu para Beto; ao mudar a visibilidade para público, apareceu ao vivo.
  - O Mestre desmarcou “jogadores podem criar personagens” e o botão de criação sumiu na visão de Ana.
  - Console sem erros.
- Ainda não validado: celular físico, rede externa, áudio e diálogos nativos ACM no Electron.

## Rodada de integridade de movimento e varredura contínua de portas — 2026-12-12

- Automatizado: `node --test` → **120 testes, 120 aprovados**.
- `node --check` em todos os arquivos JavaScript: sem falhas.
- Novos testes de integração com sockets reais:
  - Intenção manipulada (posição final igual à inicial + `intentX/Y` distante) não produz empurrão.
  - Movimento que atravessa um token é resolvido pelo servidor e termina sem sobreposição.
  - Coordenadas fora dos limites são rejeitadas.
  - Empurrão bloqueado por parede e por porta fechada.
  - Massa do autor e do alvo alterando o deslocamento.
  - Três tokens em sequência permanecem sem sobreposição.
  - Token sobreposto por ACM antigo consegue se separar.
  - Dois jogadores movendo simultaneamente para a mesma célula não terminam sobrepostos.
- Geometria da porta:
  - Varredura contínua setor × quadrado, com teste do caso crítico: token pequeno entre duas amostras antigas (a amostragem anterior não detectava; a nova detecta).
  - Casos de dobradiça inicial/final, ambas as direções, ângulo mínimo/máximo, porta parcialmente aberta, token perto da dobradiça/ponta, token grande.
  - Integração: fechamento recusado com token no arco e permitido após retirá-lo, mantendo o estado da porta.
- Chromium integrado, sessão de jogador:
  - Arraste contra parede: o token parou no contato (x 101,9147 com parede em 103) sem popup.
  - Arraste contra outro token: o alvo foi empurrado de `(106, 100)` para `(109,99, 99,76)` e não houve sobreposição.
  - Observação: arrastes muito rápidos em sequência podem esbarrar no limite de 30 eventos/s; o servidor ignora os excedentes e reconcilia na próxima ação.
- Não validado: celular físico, rede externa e áudio real.

## Rodada de fechamento de portas por duplo clique — 2026-12-12

- Automatizado: `node --test` → **115 testes, 115 aprovados**; `node --check` sem falhas.
- Navegador Chromium integrado, sessão real de jogador:
  - Porta fechada: hover indicou interação; clique simples não alterou; duplo clique abriu.
  - Porta aberta e folha girada: hover sobre a folha (não sobre o vão) mostrou “Porta aberta · duplo clique para fechar”; duplo clique fechou.
  - Com um token na trajetória da folha: hover mostrou cursor `not-allowed` e “há um token na trajetória”; duplo clique manteve a porta aberta e exibiu o aviso.
  - Nenhum erro de console.
- Corrigido durante o teste: o destaque de hover mudava o estado sem redesenhar o Canvas.

## Rodada de portas por duplo clique e impulso entre tokens — 2026-12-12

- Automatizado: `node --test` → **115 testes, 115 aprovados**.
- `node --check` em todos os arquivos JavaScript: sem falhas.
- Novos testes: impulso proporcional à velocidade/massa do autor e inverso à massa do alvo, com limite máximo; primeiro contato no caminho; massa restrita ao Mestre e persistida no ACM; token empurrado respeitando parede; movimentos simultâneos continuam sem sobreposição.
- Navegador Chromium integrado, sessão real de jogador:
  - Hover sobre a porta fechada: cursor `pointer` e tooltip “Porta fechada · duplo clique para abrir”.
  - Clique simples: estado da porta inalterado.
  - Duplo clique: porta abriu; novo hover mostrou “Porta aberta · duplo clique para fechar”.
  - Impulso: ao arrastar um token contra outro, o atingido foi deslocado de `(103,06, 102,71)` para `(103,91, 102,08)`, sem sobreposição.
  - Console sem erros.
- Ainda não validado no navegador: fechamento por duplo clique (mesmo handler, coberto pelo teste de servidor), porta bloqueada por token, jogador sem permissão, animação visual do impulso e toque em celular.

## Rodada de dados multi-grupo, inventário tipado, handouts visuais e barra da mesa — 2026-12-12

- Automatizado: `node --test` → **137 testes, 137 aprovados**.
- `node --check` em todos os arquivos JavaScript: sem falhas.
- Novos testes: parser com múltiplos grupos e modificadores negativos, limites e expressões inválidas; botões de arma e rolagem; inventário tipado; handout visual, instância no mapa, cópia no inventário e compartilhamento; ACM v12 com migração de handouts v11.
- Navegador Chromium integrado (Mestre real):
  - `/r 1d4+1d6+1d10` exibiu `1d4 [4] + 1d6 [4] + 1d10 [6] = 14`.
  - Arma “Espada enferrujada” salva com ataque `1d20+3`/dano `1d8+2`; botão Atacar gerou `1d20 [12] + 3 = 15`.
  - Handout com PNG criado na biblioteca, colocado no mapa e movido por arraste (99,56,97,39 → 100,67,98,22).
  - Console sem erros.
- Ainda não validado: celular físico, toque, rede externa, áudio e apresentação do handout para jogadores em duas sessões.

## Rodada de atalhos do editor e painel de ajuda — 2026-12-12

- Automatizado: `node --test` → **112 testes, 112 aprovados**.
- `node --check` em todos os arquivos JavaScript: sem falhas.
- Novo `lib/editor-shortcuts.js` centraliza o mapa de atalhos; o painel de ajuda e o handler de teclado leem a mesma lista, e `tests/editor-shortcuts.test.js` confere que cada combinação exibida resolve para a ação anunciada.
- Navegador Chromium integrado, sessão real de Mestre:
  - `Ctrl+O`, `Ctrl+P`, `Ctrl+D`, `Ctrl+R` alternaram/ativaram as ferramentas com popup correto; ortogonal e contínuo permaneceram ligados ao trocar de ferramenta.
  - `Ctrl+O` com foco no campo de chat não disparou (evento não capturado).
  - `Ctrl+R` com tecla real **não recarregou** a página (marcador em `window` sobreviveu).
  - `Ctrl+Z`/`Ctrl+Y` funcionaram com o slider de espessura focado (a causa da regressão era a guarda tratar `INPUT`/`SELECT` como campo de texto).
  - `Ctrl+C`/`Ctrl+V` duplicaram a parede selecionada (1 → 2) e `Delete` removeu (2 → 1).
  - `Escape` cancelou um traço de parede em andamento.
  - Painel `?`: abriu, exibiu Ferramentas/Edição/Desenho, fechou por Escape **sem cancelar** o traço em andamento (a parede foi criada ao soltar) e fechou por clique fora.
  - Console sem erros.
- Não validado: comportamento dos aceleradores no menu nativo do Electron e toque em celular.

## Rodada de simplificação: remoção do CAD, F8 e desenho contínuo — 2026-12-12

- Automatizado: `node --test` → **107 testes, 107 aprovados**.
- `node --check` em todos os arquivos JavaScript: sem falhas.
- Removidos os testes exclusivos do CAD (`tests/cad.test.js`) e da região CAD de Fog; a geometria ortogonal passou para `lib/walls.js` e ganhou teste próprio.
- Navegador Chromium integrado, sessão real de Mestre:
  - F8 ligado: segmento quase horizontal virou exatamente horizontal (`y1 = y2`) e o quase vertical virou vertical (`x1 = x2`).
  - Desenho contínuo com F8: três segmentos conectados, alternando horizontal/vertical, com o fim de um igual ao início do próximo.
  - F8 desligado: segmento diagonal preservou as duas componentes.
  - Tecla F8 alternou o checkbox e o indicador `ORTHO`; console sem erros.
- Sem regressões: colisão, portas, Fog, lanterna, ACM e integração multissessão continuam cobertos pela suíte.

## Rodada de auditoria funcional dos controles CAD — 2026-12-12

- Automatizado: `node --test` → **114 testes, 114 aprovados**.
- `node --check` em todos os arquivos JavaScript: sem falhas.
- Validação manual no navegador Chromium integrado, sessão real de Mestre:
  - `F7`: com grade ligada, as linhas apareceram em `(48,48,59)` sobre fundo `(23,25,35)`; desligada, a linha sumiu. Antes o F7 alternava o snap, não a grade visual.
  - `C` em modo paredes: criou 8 segmentos reais formando o círculo (raio quantizado pela grade em 1 célula).
  - `FOG ADD` + `REC`: ocultou 4 células; `FOG REVEAL` + `REC`: voltou a 0.
  - `E`: apagou 2 paredes em cliques sucessivos (8 → 6) mantendo o comando ativo.
  - Pontos de controle: parede selecionada exibiu alças; arrastar uma extremidade alterou `x1/y1` no estado do servidor.
  - `L`, `PL`, `REC`, entrada numérica `5<90`, `Ctrl+C/V`, `Delete`, `Ctrl+Z/Y` e guarda de digitação já tinham sido validados na rodada anterior.
  - Console sem erros.
- Implementado e coberto por teste de unidade, mas **ainda sem teste de integração no navegador**: `O`, `M`, `CO`, `RO`, `TR`, `EX`, `D`, `FOG SUBTRACT/INTERSECT/CLEAR`, `F3`, `F10`, `F12`, `F8` aplicado à geometria.

## Rodada de colisão obrigatória, atalhos e editor CAD — 2026-12-11

- Automatizado: `node --test` → **114 testes, 114 aprovados**.
- `node --check` em todos os arquivos JavaScript do projeto: sem falhas.
- Novos testes: colisão obrigatória entre tokens (inclusive com a propriedade antiga desligada), escape de tokens legados empilhados, colisão varrida, helpers do CAD (comandos/aliases, snap de grade, ortogonal, polar, coordenadas absolutas/relativas/polares/distância, object snap com prioridade, retângulo, offset, rotação, trim/extend, rasterização de regiões de Fog), operações de Fog (união/subtração/interseção) no servidor e histórico unificado (desfazer/refazer de paredes e de portas).
- Navegador Chromium integrado, sessão real de Mestre:
  - Linha por mouse criou parede; entrada numérica `5<90` criou parede vertical de 5 células.
  - `REC` criou quatro paredes; `FOG` + `REC` criou uma região de Fog.
  - `F8`/`F7` alternaram ORTHO/GRID nos indicadores.
  - `Ctrl+Z` desfez a região de Fog e `Ctrl+Y` refez.
  - `Ctrl+C`/`Ctrl+V` duplicou a parede selecionada (6 → 7) e `Delete` removeu (7 → 6).
  - `Ctrl+Z` com foco no campo de comando não alterou nada (guarda de digitação).
  - Console sem erros.
- Ainda não validado: celular físico, toque/pinça, rede móvel externa, áudio real, janela Electron, edição de vértices de regiões de Fog e animação de porta em vídeo.

## Rodada de colisão física, portas e corpo inteiro — 2026-12-11

- Automatizado: `node --test` → **104 testes, 104 aprovados**.
- `node --check` nos 37 arquivos JavaScript do projeto (sem `node_modules`): nenhuma falha.
- Novos testes: resolução de movimento com CCD/binário, deslizamento por eixo, modo snap, colisão varrida entre tokens, porta como folha física (dobradiça, ângulo), varredura de fechamento, porta com abertura automática, e ACM v7 com campos de porta convertendo v6.
- Validação manual no navegador Chromium integrado (desktop, não celular), sessão de jogador real:
  - Arraste contra parede: o token parou no contato físico (centro em 102,425 células) sem mensagem de erro.
  - Deslizamento: arraste vertical manteve x no contato e moveu y livremente ao longo da parede, inclusive além da extremidade.
  - Porta: o jogador abriu a porta com clique (permissão habilitada) e só então o token atravessou (x 101,92 → 106,09).
  - Corpo inteiro com PNG real 100 × 300 e margens transparentes: o conteúdo visível passou a preencher a altura do footprint (núcleo 5 × 33 px + antialiasing ≈ retângulo 5,5 × 36 px; sem o recorte seria ~4,8 × 31,2 px), proporção 40/260 preservada.
  - Console sem erros.
- Ainda não validado: celular físico, toque/pinça, rede móvel externa, áudio real, janela Electron e animação da porta em vídeo.

## Rodada de colisão, paredes, portas e corpo inteiro — 2026-12-11

- Automatizado: `node --test` → **94 testes, 94 aprovados**.
- `node --check` nos 35 arquivos JavaScript do projeto (sem `node_modules`): nenhuma falha.
- Novos testes: geometria de paredes (horizontal, vertical, diagonal, token pequeno/grande, espessura, travessia por salto, porta aberta/fechada, subtração do trecho da porta), colisão multissessão simultânea, autoridade e permissões de paredes/portas, desfazer/refazer, bloqueio de token por parede, enquadramento de imagens de corpo inteiro (vertical, horizontal, quadrada, escalas e hit test) e ACM v6 com paredes/portas.
- Validação manual no navegador Chromium integrado (desktop, não celular), com **três sessões reais**: Mestre + jogadores `Ana` e `Beto`:
  - Parede horizontal desenhada pelo Mestre bloqueou a travessia de Ana; o token parou antes da parede e a interface exibiu “Movimento bloqueado por parede ou porta fechada.”
  - Porta criada sobre a parede dividiu a estrutura em dois trechos + porta; com a porta aberta Ana atravessou; tentar fechar com o token em cima foi recusado (“há um token na passagem”).
  - Token de corpo inteiro com PNG real 40 × 160: núcleo sólido medido 7 × 33 px mais bordas antialiased, consistente com o retângulo completo de 9 × 36 px (altura = footprint de 36 px em zoom 75%; proporção 40/160 preservada, sem corte).
  - Console sem erros nas três abas.
- Ainda não validado: celular físico, toque/pinça, rede móvel externa, áudio real, diálogos nativos ACM do Electron e clique de jogador em portas no navegador (a permissão é coberta por teste automatizado).

## Rodada de iluminação: cones reais, lanternas individuais e dia/noite — 2026-12-10

- Automatizado: `node --test` → **73 testes, 73 aprovados**.
- `node --check` em `server.js`, `lib/vision.js`, `lib/acm.js`, `lib/validation.js` e `public/renderer.js`: sem falhas.
- Novos testes: união de visão de vários tokens do mesmo jogador, iluminação ambiente (presets, personalizado, permissão e sincronização) e persistência ACM v5 com conversão de v4.
- Validação manual no navegador Chromium integrado (desktop, não celular), com **três sessões reais**: uma Mestre e dois jogadores (`Ana` e `Beto`), cada jogador com seu próprio token:
  - Lanternas individuais: Ana com cone apontando para cima (rotação 0°) e Beto para baixo (rotação 180°), ambas configuradas pelo Mestre. Cada jogador enxergou apenas o próprio cone; o token do outro permaneceu escurecido.
  - Formato do cone: a transição claro → escuro na borda ocorreu em 1–2 px (valores intermediários de antialiasing), sem blocos de 36 px da máscara antiga. Ângulo de 360° continua produzindo círculo.
  - Neblina individual: com a lanterna de Ana ligada, o fundo dentro da visão dela ficou `(21,22,32)`; ao desligar, voltou à neblina `(63,67,81)`. A neblina continuou suprimida na visão de Beto enquanto a lanterna dele estava ligada.
  - Iluminação ambiente (jogador, sem lanterna): noite `(17,19,25)`, entardecer `(41,44,55)`, dia `(63,67,81)`. A visão do Mestre permaneceu `(63,67,81)` nos três modos.
  - Noite + lanterna: dentro do cone `(18,19,27)` contra `(6,7,11)` fora do cone.
  - Fog + iluminação + lanterna: uma célula pintada como oculta dentro do cone exibiu a cor do Fog `(255,0,0)`; uma célula não pintada no mesmo cone exibiu `(18,19,27)`; fora do cone, `(6,7,11)`.
- Ainda não validado: celular físico, toque/pinça, rede móvel externa, áudio real entre dois aparelhos e diálogos nativos do Electron.

## Rodada de Fog por áreas, Neblina ambiente, lanterna e rotação — 2026-12-10

- Automatizado: `node --test` → **71 testes, 71 aprovados**.
- `node --check` em `server.js`, `lib/vision.js`, `lib/acm.js`, `lib/validation.js` e `public/renderer.js`: sem falhas.
- Novos testes automatizados: Fog por máscara de áreas ocultas (máscara vazia não oculta nada), inversão de máscara para saves antigos, camadas separadas de Fog e escuridão, FOV com rotação/alcance/ângulo, lanterna ligada pelo dono do token (alcance/ângulo continuam do Mestre), lote atômico de pintura, ACM v4 e carregamento v2/v3.
- Validação manual no navegador Chromium integrado (desktop, não celular), com duas abas reais — uma Mestre e uma Jogador:
  - Ligar o Fog sem pintar não ocultou o mapa; um traço pintado ocultou apenas a região do traço.
  - Cor `#FF0000` e opacidade 0,5 foram aplicadas na visão do jogador; “Limpar Fog” restaurou o token.
  - Neblina ambiente alterou o fundo de `(23,25,35)` para `(63,67,81)` sem cobrir o token e sem deixar a tela preta.
  - A tecla `L` ligou/desligou a lanterna do token selecionado; fora do alcance ficou escuro e desligar restaurou a visão.
  - Roda do mouse sobre o token selecionado girou o token (0° → 10°) sem alterar o zoom; sem token selecionado, a roda voltou a dar zoom (75% → 65%).
  - Com ângulo de 90° configurado pela UI do Mestre e rotação 10°, a área à frente ficou visível e as laterais/atrás escuras; uma célula de Fog pintada dentro do cone permaneceu oculta com a cor do Fog.
- Ainda não validado: celular físico, toque/pinça, rede móvel externa e diálogos nativos do Electron.

## Rodada de revisão técnica — 2026-12-10

- Baseline real do pacote antes desta rodada: `node --test` → **62 testes, 61 aprovados, 1 falha** em `tests/tokens.test.js` (token bloqueado ainda podia ser redimensionado pelo jogador). A afirmação anterior de 62/62 não se confirmou no pacote entregue.
- Após as correções: `node --test` → **69 testes, 69 aprovados**.
- `node --check`: 30 arquivos JavaScript do projeto (sem `node_modules`) verificados, nenhuma falha.
- Smoke test do servidor real: `/`, `/api/status`, `/vision.js`, `/board-camera.js`, `/invite-url.js`, `/renderer.js` e `/style.css` responderam 200.
- Navegador Chromium integrado (desktop, não celular): entrada de jogador em sala real sem erros de console. Amostragem de pixels do Canvas confirmou Fog revelado/oculto, Neblina com FOV de 90°, rotação do cone (0° e 180°), alcance máximo e interseção Fog+Neblina.
- Novos testes automatizados: FOV (ângulo, rotação, alcance, 360°, valores inválidos), concordância entre a grade de visão e a consulta célula a célula, linha de pintura do Fog, lote atômico de Fog, campos de lanterna (permissão, sincronização, limites), ACM v3 e carregamento v2→v3 e código `SESSION_INVALID`.
- Ainda não validado nesta rodada: celular físico, rede móvel externa, pintura de Fog por toque na janela Electron e diálogos nativos ACM. Procedimento em `docs/MANUAL_TEST_GUIDE.md`.

## Automatizados

Os testes de transporte cobrem WebSocket direto, polling sem upgrade, upgrade até WebSocket e entrada na sala nos dois transportes; um teste estático garante que o polling de `/api/status` saiu do renderer, e `connection-status.test.js` cobre os rótulos de transporte e as mensagens amigáveis de erro. Os testes de assets cobrem deduplicação SHA-256, MIME, ETag/304, URL estável por membro, 404 para asset inexistente/de outra sala/membro removido, troca e remoção com limpeza, handout oculto revogando a URL já entregue e cópia de token por `imageAsset` com rejeição entre salas.

Os testes de IP cobrem peer externo com cabeçalhos forjados, loopback confiável, `x-forwarded-for` múltiplo, cabeçalhos ausentes, IPv4/IPv6/mapeado e normalização; o limitador de falhas cobre orçamento por IP, sucesso sem consumo e expiração/limpeza. O teste de socket verifica dez entradas com IPs encaminhados diferentes e o bloqueio após 20 falhas. Os testes de túnel usam stubs (processo cloudflared, worker LocalTunnel e `fetch`) e cobrem erro transitório sem encerrar o worker, encerramento real, health check saudável, falha isolada, três falhas, timeout, não sobreposição, cancelamento no stop, reinício do cloudflared antes do fallback, mudança de provedor/URL e backoff.

Os testes de entrada e reconexão cobrem estado único no ACK, criação sem snapshot duplicado, retomada pelo handshake, repetição idempotente com `joinRequestId`, resposta pendente para solicitação concorrente, entrada em polling e WebSocket, takeover imediato da sessão, socket antigo sem efeito, desconexão atrasada sem anunciar, oscilação curta com cancelamento do temporizador e expulsão impedindo retomada. A política de espera do cliente (30 s iniciais, até 90 s, sem repetir imediatamente enquanto o socket está conectado) é testada em `join-policy.test.js`.

Os testes de sincronização cobrem snapshots completos e incrementais (imagens de inventário omitidas com `hasImage`, chat e Fog ausentes quando inalterados), orçamento de 32 MiB com substituição/remoção, deltas de movimento com revisão monotônica, empurrão, paredes, permissões, recuperação por `sala:sincronizar`, agrupamento de desfazer e convergência de 1.000 movimentos entre três clientes. O teste de tráfego compara um delta de movimento com um snapshot que contém seis imagens de inventário de 400 KB.

Execute `pnpm test` (ou `npm test`) dentro de `VTT-Dinamico/`. A suíte usa `node:test` e clientes Socket.IO reais contra um servidor em porta efêmera. Ela cobre criação e entrada em salas, senha, autenticação, papéis, tokens, movimento livre e snap, sincronização de fundo/imagem, chat, XSS como texto, parser de dados, limites, reconexão, recusa temporária por sessão ativa, recuperação idempotente de entrada após ACK perdido, montagem de convites com parâmetros preservados e inicialização do Quick Tunnel apontando para a porta efetiva. O teste de túnel usa um processo simulado; ele não substitui o teste real externo. O módulo puro da câmera testa transformações, zoom ancorado, limites e grade visível.

Os testes ACM exercitam também as fronteiras atuais: round-trip das imagens de 20 MiB em cada categoria, imagem acima do limite, ZIP compacto próximo e acima de 100 MiB, conteúdo declarado próximo e acima de 256 MiB, 503/504 entradas, imagem de 20 MiB enviada por Socket.IO e migração v11. A validação de 20 MiB pelo Socket.IO usa cliente/servidor locais reais; ela não substitui teste manual dos diálogos nativos do Electron ou de uma rede externa.

Os testes de permissão de movimentação usam Mestre e dois jogadores em sockets independentes: tokens de personagem público, NPC/objeto, lanterna ligada/desligada, token bloqueado e personagem oculto; handout visível/desbloqueado, bloqueado/oculto, além de conteúdo e exclusão restritos ao Mestre. A visão testa que a própria célula da lanterna continua coberta em cone direcional, que posições fracionárias não perdem a visibilidade do próprio token e que o Fog continua tendo precedência.

Os testes de câmera/grid cobrem mapas quadrados, horizontais e verticais, proporções diversas, zoom mínimo por viewport, zoom ancorado no cursor, pan em vários níveis de zoom, redimensionamento, limite do grid à área do mapa, alinhamento de tokens e snap/movimento livre. A consistência cliente/servidor é verificada usando o mesmo `cellPoint` nos testes de tokens. Os testes de controles cobrem aumento/redução e limites do espaçamento do grid e do token, prioridade do `Ctrl + scroll` (grade, token editável, câmera), pinch do trackpad e as medições da régua (horizontal, vertical, diagonal, conversão de unidade e independência de zoom/pan). A persistência e a sincronização do espaçamento são testadas por Socket.IO e round-trip ACM; tokens acima de 3 células têm testes de persistência, movimento e parede; a duplicação de personagem com imagem é testada com independência da cópia e round-trip ACM; e o raio visual da lanterna em diferentes espaçamentos é testado em `vision.test.js`.

## Verificações manuais realizadas

- Electron iniciou o servidor e a rota `/api/status` respondeu.
- Smoke test de sala no mesmo computador: entrada com senha, criação de token, chat e rolagem `/r 2d6+3` com resultado calculado pelo servidor.
- Interface inspecionada em viewport móvel de 390 × 844 px.
- Na V2, `pnpm start` abriu a janela Electron `VTT Dinâmico` e o servidor escutou na porta 3000; a janela foi encerrada após a verificação.
- Em navegador local, entrada/reconexão da sala, criação de token, contador do Canvas e botão de zoom foram conferidos; console sem erros.
- No navegador in-app, o endereço LAN HTTP entrou na sala e o botão copiou o convite local via fallback de seleção/cópia, preservando `sala` e outro parâmetro de query; mostrou confirmação visual.
- No navegador in-app, o Quick Tunnel HTTPS real abriu a página, carregou `/api/status`, conectou Socket.IO, permitiu entrada de jogador e copiou o convite público com o ID correto.
- Uma tentativa separada de `fetch` Node para uma URL Quick Tunnel retornou `ENOTFOUND`; o navegador in-app resolveu e acessou outra URL Quick Tunnel real no mesmo ambiente, então o teste de rede pública foi confirmado pelo navegador e a diferença do resolver Node permanece registrada.
- Sem Cloudflared no PATH, o fallback real LocalTunnel iniciou e o servidor local continuou respondendo; o navegador recebeu a URL HTTPS `.loca.lt`, mas a página intermediária exigiu confirmação explícita do IP público do host, então não foi atravessada.
- O Quick Tunnel foi encerrado após a verificação; o teste automatizado cobre que parar o túnel mantém `/api/status` local respondendo.

## Verificações manuais pendentes

1. Arrastar com mouse vazio, meio do mouse e Espaço; testar roda do mouse combinada com pan e movimento de token.
2. Testar toque com um dedo e pinça com dois dedos em celular real, incluindo alternância entre token e câmera.
3. Testar fundo e imagem de token no Electron e conferir renderização para clientes já conectados e um cliente novo.
4. Ativar o link público no painel do Mestre e entrar pelo celular em rede móvel; conferir também a senha da sala.
5. Desconectar e reconectar um jogador e tentar abrir a mesma sessão simultaneamente em outra aba.
6. Tentar mover ou editar token alheio e definir o fundo como jogador; enviar imagens e dados fora dos limites.
7. Fechar o túnel e confirmar que o link local continua funcionando.

### Rodada de estabilidade mobile — 2026-10-22

- O cenário com Socket.IO real em servidor local processou uma entrada sem ACK, desconectou o socket original e repetiu a entrada com o mesmo identificador: o servidor devolveu a sessão e snapshot existentes, sem criar um segundo membro.
- O teste automatizado também confirma que a mesma tentativa é recusada enquanto o socket anterior continua ativo e recuperada após ele desconectar.
- Não foi possível testar nesta rodada em dispositivo físico. O navegador in-app bloqueou a navegação para a URL localhost do servidor de teste; não há Chrome/Firefox mobile nem aparelho conectado disponível nesta sessão. A simulação Node não substitui validação em celular.
- Permanecem pendentes: PC + celular na mesma Wi-Fi; Cloudflared HTTPS por 4G/5G; Chrome e Firefox em celular; refresh; troca Wi-Fi/4G; bloqueio/desbloqueio de tela; saída/entrada; recuperação com sessão real em conexão persistente.

O teste externo do túnel usou `cloudflared` oficial temporário (sem adicionar dependência ao projeto) e foi encerrado depois da validação. Electron foi iniciado, mas a interação manual com o botão de cópia na janela nativa não pôde ser executada pelo controle de UI disponível nesta sessão. O browser test do fallback LocalTunnel parou na tela que pede confirmação do IP público; a entrada de jogador e o Socket.IO por esse provedor não foram validados. Esses cenários dependem de interação do usuário com o aviso externo, acesso à janela Electron, rede e firewall.

### Visão, tokens e expulsão — 2026-10-23

- Automatizado: testes da máscara/visibilidade individual, eventos e snapshots Fog/Neblina, propriedades e permissões de tokens, colisão atômica, ACM v1/v2 e expulsão com ACK/timeout/reconexão.
- Resultado final automatizado: `pnpm test` — 62/62 passaram. `node --check` também passou para `server.js`, `lib/acm.js`, `lib/validation.js`, `lib/vision.js`, `lib/token-collision.js` e `public/renderer.js`.
- Manual no navegador: viewport de 390 × 844 px; jogador entrou por `?sala=ID`, criou token e salvou rotação, opacidade e visibilidade do nome; os controles de Mestre permaneceram ocultos. Uma lanterna atribuída ao token mostrou a área esperada; com Fog e Neblina ativos, só a célula globalmente revelada permaneceu visível. Console sem erros na sessão final.
- Manual pendente: interface Mestre dentro do Electron, seleção real de imagem de corpo inteiro e revisão visual de rotação/flip/borda, pintura Fog por pointer/touch, pan/zoom no viewport móvel, toque em aparelho físico e compatibilidade com Safari/Firefox mobile. A interação testada usou viewport em navegador desktop, não celular físico.

Na rodada ACM e dados (2026-10-22), `pnpm test` executou 40 testes: 30 da suíte anterior e 10 novos em `tests/acm.test.js` e `tests/dice-methods.test.js`. Os novos cenários cobrem round-trip completo do ACM, senha/sessão ausentes, CRC corrompido, caminhos/versão/estrutura/tamanho inválidos, rejeição sem alterar a mesa, permissão de export/import, sincronização e novo participante; CRUD/permissão/publicação de botões, execução Intuitiva no servidor, modos individuais, `/r` e relato/avaliação Vida Real.

### Rodada ACM e métodos de dados — 2026-10-22

- Automatizado: `pnpm test` — 40/40 passaram; 10 novos testes de ACM e dados.
- Automatizado: `node --check` em servidor, módulo ACM, Electron, preload, renderer e os dois arquivos novos de teste.
- Manual: não realizado nesta rodada. Diálogos nativos de salvar/abrir no Electron, interação visual com os três métodos e carregamento offline pela janela ainda precisam de conferência manual. Servidor/socket e round-trip foram exercitados por testes automatizados com sockets locais reais.

## GIFs animados nos tokens - 2026-12-14

- Automatizado: assinatura GIF87a/GIF89a aceita e PNG/JPEG/WebP preservados; timeline de quadros com loop e orcamento de memoria; asset servido como image/gif com bytes originais; imageAnimated no snapshot, na re-sincronizacao e apos movimentacao; round-trip ACM v13 de GIF em token, personagem e handout.
- Navegador real: sala multiplayer com token GIF; amostragem do Canvas alternou os quadros (510 -> 83 -> 510 pixels vermelhos a cada ~100 ms), confirmando decodificacao por ImageDecoder, transparencia e loop centralizado.
## Multiplos mapas - 2026-12-14

- Automatizado (tests/maps.test.js): criacao, renomeacao, reordenacao, ativacao e permissoes; independencia de fundo, grade, tokens, paredes, Fog, Neblina e iluminacao entre mapas; troca repetida durante a sessao; sincronizacao multiplayer com activeMapId no snapshot e mapId nos deltas; re-sincronizacao; exclusao segura (ultimo mapa protegido, troca do ativo, limpeza de assets exclusivos e preservacao de assets compartilhados); round-trip ACM v14 com varios mapas e restauracao do mapa ativo; migracao de ACM v13 de mapa unico; exportacao/importacao de mapa individual sem trocar o apresentado; token de personagem movido entre mapas sem duplicar/orfanar; expulsao de participante limpando tokens em todos os mapas.
- Navegador real: jogador entrou em sala com dois mapas, viu a lista com o mapa ativo destacado, sem controles administrativos; a troca de mapa pelo Mestre atualizou o mapa ativo e os tokens em tempo real, sem erros de console. Camera e zoom por mapa foram confirmados alternando entre ambientes (restauracao exata dos valores salvos).