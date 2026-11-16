# Segurança

- Electron usa `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` e preload com `contextBridge`. A ponte expõe operações específicas e o processo principal valida o remetente.
- O renderer não recebe APIs do Node. A janela bloqueia novas janelas e navegações para origens externas.
- O handshake Engine.IO só aceita origens de navegador que correspondam ao host solicitado, cobrindo polling e WebSocket; clientes sem cabeçalho `Origin` ainda dependem das validações e permissões normais do servidor.
- O servidor é autoridade para papéis, permissões, dados de rolagem, posições finais e modo snap. A criação usa ticket de uso único emitido somente via IPC pela janela principal; campos como `souMestre` não são aceitos.
- Fog/Neblina, máscara revelada, lanterna, bloqueio e colisão exigem papel de Mestre. O servidor valida todas as propriedades do token, rejeita sobreposição atomicamente e não confia na interface para aplicar permissões.
- Expulsão exclui a sessão antes de avisar o cliente e remove membro, voz e tokens. A desconexão aguarda ACK por no máximo um segundo; sockets antigos falham nas ações e o token revogado é rejeitado no handshake.
- A sessão usa segredo aleatório de 256 bits enviado como `handshake.auth.sessionToken`. O servidor rejeita tokens inválidos e uma sessão já ativa em outra conexão.
- A entrada gera um identificador aleatório de 256 bits no navegador e o mantém em `sessionStorage` até o ACK. O servidor o associa à sessão criada após validar a sala e senha. Repeti-lo pode recuperar a mesma sessão depois de ACK perdido, mas nunca substitui uma conexão ativa; ele funciona como segredo bearer até a confirmação e não é incluído em snapshots ou mensagens.
- Senhas opcionais são derivadas por `scrypt` com salt aleatório e comparadas em tempo constante.
- Nomes limitados a 16 caracteres, mensagens a 300, dados a 50 por rolagem e lados entre d2 e d1000; coordenadas finitas ficam entre 0 e 200, com no máximo duas casas decimais, e o servidor as arredonda no modo snap.
- Fundos limitados a 5 MiB e validados por assinatura binária PNG, JPEG ou WebP, além do MIME declarado.
- Imagens de token usam a mesma validação binária com limite de 1 MiB cada e 2 MiB somados por sala; tokens nunca recebem caminhos de arquivo.
- Limite global de 120 eventos por segundo por socket, além dos limites específicos por evento.
- Limites por evento: entrada 8/min por IP; criação 3/5 min; chat 8/10 s; dados 10/10 s; tokens 10/min; alterações de token 20/10 s; movimentos 30/s; alteração do modo de grade 10/min; fundo 4/min; expulsões 10/min; entrada na voz 5/10 s e sinalização WebRTC 120/10 s.
- Voz limita-se a oito participantes por sala. O servidor só roteia descrições e candidatos WebRTC entre participantes autenticados que estejam na mesma sala e na voz; nenhum áudio é enviado por Socket.IO.
- No Electron, o acesso ao microfone só é liberado para áudio da janela própria após um IPC de curta duração disparado pelo clique em “Entrar na voz”. Em navegadores, a solicitação só ocorre após esse clique e o frontend bloqueia origens sem `window.isSecureContext` ou sem `getUserMedia`. Erros de permissão e dispositivo são apresentados ao usuário. Não há acesso a câmera.
- Salas, participantes, tokens, histórico de chat e payloads Socket.IO têm limites de quantidade e tamanho.
- O frontend cria conteúdo de chat com `textContent` e nós DOM. A política CSP bloqueia scripts e objetos externos.
- O túnel não inicia automaticamente. Cloudflared Quick Tunnel é preferido e usa a porta HTTP real do servidor; LocalTunnel permanece como fallback. Quem possuir o URL público pode alcançar a página; use senha de sala para limitar entradas. O túnel não substitui autenticação forte nem é um serviço de produção.
- LocalTunnel roda em um worker thread encerrável e tem prazo de inicialização; assim, as tentativas de rede dele não mantêm o servidor local preso caso o serviço externo não responda. Axios, usado pelo LocalTunnel, é fixado via override em versão corrigida para atender aos alertas da auditoria.

## Limites conhecidos

Os limites, sessões, fundos e imagens são mantidos em memória e por instância. Uma reinicialização invalida todas as sessões. Rate limits não são compartilhados entre processos, portanto rode uma única instância nesta versão. O endereço público pode mudar e depende da disponibilidade do provedor. LocalTunnel pode apresentar uma confirmação intermediária antes de abrir a página; esse fluxo não foi atravessado nos testes. Voz usa STUN público, sem TURN; certos NATs/firewalls bloqueiam conexões diretas. Navegadores exigem contexto seguro para pedir acesso ao microfone; o link público HTTPS do Cloudflared e o Electron local atendem a isso, mas HTTP via IP local em celular pode não atender. Não há proteção de conta, bloqueio persistente de IP ou auditoria armazenada.

## Proteções ACM e dados

- Botões de dados são criados/editados/removidos apenas por Mestre autenticado; IDs e fórmulas são resolvidos e validados no servidor. `/r` e os botões intuitivos usam o mesmo parser sem `eval`. O método escolhido pertence ao membro e o servidor impede chamar os eventos de outro método.
- Vida Real não gera rolagem: o servidor registra apenas o inteiro informado pelo jogador, sem `total` ou lista de dados; somente o Mestre pode marcar o relato pendente como confirmado ou rejeitado.
- ACM usa `fflate` 0.8.3. O leitor aceita apenas os caminhos previstos, ZIP sem criptografia/ZIP64, no máximo 10 MiB compactados, 8 MiB descompactados e 103 entradas, além dos limites de imagem existentes. Confere CRC, assinatura binária, schema e fórmulas; a carga é montada em candidato validado e só então substitui fundo/tokens/modo/botões.
- ACM v2 valida o bitset de visão, tipos/limites das propriedades novas e colisões antes de substituir a sala. ACM v1 continua aceito e recebe visão desligada, bitmap vazio e defaults circulares/desbloqueados; reexportar sempre gera v2.
- O export ACM omite senha/hash/salt, sessões, IDs de membro/proprietário, tickets, membros, mensagens, voz e dados de túnel. Nomes de dono são os únicos dados de associação exportados; no import, nome de jogador único reassocia propriedade, enquanto ausência ou ambiguidade transfere o token ao Mestre.
- Leitura e escrita ACM ficam no processo principal Electron por diálogos nativos e IPC restrito, sem expor `fs` ou caminhos arbitrários ao renderer.
- Fog/Neblina aplicam máscara visual no cliente; o fundo original e os dados de tokens completos continuam no snapshot. Isso não protege pixels ou estado contra inspeção técnica do navegador.
