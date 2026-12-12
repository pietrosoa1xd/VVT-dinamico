# Arquitetura

```text
Electron (Mestre)
  ├── main.js: inicia o servidor e expõe IPCs específicos e diálogos ACM
  ├── preload.js: ponte isolada para sala, túnel, voz e arquivos ACM
  └── BrowserWindow (renderer)
          │ HTTP + Socket.IO
          ▼
Node.js + Express + Socket.IO
  ├── sala, membros, sessões, chat, fundo, tokens, visão e voz em memória
  ├── métodos de dados por participante e botões configurados por sala
  ├── lib/acm.js: serialização/validação ZIP offline para conteúdo da mesa
  ├── autorização e validação no servidor
  ├── sinalização WebRTC; o áudio não passa pelo Socket.IO
  └── cloudflared → LocalTunnel (opcional)
          │
          ├── Wi-Fi/LAN → navegadores dos jogadores
          └── HTTPS temporário → internet
```

O Express serve `public/`, a rota `/api/status` e o cliente oficial entregue pelo próprio Socket.IO. O servidor escuta em `0.0.0.0:3000`; se a porta 3000 estiver ocupada, seleciona uma porta livre e informa a porta real. O Quick Tunnel é iniciado somente depois de `listen()` e aponta para essa porta efetiva em `127.0.0.1`.

O Mestre solicita ao processo principal um ticket de uso único, válido por 30 segundos. O processo verifica o remetente da janela antes de emitir o ticket; o Mestre então cria a sala pelo evento `sala:criar`. Esse caminho não aceita uma declaração de privilégio enviada pelo navegador. Jogadores entram por `sala:entrar`; após validar ID, nome e senha, o servidor cria um token de sessão aleatório e associa a conexão ao participante.

Na reconexão, o navegador envia o token de sessão pelo campo de autenticação do handshake Socket.IO. A sessão ativa não pode ser aberta simultaneamente por outra conexão. Se o handshake for recusado apenas porque a conexão anterior ainda está ativa, o renderer repete a tentativa com atraso crescente; `online`, retorno à aba e `pageshow` também retomam uma conexão cujo gerenciador parou após uma recusa de autenticação. Se a sessão não existe mais (por exemplo, o servidor reiniciou), o handshake responde `SESSION_INVALID` e o cliente limpa o token salvo, volta ao lobby e pede nova entrada. O token fica em `sessionStorage`, é removido quando o Mestre expulsa o jogador e só existe no processo atual.

Cada tentativa de entrada de jogador recebe um identificador aleatório de 256 bits, guardado em `sessionStorage` até a confirmação. Se o servidor processar a entrada e o ACK se perder, repetir o mesmo identificador recupera a sessão/membro já criado, sem duplicá-lo. Uma tentativa repetida não substitui uma conexão ainda ativa; o cliente espera a desconexão anterior antes de pedir o snapshot novamente. Convites preservam os parâmetros da URL de origem, substituem o valor `sala` pelo ID validado da sala e preferem o link HTTPS público quando um túnel está ativo.

Os eventos de jogo incluem `sala:entrar`, `sala:sair`, `token:add`, `token:mover`, `token:atualizar`, `token:remover`, `mapa:modo`, `fundo:definir`, `visao:configurar`, `visao:fog:pintar`, `visao:fog:limpar`, `chat` e `sala:expulsar`. Cada alteração valida conteúdo e permissão no servidor antes de atualizar a sala e emitir `sala:estado` aos membros conectados. Snapshots de movimento omitem o fundo e as imagens dos tokens, que só são enviados na entrada, troca ou troca de imagem. A abertura da sala usa IPC seguro da janela Electron, em vez de aceitar uma alegação de Mestre pelo Socket.IO.

