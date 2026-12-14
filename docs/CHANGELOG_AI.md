# Alterações da implementação

## F6 + F4: transporte, status e imagens como assets HTTP — 2026-12-14

- F6: indicador de transporte (WebSocket/polling) atualizado também após upgrade, mensagens de erro de conexão amigáveis (detalhes técnicos só no console), remoção do polling de `/api/status` a cada 5 s e push de conexão/túnel do processo principal ao Mestre via IPC (`vtt:conexao`, exposto pelo preload). ICE servers continuam sendo consultados sob demanda ao entrar na voz. O transporte padrão do Socket.IO foi mantido porque não havia túneis reais para validar forçar WebSocket.
- F4: imagens de fundo, tokens, personagens, inventário e handouts passaram a viajar como URLs curtas assinadas por membro, com bytes servidos por `GET /assets/:roomId/:assetId`. O armazenamento por sala usa SHA-256, deduplica conteúdo, valida MIME e tamanho, revalida visibilidade a cada requisição, responde com ETag/304 e `private, no-cache`. O formato ACM não mudou: as entidades mantêm Data URLs internamente e a conversão acontece na fronteira do snapshot. Limpeza remove assets órfãos; o renderer preserva imagens por ID e não devolve URLs ao servidor.
- Testes: `transport.test.js`, `connection-status.test.js`, `assets.test.js`, `asset-access.test.js`, ACM/tokens/personagens e suíte completa executados nesta rodada.

## F8 + F7: IP real no limite de entrada e recuperação de túneis — 2026-12-14

- F8: `lib/client-ip.js` normaliza IPv4/IPv6/mapeado/porta e só confia em `cf-connecting-ip`/`x-forwarded-for` quando o peer TCP é loopback (túnel local); conexões externas usam o endereço observado. O limite de entrada passou a contar falhas por IP (20/min, janela expirada é limpa) em vez de todas as tentativas; entradas válidas e retomadas de sessão não consomem o orçamento.
- F7: `TunnelManager` ganhou health check do link público (20 s, timeout, sem sobreposição, três falhas consecutivas), recuperação com backoff e limite de tentativas, reinício do cloudflared antes do fallback, erro transitório do LocalTunnel sem encerrar o worker e diagnóstico de provedor/status/última verificação/falhas/trocas de provedor e URL. A interface do Mestre mostra esses dados e recomenda o cloudflared quando o LocalTunnel está ativo.
- Testes: `rate-limit.test.js`, `client-ip.test.js`, `join-limiter.test.js`, `tunnel.test.js` e `tunnel-recovery.test.js` aprovados. Suíte completa executada nesta rodada.

## F3 + F5: entrada única e retomada de sessão — 2026-12-14

- F3: `attachSocket` aceita `emitState:false`; `sala:entrar`/`sala:criar` devolvem o estado apenas no ACK, sem emitir de novo. A mensagem de entrada é incluída nesse ACK e excluída do broadcast extra. Repetições com o mesmo `joinRequestId` são idempotentes; enquanto a primeira entrada autentica, a segunda recebe `{pending:true}` e não retransmite o snapshot. O cliente usa timeout de 30 s para entrada, espera controlada até 90 s e não repete imediatamente enquanto o socket continua conectado; a política está em `lib/join-policy.js`.
- F5: a conexão mais recente com sessão válida assume o socket antigo (`sessao:substituida` + desconexão) sem esperar o timeout de ~44 s. O socket antigo é associado ao novo antes de ser desconectado, então seu `disconnect` atrasado não desmarca o jogador que retornou. A mensagem de desconexão é adiada por 9 s (configurável) e cancelada ao reconectar. Expulsão/revogação continuam invalidando a sessão e impedindo retomada.
- Testes: `entry.test.js`, `join-policy.test.js`, `session-takeover.test.js`, `reconnect.test.js`, `auth.test.js` e `expulsion.test.js` aprovados. Suíte completa executada nesta rodada.

## F1 + F2: snapshots enxutos e movimento por deltas — 2026-12-14

