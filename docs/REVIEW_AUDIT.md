# Auditoria técnica do VTT Dinâmico

Data desta revisão: 2026-12-10
Escopo: base inteira do projeto antes do redesign visual geral.

> Nota: este documento registra a auditoria da primeira rodada. Pouco depois, na mesma data, rodadas seguintes redesenharam o Fog (máscara de áreas ocultas), transformaram a Neblina em efeito ambiente, adicionaram lanterna pela tecla `L`, rotação por scroll e iluminação ambiente Dia/Entardecer/Noite. Para o estado atual, veja `docs/CHANGELOG_AI.md` e `docs/TESTING.md`.
Método: leitura integral de documentos, servidor, renderer, módulos, testes e manifestos; execução da suíte; inspeção em navegador real integrado; correções com testes de regressão.

## 1. Estado inicial encontrado

- Repositório Git com um único commit (`fbeffcd Initial commit - VTT Dinamico`), árvore limpa.
- Stack real: Electron (Mestre) + Express 5 + Socket.IO 4 + Canvas 2D em JavaScript vanilla; `fflate` para ACM; `node:test` + `socket.io-client` nos testes.
- Estado de salas, sessões, tokens, chat e voz vive apenas na memória do processo. O `.acm` é a única persistência de mesa.
- Nenhum TODO/FIXME/HACK no código.
- Documentação existente: `README.md`, `docs/PROJECT_SPEC.md`, `docs/ARCHITECTURE.md`, `docs/TESTING.md`, `docs/SECURITY.md`, `docs/CHANGELOG_AI.md` e dois documentos em `docs/superpowers/`.

### Arquitetura real

```text
Electron (Mestre)
  main.js      -> inicia o servidor, IPC restrito, diálogos ACM, permissão de microfone
  preload.js   -> ponte contextBridge (sala, túnel, voz, clipboard, ACM)
  BrowserWindow -> carrega http://127.0.0.1:<porta>

Node + Express + Socket.IO (server.js)
  salas/sessões/tokens/chat/voz em memória
  lib/vision.js          -> máscara de Fog 201x201 + visão por lanterna/FOV
  lib/board-camera.js    -> câmera, zoom, clamping de células
  lib/token-collision.js -> footprint quadrado
  lib/validation.js      -> validação de payloads e imagens
  lib/acm.js             -> ZIP .acm (salvar/carregar)
  lib/tunnel.js          -> cloudflared -> LocalTunnel (worker)
  public/                -> UI compartilhada (Mestre no Electron, jogadores no navegador)
```

## 2. Baseline de testes (antes de qualquer alteração)

Comando: `node --test`

Resultado real: **62 testes, 61 passaram, 1 falhou**:

- `tests/tokens.test.js:228` — “token bloqueado não pode ser movido pelo jogador, mas continua sob controle do Mestre”.
- A asserção que falhou: redimensionar um token bloqueado pelo jogador retornava `ok: true` (`token:atualizar` não verificava `locked`; somente `token:mover` verificava).

A documentação anterior afirmava 62/62. O pacote entregue não estava verde.

## 3. Discrepâncias entre documentação e código

| Documento dizia | Código fazia |
| --- | --- |
| `TESTING.md`: 62/62 aprovados | 61/62; uma falha real de bloqueio de token |
| `PROJECT_SPEC.md`: Neblina com área fixa de três células | Raio fixo 3 no renderer, sem FOV, sem configuração |
| `PROJECT_SPEC.md`/`ARCHITECTURE.md`: ACM v2 escrito | Continuava correto antes desta rodada; agora v3 (ver abaixo) |
| `ARCHITECTURE.md`: máscara “recriada quando um snapshot muda e reutilizada durante pan/zoom” | O cache era por identidade do objeto de estado, então era recriada a cada snapshot, mesmo sem mudanças de visão |
| `TESTING.md`: validação visual da Neblina em navegador | Não corresponde à experiência relatada pelo usuário; o FOV direcional não existia |
| `README.md`: voz WebRTC sem TURN | Correto, mas sem forma de configurar TURN |

## 4. Defeitos confirmados e corrigidos nesta rodada

1. **Token bloqueado ainda editável pelo jogador** (`server.js`, `token:atualizar`).
   - Antes: jogador dono podia redimensionar/alterar token bloqueado.
   - Depois: bloqueio impede qualquer alteração do jogador; o Mestre continua controlando.
   - Evidência: teste que falhava agora passa; controles da UI também ficam desabilitados.

2. **Neblina sem FOV direcional e com alcance fixo** (`lib/vision.js`, `public/renderer.js`, `server.js`, `lib/validation.js`).
   - Implementado: alcance de 1 a 12 células, abertura de 30° a 360°, orientação pela rotação do token (0° = norte, sentido horário).
   - 360° preserva a visão circular antiga. Valores padrão de tokens antigos: raio 3, ângulo 360.
   - O Mestre configura em “Propriedades → Controles do Mestre”.

3. **Máscara de visão recalculada a cada snapshot** (`public/renderer.js`).
   - Cache agora usa uma chave composta de sala, modos, máscara e lanternas, em vez da identidade do objeto.

