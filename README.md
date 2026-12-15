# VTT Dinâmico

Base de mesa virtual multiplayer para RPG. O Mestre executa o aplicativo Electron; jogadores entram pelo navegador do computador ou celular.

## Requisitos

- Node.js 22.12 ou superior.
- pnpm (recomendado) ou npm.
- Para link público com o provedor primário, instale .cloudflared. e deixe-o disponível no .PATH.. Se ele estiver ausente ou falhar, o aplicativo tenta LocalTunnel, incluído nas dependências.

## Instalar e iniciar

...sh
pnpm install
pnpm start
...

Com npm, use .npm install. e .npm start..

O servidor escuta em .0.0.0.0:3000.. Se essa porta já estiver ocupada, escolhe uma porta livre. O endereço local e o botão de túnel aparecem na tela do Mestre. Para executar somente a versão web do servidor durante desenvolvimento:

...sh
pnpm run start:server
...

O Mestre cria a sala pelo Electron, copia o convite e compartilha o link local na mesma rede. Para acesso pela internet, ative o link público no painel; o endereço temporário só é criado por ação do Mestre. Configure uma senha se quiser restringir a entrada.

## Testes

...sh
pnpm test
...

O estado das salas existe apenas na memória e é apagado quando o servidor encerra.

## Mapa

O mapa oferece zoom, pan e movimento livre ou alinhado à grade. A campanha pode ter vários mapas independentes: o Mestre cria, renomeia, reordena, apresenta e exclui ambientes, e cada um mantém fundo, grade, tokens, paredes, iluminação e Fog próprios; cada participante recupera sua câmera e zoom ao voltar a um mapa. O fundo preserva a proporção original da imagem e o grid acompanha exatamente a área visível do mapa, dentro da capacidade de 201 × 201 células. O Mestre ajusta o espaçamento das linhas do grid (8–256) pelo controle da barra ou com .Ctrl + scroll. sobre o mapa; sobre o token selecionado, .Ctrl + scroll. redimensiona o token em passos de ¼ de célula (até 50). O espaçamento é só visual: não move tokens/paredes, não redimensiona a imagem e não altera o zoom. O scroll normal continua controlando o zoom (ou girando o token selecionado), e o pinch do trackpad permanece zoom. A ferramenta **Régua** mede distâncias em células e na unidade de jogo configurada (por exemplo, metros por célula), com snap opcional ao centro das células. O Mestre pode trocar fundos e editar tokens; mover não é editar, então qualquer participante move tokens e handouts visíveis e desbloqueados. O Fog of War oculta apenas as áreas pintadas pelo Mestre (com cor e opacidade configuráveis); a Neblina é um efeito ambiente com intensidade ajustável. Cada token tem uma lanterna (tecla .L.) com cone de alcance (1–12 células), ângulo (30°–360°) e direção acompanhando a rotação do token; a roda do mouse gira o token selecionado e, sem token selecionado, dá zoom. Todos os tokens são fisicamente sólidos entre si. O Mestre também escolhe a iluminação ambiente (Dia, Entardecer, Noite ou Personalizado) e edita paredes e portas com desenho contínuo e modo ortogonal (.Ctrl+O., .F8. alternativo); os atalhos do editor (.Ctrl+P. paredes, .Ctrl+D. portas, .Ctrl+R. contínuo, além de copiar/colar/excluir/desfazer) estão listados no botão .?.. O token encosta e desliza nos obstáculos, e a colisão é validada no servidor; impactos entre tokens transferem impulso conforme velocidade e massa, e portas são abertas/fechadas por duplo clique. Tokens de corpo inteiro preservam a proporção da imagem sem cortes e descartam apenas margens transparentes. Imagens de token em GIF animado são reproduzidas em loop (transparência, rotação, escala e posição preservadas); os bytes originais são guardados e sincronizados, e cada cliente anima localmente.

Arquivos de mesa usam ..acm. v14; arquivos v1 a v13 antigos continuam abrindo com valores padrão (a máscara antiga de Fog é convertida, massa padrão 1, sem personagens ou handouts). O limite é 100 MiB compactados e 256 MiB descompactados, com no máximo 503 entradas ZIP; imagens aceitam até 20 MiB cada em todas as categorias, sem redução automática de qualidade ou limite agregado menor por categoria.

## Morgan (personagens) e handouts

Jogadores podem ter personagens com fichas próprias: nome, visibilidade e campos universais tipados (texto, texto longo, número e fórmula), inventário tipado (itens, armas com fórmulas, equipamentos, consumíveis, documentos), botões de dados personalizados, imagem e configuração do token. As rolagens aceitam vários grupos de dados, como .1d4+1d6+1d10.. O painel **Personagens** concentra criação, edição, ficha e token. O Mestre cria, atribui e edita qualquer personagem, define dono e visibilidade e controla se jogadores podem criar personagens ou editar a própria ficha. Fichas privadas chegam apenas ao dono e ao Mestre. Colocar ou remover o token não cria nem apaga o personagem, e ao sair da sala o personagem fica sem dono para reatribuição.

O painel **Handouts** é a biblioteca visual de materiais da mesa: o Mestre adiciona imagens, coloca instâncias no mapa (mover/redimensionar) e apresenta materiais; jogadores só recebem o que foi colocado no mapa ou apresentado, e podem guardar cópias no inventário do personagem sem depender da biblioteca original.

Roteiro de validação em PC + celular, visão e áudio: .docs/MANUAL_TEST_GUIDE.md..
