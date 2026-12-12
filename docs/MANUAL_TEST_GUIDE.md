# Guia de teste manual — VTT Dinâmico

Objetivo: validar em aparelhos reais o que a suíte automatizada não cobre: online PC → celular, toque, Neblina/FOV e áudio.

## 0. Preparação

No PC do Mestre:

1. Instale dependências: `npm install` (ou `pnpm install`).
2. Inicie: `npm start` (abre a janela Electron).
3. Anote o **IP local**, a **porta** e o **link local** mostrados no painel de conexão.
4. Se o Windows perguntar sobre firewall para Node.js/Electron, permita ao menos em redes privadas.
5. Opcional para o link público: instale `cloudflared` e deixe no `PATH`. Sem ele, o app tenta LocalTunnel.

No celular:

- Use Chrome/Edge/Firefox atualizado.
- Conecte ao mesmo Wi-Fi do PC para o teste 1; depois desligue o Wi-Fi para o teste 2.

Registre para cada teste: aparelho, navegador, rede, passos, resultado e mensagem de erro.

## 1. Online em LAN (PC + celular na mesma Wi-Fi)

1. No PC, crie a sala no Electron e defina uma senha (mínimo 4 caracteres).
2. Toque em **Copiar convite** (ou digite o link local no celular).
3. Abra o link no celular, informe nome e senha, entre.
4. Confira no PC: o jogador aparece em Participantes como conectado.
5. No celular, crie um token (＋ Token) e arraste-o.
6. No PC, mova o mesmo token (se permitido) e veja refletir no celular.
7. No PC, troque o fundo do mapa; confirme no celular.
8. Recarregue a página no celular: deve voltar à mesma sessão, sem duplicar participante.
9. Alternar Wi-Fi ↔ dados móveis não deve criar membro duplicado; pode haver alguns segundos de reconexão.
10. Bloqueie/desbloqueie a tela do celular e volte à aba: o mapa deve voltar a sincronizar.

Esperado: sem tela travada, sem “online” falso, sem participante duplicado.

## 2. Online em rede externa (4G/5G ou outra internet)

1. No painel do Mestre, clique **Ativar link público**.
2. Aguarde o status **Ativo**. Se aparecer provedor:
   - `cloudflared`: use o link HTTPS mostrado.
   - `localtunnel`: o link é `https://....loca.lt`.
3. No celular, **desligue o Wi-Fi** e abra o convite HTTPS.
4. Se o LocalTunnel mostrar uma página de confirmação:
   - No PC do Mestre, abra `https://loca.lt/mytunnelpassword` e copie o IP público mostrado.
   - Cole esse valor na página do celular e prossiga.
   - Se a página não abrir, registre como falha do fallback (não diga que funcionou).
5. Entre na sala com a senha.
6. Repita: criar/mover token, trocar fundo, refresh, trocar rede, bloquear/desbloquear tela.
7. Volte ao PC, clique **Desativar link público** e confirme que:
   - o link local continua funcionando;
   - o celular por rede externa perde a conexão (esperado).
8. Tente abrir um convite antigo depois de desativar/reativar: o link antigo deve falhar, o novo deve funcionar.

Esperado: entrada e sincronização pela internet; nunca afirmar estabilidade se a página intermediária impedir.

## 3. Fog of War, Neblina, lanterna e rotação

Pré-requisito: um jogador conectado com um token próprio.

### 3.1 Fog por áreas

1. No PC (Mestre), abra **Visão → Fog of War**. A máscara começa vazia: nada deve ficar oculto.
2. Escolha **Pintura → Esconder área** e arraste no mapa. Só a região do traço deve ficar oculta para o jogador.
3. Confira que o resto do mapa continua visível e que ligar/desligar o Fog com a máscara vazia não cobre a tela.
4. Escolha **Revelar área** e passe sobre a área oculta: ela volta a aparecer.
5. Faça um traço rápido e confira que não há buracos entre células.
6. Mude a **Cor do Fog** e a **Opacidade** e confirme a mudança na visão do jogador.
7. Use **Limpar Fog** e confirme que tudo volta a aparecer.
8. Recarregue a página do jogador: a máscara deve persistir (estado da sala).

### 3.2 Neblina ambiente

1. Ligue **Neblina ambiente** e ajuste a **Intensidade**.
2. O mapa deve ganhar um véu translúcido, sem ficar preto e sem impedir clicar, arrastar ou mover tokens.
3. A Neblina não deve alterar a área visível do Fog.
4. Com a lanterna de um jogador ligada, a Neblina deve sumir **apenas na visão dele**; ao desligar, deve voltar. A visão dos outros jogadores não muda.

