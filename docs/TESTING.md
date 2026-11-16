# Testes

## Automatizados

Execute `pnpm test` (ou `npm test`) dentro de `VTT-Dinamico/`. A suíte usa `node:test` e clientes Socket.IO reais contra um servidor em porta efêmera. Ela cobre criação e entrada em salas, senha, autenticação, papéis, tokens, movimento livre e snap, sincronização de fundo/imagem, chat, XSS como texto, parser de dados, limites, reconexão, recusa temporária por sessão ativa, recuperação idempotente de entrada após ACK perdido, roteamento/limpeza da sinalização de voz, montagem de convites com parâmetros preservados e inicialização do Quick Tunnel apontando para a porta efetiva. O teste de túnel usa um processo simulado; ele não substitui o teste real externo. O módulo puro da câmera testa transformações, zoom ancorado, limites e grade visível.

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
- A UI desabilitou voz no endereço HTTP da LAN e explicou como usar o endereço HTTPS público. No endereço HTTPS, o botão de voz ficou disponível; o pedido de microfone foi iniciado, mas permaneceu aguardando decisão do navegador.
- O Quick Tunnel foi encerrado após a verificação; o teste automatizado cobre que parar o túnel mantém `/api/status` local respondendo.

## Verificações manuais pendentes

1. Arrastar com mouse vazio, meio do mouse e Espaço; testar roda do mouse combinada com pan e movimento de token.
2. Testar toque com um dedo e pinça com dois dedos em celular real, incluindo alternância entre token e câmera.
3. Testar fundo e imagem de token no Electron e conferir renderização para clientes já conectados e um cliente novo.
4. Aprovar o microfone em dois clientes, confirmar áudio WebRTC bidirecional, entrar/sair, silenciar/reativar, observar indicação de fala e reconectar. A sinalização automatizada não comprova áudio real.
5. Testar áudio pelo túnel HTTPS e por Wi-Fi. HTTP via IP local pode ser bloqueado pelos requisitos de contexto seguro do navegador; STUN sem TURN pode falhar em certos NATs.
6. Ativar o link público no painel do Mestre e entrar pelo celular em rede móvel; conferir também a senha da sala.
7. Desconectar e reconectar um jogador e tentar abrir a mesma sessão simultaneamente em outra aba.
8. Tentar mover ou editar token alheio e definir o fundo como jogador; enviar imagens e dados fora dos limites.
9. Fechar o túnel e confirmar que o link local continua funcionando.

### Rodada de estabilidade mobile — 2026-10-22

- O cenário com Socket.IO real em servidor local processou uma entrada sem ACK, desconectou o socket original e repetiu a entrada com o mesmo identificador: o servidor devolveu a sessão e snapshot existentes, sem criar um segundo membro.
- O teste automatizado também confirma que a mesma tentativa é recusada enquanto o socket anterior continua ativo e recuperada após ele desconectar.
- Não foi possível testar nesta rodada em dispositivo físico. O navegador in-app bloqueou a navegação para a URL localhost do servidor de teste; não há Chrome/Firefox mobile nem aparelho conectado disponível nesta sessão. A simulação Node não substitui validação em celular.
- Permanecem pendentes: PC + celular na mesma Wi-Fi; Cloudflared HTTPS por 4G/5G; Chrome e Firefox em celular; refresh; troca Wi-Fi/4G; bloqueio/desbloqueio de tela; saída/entrada; recuperação com sessão real em conexão persistente.

Os testes automatizados não acessam dispositivos de microfone nem estabelecem áudio WebRTC real. O teste externo usou `cloudflared` oficial temporário (sem adicionar dependência ao projeto) e foi encerrado depois da validação. O pedido de microfone no navegador ficou pendente sem concessão de permissão; portanto, a chamada WebRTC com áudio entre dois clientes ainda não foi validada. Electron foi iniciado, mas a interação manual com o botão de cópia na janela nativa não pôde ser executada pelo controle de UI disponível nesta sessão. O browser test do fallback LocalTunnel parou na tela que pede confirmação do IP público; a entrada de jogador e o Socket.IO por esse provedor não foram validados. Esses cenários dependem de permissão do microfone, interação do usuário com o aviso externo, acesso à janela Electron, rede e firewall.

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