4. **Visibilidade de token testada pelo canto, não pelo centro** (`public/renderer.js`).
   - Agora usa a célula que contém o centro do token.

5. **Pincel de Fog com buracos em traços rápidos e uma transmissão por célula** (`public/renderer.js`, `server.js`, `lib/vision.js`).
   - Agora interpola a linha entre células (Bresenham puro e testado), enfileira e envia lotes de até 32 células, com uma transmissão de estado por lote.
   - O servidor aceita tanto o payload antigo `{x,y,revealed}` quanto `{cells,revealed}` e aplica o lote atomicamente.

6. **Sessão antiga travava o cliente depois de reinício do servidor** (`server.js`, `public/renderer.js`).
   - O handshake agora retorna `data.code = SESSION_INVALID`; o cliente limpa `sessionStorage`, volta ao lobby e avisa o usuário em vez de repetir o erro.

7. **IP local podia ser de VPN** (`server.js`).
   - O link local prefere a interface física de LAN; o IP de rota é usado apenas quando não há candidato físico.

8. **Snapshot duplicado na entrada da sala** (`server.js`).
   - `attachSocket` transmitia um snapshot parcial a todos e em seguida um completo ao novo membro, causando flicker de fundo/imagem. O novo socket agora é excluído da transmissão geral.

9. **Corrida no `waitForSocketConnection`** (`public/renderer.js`).
   - Cobre o caso em que o connect ocorre entre a checagem e o registro do listener.

10. **Oferta WebRTC perdida sem retentativa** (`public/renderer.js`).
    - Se a resposta não chega em 8 s, a conexão é refeita apenas pelo lado de menor ID, evitando os dois lados oferecerem ao mesmo tempo.

11. **Sem TURN configurável** (`server.js`, `public/renderer.js`).
    - STUN continua padrão. `VTT_TURN_URL`, `VTT_TURN_USERNAME` e `VTT_TURN_CREDENTIAL` habilitam um TURN existente (inclusive auto-hospedado com coturn), sem serviço pago.

12. **Falha do túnel sem orientação na interface** (`public/renderer.js`, `public/index.html`).
    - O motivo do túnel indisponível agora aparece no painel, e o LocalTunnel explica a página de confirmação por IP público.

13. **ACM v3 para persistir FOV** (`lib/acm.js`).
    - Exporta v3; carrega v1 e v2 com defaults (raio 3, ângulo 360) e reexporta em v3.

## 5. Riscos e limitações que permanecem

- **Fog/Neblina são visuais.** O navegador continua recebendo o fundo completo e o estado dos tokens. Isso é uma limitação de arquitetura já documentada, não um bug.
- **Túnel:** “online” significa que o provedor anunciou uma URL. Não há health check da URL pública; cloudflared pode cair e o estado passa a indisponível. LocalTunnel pode exigir confirmação do IP público. Links mudam a cada execução.
- **Voz:** malha ponto a ponto até 8 pessoas, STUN por padrão. Redes simétricas podem exigir TURN; autoplay em celular pode exigir toque. Áudio real entre dois aparelhos continua não validado.
- **Sessão exclusiva:** após uma queda de rede, a nova conexão pode esperar o `pingTimeout` do Socket.IO (20 s) para o servidor considerar a antiga morta.
- **Estado em memória:** reiniciar o servidor apaga salas e sessões; o `.acm` é a recuperação.
- **Toque/pinça em aparelho físico** não foi validado nesta sessão.
- **Interface do Mestre no Electron** (diálogos ACM, pintura por pointer/touch) não foi exercitada fisicamente nesta sessão.

## 6. Evidências coletadas

- Baseline: `node --test` → 62 testes, 61 passaram, 1 falhou.
- Após as correções: `node --test` → **69 testes, 69 passaram**.
- `node --check` em todos os 30 arquivos JavaScript do projeto (excluindo `node_modules`): nenhuma falha.
- Smoke test do servidor real: `/`, `/api/status`, `/vision.js`, `/board-camera.js`, `/invite-url.js`, `/renderer.js` e `/style.css` responderam 200.
- Navegador integrado (Chromium desktop, 2026-12-10): entrada de jogador em sala real sem erros de console; amostragem de pixels do Canvas confirmou:
  - Fog ligado: região revelada visível; fora dela, máscara `(8,9,14)`.
  - Neblina com FOV 90° e rotação 0°: visível para cima; oculto à direita, abaixo e atrás.
  - Rotação 180°: inverteu (visível abaixo, oculto acima).
  - Fog + Neblina: célula só visível quando passa nas duas regras; alcance limita mesmo dentro do Fog.
- Não foi possível testar: celular físico, rede móvel externa, dois microfones reais, janela Electron do Mestre.

## 7. Conclusão da auditoria

O núcleo está funcional e testável, mas a alegação de maturidade anterior era maior que a realidade: havia uma falha real na suíte, a Neblina não tinha FOV nem configuração, o pincel de Fog era frágil e a recuperação de sessão podia prender o cliente. Esses pontos foram corrigidos com testes. O que falta para a “base pronta” depende de validação física e externa que este ambiente não oferece; está detalhado em `docs/BASELINE_BACKLOG.md` e `docs/MANUAL_TEST_GUIDE.md`.