- F1: snapshots incrementais omitem chat e máscara do Fog por padrão (eventos que os alteram passam `includeMessages`/`includeFog`); imagens de inventário são omitidas sem `includeCharacterImages`, com `hasImage` e remontagem no cliente por `characterId:itemId`; orçamento de 32 MiB por sala para imagens de personagens, itens e handouts, com contagem deduplicada e validação em criação, duplicação, atualização, substituição, remoção e compartilhamento.
- F2: `room.rev` monotônica em todo broadcast/delta; movimento emite `tokens:delta` com posições finais autoritativas, empurrões e flags de histórico; cliente aplica apenas a próxima revisão, bufferiza e recupera lacunas com `sala:sincronizar`; movimentos consecutivos do mesmo token agrupam um único desfazer (1 s), incluindo empurrões.
- Testes: 207 no total, 205 aprovados; as 2 falhas antigas de handouts em `tests/characters.test.js` permanecem. Convergência exercitada com 1.000 movimentos entre três clientes; delta de movimento ≤ 300 bytes e snapshot incremental < 40 KB. Validação manual em Electron pendente.

## Token travando ao soltar e visibilidade da lanterna — 2026-12-13

- Causa do travamento: `tokenAt` filtrava por `tokenVisibleToMe`, que consultava a célula inteira (`floor`) contra o centro da lanterna. Com posição fracionária e cone direcional, a própria célula do token podia ficar fora do cone, deixando o token desenhado mas não selecionável. A checagem passou a usar o ponto exato (`isPointVisible`), com Fog ainda aplicado à célula.
- Token selecionado e tokens do próprio jogador ignoram o cone da lanterna na interação (`ignoresLanternCone`), para que mover ou acender a lanterna não remova a própria possibilidade de interação.
- O arraste mantém a posição prevista até o ACK do movimento final; rejeições do servidor agora são exibidas em vez de silenciadas, e um erro no meio do arraste encerra o estado de drag.
- Redimensionar o token durante o arraste atualiza o footprint usado pela predição local de colisão.
- Testes: 187 no total, 185 aprovados; as 2 falhas antigas de handouts em `tests/characters.test.js` permanecem. Validação manual em Electron pendente.

## Regra global de movimentação, lanternas e handouts móveis — 2026-12-13

- Movimentação separada de edição: o renderer deixou de exigir `ownedByMe` para arrastar; qualquer participante move token visível e desbloqueado, e o servidor já aceitava essa regra (mantendo a checagem de visibilidade de personagem e bloqueio).
- Corrigida a lanterna em cone direcional: o centro da luz voltou a usar a convenção de célula do módulo de visão (inteiro = centro da célula), então a própria célula do token nunca fica fora do cone. O raio visual continua convertido pelo espaçamento do grid.
- Handouts no mapa ganharam `locked` e `hidden` (opcionais no ACM, padrão falso). Qualquer participante move uma instância visível e desbloqueada; criar, editar, bloquear, ocultar e excluir continuam exclusivos do Mestre. Instâncias ocultas não são enviadas aos jogadores.
- A movimentação de instâncias passou a ser enviada ao servidor somente após arraste real; clique sem movimento mantém o menu de ações.
- Testes: 183 no total, 181 aprovados; as 2 falhas antigas de handouts em `tests/characters.test.js` permanecem.

## Escala do grid, tokens grandes, cópia de personagem e lanternas — 2026-12-13

- O controle de grid voltou a ser espaçamento visual das linhas (8–256, padrão 48), separado da unidade de coordenadas do mundo (48 unidades fixas). Ele não altera imagem, câmera, tokens, paredes, Fog ou colisões; o valor continua no campo ACM `map.grid.cellSize` e no snapshot `gridSpacing`.
- Tokens agora aceitam até 50 células (limite de capacidade do mundo 201×201), em passos de 0,25, com o mesmo fluxo de colisão, snap, sincronização e persistência ACM.
- Duplicação de personagem copia ficha, inventário, botões, configuração de token e imagem por valor; a cópia continua válida ao alterar/excluir a imagem do original. Copiar/colar token também preserva a imagem.
- A prévia do cone de lanterna do Mestre passou a ser desenhada em coordenadas de mundo (antes misturava coordenadas de tela com a transformação da câmera). O raio configurado em células visuais é convertido para células do mundo antes de calcular visão/Fog.
- Testes: suíte completa executada; as duas falhas antigas de handouts em `tests/characters.test.js` permanecem. Validação manual em Electron pendente.

## Correção dos controles de wheel, grid e token — 2026-12-13

- Causa da regressão do zoom: `map-controls.js` e `ruler.js` eram referenciados pelo HTML, mas não tinham rota no servidor; o 404 deixava `window.VttMapControls` indefinido e o handler de `wheel` falhava antes de chamar o zoom. As rotas foram adicionadas e um teste HTTP verifica os dois scripts.
- `Ctrl + scroll` agora é automático, sem checkbox: sobre o token selecionado redimensiona o token; sobre o restante do mapa ajusta a grade. Fora desses casos o scroll normal continua no zoom/rotação.
- Pinch de trackpad (wheel com `ctrlKey` sem a tecla Ctrl fisicamente pressionada) continua sendo zoom, em vez de redimensionar grid/token.
- A régua continua com um único botão de ativar/desativar e limpa qualquer interação pendente ao ser desligada.

