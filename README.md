# VTT Dinâmico

Base de mesa virtual multiplayer para RPG. O Mestre executa o aplicativo Electron; jogadores entram pelo navegador do computador ou celular.

## Requisitos

- Node.js 22.12 ou superior.
- pnpm (recomendado) ou npm.
- Para link público com o provedor primário, instale `cloudflared` e deixe-o disponível no `PATH`. Se ele estiver ausente ou falhar, o aplicativo tenta LocalTunnel, incluído nas dependências.

## Instalar e iniciar

```sh
pnpm install
pnpm start
```

Com npm, use `npm install` e `npm start`.

O servidor escuta em `0.0.0.0:3000`. Se essa porta já estiver ocupada, escolhe uma porta livre. O endereço local e o botão de túnel aparecem na tela do Mestre. Para executar somente a versão web do servidor durante desenvolvimento:

```sh
pnpm run start:server
```

O Mestre cria a sala pelo Electron, copia o convite e compartilha o link local na mesma rede. Para acesso pela internet, ative o link público no painel; o endereço temporário só é criado por ação do Mestre. Configure uma senha se quiser restringir a entrada.

## Testes

```sh
pnpm test
```

O estado das salas existe apenas na memória e é apagado quando o servidor encerra.

## Mapa e voz

O mapa oferece zoom, pan e movimento livre ou alinhado à grade. O Mestre pode trocar fundos e editar tokens. O Fog of War oculta apenas as áreas pintadas pelo Mestre (com cor e opacidade configuráveis); a Neblina é um efeito ambiente com intensidade ajustável. Cada token tem uma lanterna (tecla `L`) com cone de alcance (1–12 células), ângulo (30°–360°) e direção acompanhando a rotação do token; a roda do mouse gira o token selecionado e, sem token selecionado, dá zoom. Todos os tokens são fisicamente sólidos entre si. O Mestre também escolhe a iluminação ambiente (Dia, Entardecer, Noite ou Personalizado) e edita paredes e portas com desenho contínuo e modo ortogonal (`Ctrl+O`, `F8` alternativo); os atalhos do editor (`Ctrl+P` paredes, `Ctrl+D` portas, `Ctrl+R` contínuo, além de copiar/colar/excluir/desfazer) estão listados no botão `?`. O token encosta e desliza nos obstáculos, e a colisão é validada no servidor; impactos entre tokens transferem impulso conforme velocidade e massa, e portas são abertas/fechadas por duplo clique. Tokens de corpo inteiro preservam a proporção da imagem sem cortes e descartam apenas margens transparentes. A voz usa WebRTC ponto a ponto; no navegador, o microfone requer HTTPS ou um contexto seguro. O túnel público fornece HTTPS. A malha de voz aceita até oito participantes. Por padrão usa STUN público; se você tiver um TURN (por exemplo, coturn), defina `VTT_TURN_URL`, `VTT_TURN_USERNAME` e `VTT_TURN_CREDENTIAL` antes de iniciar para ajudar em redes restritivas.

Arquivos de mesa usam `.acm` v8; arquivos v1 a v7 antigos continuam abrindo com valores padrão (a máscara antiga de Fog é convertida, massa padrão 1).

Roteiro de validação em PC + celular, visão e áudio: `docs/MANUAL_TEST_GUIDE.md`.
