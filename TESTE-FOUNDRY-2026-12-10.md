# Teste no Foundry — Nihility RPG System 1.138.0

Data: 2026-12-10 · Foundry V14 build 370 · mundo `dharmein` (mundo de teste, pode ser alterado) · usuário: Mestre ( Lux )

## O que vou testar (plano)

| # | Área | Como |
|---|------|------|
| 1 | Verificação estática | `node scripts/check.mjs` (sintaxe, system.json, templates, testes unitários) |
| 2 | Inicialização | abrir o mundo, migração de versão, erros no console e nos logs do Foundry |
| 3 | Fichas de Ator | abrir (renderizar) toda ficha de personagem, nave, veículo e pilha; erros ao renderizar |
| 4 | Fichas de Item | abrir toda Skill, Parte do corpo, Título, Módulo e Item; erros ao renderizar |
| 5 | Menus de configuração | Módulos do Sistema (toggles), Atributos, Moedas, Espécies, Elementos de dano, Condições, Menu principal |
| 6 | API `game.nihility` | cada função pública abre sem erro (glossário, regras da mesa, relógio, painel de combate, PAD…) |
| 7 | Skills | usar Skill (alvo, área, emissão, Sub-Skill), custo, Desfazer uso |
| 8 | Combate | criar combate, iniciativa, passar turno, aplicar dano pelo card, Vida 0 |
| 9 | Naves | energia, módulos, dano em cascata |
| 10 | Magia / Afinidade / Mente | catálogo de runas, círculo, lançar, desgaste mental |
| 11 | Ferramentas do Mestre | gerador de NPC, simulador de encontro, Validar Mundo, pontos de restauração |
| 12 | Toggles de funcionalidade | ligar/desligar cada um e ver se algo quebra |
| 13 | Console e logs | erros JS durante toda a sessão + `D:\RPG\Foundry\Logs` |

## O que testei e o que achei

Legenda: ✅ passou · ⚠️ observação · ❌ erro

### Resultados

| # | Área | Resultado |
|---|------|-----------|
| 1 | `scripts/check.mjs` | ✅ 349 arquivos de módulo, system.json 1.138.0, 23 CSS, 17 tipos, 128 templates, 1170/1170 testes |
| 2 | Inicialização | ✅ Foundry abriu, mundo migrou (backup automático) e entrou como Mestre; 0 erros no log do Foundry do dia e 0 erros JS capturados durante toda a sessão |
| 3 | Fichas de Ator | ✅ 53 fichas (personagens e naves) renderizam sem erro. As 4 "pilhas" não abrem ficha por design (abrem a janela de saque) |
| 4 | Fichas de Item | ✅ 444/444 itens renderizam (139 Skills, 71 Partes do corpo, 43 Itens, 1 Título…) sem erro |
| 5 | Menus de configuração | ✅ os 7 menus (Módulos, Atributos, Moedas, Espécies, Elementos, Condições, Menu principal) abrem |
| 6 | API `game.nihility` | ✅ Assistente, Catálogo de runas, Gerador de NPC, Simulador, Regras da mesa, Painel de combate, Relógio, Pontos de restauração e Glossário abrem sem erro |
| 7 | Skill em combate | ✅ "Golpe Simples" no Goblin: rolou 2d6=7, card com Aplicar/Metade/Dobro/Desfazer; Aplicar tirou 7 de Vida (47→40); Desfazer uso devolveu (→47) |
| 8 | Combate | ✅ criar combate, rolar iniciativa, iniciar, passar turnos (regeneração de início de turno saiu no chat), Vida 0 do NPC marca Morto, encerrar combate |
| 11a | Validar Mundo | ✅ abre e roda (96 avisos, todos de dados do mundo, ver abaixo) |
| 11b | Gerador de NPC | ✅ 12 arquétipos gerados e fichas abertas sem erro; Lacaio = Vida 1 (documentado) |
| 11c | Simulador de encontro | ✅ 1 herói × 3 goblins + dragão-chefe = veredito "mortal" (coerente) |