## Grid redimensionável, tokens e régua — 2026-12-13

- Tamanho da célula configurável pelo Mestre (16–128, padrão 48), com controle na barra, teclado e `Ctrl + scroll` quando o contexto de grade está ativo. O evento `mapa:grade` sincroniza a sala e o valor entra no ACM existente (`map.grid.cellSize`). A mudança escala o mundo sem alterar `camera.zoom`; coordenadas de célula, snap e colisões continuam iguais.
- `Ctrl + scroll` com token selecionado e editável redimensiona o token em passos de 0,25 célula (0,5–3), preservando a posição, mostrando o valor e sincronizando por `token:atualizar`. Sem contexto, o scroll mantém rotação/zoom como antes.
- Ferramenta **Régua**: arraste no mapa para medir distâncias em células e na unidade configurada (metros por célula), com diagonais, snap opcional ao centro da célula, leitura ao vivo, cancelamento por Escape ou botão direito e desenho na transformação de mundo da câmera.
- Testes: 172 no total, 170 aprovados; as 2 falhas de handouts em `tests/characters.test.js` já existiam. Validação visual no Electron e gestos touch ainda pendentes.

## Morgan — Etapa 2: inventário, dados de ficha e handouts — 2026-12-12

- Movimentação: qualquer participante pode mover token visível; personagens ocultos continuam protegidos e mover não concede edição. Validação no servidor.
- Ficha reorganizada em abas (Ficha, Inventário, Dados, Token), com campo de texto longo (textarea) para anotações.
- Inventário por personagem: itens com nome, descrição, quantidade e informação extra, com reordenação e remoção.
- Botões de dados por personagem, com fórmula validada pelo parser seguro existente; rolagem integrada ao chat/histórico.
- Handouts: biblioteca do Mestre (título, descrição, texto, imagem), revelação controlada, apresentação “na mesa”, banner no mapa e visualizador; jogadores só recebem handouts revelados.
- ACM v11: persiste inventário, botões de dados e handouts (com imagens em `handouts/`); v1–v10 continuam carregando com defaults.
- Testes: 136/136; navegador validou abas, notas multilinha, inventário, rolagem e fluxo completo de handout.

## Morgan — painel dedicado e token integrado ao personagem — 2026-12-12

- A área de personagens saiu do painel de chat e virou um painel dedicado sobre o mapa, aberto pelo botão **Personagens**, com lista, editor de ficha, token e administração.
- Personagens ganharam imagem própria, configuração de token (cor, tamanho, exibição) e associação persistente `tokenId`.
- Novos fluxos no servidor: colocar/sincronizar/remover o token de um personagem; ao remover o token, o personagem permanece e pode ser recolocado sem duplicação.
- O token associado herda nome, imagem, cor, tamanho e modo de exibição do personagem; alterações na ficha são sincronizadas.
- ACM v10: persistência de `tokenId`, imagem do personagem (asset `personagens/`) e `tokenConfig`; v1–v9 continuam carregando com defaults. Limites de ZIP ampliados apenas o necessário para o novo asset.
- Corrigido: o seletor de dono não incluía o Mestre e salvava um personagem do Mestre como “sem dono”.
- Testes: 131/131; navegador validou criação com imagem, colocação, sincronização, remoção e recolocação.

## Morgan — fundação de personagens, fichas e permissões — 2026-12-12

- Novo `lib/character.js`: validação de nome, visibilidade, sistema de ficha, campos tipados (texto, número, fórmula), limites e regra de visibilidade por papel.
- Servidor: personagens por sala com dono, visibilidade (`public`, `owner`, `master`), ficha universal, configuração de permissões e eventos `personagem:criar/atualizar/atribuir/remover/config`, todos validados e limitados.
- Privacidade: o snapshot filtra personagens por membro/papel; dados privados não vão para jogadores não autorizados.
- Ao sair ou ser expulso, o personagem fica sem dono para o Mestre reatribuir.
- ACM v9: persiste personagens, fichas, dono (por nome) e configuração da campanha; v1–v8 continuam carregando com valores padrão.
- Interface: lista de personagens, ficha editável com campos dinâmicos, controles do Mestre para visibilidade, atribuição e permissões, adaptada a desktop e celular.
- Testes: 129/129; navegador validou criação/edição pelo jogador, privacidade, atribuição e configuração ao vivo.

