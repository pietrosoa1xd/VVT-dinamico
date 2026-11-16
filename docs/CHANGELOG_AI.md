# Alterações da implementação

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