| 9 | Naves | ✅ Cascata de dano (escudo → casco → módulos) e `tickStarshipPower` rodam; 300 e 5000 de dano destruíram naves como esperado. ⚠️ ver achado 3 |
| 10 | Magia / Mente | ✅ todos os 4 circuitos-modelo compilam e validam (137 runas no catálogo); **Lançar** do mago de ponta a ponta: diálogo de investir Mana, Mana 1000→989 (desconto de Afinidade), Desgaste mental +0,7, card público e card sussurrado ao Mestre |
| 12 | Toggles | ✅ os 69 blocos ligáveis foram invertidos um a um, com renderização de ficha de personagem, mago, nave e Skill a cada troca: 0 falhas, 0 erros; todos restaurados ao valor original |
| 13 | Console e logs | ✅ `error.2026-12-10.log` vazio, nenhum aviso de depreciação nem erro no console do navegador durante toda a sessão |

### Achados

Nenhum erro de código encontrado. Só observações:

1. ⚠️ **Mensagem enganosa (baixa gravidade).** Chamar `game.nihility.createCharacter()` logado como Mestre mostra "Não deu para criar a ficha: o pedido chegou incompleto ou inválido". É o comportamento pretendido (o handler recusa `user.isGM`, o Mestre usa `createCharacterFor`), mas o texto sugere defeito. Sugestão: para o Mestre, avisar "Mestre cria a ficha pelo Menu › Fichas".
2. ⚠️ **Validar Mundo: 96 avisos, todos de dados do mundo `dharmein`, não do código.** 75 fichas têm Afinidade guardada para o elemento `ether` que já não existe em Tipos de Dano; 5 efeitos (Skill "Interferência Mental") citam `psychic`, também inexistente; 5 fichas de Espécie editadas no catálogo depois de aplicadas; espécies "Tellarita"/"Andoriana" sumiram do catálogo; uma Loja com recompra em 0% (jogador vende de graça). Nem `ether` nem `psychic` existem em nenhum lugar do código. Vale limpar ou recriar esses elementos no catálogo do mundo.
3. ⚠️ **Não conclusivo — dano de nave.** Na "Nave B Teste" (escudo 0) um golpe de 500 não mexeu em casco nem módulos, enquanto 5000 destruiu tudo. Provável absorção da Blindagem Ablativa, mas não confirmei lendo o card/regra; vale conferir à mão.
4. ℹ️ Curar na mão um NPC morto (HP 0 → máx) não tira o estado "Morto". Está de acordo com o documentado (o sistema nunca revive sozinho).

### O que NÃO foi testado (honestidade)

- **Aparência/visual:** só olhei capturas de tela de 3 momentos (card de dano, diálogo de investir, mapa). Alinhamento, cores e legibilidade das fichas não foram revisados a olho.
- **Visão do jogador e permissões:** testei só como Mestre. Relay de GM (jogador pedindo coisas ao Mestre), fichas de jogador, mensagens sussurradas vistas pelo outro lado ficaram de fora.
- **Cliques reais** em quase tudo: usei as funções do sistema pelo console (renderizar, usar, aplicar), não cliquei cada botão de cada ficha.
- **Não cobertos:** Invasão (minigames), PAD, Lojas (compra/venda), Abordagem e Sensores de nave, manipulação de Tempo/Espaço, Formas/Nomeação/Pacto, Reações e Superfícies, armadilhas de Região, Relógio/dia-noite, Modo Criação de ficha, módulos de IA (precisam de chave de API), Compêndios, importar/exportar configuração, Conjuntos de Itens.
- Combate testado só com 2 combatentes, 3 rodadas.

### O que alterei no mundo de teste (e restaurei)