## Integridade da trajetória autoritativa e varredura contínua de portas — 2026-12-12

- O cliente não envia mais `intentX/intentY`: envia apenas o ponto desejado. O servidor resolve uma única trajetória (paredes, portas e tokens) e deriva dela posição final, contato e impulso. A predição local continua no cliente.
- Movimentos contra paredes/portas passam a ser resolvidos até o contato pelo servidor (antes eram recusados); os testes foram atualizados para o comportamento físico.
- `doorSweepHitsToken()` deixou de amostrar 9 ângulos: agora calcula o intervalo angular de cada aresta do quadrado do token a partir da dobradiça, com alcance radial e espessura, cobrindo o arco completo.
- Histórico continua unificado; ACM permanece v8 (nenhum campo novo).
- Testes: 120/120; caso crítico entre amostras coberto em unidade e integração.

## Fechamento de portas por duplo clique e hitbox da folha — 2026-12-12

- A detecção de porta agora considera tanto o vão quanto a folha no ângulo atual; antes, com a porta aberta e girada, o usuário apontava para a folha visível e o sistema não encontrava a porta.
- Hover redesenhado quando muda (o destaque não atualizava o Canvas).
- Tooltip e cursor distinguem permissão e bloqueio físico: porta aberta com token na trajetória mostra `not-allowed` e o fechamento é recusado antes do envio, mantendo a validação do servidor.
- Debounce de alternância reduzido para 250 ms.
- Testes: 115/115; navegador validou abrir, fechar com a folha girada e recusa de fechamento com token na trajetória.

## Portas por duplo clique, hover e impulso entre tokens — 2026-12-12

- Portas: interação por **duplo clique** (mouse) ou duplo toque, com hover destacando a porta, cursor de interação e tooltip com estado/permissão; clique simples não altera nada. A regra vale para Mestre e jogador autorizado, com validação de permissão no servidor.
- Massa dos tokens (`mass`, padrão 1, 0,1–10, configurável pelo Mestre) persistida em ACM v8; v1–v7 carregam com massa 1.
- Impulso: ao colidir, o servidor calcula o contato, a velocidade pretendida e as massas; o token atingido é empurrado/arremessado respeitando paredes, portas e demais tokens, com limite de deslocamento e cooldown. O cliente envia também a intenção do movimento para que o impacto seja calculado mesmo quando a posição já está no contato.
- O token atingido é animado no cliente pelo evento `token:empurrado`; a posição final vem do snapshot autoritativo.
- Testes: 115/115; navegador validou hover, clique simples sem efeito, abertura por duplo clique e deslocamento por impulso sem sobreposição.

## Dados multi-grupo, inventário tipado, handouts visuais e barra da mesa — 2026-12-12

- Parser central aceita múltiplos grupos (`1d4+1d6+1d10`, `2d6+1d20+3`, `3d8+2d6-2`) mantendo a forma antiga para um grupo; chat e botões usam o mesmo parser.
- Inventário tipado: item, arma, equipamento, consumível, documento/pista e personalizado; armas com fórmulas de ataque/dano, tipo de dano, alcance, crítico e botões próprios de rolagem.
- Ficha com abas, anotações em texto longo, inventário e botões de dados; handouts encontrados podem ser guardados no inventário.
- Handouts reformulados: a imagem é o conteúdo; biblioteca privada do Mestre, miniaturas, instâncias no mapa com movimento/redimensionamento, apresentação na mesa e cópias independentes no inventário dos jogadores.
- Barra superior: controles de token avulso movidos para “Tokens avulsos” no painel de handouts; gerenciamento de fundo em destaque, com remoção de fundo.
- ACM v12: novos campos de ficha, itens tipados com imagens, handouts como imagens e instâncias; v1–v11 compatíveis.
- Testes: 137/137; navegador validou dados multi-grupo, rolagem de arma e handout no mapa.

## Atalhos do editor centralizados e painel de ajuda — 2026-12-12

- Novo `lib/editor-shortcuts.js`: mapa único de atalhos usado pelo handler de teclado e pelo painel de ajuda.
- `Ctrl+O` alterna ortogonal, `Ctrl+P` seleciona paredes, `Ctrl+D` portas e `Ctrl+R` desenho contínuo, com popup temporário no mapa (1,8 s) e sem recarregar/imprimir/abrir favoritos ou arquivos.
- Popup discreto sobre o Canvas, sem bloquear o mouse, substituído quando outro atalho é usado.
- Corrigida a guarda de foco: só campos de digitação (texto, textarea, contenteditable) bloqueiam atalhos; sliders, selects e checkboxes não bloqueiam mais `Ctrl+Z`, `Delete` etc.
- Botão `?` com painel “Atalhos do editor” gerado a partir da mesma lista, fechando por botão, clique fora ou Escape sem cancelar a operação em andamento.
- Testes: 112/112; navegador validou cada atalho, a guarda de texto, o slider focado, o `Ctrl+R` real sem reload e o painel de ajuda.