### 3.3 Lanterna e FOV

1. Selecione um token do jogador (no PC ou no próprio navegador do jogador).
2. Pressione `L` (ou marque **Lanterna / visão** em Propriedades → Controles do Mestre): a lanterna deve ligar.
3. Ajuste **Alcance** (ex.: 6) e **Ângulo** (ex.: 90°). O padrão de tokens novos é 90°; 360° produz luz circular.
4. O jogador deve ver o cone à frente do token, com borda suave (sem blocos quadrados); fora do cone/alcance fica escuro enquanto a lanterna está ligada.
5. Gire o token com a roda do mouse sobre ele: o cone gira junto. 0° aponta para cima; 90° direita; 180° baixo; 270° esquerda.
6. Pressione `L` de novo: o cone some e a visão normal volta.
7. Coloque **Ângulo 360°**: a visão fica circular.
8. Ligue **Fog + lanterna**: uma célula pintada como oculta deve continuar oculta mesmo dentro do cone.
9. Crie um segundo jogador: a lanterna de um não deve iluminar a visão do outro.
10. Um jogador novo deve receber o estado atual ao entrar (late join).

### 3.4 Rotação e zoom

1. Selecione um token e role a roda sobre o mapa: o token gira em passos de 5°.
2. Confirme que o zoom não mudou enquanto o token estava selecionado.
3. Clique em uma área vazia (nenhum token selecionado) e role a roda: o zoom deve voltar a funcionar.
4. Confirme que a rotação do token foi sincronizada com outro participante.

### 3.5 Iluminação ambiente (Dia/Entardecer/Noite)

1. No painel do Mestre, altere **Iluminação** entre Dia, Entardecer, Noite e Personalizado.
2. O jogador deve receber o mesmo período; o Mestre deve continuar enxergando o mapa completo.
3. Em Noite, ligue uma lanterna: o cone deve permanecer visivelmente mais claro que o entorno.
4. Ligue Neblina e Fog junto: a ambientação não pode remover áreas ocultas do Fog.
5. Arraste **Intensidade da luz** em Personalizado e confirme que o valor é aplicado.

### 3.6 Limitações esperadas

- Não há linha de visão: paredes não bloqueiam o cone (fora do escopo atual).
- A máscara é visual; o navegador recebe o mapa completo (limitação documentada).
- A Neblina é só visual e não altera o estado do jogo.
- A escuridão da lanterna e do ambiente é uma camada visual: tokens fora do cone ficam escurecidos, não removidos do estado.

## 4. Paredes, portas e tokens de corpo inteiro

### 4.1 Paredes

1. No painel do Mestre, abra **Paredes e portas → Ferramenta → Parede**.
2. Desenhe uma parede horizontal, uma vertical e uma diagonal em pontos diferentes do mapa.
3. Dê zoom, pan e redimensione a janela: as paredes devem continuar alinhadas ao mapa.
4. Troque para **Selecionar**, clique numa parede, altere a **Espessura**, exclua e use **Desfazer/Refazer**.
5. Como jogador, confirme que nenhuma parede é exibida.
6. Arraste um token contra a parede: ele deve caminhar até encostar e parar, **sem pop-up**. Continue o arraste em diagonal: ele deve deslizar ao longo da parede.
7. Faça um arraste muito rápido de um lado ao outro: não pode atravessar.
8. Repita com token pequeno e grande.
9. Confirme que um token pedido sobre a parede é reposicionado para o ponto livre mais próximo.

### 4.2 Portas

1. Desenhe uma parede longa e depois uma **Porta** sobre um trecho: a parede deve ser dividida em dois trechos e a porta deve ocupar o vão.
2. Passe o mouse sobre a porta: o cursor deve indicar interação e um tooltip deve mostrar o estado.
3. Um **clique simples** não deve alterar nada.
4. Com a porta **fechada**, dê **duplo clique** (ou duplo toque): a folha deve girar pela dobradiça.
5. Só depois que a abertura terminar o token deve conseguir passar.
6. Com a porta **aberta e a folha girada**, passe o mouse sobre a folha: ela deve continuar indicando interação, e o duplo clique deve fechar.
7. Coloque um token sobre a trajetória da folha aberta e tente fechar: o cursor deve indicar bloqueio e o fechamento deve ser recusado.
7. Selecione a porta e ajuste **Dobradiça**, **Abre para** e **Ângulo**.
8. Encoste um token na porta fechada: ela **não** deve abrir por contato; só o duplo clique abre.
9. Marque **Jogadores podem abrir portas**: um jogador deve conseguir alternar o estado, e todos devem ver a mudança. Desmarque e tente como jogador: deve ser recusado.