- Mundo `dharmein` migrou para o sistema 1.138.0 (backup automático feito pelo Foundry).
- Criei e apaguei 12 NPCs (pasta "ZZ Teste Claude"); a pasta "NPCs gerados" já existia com 9 fichas.
- Naves tiveram módulos/casco restaurados ao máximo (a "Nave Sem Nome" estava com casco 179 antes e ficou cheia).
- Goblin 1 voltou à Vida máxima sem "Morto"; combate de teste encerrado. Mensagens de chat do teste continuam no histórico.


## Adendo: "instalei um programa de invasão no cyberdeck e a Skill não apareceu"

Esse bug passou batido na primeira rodada porque eu testei quase tudo por código (funções chamadas pelo console), não clicando na interface.

**Causa encontrada (reproduzida):** a Skill de um programa vem do campo "Habilidade Concedida", que fica na aba **"Enquanto equipado"** do Item, e não da aba "Programa". Marcar "Software de Invasão" na aba Programa só guarda minigame, alvo e preparo. Sem Habilidade Concedida, o programa é passivo: `installProgram` instalava, mostrava "instalado em…" como sucesso e não criava Skill nenhuma, sem aviso. O Validar Mundo já apontava isso, mas só quem abria o Validar Mundo via.

**Outra causa possível:** com "Placas e programas" desligado nas Regras da Mesa (estava desligado no `dharmein`), as abas Placa/Programa nem existem e `installProgram` retornava `false` calado.

**Correção (1.138.1, não commitada):**
- `module/economy/devices.js`: avisa quando "Placas e programas" está desligado; ao instalar programa sem Habilidade, mostra um aviso amarelo explicando e apontando a aba certa (em vez do "instalado" de sucesso).
- `templates/parts/item-program.hbs` + `styles/10-item-sheet.css`: faixa de aviso na aba Programa quando o Item não concede Habilidade (texto diferente se estiver marcado como Invasão).
- Verificado na tela: aviso aparece; com Habilidade Concedida preenchida a Skill aparece na ficha (77→78) e some ao tirar o programa. `check.mjs` passou (1170/1170).

**Ainda não testado:** a Região "Terminal" (precisa de `invasionTech` ligado e de reiniciar o Foundry se o manifesto mudou), minigames e fluxo de invasão contra Terminal.

## Rodada 2: subagentes (2 Sonnet clicando + 4 Haiku lendo código)

Montagem: contas `ZZ-Mestre2` (GM) e `ZZ-J1..J3` (jogadores), cada agente num Chrome de perfil próprio e endereço próprio (`127.0.0.1`, `[::1]`), controlado por um driver CDP (`cdp.mjs`, no scratchpad). Cena "ZZ Invasão" com Terminal, ZZ Hacker (jogador) com cyberdeck e programa, ZZ Alvo.

**Agente A (jogador ZZ-J1, cliques reais) e agente B (Mestre, cliques reais)**
- ✅ Ficha, Inventário "Placas", Skills, minigame Sequência contra o Terminal (ganhou e perdeu), card sussurrado, Reserva descontada, criação de placa/programa/Região pela interface, avisos novos de "não concede Habilidade", recusa por falta de encaixe, Validar Mundo.
- ❌→✅ **Skill de programa não abria com Mana 0**, mesmo com Reserva cheia: a checagem de energia só olhava a Mana e avisava só por sussurro no chat. Corrigido em `skill-use-flow.js` (usa o plano de pagamento da placa). Verificado ao vivo.
- ❌→✅ **Abas do Item cortadas na largura padrão (560 px)**: "Grimório", "Enquanto equipado" e "Descrição" ficavam fora da janela e não dava para clicar. É na "Enquanto equipado" que se define a Skill do programa, então isso sozinho já explica "não achei como a Skill aparece". Corrigido: as abas quebram de linha (`10-item-sheet.css`).
- ⚠️ Não corrigido: texto flutuante "Invasão: …" empilha 4-5 linhas sobrepostas; ajuda do minigame repete a regra duas vezes; "Reserva atual" fica acima da máxima ao baixar a máxima (só limita ao equipar); bloco "Placas" some se a placa não está equipada, sem dica; a faixa de aviso do programa não tem botão para ir à aba "Enquanto equipado"; o relógio do minigame é apertado (talvez intencional); a Reserva é gasta também na falha (documentado).
- ℹ️ "Nomes de comportamento de Região em inglês": só é o idioma do Foundry em inglês (`en.json` e `pt-BR.json` têm os dois). Não é bug.
- Não deu para testar: Invasão contra um Ator (cena de teste tinha visão de token ligada; já ajustada), recusa por distância (cena pequena), lado do Mestre do card de falha.