O Canvas usa uma câmera local com coordenadas de mundo, zoom entre 25% e 350%, zoom ancorado no cursor, pan e pinça touch. Tokens usam coordenadas de casa com precisão de centésimos; o servidor arredonda as posições enquanto o Mestre mantiver o snap ativado. O arraste usa `lib/movement.js` para resolver o deslocamento no cliente: busca binária no caminho (CCD), deslizamento por eixo e colisão varrida contra tokens; o token para no contato em vez de atravessar e voltar. O cliente envia apenas o ponto desejado: o servidor resolve uma única trajetória autoritativa contra paredes, portas e tokens, e a predição local serve só para a resposta visual. Com um token selecionado e editável, a roda do mouse gira o token em passos de 5°: a prévia é local e o valor é enviado após 180 ms de pausa; sem token selecionado, a roda continua aplicando zoom. A tecla `L` alterna a lanterna do token selecionado. Tokens de corpo inteiro usam `lib/token-render.js` para encaixar a imagem completa no footprint sem corte nem deformação; margens transparentes são recortadas antes do enquadramento, e borda, seleção, nome e hit test seguem esse retângulo.

Fog usa um bitmap validado de 201 × 201 células no estado da sala, representando células **ocultas** (máscara vazia = nada oculto). O bitmap é desenhado como uma camada de células com interpolação desligada, na cor/opacidade configuradas. A escuridão da lanterna e do ambiente é uma segunda camada, vetorial e na resolução da tela: preenche-se a viewport e recorta-se o setor circular de cada lanterna do próprio jogador com `destination-out`, produzindo bordas suaves em vez de blocos de célula. Cada lanterna tem alcance (1–12 células), abertura (30–360°) e direção igual à rotação do token (0° = norte, sentido horário). A escuridão ambiente vem do modo Dia/Entardecer/Noite/Personalizado; dentro do cone a escuridão ambiente é atenuada, e fora dele usa-se o maior entre ambiente e lanterna. O Fog é desenhado por último e sempre tem precedência sobre a luz. A visão não é bloqueada por paredes. O Mestre recebe uma prévia semitransparente do Fog e o desenho dos cones, mas não as camadas de escuridão. A ocultação é visual: o servidor continua entregando a imagem completa do fundo e o estado completo dos tokens. A Neblina é um preenchimento translúcido desenhado sob os tokens, com intensidade configurável; ela não participa da visibilidade e é omitida na visão do jogador que tem lanterna ligada.

A pintura do Fog é interpolada entre células no cliente e enviada em lotes de até 32 células com o campo `hidden`; o servidor aplica o lote atomicamente e transmite o estado uma vez por lote. O payload antigo de uma célula continua aceito (o campo `revealed` é interpretado como o inverso de `hidden`).

O servidor aceita atualizações de aparência para proprietário ou Mestre. O dono pode alternar a lanterna do próprio token; alcance e ângulo da lanterna, massa, bloqueio e participação em colisão são reservados ao Mestre. Todos os tokens são sólidos entre si; a propriedade `collision` antiga é preservada no ACM mas não desabilita a colisão. Colisão usa quadrados alinhados aos eixos com lado `size`; qualquer movimento, redimensionamento ou mudança de snap que crie sobreposição é rejeitado antes da mutação. Tokens v1 recebem defaults circulares e desbloqueados.

Em um movimento de token, o servidor resolve uma única trajetória a partir da posição atual do token e do ponto pedido, calcula o primeiro contato ao longo dela, clampa o autor no contato e aplica ao atingido um deslocamento por impulso (`lib/movement.js`): `momentum = velocidade × massa do autor`, dividido pela massa do alvo, com restituição, teto de 4 células e cooldown de 250 ms. O deslocamento do alvo é resolvido contra paredes, portas e outros tokens, e entra no histórico como operação própria. O cliente recebe `token:empurrado` e anima o trajeto; a posição final vem do snapshot.

O histórico de edição (`room.editHistory`) é uma pilha de operações inversíveis no servidor, com 40 entradas: paredes/portas, criação/remoção/movimento/edição de tokens e pintura de Fog. `historico:desfazer` e `historico:refazer` são exclusivos do Mestre; o histórico é de sessão e não é serializado no ACM. A pintura de Fog consecutiva é agrupada para não consumir a pilha a cada lote.