### 4.3 Impulso entre tokens

1. Crie dois tokens próximos, ambos na mesa.
2. Arraste um contra o outro: o atingido deve ser deslocado e o autor deve parar no contato, sem sobreposição.
3. Com o Mestre, altere a **Massa** de um token para 4 e do outro para 0,5; repita o impacto nos dois sentidos: o leve deve sofrer deslocamento maior.
4. Repita com um arraste curto (impacto fraco) e longo (forte): o deslocamento deve crescer, com teto.
5. Empurre um token contra uma parede ou porta fechada: ele não pode atravessar.
6. Deixe dois tokens encostados e parados: não deve haver impulso espontâneo.
7. Confira em duas sessões que o deslocamento aparece igual para ambos.

### 4.4 Tokens de corpo inteiro

1. Selecione um token e envie uma imagem alta (personagem em pé), depois mude **Exibição → Corpo inteiro** e salve.
2. Confirme cabeça, pés e proporção preservados, sem deformação; borda, contorno de seleção e nome devem acompanhar a imagem.
3. Repita com imagem larga, quadrada e com transparência (inclusive margens transparentes).
4. Teste zoom, movimento, recarregar a página e um segundo jogador.
5. Confira que a área clicável corresponde à imagem visível, não ao quadrado vazio ao lado.

### 4.4 Atalhos e histórico

1. Selecione uma parede e use `Ctrl+C`, mova o cursor e `Ctrl+V`: deve surgir uma cópia com novo ID.
2. `Delete` remove o elemento selecionado.
3. `Ctrl+Z` desfaz; `Ctrl+Shift+Z` ou `Ctrl+Y` refaz.
4. Repita com porta e token.
5. Com foco no chat ou em um campo de nome, `Ctrl+C`/`Ctrl+V` devem copiar/colar texto normalmente, sem afetar o mapa.
6. Como jogador, tente `Delete` em um token alheio: nada deve ser removido.

### 4.5 Desenho de paredes simplificado

1. Escolha **Ferramenta → Parede** (ou `Ctrl+P`) e arraste no mapa: o segmento é criado ao soltar.
2. Ative **Desenho contínuo** (ou `Ctrl+R`): cada novo clique começa no fim do segmento anterior. `Enter` finaliza e `Esc` cancela.
3. Ative **Ortogonal** (ou `Ctrl+O`, ou `F8`): a prévia e o segmento criado ficam restritos à horizontal/vertical. Desative para desenhar diagonais.
4. Use `Ctrl+D` para selecionar a ferramenta de portas.
5. Com desenho contínuo e ortogonal ligados, alterne entre trechos horizontais e verticais sem reiniciar a ferramenta.
6. Cada atalho mostra um popup temporário com o novo estado; outro atalho substitui o popup.
7. Selecione uma parede e arraste uma das alças das extremidades para editar o vértice.
8. Ajuste a espessura, exclua, abra/fecha portas e use desfazer/refazer.
9. Confirme que `Ctrl+C`, `Ctrl+V`, `Delete`, `Ctrl+Z`, `Ctrl+Shift+Z`, `Ctrl+Y` e `Esc` funcionam inclusive com um slider ou seletor focado, mas não enquanto digita em campos de texto.
10. Clique no botão `?` para abrir o painel de atalhos; feche pelo botão, clicando fora ou com `Esc`.

## 5. Personagens (Morgan)

1. Abra **Personagens** no topo da mesa: o painel dedicado deve aparecer.
2. Como jogador, clique **Criar personagem**: a ficha deve abrir com campos padrão.
3. Edite o nome e um campo (ex.: PV), clique **Salvar ficha** e recarregue: os valores devem persistir.
4. Abra a aba **Inventário**, adicione um item (nome, quantidade, descrição, extra), salve e recarregue.
5. Abra a aba **Dados**, crie um botão (nome + fórmula como `1d20+2`), salve e clique **Rolar**: o resultado deve aparecer no chat.
6. Abra **Handouts**, crie um material com título/texto, revele e use **Mostrar na mesa**: o banner e o visualizador devem aparecer. Em outra sessão de jogador, confirme que o handout oculto não aparece e o revelado aparece.
7. Como jogador, confirme que visibilidade, dono e permissões não aparecem para você.
8. Em outra sessão de jogador, confirme que uma ficha privada não aparece; como Mestre, mude a visibilidade para público e ela deve aparecer ao vivo.
9. Como Mestre, atribua o personagem a outro jogador: o antigo dono perde a edição.
10. Como Mestre, desmarque “Jogadores podem criar personagens” e “editar a própria ficha” e confirme que os botões somem para os jogadores.
11. Saia da sala: o personagem deve ficar sem dono e poder ser reatribuído.
12. Salve um ACM, altere as fichas/handouts e carregue: personagens, campos, inventário, botões, imagem, token, handouts e permissões devem voltar.