**4 Haiku (falhas silenciosas, ~55 achados, conferi os mais prováveis no código)**
Corrigidos (todos de 1 a 2 linhas, sem mudar regra):
- Curto numa placa já danificada dizia "desligou" sem mudar nada → agora diz que já estava danificada (`devices.js`).
- Rerrolar iniciativa depois do combate gastava o rerrolar sem efeito → agora recusa (`reroll.js`).
- Teleporte de abordagem sem tripulante marcado fechava calado → aviso (`boarding-sheet.js`).
- Penalidade "Curto-circuito" do card de falha de Invasão sem placa/bloco → aviso (`invasion.js`).
- PAD: mensagem para contato/grupo inexistente sumia → devolve o texto e avisa (`nihility-pad.js`, `pad-messaging.js`).
- "Aplicar em todos" com tudo já aplicado → aviso (`damage-apply.js`).
- Reparo de nave com engenheiro/nave/módulo apagado → aviso (`starship-repair.js`).
Não corrigidos (baixa gravidade ou decisão de projeto; lista completa nos relatórios dos agentes): hotkey de Nomear com bloco desligado, "Passar tempo" com radiação desligada, Painel do combate com Token de outra cena, aba só-Mestre sem explicação, entre outros.

`check.mjs` passa (1170/1170). Versão 1.138.1, nada commitado.

## Rodada 3: Lojas, Naves/Abordagem, Placas/PAD (1.138.2)

Três agentes Sonnet clicando, com Mestre e jogador em Chromes separados.

**Corrigido:** o PAD entrava em loop de renderização (~35 por segundo) ao abrir uma conversa. A chave `padLastRead` usava o `threadId` ("Actor.X::Actor.Y"), e o Foundry expande pontos em objetos aninhados. A leitura nunca achava o valor e cada render regravava o flag. Agora a chave troca "." por "~" (`readKey` em `pad/pad-messaging.js`). Conferido ao vivo: três chamadas seguidas geram 1 update só. Flags aninhados antigos ficam inertes.

**Lojas (jornada C):** compra, venda, avaliação, Desfazer, multiplicador, recusas (saldo, estoque, loja escondida) funcionaram. Menores, sem correção: banner "Venda feita" fica na Vitrine do jogador depois do Desfazer; "Reabastecer agora" diz "reabasteceu" sem itens para repor; Vitrine aberta não avisa que a loja foi escondida.

**Naves (D):** Acoplar, grupo de abordagem, Desligar e recusa de teleporte funcionaram. Sabotar não deixa card nem aviso; botão "Abordar por teleporte" desabilitado parece ativo; sensores só detectam na cena que o Mestre designado está vendo (limite do ambiente). Não testados: dano em cascata, reparo com Engenharia, visão do jogador.

**Placas (E):** Reserva (10→7→4→1, 4ª recusada), recarga por Célula, Curto/Conserto e travamento da Skill funcionaram. Motivo da recusa só no tooltip; Curto repetido numa placa desligada não avisa. Não testados: Tempo/Espaço, mensagem ao Mestre no PAD, recarga por descanso/ação, reparo pelo jogador.