## Simplificação do editor: CAD removido, F8 e desenho contínuo preservados — 2026-12-12

- Removidos a linha de comando CAD, o parser de comandos, os indicadores de precisão, o object snap, o polar tracking, o dynamic input, as ferramentas booleanas de Fog e o evento `visao:fog:regiao`; `lib/cad.js` e `tests/cad.test.js` foram excluídos.
- Preservados o desenho contínuo de paredes e o modo ortogonal, agora em `lib/walls.js` (`applyOrtho`) e acionado por F8 ou pelo checkbox **Ortogonal**, com indicador na interface.
- A grade visual voltou a ser sempre desenhada; não há mais alternância de snap CAD.
- Atalhos convencionais (`Ctrl+C/V`, `Delete`, `Ctrl+Z`, `Ctrl+Shift+Z`, `Ctrl+Y`, `Esc`) mantidos.
- Enter encerra o desenho contínuo; Escape cancela.
- Testes: 107/107; navegador validou F8 horizontal/vertical, desenho contínuo conectado e diagonal com F8 desligado.

## Auditoria funcional do CAD e colisão obrigatória — 2026-12-12

- `F7` agora alterna a **grade visual** (antes alternava o snap); `F3` controla snap de grade + object snap.
- `C` passou a funcionar também para paredes, gerando uma aproximação poligonal real (antes só criava região de Fog).
- `FOG ADD`, `FOG REMOVE`, `FOG REVEAL`, `FOG HIDE` e `FOG CLEAR` (com confirmação em duas etapas) adicionados à linha de comando.
- `E` mantém o comando ativo para apagar vários elementos em sequência.
- Pontos de controle: paredes selecionadas mostram alças arrastáveis nas extremidades, com prévia e atualização no servidor.
- Grade de snap configurável e incremento polar configurável (5°/15°/30°/45°); leitura dinâmica de distância/ângulo desenhada no Canvas.
- Colisão entre tokens passou a ser obrigatória (a propriedade antiga não desabilita), e o servidor usa a mesma resolução física do cliente.
- Abertura automática de porta removida; interação somente por clique.
- Testes: 114/114; navegador validou F7 visual, C, FOG ADD/REVEAL, E múltiplo e alças de extremidade.

## Colisão obrigatória, atalhos, portas por clique e editor CAD — 2026-12-11

- Colisão entre tokens passou a ser obrigatória: a propriedade `collision` antiga é preservada no ACM, mas não desabilita mais o contato entre personagens. O servidor usa a mesma resolução física do cliente e rejeita travessia por salto. Tokens legados empilhados podem se separar.
- Tokens novos são posicionados no ponto livre mais próximo quando o local pedido está ocupado.
- Portas: removida a abertura automática por contato; abertura/fechamento continuam por clique (Mestre e jogador autorizado), com folha física, dobradiça, direção, ângulo e animação.
- Atalhos contextuais: `Ctrl+C`, `Ctrl+V`, `Delete`, `Ctrl+Z`, `Ctrl+Shift+Z`, `Ctrl+Y` e `Escape`, com guarda de foco em campos de texto e respeito a permissões.
- Histórico unificado no servidor para paredes, portas, tokens (criar/remover/mover/editar) e pintura de Fog, com desfazer/refazer e limite de 40 operações. O histórico é de sessão e não vai para o ACM.
- Editor CAD simplificado (`lib/cad.js`): linha de comando (`L`, `PL`, `REC`, `C`, `O`, `M`, `CO`, `RO`, `TR`, `EX`, `E`, `D`, `FOG`, `UNION`, `SUBTRACT`, `INTERSECT`, `ESC`), aliases, snap de grade, object snap (extremidade/interseção/ponto médio), ortogonal, polar tracking, entrada de coordenadas/distância/ângulo, retângulo, offset, mover/copiar/rotacionar, aparar/estender, polilinha contínua e porta.
- Fog CAD: regiões poligonais/círculos aplicadas no servidor como união, subtração ou interseção sobre a máscara de áreas ocultas, com validação e histórico.
- Testes: 114/114; navegador validou comandos CAD, indicadores F3/F7/F8, atalhos de copiar/colar/excluir/desfazer/refazer e a guarda de digitação.