O editor de paredes do Mestre é propositalmente simples: ferramentas Navegar/Parede/Porta/Selecionar, desenho contínuo opcional (o próximo segmento começa no fim do anterior), modo ortogonal (`Ctrl+O`, com `F8` alternativo; restringe cada segmento ao eixo predominante), espessura, seleção com alças de extremidade, exclusão, propriedades de porta e desfazer/refazer. O desenho usa coordenadas de célula do mundo, então acompanha zoom, pan e redimensionamento. A linha de comando CAD foi removida; `lib/walls.js` mantém apenas a geometria necessária. `lib/editor-shortcuts.js` é a fonte única dos atalhos: o handler de teclado e o painel de ajuda (botão `?`) leem a mesma lista, e o popup de estado aparece sobre o Canvas por 1,8 s.

Paredes e portas são segmentos com espessura em coordenadas de célula contínuas, guardados em `room.walls` (`kind: parede|porta`, `open`, `hinge`, `openDirection`, `openAngle`, `openedAt`). `lib/walls.js` valida os segmentos e calcula a interseção entre o segmento e o quadrado varrido pelo token: a região varrida é a soma de Minkowski do caminho com o footprint, testada como os dois quadrados extremos mais os quatro paralelogramos das arestas. Isso bloqueia travessia mesmo quando o cliente salta de uma posição para outra. Uma porta é uma folha física que gira em torno da dobradiça; a colisão usa o segmento atual da folha, e fechar valida todo o arco varrido por um teste angular contínuo (interseção setor × quadrado do token), não por amostras. Portas abertas deixam o vão livre quando a geometria permite; fechar uma porta sobre um token é recusado. A abertura/fechamento acontece por **duplo clique** (ou duplo toque), com hover indicando interatividade e tooltip de estado/permissão; a hitbox de interação acompanha o vão e a folha no ângulo atual, de modo que a porta continua clicável quando aberta e girada. O fechamento é recusado se a varredura da folha alcançar um token. Não há abertura por contato. Criar uma porta sobre uma parede subtrai o trecho correspondente e gera dois segmentos de parede. O histórico de paredes fica no servidor (desfazer/refazer) e não é serializado no ACM. O Mestre desenha pelo Canvas em ferramenta própria, com polilinha contínua; jogadores recebem a geometria mas não veem paredes, e só veem portas se `doorsInteractive` estiver ligado.

A voz cria conexões WebRTC em malha entre até oito participantes. Socket.IO só encaminha SDP, candidatos ICE e estado de microfone/fala para participantes autorizados na mesma sala. O renderer verifica `window.isSecureContext`, a origem HTTPS/loopback e `navigator.mediaDevices.getUserMedia`; solicita o microfone apenas após o clique em “Entrar na voz”. Páginas HTTP via IP da LAN recebem instrução para usar o convite HTTPS do túnel. A configuração padrão usa STUN público; se `VTT_TURN_URL`, `VTT_TURN_USERNAME` e `VTT_TURN_CREDENTIAL` estiverem definidos, o TURN correspondente é anunciado em `/api/status` e usado pelos clientes. Não há TURN embutido nem relé de mídia próprio nesta versão. Uma oferta sem resposta em 8 segundos é refeita apenas pelo lado de menor ID de membro, evitando corrida de ofertas.

## Referências do túnel

- Cloudflare Quick Tunnels: <https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/> — comando `cloudflared tunnel --url http://localhost:8080`.
- LocalTunnel 2.0.2: <https://github.com/localtunnel/localtunnel#api> — API `localtunnel({ port })`, com `url` e `close()` no objeto retornado.

## Salvamento ACM e dados