## 6. Áudio real (dois dispositivos)

1. Ambos entram pelo endereço HTTPS (ou localhost/Electron). HTTP por IP de LAN não permite microfone em vários navegadores.
2. Clique **Entrar na voz** e autorize o microfone nos dois.
3. Fale em um lado e confirme o indicador de fala e o áudio no outro lado.
4. Teste **Silenciar / Ativar mic.**, sair da voz e voltar.
5. Recarregue a página: a reconexão deve pedir/reaproveitar o microfone.
6. Saia e entre na voz de novo; confirme que tracks antigas não ficaram ativas.
7. Se não houver áudio:
   - confira permissão do navegador e do sistema;
   - toque na página (autoplay em celular pode exigir gesto);
   - registre a rede (Wi-Fi, 4G, corporativa).
8. Se uma rede restritiva bloquear, é limitação do STUN sem TURN. Opção auto-hospedada:
   - defina `VTT_TURN_URL`, `VTT_TURN_USERNAME` e `VTT_TURN_CREDENTIAL` antes de iniciar o servidor (ex.: coturn gratuito na sua rede);
   - reinicie o app e repita.

## 7. Salvar e carregar ACM

1. Monte uma mesa com fundo, tokens, Fog/Neblina, pelo menos uma lanterna com FOV diferente do padrão, paredes e portas.
2. **Salvar Mesa** → escolha o arquivo.
3. Altere/pinte a mesa.
4. **Carregar Mesa** → escolha o arquivo salvo.
5. Confirme fundo, tokens, posições, Fog, Neblina, raio/ângulo da lanterna, iluminação ambiente, paredes, portas (estado) e botões de dados.
6. Carregue um ACM antigo v1–v11, se tiver: deve abrir com defaults seguros (v2/v3 convertem a máscara antiga; lanterna em raio 3 / ângulo 360; ambiente em Dia; sem paredes; sem personagens).

## 8. Checklist final

- [ ] LAN PC → celular
- [ ] Rede externa HTTPS
- [ ] LocalTunnel (atravessou ou falhou de forma registrada)
- [ ] Refresh/reconexão sem duplicar
- [ ] Troca Wi-Fi ↔ 4G
- [ ] Fog por áreas (esconder/revelar/limpar)
- [ ] Cor e opacidade do Fog
- [ ] Neblina ambiente sem cobrir tokens
- [ ] Lanterna com `L` e cone FOV
- [ ] Borda do cone suave (sem blocos)
- [ ] Neblina some só para quem ligou a lanterna
- [ ] Dia, Entardecer, Noite e Personalizado
- [ ] Lanterna ilumina o cone à noite
- [ ] Lanterna não atravessa Fog
- [ ] Lanterna individual por jogador
- [ ] Rotação por scroll sem quebrar o zoom
- [ ] Personagem criado/editado pelo jogador
- [ ] Token do personagem colocado, sincronizado e removido sem duplicar
- [ ] Ficha privada não aparece para outro jogador
- [ ] Mestre atribui personagem e configura permissões
- [ ] Personagens persistem no ACM
- [ ] Áudio bidirecional
- [ ] Paredes desenhadas, editadas e excluídas
- [ ] Parede bloqueia token pequeno e grande
- [ ] Token desliza na parede sem pop-up
- [ ] Porta fechada bloqueia / aberta libera
- [ ] Animação da porta pela dobradiça
- [ ] Porta não fecha com token em cima
- [ ] Abertura automática por contato
- [ ] Jogador abre porta só com permissão
- [ ] Hover e duplo clique na porta
- [ ] Impulso entre tokens com massas diferentes
- [ ] Empurrado não atravessa parede/porta
- [ ] Token de corpo inteiro sem corte e com proporção
- [ ] ACM salvar/carregar

## 9. Modelo de registro

```text
Data:
Aparelho/navegador (PC e celular):
Rede (LAN / 4G / outra):
Teste:
Passos:
Resultado (OK / falhou / não testado):
Erro exibido:
Console (se acessível):
```