## Colisão física no cliente, portas articuladas e corpo inteiro recortado — 2026-12-11

- Novo `lib/movement.js`: resolução de movimento com busca binária (CCD), deslizamento por eixo, modo snap e colisão varrida contra tokens. O renderer usa a resolução durante o arraste, então o token encosta e para em vez de atravessar e voltar; o servidor continua validando.
- Erros de movimento durante o arraste não geram mais pop-up; o estado autoritativo reconcilia em silêncio.
- Portas passaram a ser folhas físicas: dobradiça (início/fim), direção de abertura, ângulo configurável, estado aberto/fechado e animação. A colisão usa o segmento atual da folha; fechar valida a varredura completa; abrir automaticamente por contato é opcional.
- Editor do Mestre ganhou polilinha contínua, propriedades de porta e desenho com o ponto de soltura correto.
- Tokens de corpo inteiro agora recortam apenas margens totalmente transparentes (alpha ≤ 8), preservando todos os pixels visíveis, e usam o retângulo recortado para desenho, borda, seleção, nome e hit test. Aviso ao enviar imagem não quadrada em modo circular.
- ACM v7 persiste dobradiça, direção, ângulo e abertura automática das portas; v1–v6 continuam carregando com defaults.
- Testes: 104/104; navegador validou parada no contato, deslizamento, porta aberta por jogador e recorte de corpo inteiro.

## Colisão finalizada, paredes/portas e tokens de corpo inteiro — 2026-12-11

- Colisão entre tokens mantida e coberta por teste de corrida multissessão: dois jogadores movendo para a mesma célula resultam em exatamente um vencedor, sem sobreposição. A regra documentada é que a colisão só vale entre dois tokens com `collision` ativo.
- Novo módulo `lib/walls.js`: segmentos com espessura, validação, interseção segmento × footprint varrido do token (exata por união de quadrados e paralelogramos), porta aberta/fechada, subtração do trecho de parede ocupado pela porta e distância ponto-segmento para seleção.
- Paredes e portas no servidor: criação/edição/remoção restritas ao Mestre, limite de 500, autorização, validação atômica, histórico com desfazer/refazer no servidor, sincronização por Socket.IO e bloqueio de movimento/travessia. Portas podem ser abertas por jogadores somente se o Mestre habilitar; fechar sobre um token é recusado.
- O editor do Mestre desenha paredes/portas em coordenadas do mundo, com ferramenta Navegar/Parede/Porta/Selecionar, espessura, exclusão, estado da porta, desfazer/refazer e permissão de interação. Jogadores nunca veem paredes; portas aparecem apenas quando a interação está habilitada.
- Tokens de corpo inteiro: novo `lib/token-render.js` com enquadramento proporcional testável; borda, contorno de seleção, nome e área de clique agora seguem a imagem desenhada em vez do quadrado do footprint.
- ACM v6: persiste paredes, portas (incluindo estado aberto/fechado) e a permissão de interação; v1–v5 continuam carregando com defaults seguros.
- Testes: 94/94; validação em navegador com Mestre + dois jogadores cobrindo bloqueio por parede, porta aberta/fechada e imagem de corpo inteiro.

## Iluminação vetorial, lanternas individuais e dia/noite — 2026-12-10

- Causa do brilho “circular/blocado”: a visão era uma máscara de 201 × 201 células (1 pixel por célula) esticada para a tela, e o ângulo padrão era 360°. A escuridão passou a ser desenhada vetorialmente na resolução da tela (setores de círculo com antialiasing), mantendo o Fog em células.
- O ângulo padrão de tokens novos passou a 90° (cone); 360° continua disponível e produz luz circular.
- Lanternas individuais: a escuridão usa somente as lanternas dos tokens do próprio jogador (união de vários tokens), com filtro por `ownerId`; a de um jogador não afeta a visão de outro. O dono alterna a própria lanterna por `L`/botão; alcance e ângulo continuam do Mestre, agora com atualização ao vivo ao soltar o controle.
- Neblina ambiente some apenas na visão do jogador que tem lanterna ligada e volta ao desligar; é individual e não interfere nos demais.
- Iluminação ambiente: modos Dia, Entardecer, Noite e Personalizado, controlados pelo Mestre e sincronizados. A escuridão ambiente combina com a escuridão das lanternas (o cone permanece iluminado à noite) e o Fog continua tendo precedência.
- ACM v5: persiste modo/intensidade da iluminação ambiente. ACM v1–v4 continuam carregando; v2/v3 convertem a máscara antiga e v4 recebe ambientação padrão (Dia).
- Testes: 73/73 aprovados; validação manual em navegador com Mestre + dois jogadores cobrindo cones independentes, borda suave, neblina individual, dia/entardecer/noite e Fog + lanterna.

