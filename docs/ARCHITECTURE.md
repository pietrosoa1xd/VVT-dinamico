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

Na reconexão, o navegador envia o token de sessão pelo campo de autenticação do handshake Socket.IO. A sessão ativa não pode ser aberta simultaneamente por outra conexão. Se o handshake for recusado apenas porque a conexão anterior ainda está ativa, o renderer repete a tentativa com atraso crescente; `online`, retorno à aba e `pageshow` também retomam uma conexão cujo gerenciador parou após uma recusa de autenticação. O token fica em `sessionStorage`, é removido quando o Mestre expulsa o jogador e só existe no processo atual.

Cada tentativa de entrada de jogador recebe um identificador aleatório de 256 bits, guardado em `sessionStorage` até a confirmação. Se o servidor processar a entrada e o ACK se perder, repetir o mesmo identificador recupera a sessão/membro já criado, sem duplicá-lo. Uma tentativa repetida não substitui uma conexão ainda ativa; o cliente espera a desconexão anterior antes de pedir o snapshot novamente. Convites preservam os parâmetros da URL de origem, substituem o valor `sala` pelo ID validado da sala e preferem o link HTTPS público quando um túnel está ativo.

Os eventos de jogo incluem `sala:entrar`, `sala:sair`, `token:add`, `token:mover`, `token:atualizar`, `token:remover`, `mapa:modo`, `fundo:definir`, `visao:configurar`, `visao:fog:pintar`, `chat` e `sala:expulsar`. Cada alteração valida conteúdo e permissão no servidor antes de atualizar a sala e emitir `sala:estado` aos membros conectados. Snapshots de movimento omitem o fundo e as imagens dos tokens, que só são enviados na entrada, troca ou troca de imagem. A abertura da sala usa IPC seguro da janela Electron, em vez de aceitar uma alegação de Mestre pelo Socket.IO.

O Canvas usa uma câmera local com coordenadas de mundo, zoom entre 25% e 350%, zoom ancorado no cursor, pan e pinça touch. Tokens usam coordenadas de casa com precisão de centésimos; o servidor arredonda as posições enquanto o Mestre mantiver o snap ativado. O arraste envia posições intermediárias limitadas e uma posição final confirmada pelo servidor.

Fog usa um bitmap validado de 201 × 201 células no estado da sala. O navegador calcula uma máscara de Canvas a partir desse bitmap e das lanternas dos tokens que pertencem ao jogador atual; a máscara é recriada quando um snapshot muda e reutilizada durante pan/zoom. O Mestre não recebe máscara. A ocultação é visual: o servidor continua entregando a imagem completa do fundo e o estado completo dos tokens.

O servidor aceita atualizações de aparência para proprietário ou Mestre, mas reserva Fog/Neblina, lanterna, bloqueio e participação em colisão ao Mestre. Colisão usa quadrados alinhados aos eixos com lado `size`; qualquer movimento, redimensionamento, ativação de colisão ou mudança para snap que crie sobreposição é rejeitado antes da mutação. Tokens v1 recebem defaults circulares e desbloqueados.

A voz cria conexões WebRTC em malha entre até oito participantes. Socket.IO só encaminha SDP, candidatos ICE e estado de microfone/fala para participantes autorizados na mesma sala. O renderer verifica `window.isSecureContext`, a origem HTTPS/loopback e `navigator.mediaDevices.getUserMedia`; solicita o microfone apenas após o clique em “Entrar na voz”. Páginas HTTP via IP da LAN recebem instrução para usar o convite HTTPS do túnel. A configuração usa STUN público para ajudar conexões através de NAT; não há TURN nem relé de mídia nesta versão.

## Referências do túnel

- Cloudflare Quick Tunnels: <https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/> — comando `cloudflared tunnel --url http://localhost:8080`.
- LocalTunnel 2.0.2: <https://github.com/localtunnel/localtunnel#api> — API `localtunnel({ port })`, com `url` e `close()` no objeto retornado.

## Salvamento ACM e dados

`main.js` abre diálogos nativos de salvar/abrir somente após solicitação da janela Electron; o renderer não recebe acesso ao sistema de arquivos. O servidor exporta/importa apenas para uma sessão autenticada como Mestre. `lib/acm.js` produz ACM v2 como ZIP com `mesa.json`, `metadata.json`, `mapa/` e `tokens/`. O parser também aceita ACM v1, aplicando visão desligada e defaults aos tokens antigos. O import verifica diretório central, caminhos, tamanhos, CRC, JSON, versão, fórmulas, bitmap, propriedades e assinaturas de imagens antes de substituir os campos de conteúdo da mesa; participantes, credenciais, chat, voz e conexões permanecem fora do arquivo.

Na expulsão, o servidor invalida sessão, membro e tokens antes de enviar `sala:removido`; espera um ACK limitado do renderer e então encerra o socket. A ausência de ACK só atrasa a desconexão até o timeout, sem restaurar autorização ou permitir reconexão pela sessão antiga.

O Mestre administra botões de rolagem no servidor. O snapshot compartilha os botões e a disponibilidade configurada. Cada membro mantém seu próprio método (`escrita`, `intuitivo` ou `vida-real`) em estado temporário da sala. Intuitivo executa no servidor a fórmula cadastrada; Vida Real apenas registra o resultado declarado e aguarda o Mestre confirmar/rejeitar. Preferência individual e dados de sessão/voz não são serializados no ACM.