`main.js` abre diálogos nativos de salvar/abrir somente após solicitação da janela Electron; o renderer não recebe acesso ao sistema de arquivos. O servidor exporta/importa apenas para uma sessão autenticada como Mestre. `lib/acm.js` produz ACM v12 como ZIP com `mesa.json`, `metadata.json`, `mapa/`, `tokens/`, `personagens/` e `handouts/`. O parser também aceita ACM v1 a v11, aplicando defaults aos tokens antigos (lanterna em raio 3 / ângulo 360, massa 1), à ambientação (Dia), a paredes/portas (nenhuma, interação desligada, dobradiça inicial, 90°) e a personagens/handouts (nenhum, permissões ligadas); nos ACMs v2/v3 a máscara antiga de células reveladas é invertida para a nova máscara de células ocultas, preservando a imagem original. O import verifica diretório central, caminhos, tamanhos, CRC, JSON, versão, fórmulas, bitmap, propriedades, paredes, personagens, handouts e assinaturas de imagens antes de substituir os campos de conteúdo da mesa; participantes, credenciais, chat, voz e conexões permanecem fora do arquivo.

Morgan: `lib/character.js` valida nome, visibilidade, sistema de ficha, campos universais tipados (texto, texto longo, número, fórmula), imagem, configuração de token, inventário e botões de dados. Cada personagem pertence a um membro (ou fica sem dono), tem `visibility` (`public`, `owner`, `master`), ficha própria e `tokenId` opcional. O snapshot filtra personagens por membro/papel antes de enviar (a imagem só vai quando há mudança de personagem, não em cada movimento), e os eventos `personagem:criar/atualizar/atribuir/remover/config/token/rolar` são autorizados e limitados no servidor. A configuração da campanha decide se jogadores podem criar personagens e editar a própria ficha; atribuição, visibilidade e exclusão de terceiros são do Mestre. O painel **Personagens** concentra lista, ficha em abas (Ficha, Inventário, Dados, Token), token e administração; a barra genérica de tokens permanece para NPCs e objetos. Colocar um token cria-o a partir do personagem; removê-lo desassocia sem apagar o personagem; sincronizar atualiza nome/imagem/cor/tamanho/exibição. Botões de dados da ficha reutilizam o parser seguro e o histórico de rolagens da sala.

Handouts: `lib/handout.js` valida título, descrição, texto e imagem. A biblioteca fica em `room.handouts` e é controlada pelo Mestre; o snapshot só envia ao jogador handouts com `revealed`, e a imagem é omitida dos snapshots de movimento. Um handout “na mesa” aparece em banner e no visualizador para os participantes autorizados. A biblioteca e o estado de mesa são persistidos no ACM.

Na expulsão, o servidor invalida sessão, membro e tokens antes de enviar `sala:removido`; espera um ACK limitado do renderer e então encerra o socket. A ausência de ACK só atrasa a desconexão até o timeout, sem restaurar autorização ou permitir reconexão pela sessão antiga.

O Mestre administra botões de rolagem no servidor. O snapshot compartilha os botões e a disponibilidade configurada. Cada membro mantém seu próprio método (`escrita`, `intuitivo` ou `vida-real`) em estado temporário da sala. Intuitivo executa no servidor a fórmula cadastrada; Vida Real apenas registra o resultado declarado e aguarda o Mestre confirmar/rejeitar. Preferência individual e dados de sessão/voz não são serializados no ACM.

## Preparação para múltiplos ambientes (auditoria, não implementado)

O estado atual assume **um único fundo por sala**:
- `room.background` é uma única imagem desenhada sobre o mundo de 201 × 201 células.
- Tokens, paredes, portas, Fog, iluminação, Neblina e instâncias de handout vivem na mesma sala, sem identificador de ambiente.
- O snapshot envia o fundo só quando `includeBackground` é verdadeiro; o ACM o guarda em `mapa/fundo.*`.
- Câmera e zoom são locais do cliente.

Para dois ambientes independentes no futuro, a evolução de menor risco é:
1. `room.maps = Map<mapId, { id, name, background }>` e `room.activeMapId`.
2. Um campo `mapId` em tokens, paredes, portas, Fog, ambientação, Neblina e instâncias de handout, com o mapa atual como padrão.
3. Snapshot e ACM por ambiente, com `activeMapId` sincronizado; somente o Mestre alterna.
4. Alternar o ambiente ativo e filtrar o estado, sem sobrepor duas imagens.

Não foi implementado nesta rodada porque afeta persistência, colisão, visão e todos os fluxos de tokens; o risco não se justifica antes do redesign geral.