## Fog por áreas, Neblina ambiente, lanterna e rotação por scroll — 2026-12-10

- Fog of War passou de “máscara de células reveladas” para “máscara de células ocultas”: ligar o Fog não cobre mais o mapa inteiro; o Mestre pinta somente as áreas que devem ficar ocultas, com pincéis de esconder/revelar, pintura interpolada e em lote.
- Aparência do Fog configurável: cor (padrão preto) e opacidade (0–1), com prévia semitransparente para o Mestre e botão “Limpar Fog”.
- Neblina deixou de ser a máscara de visão pessoal e virou efeito ambiente com intensidade/opacidade configurável, desenhado sob os tokens; não bloqueia tokens, movimento ou iluminação.
- Lanterna: tecla `L` alterna a lanterna do token selecionado (o dono pode alternar a própria; alcance e ângulo continuam restritos ao Mestre). O cone segue a rotação do token, respeita o alcance/ângulo e não atravessa áreas ocultas pelo Fog. Fora do cone, a visão do jogador fica escura enquanto a lanterna está ligada; desligar restaura a visão normal.
- Rotação por roda do mouse sobre o token selecionado, com prévia local em tempo real, envio com debounce e limite de taxa próprio. Sem token selecionado, a roda continua dando zoom no mapa.
- ACM v4: persiste a máscara de áreas ocultas, cor/opacidade do Fog, intensidade da Neblina e os campos de lanterna. ACM v1/v2/v3 continuam carregando; a máscara antiga de células reveladas é invertida para preservar a imagem original.
- Visão: `lib/vision.js` agora expõe `buildVisionLayers` (visível/Fog/escuridão), máscara invertida e consulta de célula oculta; a máscara do renderer tem cache por chave e o Mestre recebe prévia do Fog.
- Testes: 71/71 aprovados; validação manual em navegador com duas abas (Mestre e jogador) cobrindo Fog por áreas, cor/opacidade, Neblina, tecla L, escuridão fora do cone e rotação por scroll.

## Revisão técnica da base, FOV e estabilidade — 2026-12-10

- Corrigida a falha da suíte: `token:atualizar` agora respeita token bloqueado para jogadores (o Mestre continua controlando). Baseline real: 61/62; final: 69/69.
- Neblina ganhou FOV direcional: alcance de 1 a 12 células, abertura de 30° a 360°, direção pela rotação do token (0° = norte, horário) e 360° circular. Campos `lanternRadius`/`lanternAngle` são do Mestre, sincronizados e persistidos.
- ACM passou a v3 para persistir FOV; v1 e v2 continuam carregando com defaults (raio 3 / ângulo 360) e reexportam em v3.
- Pintura do Fog interpolada entre células e enviada em lotes de até 32, aplicados atomicamente no servidor, com uma transmissão de estado por lote.
- Máscara de visão agora tem cache por chave (sala/modos/bitmap/lanternas) em vez de identidade do snapshot; visibilidade de token usa a célula central.
- Handshake de sessão inexistente retorna `SESSION_INVALID`; o cliente limpa `sessionStorage`, sai da mesa e volta ao lobby em vez de ficar preso.
- Link local prioriza interface física de LAN em vez do IP de rota (que poderia ser VPN).
- Removido snapshot duplicado na entrada da sala; corrigida corrida do `waitForSocketConnection`.
- Voz: oferta sem resposta é refeita após 8 s pelo lado de menor ID; TURN opcional via `VTT_TURN_URL`/`VTT_TURN_USERNAME`/`VTT_TURN_CREDENTIAL`.
- Painel do túnel mostra o motivo da indisponibilidade e orienta a confirmação do LocalTunnel.
- Documentação: adicionados `REVIEW_AUDIT.md`, `BASELINE_BACKLOG.md` e `MANUAL_TEST_GUIDE.md`; atualizados `TESTING.md` (baseline real corrigido), `ARCHITECTURE.md`, `PROJECT_SPEC.md` e `SECURITY.md`.

## Visão, controles de token e expulsão — 2026-10-23

