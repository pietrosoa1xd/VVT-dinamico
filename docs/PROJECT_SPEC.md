# VTT Dinâmico — especificação

## Entrega atual

- Aplicativo Electron para o Mestre, com servidor Express e Socket.IO iniciado localmente.
- Interface de jogador servida pelo mesmo servidor e acessível pelo navegador na rede local.
- Salas em memória, com ID aleatório e senha opcional. Senhas são derivadas com `scrypt`; o valor original não é armazenado.
- Canvas com câmera local: zoom pelo scroll e botões, pan por arraste e pinça touch, mundo maior que a viewport.
- Tokens circulares ou de corpo inteiro, com nome, cor, imagem, tamanho, rotação livre, inversão horizontal, opacidade, visibilidade do nome e borda configurável. O Mestre controla todos os tokens e pode bloquear, habilitar colisão ou associar uma lanterna; jogadores controlam visualmente apenas os próprios tokens e não movem tokens bloqueados.
- Fog of War manual e Neblina opcional. O Mestre ativa os modos, pinta células reveladas e administra lanternas. Na Neblina, cada jogador vê a área de três células ao redor das lanternas nos próprios tokens.
- Fundo de mapa definido pelo Mestre com PNG, JPEG ou WebP de até 5 MiB.
- Trocas de fundo, imagem, nome e tamanho de token sincronizadas ao vivo. Novos participantes recebem o estado atual.
- Voz WebRTC ponto a ponto, sinalizada pelo Socket.IO, com entrar/sair, mute, lista de participantes e indicador de fala.
- Chat de texto e rolagens `/r NdS`, `/r NdS+M`; o servidor gera cada resultado.
- Três métodos individuais de dados: escrita (`/r`), botões intuitivos configurados pelo Mestre e Vida Real, em que o jogador relata o dado físico e o Mestre confirma ou rejeita o resultado.
- Botões de dados com nome, fórmula segura, descrição e opção de disponibilidade aos jogadores; as rolagens intuitivas reutilizam o cálculo oficial do servidor.
- Salvamento e carregamento offline de mesas `.acm` (ZIP): fundo, tokens/imagens e propriedades, posições, grade, movimento, botões e visão. ACM v2 é escrito; ACM v1 continua carregando com Fog/Neblina desligados e defaults compatíveis. A validação ocorre antes da troca e o carregamento sincroniza a sala atual.
- Convite preserva parâmetros da URL, inclui o ID da sala e pode copiar o link local ou, quando disponível, o HTTPS público; inclui fallback de cópia para navegador sem Clipboard API.
- Tema claro/escuro, suporte a mouse e toque, layout para computador e celular.
- Túnel público opcional: tenta `cloudflared` primeiro e LocalTunnel depois. O túnel só é iniciado mediante ação do Mestre.

## Limites desta base

- O estado existe somente na memória do processo. Encerrar o servidor apaga salas, mensagens, tokens e fundos.
- O arquivo ACM preserva conteúdo da mesa, mas não credenciais, participantes, chat, preferências individuais de dados ou estado de conexão; donos de tokens são associados pelo nome se houver um único jogador correspondente, caso contrário passam ao Mestre.
- Não há contas, banco de dados, upload de arquivos arbitrários ou persistência automática de campanhas. Fog/Neblina são máscaras visuais: o navegador continua recebendo o fundo completo e um participante técnico pode extrair os pixels ocultos.
- Uma sala comporta até 32 participantes e 100 tokens; o servidor mantém até 100 salas simultâneas.
- O fundo é esticado para cobrir o mapa quadrado de 201 × 201 casas. Ferramentas de edição de mapa e miniaturas ainda não existem.
- Imagens de token têm limite de 1 MiB cada e 2 MiB combinados por sala.
- Colisão é uma regra simples entre tokens participantes: usa quadrados com lado igual ao tamanho em casas e rejeita atomicamente uma alteração que sobreponha outro token; não há empurrão nem física.
- Voz suporta até 8 participantes em malha e depende de HTTPS ou contexto seguro para o microfone no navegador. Não há servidor TURN; redes com NAT restritivo podem impedir a conexão direta.
- O link público é temporário, controlado pelo provedor de túnel e acessível a quem o receber. Senha da sala continua disponível para restringir a entrada.
