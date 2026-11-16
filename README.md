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

O mapa oferece zoom, pan e movimento livre ou alinhado à grade. O Mestre pode trocar fundos e editar tokens. A voz usa WebRTC ponto a ponto; no navegador, o microfone requer HTTPS ou um contexto seguro. O túnel público fornece HTTPS. A malha de voz aceita até oito participantes e não inclui TURN, então algumas redes podem bloquear chamadas diretas.