- Adicionados Fog de War por bitmap e Neblina por lanterna pessoal de três células; ambos começam desligados e sincronizam via Socket.IO. A interface usa máscara Canvas individual, preservando a limitação aceita de que o fundo completo chega ao navegador.
- Tokens agora sincronizam círculo/corpo inteiro, rotação contínua, inversão, opacidade, nome, borda, bloqueio, colisão e lanterna. O servidor restringe controles do Mestre e rejeita sobreposição atomicamente.
- `.acm` passou a exportar v2 com visão e propriedades completas, mantendo carregamento de v1 com defaults; import valida máscara, propriedades e colisões antes da substituição.
- Expulsão agora revoga a sessão e remove o jogador/tokens antes do aviso; o renderer limpa estado e confirma o evento, com desconexão por timeout se não houver ACK.
- Adicionados 22 testes de visão individual, eventos/snapshots, permissões, colisão, ACM v1/v2 e expulsão/reconexão; a suíte passou com 62/62 testes.

## Base inicial

- Criados servidor Express/Socket.IO, integração Electron segura, preload restrito e interface Canvas em JavaScript vanilla.
- Implementadas salas em memória, autenticação por segredo de sessão, senha com `scrypt`, permissões de tokens/fundo, expulsão e reconexão exclusiva.
- Implementados chat de texto, parser sem `eval`, rolagem no servidor, limites de eventos e validação de imagem por assinatura.
- Adicionado túnel sob demanda com `cloudflared` e fallback LocalTunnel; falhas não encerram o servidor local.
- LocalTunnel isolado em worker encerrável; Axios transitivo fixado em versão corrigida após a auditoria de dependências.
- Adicionados testes Node nativos e esta documentação.

## V2 — mapa dinâmico, tokens e voz

- Implementada câmera de mundo maior que a viewport, zoom limitado ancorado no cursor, pan por mouse/tecla e navegação touch com pinch.
- Movimento de token agora pode ser livre ou snap à grade, escolhido pelo Mestre e aplicado/validado pelo servidor; o arraste envia atualizações limitadas em tempo real.
- Corrigido o carregamento do fundo no ingresso/reconexão; snapshots de movimento não repetem o arquivo do fundo nem as imagens dos tokens.
- Adicionada troca segura e sincronizada de imagem, nome, cor e tamanho de token, com limite total de memória por sala.
- Adicionada voz WebRTC ponto a ponto com signaling Socket.IO autenticado, mute, lista de participantes, indicador de fala e limpeza ao sair/desconectar.
- Adicionados testes de câmera, movimento livre/snap, sincronização tardia, edição de token e sinalização/limpeza de voz.

## Correções — convites e acesso seguro à voz

- Convite agora usa Clipboard API primeiro, IPC restrito com clipboard nativo no Electron ou fallback DOM no navegador; sucesso e falha têm feedback explícito.
- Convites público/local preservam parâmetros da URL, atualizam o ID `sala` e preferem HTTPS público quando o túnel está online.
- Corrigido o túnel que recebia porta `0`: Quick Tunnel agora aponta para a porta real escolhida pelo servidor. Cloudflared continua preferencial, com LocalTunnel como fallback e servidor local independente.
- Voz verifica contexto seguro, origem, `getUserMedia` e WebRTC; HTTP por IP de LAN mostra orientação para acessar o link HTTPS e não solicita microfone.
- Automatizados testes de montagem de convites e de porta/encerramento do túnel. A chamada de áudio real ainda depende de conceder microfone a dois clientes e permanece pendente.

## ACM e métodos de rolagem — 2026-10-22

- Adicionado `.acm` em ZIP com mapa/fundo, tokens/imagens, posições, grade, modo e botões; import validado antes da substituição e sincronizado aos clientes atuais.
- Adicionados diálogos Electron de salvar/carregar por IPC restrito; arquivos são lidos e escritos offline sem acesso a caminho arbitrário pelo renderer.
- Adicionada validação de tamanho, caminhos, entradas ZIP, CRC, JSON/schema, imagem por assinatura e fórmula; segredos de sessão/mesa não são serializados.
- Adicionados botões de rolagem com CRUD, opção de disponibilização, execução no servidor e confirmação/rejeição de relatos de dados físicos pelo Mestre.
- Adicionados métodos individuais Escrita, Intuitivo e Vida Real; `/r` permanece disponível no método Escrita.
- Dependência ZIP adicionada: `fflate` 0.8.3, fixada nos manifestos e lockfiles.
- Acrescentados 10 testes automatizados; `pnpm test` passou com 40/40 testes.
- Diálogos e fluxo visual da janela Electron ainda requerem validação manual nesta rodada.
