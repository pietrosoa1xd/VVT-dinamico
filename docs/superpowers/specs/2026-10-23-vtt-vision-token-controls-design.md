# VTT — Visão, tokens e expulsão

## Intenção

Ampliar o Canvas existente com ocultação comum e visão pessoal, dar ao Mestre controles seguros para tokens e corrigir a expulsão para que o cliente deixe a mesa imediatamente. A atualização deve aproveitar Express, Socket.IO, Canvas, estado em memória e o arquivo ACM já existentes.

## Objetivos

- Fog of War comum pode ser ligado/desligado pelo Mestre e áreas podem ser reveladas ou escondidas durante a sessão.
- Neblina pode ser ligada/desligada; cada jogador vê o mapa dentro do raio da lanterna associada a seus próprios tokens. O Mestre vê o mapa todo.
- A aparência, propriedades e posição dos tokens sincronizam em tempo real; bloqueio, colisão e lanternas são administrados pelo Mestre.
- O servidor valida alterações, autorização, posição, bloqueio e colisão antes de transmitir estado.
- ACM v2 salva o novo conteúdo sem credenciais e continua carregando ACM v1.
- Expulsão invalida sessão e remove o membro imediatamente; o aviso ao cliente é confirmado antes da desconexão forçada, com prazo limite. A sessão antiga não pode entrar novamente.
- A interface existente permanece responsiva em desktop e celular; não entram frameworks ou dependências novas.

## Não objetivos e limites

- A neblina é uma máscara visual de jogo. O navegador continua recebendo a imagem original do fundo, como ocorre hoje, portanto um participante técnico pode extrair pixels ocultos. Proteger esses pixels exigiria um fluxo de imagem em tiles/recortes e não faz parte deste desenho.
- Não haverá iluminação avançada, linha de visão, física, colisão de mapa, contas, banco de dados ou persistência fora de `.acm`.
- Não haverá reformulação geral da interface ou troca de arquitetura.

## Abordagens consideradas

1. **Máscara visual Canvas com célula revelada e luz local (escolhida).** Mantém o fundo distribuído como hoje, acrescenta uma máscara compacta de Fog compartilhada e calcula, em cada cliente, as lanternas dos próprios tokens. É a menor mudança compatível com o servidor e Canvas atuais. A limitação de extração dos pixels foi aceita pelo usuário.
2. **Áreas vetoriais compartilhadas para Fog.** Armazena polígonos/círculos e aplica a máscara ao desenhar. Dá pincéis de borda livre, mas multiplica formas no estado/ACM e exige normalização/limites sem benefício necessário para a etapa atual.
3. **Tiles de mapa filtrados no servidor.** Evitaria enviar partes ocultas do fundo, mas muda o upload, armazenamento, snapshot e renderização, além de exigir processamento de imagem e maior trabalho de compatibilidade. Fica fora do escopo aceito.

## Comportamento e decisões

### Fog e Neblina

- A mesa possui um bitmap de células 201 × 201 para as áreas reveladas, além de `fogEnabled` e `mistEnabled`. O bitmap tem representação serializável compacta no snapshot e no ACM.
- Salas novas e importação ACM v1 começam com Fog e Neblina desligados e bitmap sem células reveladas.
- O Mestre liga/desliga Fog e escolhe revelar ou esconder; pointer/touch sobre o mapa pinta células. O servidor valida a coordenada e a operação, aplica a alteração e sincroniza o estado completo a participantes atuais e novos.
- O Mestre também controla o modo global de Neblina; jogadores não podem alterar os modos ou o bitmap da sala.
- Neblina é independente do Fog comum. Para jogador, uma célula é desenhada se passar pelos modos ligados: Fog exige célula global revelada; Neblina exige estar no raio de ao menos uma lanterna em token próprio. Quando ambos estão ligados, as duas condições devem ser atendidas. Mestre sempre vê o mapa sem máscara.
- Lanterna é um booleano administrado pelo Mestre no token, com raio fixo inicial de três células. A área se move junto com o token e é calculada localmente para cada membro; estado e propriedade da lanterna vêm do snapshot validado pelo servidor.

### Tokens e colisão

- Tokens mantêm o estilo circular atual por padrão e ganham estilo de corpo inteiro que preserva a proporção e mostra a imagem sem recorte.
- O estado sincronizado inclui `size`, `rotation` (0–360 graus), `flipX`, `opacity` (0–1), `showName`, `borderColor`, `borderWidth`, `locked`, `collision` e `lantern`, além dos campos atuais. Defaults mantêm o comportamento circular atual.
- Proprietário atual e Mestre continuam podendo editar propriedades visuais dos tokens conforme a regra existente. Somente o Mestre pode alterar `locked`, `collision` e `lantern`; mestre move token bloqueado, jogador não.
- Colisão participa somente entre tokens com `collision` ativo. O footprint quadrado de cada token tem lado igual a `size` em células. O servidor rejeita atomicamente movimento que causaria sobreposição e preserva a posição anterior; não empurra nem teletransporta tokens. A regra vale em movimento livre e snap.
- Ativar colisão ou alterar tamanho/forma quando isso criaria sobreposição com outro token participante é rejeitado atomicamente; edição de propriedade não desloca tokens inesperadamente.

### ACM

- O export passa a schema v2 e inclui bitmap/modos de visão e todas as propriedades sincronizadas de token.
- O parser aceita ACM v1 e aplica defaults das novas propriedades; export sempre escreve v2. Entrada inválida continua sendo rejeitada antes de qualquer substituição da sala.
- Imagens continuam em assets do ZIP e sob os limites atuais. Senhas, sessões, participantes, mensagens, voz, tickets, túnel e IDs de proprietário permanecem excluídos.

### Expulsão

- O servidor invalida o segredo de sessão e remove o membro/voz/tokens antes de emitir o evento de expulsão; as ações subsequentes desse socket falham por falta de sessão.
- O cliente remove token de sessão de `sessionStorage`, limpa estado visual e confirma o evento. O servidor desconecta após confirmação ou timeout curto para não deixar uma conexão zumbi. Uma nova conexão com o segredo antigo é recusada.

## Arquivos e áreas existentes

- `server.js`: estado de sala/snapshot, eventos Socket.IO, autorização, movimentação, expulsão e export/import ACM.
- `lib/acm.js`, `lib/validation.js`, `lib/board-camera.js`: serialização e validação do novo schema, valores e coordenadas.
- `public/index.html`, `public/style.css`, `public/renderer.js`: controles compactos existentes, ferramenta de pintura, desenho Canvas e seleção/edição de token.
- `tests/`: clientes Socket.IO reais e testes puros já usados para sala, tokens, ACM e reconexão.
- `docs/PROJECT_SPEC.md`, `docs/ARCHITECTURE.md`, `docs/SECURITY.md`, `docs/TESTING.md`, `docs/CHANGELOG_AI.md`: documentação deve descrever apenas o comportamento implementado e separar validação automatizada/manual.

## Validação

O baseline atual é `pnpm test` com 40/40 testes aprovados. A implementação deve adicionar testes de integração de eventos/snapshots/permissões/expulsão e round-trip de ACM, além de testes puros para bitmap, visão e colisão. Testes de renderização, interação Pointer Events e responsividade dependem de conferência manual no browser; a suíte automatizada não deve ser descrita como validação visual. O comando final `pnpm test` e verificações de sintaxe devem passar antes de afirmar conclusão.
