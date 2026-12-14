# Backlog da base do VTT Dinâmico

Classificação pedida nesta revisão:
1. **Bloqueador antes do design geral** — impede usar o VTT com confiabilidade ou tornaria o design futuro instável.
2. **Importante para a primeira versão completa** — deve ser planejado agora, mas pode vir depois das correções prioritárias.
3. **Melhoria futura** — útil, mas não impede avançar.
4. **Fora do escopo atual** — não desenvolver sem decisão explícita.

Origem de cada item: **[projeto]** = já documentado/previsto nos arquivos; **[usuário]** = relato ou requisito declarado; **[sugestão]** = minha proposta técnica.

## 1. Bloqueador antes do design geral

| Item | Origem | Situação | Por que bloqueia |
| --- | --- | --- | --- |
| Validar PC → celular na mesma Wi-Fi (entrar, criar/mover token, trocar fundo, refresh, reconexão) | [usuário] | Automatizado OK; dispositivo físico pendente | O produto é multiplayer; sem validação real não há confiança no fluxo básico |
| Validar PC → celular em rede externa via convite HTTPS (Cloudflared) | [usuário] | Túnel implementado; rede externa não validada nesta sessão | É a prioridade máxima declarada e não pode ser provada por teste local |
| Atravessar ou documentar formalmente a confirmação do LocalTunnel | [usuário]/[projeto] | Orientação adicionada; fluxo não atravessado | Fallback inútil se o jogador não consegue abrir a página |
| Validar áudio real entre dois dispositivos (ou aceitar explicitamente a pendência) | [usuário] | Sinalização testada; áudio não | A voz é central na mesa; autoplay/permissão/NAT só aparecem em aparelho real |
| Validar toque e pinça em celular físico (mapa, token, pintura de Fog) | [projeto] | Não validado | Pointer Events no desktop não provam gestos móveis |
| Confirmar que o reinício/queda do servidor recupera a sessão sem prender o jogador | [sugestão] | Correção implementada; teste físico pendente | Evita jogador “zumbi” durante a sessão |

## 2. Importante para a primeira versão completa

| Item | Origem | Nota |
| --- | --- | --- |
| Health check do link público e aviso de “túnel caiu” | [sugestão] | Hoje o estado vem do processo do provedor, não da URL |
| QR code do convite para abrir no celular | [sugestão] | Reduz erro de digitação do ID/URL |
| Documentar/fornecer TURN auto-hospedado (coturn) | [projeto]/[sugestão] | A voz depende de NAT; configuração por variáveis já existe |
| Reconexão mais rápida após troca Wi-Fi ↔ 4G | [usuário] | Depende do pingTimeout/sessão exclusiva; precisa de teste em rede real |
| Persistência automática de campanhas/salas | [projeto] | Hoje só `.acm` manual; reinício perde tudo |
| Validação visual do FOV no celular (ângulo estreito, rotação fracionária) | [sugestão] | A matemática está coberta; falta o aparelho |
| Testar pintura de Fog no Electron com mouse e toque | [projeto] | O lote/interpolação foi testado no servidor e na matemática, não no dedo |
| Testar carregar/salvar ACM nos diálogos nativos do Electron | [projeto] | Round-trip coberto; diálogo nativo não |

## 3. Melhoria futura

| Item | Origem | Nota |
| --- | --- | --- |
| Linha de visão / paredes bloqueando FOV | [sugestão] | O projeto antigo explicitamente não tinha colisão/linha de visão; exigiria geometria de mapa nova |
| Tiles/recortes de mapa para não enviar pixels ocultos | [projeto] | Limitação aceita hoje; mudaria upload, snapshot e renderização |
| Biblioteca de mapas e assets | [sugestão] | Hoje um fundo por mesa |
| Editor/recorte de mapas e escala fina | [sugestão] | O grid já acompanha a proporção da imagem e o espaçamento é configurável (8–256), com célula de coordenadas fixa em 48; capacidade 201×201, sem editor/recorte de mapas |
| Fichas de personagem | [sugestão] | Só fazer se entrar no escopo original |
| Histórico/log persistente e recuperação após falha | [sugestão] | Chat em memória, 100 mensagens |
| Métricas de desempenho em mesas longas | [sugestão] | Sem medição real ainda |
| Fila/coalescência de broadcasts do Fog no servidor | [sugestão] | Hoje cada lote transmite o estado completo; suficiente, mas melhorável |

## 4. Fora do escopo atual

| Item | Origem | Nota |
| --- | --- | --- |
| Contas de usuário, banco de dados, autenticação permanente | [projeto] | Projeto é “sem conta e sem banco” |
| Serviço pago de TURN/relé de mídia | [projeto]/[regra] | Qualquer custo exige autorização explícita |
| Aplicativo móvel nativo | [sugestão] | O alvo é navegador no celular |
| Redesign visual geral | [regra] | Só depois desta base |
| Física, empurrão de tokens, colisão de mapa | [projeto] | Não estava no escopo original |
| Sala de voz centralizada (SFU) | [sugestão] | Malha até 8 é o desenho atual |

## Ordem recomendada

1. Rodar `docs/MANUAL_TEST_GUIDE.md` em celular real: LAN, depois rede externa.
2. Com o online estável, repetir o guia para Fog/Neblina/FOV e áudio.
3. Só então iniciar o design geral, mantendo este backlog como referência.
