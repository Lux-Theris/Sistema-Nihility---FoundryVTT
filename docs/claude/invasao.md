# Invasão (lote 1, 1.127.0; lote 2, 1.128.0; lote 3, 1.129.0)

> Part of the project guide. The index and the rules that apply everywhere are in the root `CLAUDE.md`. Everything user-facing is pt-BR.

Status: **lote 2 built (1.128.0: Circuito, Senha e Rastreio, o Sorteado e a janela única; ver "Lote 2" no fim)**; **lote 1 built (1.127.0)**: toggles, Foco arcano, aba Invasão, programa de Invasão editável, o uso (alvo, dificuldade, minigame Sequência, relay, card do Mestre) e o texto sobre o Token. Design aprovado: `temp/design-invasao/` (pranchas 1, 2, 3 e 6; 4 e 5 ficam para os próximos lotes). A Invasão é **o Programa do Lote 9 com `program.invasion.enabled`**: nada de motor paralelo (placa, Reserva, instalação, Habilidade concedida e Preparo são os de [placas.md](placas.md)).

## Toggles

- `invasionTech` (filha de `devices`, mostra-se como dependente) e `invasionMagic` (sem pai), em `FEATURES`/`FEATURE_LAYOUT`, grupo Combate. Presets: Fantasia = só a mágica (`devices` fica desligado), Sci-Fi = só a tecnológica, Misto = as duas. Opções (sob `invasionTech`): `invasionTimePercent` (100) escala o tempo de todo minigame; `invasionLockRounds` (2) é o "deck travado".
- `isInvasionTechEnabled`/`isInvasionMagicEnabled`/`isInvasionEnabled` (`core/config/features.js`). **`isDevicesEnabled()` agora é `devices` OU `invasionMagic`**: o foco arcano é uma placa e usa o mesmo motor, então a fantasia pura (sem "Placas e programas") ainda o roda. Mas cada hospedeiro só conta se o bloco **dele** estiver ligado (`isDeviceNatureEnabled(nature)`, lido em `deviceOf`/`actorDevices`): foco arcano pela Invasão mágica, placa tecnológica/tecnomágica por "Placas e programas". Com só a mágica ligada, uma placa tecnológica que esteja nos dados não funciona nem aparece no Inventário (os dados ficam).
- Desligar **só esconde a aba e recusa novos usos** (`planInvasion`: "a Invasão tecnológica/mágica está desligada nesta mesa", nada gasto); o dado salvo fica. Uma Skill de programa de Invasão com a versão desligada não vira Skill comum: é recusada.

## Arquivos

- `invasion/invasion-rules.js` (puro, `test/invasion.test.mjs`): `normalizeInvasion`, `resolveMinigame(minigame, seed)` (os quatro jogam; `random` sorteia pela semente do uso, `drawn: true`), `invasionVersion`, `invasionFacts`/`targetQualifies`, `DIFFICULTY_TABLE`/`invasionDifficulty`/`manipulationBonusSeconds`, `normalizeInvasionResult`, `halfTimeLeft`/`resultSummary`, `failurePenalties`, `invasionCardView` (as linhas do card), `softwareTags`/`hostCostLine`, `clockText`.
- `invasion/sequence-rules.js` (puro, testado): `makeRng` (mulberry32), `generatePuzzle` (planta um caminho, **solúvel por construção**), `solvePuzzle` (DFS independente, usada nos testes), `legalCells`/`activeLine`, `newGame`/`applyPick`/`applyRestart` (estado imutável), `attemptsUsed`/`attemptsLeft`.
- `invasion/invasion-state.js` (leve, importado por `skill-effects.js`): `invasionProgramOf(actor, skill)` (o programa de Invasão que concede a Skill: placa, uid, `invasion`, natureza, versão), `invasionVersionOn`, `invasionFactCounts`/`invasionFactsOf`, `invasionDefenseOf`, `invaderManipulationLevel`, `invasionTimePercent`, `invasionLockRounds`.
- `invasion/invasion.js` (lado Foundry): `planInvasion`, `playInvasion`, `difficultyFor`, o relay `invasionResult`, o card do Mestre (`renderInvasionCard`, penalidades, `flipResult`), o texto sobre os Tokens, `registerInvasion()` (no `init`).
- `apps/invasion-minigame.js` + `templates/apps/invasion-minigame.hbs`: a janela (ApplicationV2). `sheets/invasion-tab.js` + `templates/parts/actor-invasion.hbs`: a aba. `styles/21-invasion.css`.

## Foco arcano (placa de natureza `magic`)

`device.nature` ganhou `"magic"`, mostrado como "Foco arcano". Tudo passa pelos mesmos caminhos da placa (`device-rules.js`, `devices.js`, `device-state.js`):

- **Sem Reserva:** `payProgramCost` com `nature: "magic"` devolve `manaCost = custo inteiro` e `reserveAfter = reserve` (a infinita não vale); o passo `payDeviceReserve` fica com `ctx.paid = manaCost` e o `payUseCost` de sempre tira a Mana normal. A manutenção de uma Ativa (`upkeepDeviceStep`) sai da Mana; sem Mana desliga. Descanso, Célula e ação não recarregam nada (`restRecharge`/`cellRecharge`/`actionRecharge`/`rechargeOptions` recusam com "o foco arcano não tem Reserva"). O Item esconde Reserva máxima/atual e "Como a Reserva volta".
- **Natureza:** `itemIsTech` é falso e `itemIsMagic` verdadeiro: **só a Antimagia o suprime**, o PEM não (`empHitDevices` pula, a Skill concedida nasce só mágica: `programNature` usa `itemIsTech(host.system)`). **Não dá curto** (`shortCircuit` recusa; sem botão "Curto"); a penalidade dele é "Foco travado N rd". Mensagens próprias: "o foco está suprimido (Antimagia)", "o foco está travado". A frase da Skill fica com o custo de sempre (sem "de Reserva").
- A placa **tecnomágica** não mudou: Reserva primeiro, depois a energia; na Invasão ela é a versão tecnológica, a não ser que o programa tenha alvo "magic".
- Validar Mundo (`deviceProgramIssues`): feitiço de quebra (alvo `magic`) numa placa só tecnológica e software (alvo `tech`) num foco arcano.

## Programa de Invasão (aba "Programa" do Item)

`program.invasion`: `enabled`, `minigame` (`sequence|circuit|password|trace|random`), `target` (`tech|magic|terminal|both`), `prepRounds`. A **versão** vem da placa onde está instalado (`invasionVersion`): tecnológica → tecnológica; foco arcano → mágica; tecnomágica → pelo `target`. O **preparo** (upload) usa o Preparo de sempre: `resolveUsedSkill` põe `prepTurns = prepRounds` na mecânica (se a Skill não tem o próprio) e `startPreparation` aceita `turns`; só conta em combate. A Skill concedida ganha a natureza da versão (`isTech`/`isMagic`) mesmo que a marca tenha sido tirada, para PEM/Interferência/Antimagia valerem. Sem Habilidade concedida o programa não faz nada (Validar Mundo avisa). O alvo `terminal` é guardado (lote 3): um programa só de Terminal recusa Ator ("só invade Terminais").

## O uso: ordem dos passos (`skills/skill-effects.js`)

Lista antes de pagar: `toggleOffIfActive, checkUseBlocks, checkPlaceAndField, checkSpacePlan, checkScryMark, checkReviveTarget, **checkInvasionTarget**`; depois `resolveCostAndInvestment`; depois de pagar: `payDeviceReserve, startPreparationIfNeeded, checkRewindEnergy, payUseCost, **invasionGate**`; então `activateAndAnnounce`, `resolveUsePower`, `dispatchMechanic`.

1. `checkInvasionTarget` (antes de gastar): a versão está ligada? há alvo (e não é si mesmo)? o alvo serve (`targetQualifies`)? Recusa com aviso e **nada se gasta**. Guarda `ctx.invasionPlan` (versão, dificuldade, minigame, ids).
2. O custo é pago como sempre (Reserva do cyberdeck / Mana do foco). Um uso que só começa o Preparo para antes do gate: o minigame abre no disparo.
3. `invasionGate`: abre a janela **no cliente de quem usa** e espera. Falhou (tempo, tentativas ou desistiu/Esc): o passo devolve `stopUse(true)`: o custo foi gasto, a Recarga conta, o Desfazer uso continua valendo, e **nenhum efeito cai**. Deu certo: segue para o despacho normal, então os efeitos caem pelo caminho de sempre (Condições com Resistência a Condição e "Fura imunidade", cards de dano, Análise, Marcas…) e o XP por uso conta **só no sucesso**.
4. Em qualquer fim, o resultado vai ao Mestre pelo relay `invasionResult`.

**Quem tem tecnologia** (`invasionFactCounts`/`invasionFacts`): Nave/Veículo, Traço mecânico, Item de tecnologia equipado (implante, placa, aparelho), implante ou prótese tecnológico instalado, parte-prótese, Skill marcada tecnológica. **Quem tem magia:** Skill mágica marcada à mão (ou sem marca e que gasta energia/é Ativa; Resistência e passivo sem custo não contam), Item mágico equipado (placa tecnomágica e foco arcano contam), implante mágico instalado.

**PEM/Interferência/Antimagia:** não há código novo de campo: a Skill leva a natureza da versão, então `checkUseBlocks` (supressão de quem invade), `checkPlaceAndField` (`fieldGate`: dentro de um Campo/Selo nada sai e nada se gasta) e `chargeAntimagic` na hora de aplicar já valem. A placa/foco suprimido bloqueia o uso pelo `payDeviceReserve`.

## Dificuldade (tabela escolhida)

Defesa do alvo (Firewall para a tecnológica, Proteção arcana para a mágica) menos o **nível da Skill** (`mech.level`), de −3 a +3 (fora trava; acima de +3 aperta 2 s por degrau e vira "impossível de tão difícil"; o piso é 5 s):

| defesa − nível | rótulo | grade | sequência | tempo | tentativas |
|---|---|---|---|---|---|
| ≤ −3 | muito fácil | 4×4 | 2 | 45 s | 4 |
| −2 | fácil | 4×4 | 3 | 40 s | 4 |
| −1 | fácil | 5×5 | 3 | 35 s | 3 |
| **0** | **médio** | 5×5 | 4 | 30 s | 3 |
| +1 | difícil | 6×6 | 4 | 28 s | 3 |
| +2 | difícil | 6×6 | 5 | 24 s | 2 |
| ≥ +3 | muito difícil | 7×7 | 5 | 20 s | 2 |

A Manipulação de Mana soma tempo **só na versão mágica**: `round(nível × 10/3)`, no máximo +30 s (Nv 3 = +10 s, como na prancha). A opção `invasionTimePercent` multiplica o tempo final. **Firewall/Proteção arcana** (Personagem): `system.invasion.firewall`/`.arcane` = a base que **só o Mestre edita** (aba Invasão); o que Itens equipados, implantes, programas e Skills somam entra por `statModifiers.firewall`/`.arcane` (campos novos do bloco "Modificador permanente" de "Enquanto equipado", só com alguma Invasão ligada; `itemStatSources` em `character-model.js` é a mesma leitura de `statModifierSources` sem Título/origem; fonte suprimida não conta). O total derivado é `actor.system.invasionDefense = {firewall, arcane}` (`{base, bonus, total}`, não salvo) e entra no "De onde vem" (`invasion:firewall`/`invasion:arcane`, ⓘ da aba). Nave/Veículo: defesa 0 por enquanto (lote 3).

## A Sequência (prancha 3)

Grade N×N e uma sequência de códigos (pele tecnológica: hexadecimais; mágica: runas). A 1ª escolha é na **linha de cima**; depois alterna **coluna do que escolheu, linha dele, coluna…**; cada casa uma vez; casas fora da linha/coluna da vez são ignoradas, sem custo. **Gasta uma tentativa e limpa as escolhas:** escolher uma casa permitida com o código errado, chegar a um beco sem saída (nenhuma casa livre da linha/coluna da vez tem o código que falta) ou "Recomeçar" à mão. Acabaram as tentativas, o tempo (relógio real, `performance.now`) ou fechou a janela (Esc/Desistir): falha. O gerador planta um caminho válido e a sequência é o que ele lê (testes: milhares de quebra-cabeças solúveis por construção e conferidos por um solucionador independente). (O lote 2 trouxe os outros três jogos e o Sorteado; ver "Lote 2".)

## Relay `invasionResult` e o card do Mestre (prancha 6)

- **Relay `invasionResult`** (em `RELAY_ACTION_NAMES`, `RELAY_HANDLERS` de `invasion.js`): payload `{invaderUuid, targetUuid, skillId, subSkillIndex, useId, result}`. O Mestre exige que quem pediu seja dono de quem invade (`ownedDoc`), resolve alvo, Skill e programa **pelas fichas**, **recalcula a dificuldade** (nunca confia em número do cliente) e limpa o resultado (`normalizeInvasionResult`). Só então posta o card.
- **Card** (sussurro só para Mestres; `deviceCardHtml`): título "Invasão falhou/deu certo · A → B", linhas "Minigame · motivo ou tempo e tentativas", "Firewall 4 × Skill Nv 3 · difícil", Manipulação, "Sobrou metade do tempo: +1 rodada de efeito (o Mestre decide)" (a sugestão é texto, não automática). Flags `invasionCard` (tudo serializável). Botões do Mestre (`renderInvasionCard`): na falha **Alarme** (Voz do Mundo ao alvo, aviso na tela e "Alarme!" sobre o Token), **Choque 2d6** (`dealElectricDamage`: o card de dano Elétrico normal sobre quem invadiu; na mágica chama-se "Retorno"), **Deck travado N rd** (`lockDevice`: o estado `off` da placa por N rodadas do relógio; "Foco travado" na mágica), **Curto** (`shortCircuit`, só tecnológica) e **Eu narro**; cada um se marca como feito. **Virar resultado** nos dois sentidos, uma vez só (o card novo vem marcado e sem botão de virar):
  - falha → sucesso: `landInvasionSuccess` (skill-effects) dispara o efeito da Skill no alvo **sem cobrar de novo** e sem Recarga (o XP por uso conta);
  - sucesso → falha: o Mestre escolhe entre o **Desfazer uso** (`undoUseById`, que desfaz o uso **inteiro**, custo incluído, pois é a única máquina que existe) e **só marcar como falha** (o que caiu continua). Prazo do Desfazer vencido: só marca e avisa.

## O que a mesa vê (prancha 6)

Texto flutuante: "Invasão 0:23" sobre o Token de quem invade, uma vez por segundo, depois "Invasão: sucesso"/"Invasão: falhou" sobre quem invade e sobre o alvo. **Como chega a todos:** `helpers/gm-relay.js` ganhou `registerBroadcast(kind, handler)`/`broadcast(kind, payload)`, um aviso leve no mesmo canal de socket que **não passa pelo Mestre** (o `registerGmRelay` entrega a mensagem `{broadcast}` ao tratador antes do caminho de ações). O payload (`{a, t, k, s}`: uuids, tipo e segundos) não é confiável: quem recebe só valida o tipo e desenha o texto com o vocabulário fixo (`floatTextOnActor`, que respeita "Números flutuantes" e a visibilidade do Token). Quem emite também desenha o próprio (o socket não devolve).

## A aba Invasão (prancha 1)

Só com o motor das placas e alguma Invasão ligada. Uma seção por hospedeiro **vestido** com programa de Invasão ou foco arcano (`devicePanelContext` ganhou `hostNature`, `invasionHost` e as etiquetas `invasionTags`): Reserva (pips) ou "Mana normal", softwares/feitiços com custo + minigame (+ preparo), encaixes livres ("arraste um software/feitiço"), Tirar, Recarregar; as ações e o arrastar são os das placas (`data-device-ref`). Embaixo, **Minhas defesas**: Firewall (se a tecnológica está ligada) e Proteção arcana (se a mágica), com a base editável só pelo Mestre e o ⓘ. Desvio do mockup: as defesas ficam numa seção só no fim, não dentro de cada hospedeiro (dois campos com o mesmo nome no mesmo formulário se sobrescreveriam).

## Decisões que a especificação não cobria

- A checagem de alvo (e o aviso "nada foi gasto") roda **antes** do pagamento; o gate (minigame) roda **depois**, como pedido.
- Uma Invasão que falha devolve `true` ao fim do uso: a Recarga conta e o Desfazer uso do Mestre pode devolver o custo.
- Ninguém invade a si mesmo; a Skill de Invasão precisa de alvo (a escolha da Skill concedida como "em si" é recusada na hora de usar).
- A versão da Invasão vem da placa, não de um campo do programa; o campo `target` só diz quem o programa alcança (e o Validar Mundo avisa o descasamento).
- O texto "Invasão 0:23" usa o aviso por socket (sem Mestre no meio), por ser o mais barato que vale em todos os clientes.
- O "bônus de tempo" (sobrar metade) é só uma linha no card do Mestre; nada se aplica sozinho.

## Limites conhecidos / ainda por fazer

Região Terminal/Selo e o "Hackear" de Nave pelo minigame (lote 3: o programa de alvo `terminal` já se guarda; Nave tem defesa 0); Detecção que revela Selos; a IA gerando softwares e feitiços; o Preparo (upload) só conta em combate; o Desfazer uso do sucesso→falha devolve o custo junto; sem GM conectado o resultado não gera card (os efeitos de um sucesso caem mesmo assim, pelo caminho normal da Skill); o minigame não foi testado num Foundry real (só as regras puras têm teste).

## Consertos da sessão 16 (1.127.1)

- **Preparo (upload):** o minigame é jogado no **começo** do upload, no cliente de quem usa (`startPreparationIfNeeded`); antes abria no disparo, no começo do turno, que roda no Mestre designado, e a janela aparecia na tela do Mestre. Vencido, o disparo leva `invasionPassed` (em `COPIED_OPTION_KEYS`) e `invasionGate` pula o minigame; perdido, o upload nem começa (a 1ª parte do Custo já saiu, como numa falha comum). Mesmo modelo de confiança do resultado do minigame: é o cliente de quem invade que diz.
- **Software tecnológico não é mágico:** `buildGrantedSkillData` grava `isMagic: false` quando a fonte é só tecnológica (placa, Módulo); com `magicTag: "auto"` a Skill de dano contava como mágica e a Antimagia barrava o software.
- **XP por uso nos programas:** Habilidade de Item continua sem XP, **exceto** a de um programa de placa (`grantedBySource` = `device:…`, `isProgramGranted` em skill-xp.js), porque o nível e o XP dela voltam ao reinstalar. Vale também para o lado do relay `skillUseXp`.
- Textos: "a placa está desligada (curto leve ou travada)"; "Custo por uso" sem "(Reserva)" (num foco arcano é Mana); o card diz "usou N de M tentativa(s)".
- Limite anotado: com "Placas e programas" desligado, a Habilidade de um programa tecnológico que ficou na ficha paga Mana como uma Skill comum (a placa não conta, então não há Reserva a cobrar).

## Lote 2 (1.128.0): Circuito, Senha, Rastreio, Sorteado e a janela única

Prancha 4 do design (`temp/design-invasao/Minigames.dc.html`), cada jogo com pele **tecnológica e mágica**. Nada de manifesto novo (a folha `21-invasion.css` ganhou as regras do lote, sem arquivo novo). O select do programa guarda os mesmos valores; sumiram as dicas "chega no próximo lote".

### Arquivos
- `invasion/minigames.js` (puro): `MINIGAME_IDS`, `drawMinigame(requested, seed)` (o Sorteado), **`minigameParams(id, difficulty)`** (o mapeamento), `createGame(id, {difficulty, seed, skin})` → `{id, skin, puzzle, state}`, `playMove(game, move)` (interface única de jogada), `gameProgress` (`{status, failures, max, left}`), `resultAttempts` (as tentativas na escala da dificuldade, para o card), `gameCopy` (nome, ajuda e rótulo do contador por jogo e pele).
- `invasion/circuit-rules.js`, `password-rules.js`, `trace-rules.js` (puros, `test/invasion-minigames.test.mjs`); a Sequência segue em `sequence-rules.js` (e `makeRng`, a semente, é de lá).
- `apps/invasion-minigame.js` + `templates/apps/invasion-minigame.hbs`: **uma** janela hospeda os quatro (`{game}` no lugar de `{puzzle}`); relógio, contador, Desistir/Esc, `onTick`/`onFinish` são os mesmos. Ações: `pick`/`restart` (Sequência), `rotate` (Circuito), `guess` (Senha), `lock` (Rastreio, mais a tecla Espaço).
- `planInvasion` põe `plan.seed` (sorteada no uso) e `plan.minigame = resolveMinigame(requested, seed)`; `playInvasion` cria a partida com `createGame(plan.minigame.played, ...)`. O `minigame` do resultado é o jogo que de fato rodou (`game.id`), então o card mostra o nome do jogo sorteado.

### Como a dificuldade vira parâmetro de cada jogo (`minigameParams`)
Os botões compartilhados são os da tabela do lote 1 (`size`, `length`, `seconds`, `attempts`); o tempo e o relógio são os mesmos para todos. No "médio" (5, 4, 30 s, 3):

| jogo | parâmetros (fórmula) | médio |
|---|---|---|
| Sequência | grade = size, sequência = length, tentativas = attempts | 5×5, 4, 3 |
| Circuito | colunas = size (4 a 7), linhas = size-1 (3 a 6), curvas do caminho = length-1 (1 a cols-1), folga de giros = 2 × attempts | 5×4, 3 curvas, giros = necessários + 6 |
| Senha | **tabela própria por delta** (`PASSWORD_ROWS` em `minigames.js`, ver "Senha refeita"): palavras, letras, chutes errados permitidos e as alavancas de pista | 12 palavras de 6 letras; o 2º erro perde |
| Rastreio | acertos seguidos = length-1 (2 a 5, no máximo o que cabe em 80% do tempo no pior caso de espera), faixa = 0,30 - 0,03 × size (0,08 a 0,26), sinal = 0,35 + 0,05 × size trilhas/s, tentativas = attempts | 3 acertos, faixa 15%, 0,6 trilha/s, 3 tentativas |

`resultAttempts`: o card continua dizendo "usou N de M tentativa(s)" com M = `difficulty.attempts`; nos jogos com outro orçamento (giros, chutes) as falhas entram na proporção do orçamento do jogo, mais 1 se venceu (na Sequência é exatamente o de antes).

### Regras de cada jogo
- **Circuito** (prancha: "Fluxo"). Peças reta, curva e T (T só de enfeite). Entrada à esquerda de uma linha, saída à direita de outra. **Jogada:** clicar numa peça a gira 90° à direita e **gasta um giro** (qualquer peça, inclusive fora do caminho). Ligar a entrada à saída (busca em largura a partir da entrada; as peças que já recebem corrente ficam verdes) vence, mesmo na última jogada. Zerar os giros sem ligar = falha "tentativas". Solúvel por construção: o gerador planta um caminho (colunas com subida/descida sorteadas, sem repetir casa), põe retas/curvas e embaralha só o caminho; giros = soma do que o caminho pede + folga; nunca começa ligado. Mágica: "Canais de mana", fonte e selo, peças douradas.
- **Senha** (prancha: "Palavra de comando"; refeita na 1.130.0, ver "Senha refeita (1.130.0)" no fim): terminal estilo Fallout com palavras escondidas no lixo.
- **Rastreio** (prancha: "Sintonia"). O sinal é uma onda triangular (vai e volta) a `speed` trilhas por segundo, contada desde que a janela abriu (`performance.now`). **Jogada:** travar (Espaço ou o botão) no instante; dentro da faixa é um acerto, e os acertos precisam ser **seguidos**; fora da faixa a sequência zera e **gasta uma tentativa**. A faixa muda de lugar a cada trava (lista de centros sorteada pela semente). Vencer = `hits` acertos seguidos; tentativas zeradas = falha. Solúvel por construção: toda faixa fica inteira dentro da trilha e o sinal passa por todo ponto a cada meio ciclo (`perfectLockTime`). Mágica: "Fio de mana", dourado.
- **Sorteado:** `drawMinigame("random", seed)` com a semente do uso (`plan.seed`), um dos quatro.

### Decisões que a prancha não cobria
- A prancha mostra "giros 9" no Circuito, "chutes 2/4" na Senha e "acertos 1/3" no Rastreio; o contador do topo mostra o que resta (`giros 9/12`, `chutes 3/4`, `tentativas 2/3`) e o Rastreio mostra os acertos numa linha própria acima da trilha.
- A prancha usa palavras (FALCAO) na Senha; na 1.128.0 fizemos dígitos/hexadecimais e glifos, e na 1.130.0 voltamos às palavras (terminal), com glifos na pele mágica.
- Rastreio: a prancha não diz o que custa errar; escolhemos zerar a sequência e gastar uma tentativa (o contador de tentativas é o do quadro comum).
- O Circuito não tem "recomeçar" (não existe estado limpo a que voltar sem gastar giros); só a Sequência tem o botão.
- O jogador pode ter a tecla Espaço capturada enquanto a janela do Rastreio está aberta (captura no documento, removida ao fechar).
- A semente não vai ao Mestre: o card mostra o jogo que rodou (o cliente de quem invade diz, como no resto do resultado).

### Limites
Nada disto foi testado num Foundry real (só as regras puras têm teste); a sensação do Rastreio (faixa, velocidade) e a folga do Circuito são os números a conferir na mesa.

## Consertos da sessão 17 (1.128.1)

- Circuito mágico (Canais de mana) com fios dourados (`tileSvg` recebe a pele); a dica diz "Entrada à esquerda, saída à direita" sem repetir o rótulo.
- Card do Circuito: "usou N de M" conta só os giros **além** dos que o caminho precisa (`resultAttempts`); a vitória perfeita mostra 1.
- (Resolvido na 1.130.0) A Senha antiga nunca se perdia por chutes; a nova perde (ver a simulação em "Senha refeita").

## Lote 3 (1.129.0): Região Terminal · Selo e o Hackear de nave

Prancha 5 do design (`temp/design-invasao/Terminal.dc.html`) e prancha 6 (falha). **Manifesto mudou: `system.json` ganhou `nihilityTerminal` e `nihilitySelo` em `documentTypes.RegionBehavior`; é preciso reiniciar o Foundry (fechar e abrir o programa), não basta recarregar o mundo.**

### Arquivos
- `invasion/terminal-rules.js` (puro, `test/invasion-terminal.test.mjs`): `normalizeTerminal`, `terminalMinigame`, `distanceToArea`/`pointSegmentDistance` (distância à borda da Região, 0 dentro), `terminalReachFor`/`terminalInReach`, `revealingDetectionRange`/`terminalVisibleTo` (escondido), `terminalTargetFit`/`terminalChoiceList` (a lista de alvos), `successPlan` (o que o sucesso faz, como dados), `doorStateFor`, `lightsPlan`, `terminalFloatText`, `alarmPlan`, `terminalIssues` (Validar Mundo), `boundsCenter`.
- `invasion/terminal.js` (lado Foundry): os dois comportamentos (`defineBehavior(version)`), `terminalCandidatesFor`/`pickInvasionTarget` (a escolha), `planTerminalInvasion`, `applyTerminalSuccess`/`terminalAlarm` (Mestre), o relay `invasionTerminal`, `flipSpecialCard`, `sceneTerminalIssues`, o texto sobre a Região e os avisos de Diário/câmera (`registerTerminals`, chamado por `registerInvasion` no `init`).
- `invasion/ship-hack.js`: o Hackear de nave pelo minigame.

### Os dois comportamentos de Região
`nihilityTerminal` (tecnológico, ícone terminal) e `nihilitySelo` (mágico) têm o MESMO esquema, só mudam rótulo e versão. Campos: `level` (Firewall / Proteção arcana, a defesa; entra na tabela de dificuldade contra o nível da Habilidade como a de um Ator), `minigame` (o do programa, um dos quatro ou o Sorteado), `hidden`, `reach` (m, padrão 2; vale só se a Habilidade não tem alcance), e o que o sucesso faz: `doorWall` + `doorAction` (abrir/fechar/trancar uma Parede-porta, ou **todas as portas dentro da Região**: valor `__region`), `trapRegion` (desliga os comportamentos de Armadilha de outra Região da cena), `lights` (apagar/acender as luzes da cena ou só dentro da Região), `journal` (um Diário: os donos de quem invadiu passam a Observador e o Diário abre na tela deles), `cameraToken` (um Token da cena: a tela dos donos de quem invadiu vai até ele e dá ping) e `note` (só no card do Mestre). Falha: `alarmText` e `alarmTrapRegion` (uma Região com Armadilha que o alarme **arma**, isto é, liga). Na ficha do comportamento os campos de porta, Armadilha, câmera e Diário viram listas da cena (hook `renderRegionBehaviorConfig`); o valor atual fica na lista mesmo se a coisa sumiu ("não existe mais").

### Alvo e fluxo
- Um programa com `invasion.target` "terminal" ou "both" escolhe um Terminal/Selo no `useTargeted` (`pickInvasionTarget`, antes do seletor de Ator). Só entram os do tipo certo (Terminal para a versão tecnológica, Selo para a mágica), dentro do alcance (alcance da Habilidade, senão o `reach` do Terminal, senão 2 m, medido do centro do Token à **borda** da Região) e visíveis. Sem nenhum ao alcance: alvo "terminal" recusa sem gastar; alvo "both" cai no seletor de Ator. Com os dois disponíveis, o diálogo traz "Um Ator (escolher a seguir)".
- O alvo viaja como `options.invasionTerminal = {regionUuid, behaviorId}` (em `COPIED_OPTION_KEYS`, para o Preparo). `checkInvasionTarget` o planeja (`planTerminalInvasion`, antes de pagar) e `invasionGate` joga o minigame; **para um Terminal o uso acaba no gate** (`stopUse(true)`): não há Ator onde cair os efeitos da Skill, o que o sucesso faz é o do Terminal (feito pelo Mestre). O XP por uso e a mensagem de "usou" não contam nesse caso.
- O minigame é o do Terminal; se ele está em "O do programa", vale o do software.
- Relay `invasionTerminal` (em `RELAY_ACTION_NAMES`): payload `{invaderUuid, regionUuid, behaviorId, skillId, subSkillIndex, useId, result}`. O Mestre exige dono de quem invade, resolve Região, comportamento, Skill e programa **pela cena e pelas fichas**, refaz o encaixe de tipo, **confere o alcance de novo** pelo Token do Ator na cena da Região (tolerância de 1 m), recalcula a dificuldade, limpa o resultado e só então executa o sucesso (`applyTerminalSuccess`, cada passo falha sozinho) e posta o card com as linhas do que aconteceu.
- Card: `invasionCard` ganhou `kind` ("terminal" | "ship" | ausente = Ator), `regionUuid`, `behaviorId`, `moduleId`, `extraLines`. **Alarme** no card de um Terminal = `terminalAlarm`: aviso na tela para todos (Voz do Mundo para todos os usuários ativos, texto do Terminal ou um padrão), "Terminal: alarme!" sobre a Região e a Armadilha ligada armada. Os outros botões são os de sempre (sem "Deck travado"/"Curto" quando o card não tem placa). **Virar resultado:** falha → sucesso executa o que o Terminal faz agora; sucesso → falha só marca (o que já aconteceu continua; não há Desfazer).

### Escondido e Detecção
`hidden` tira o Terminal/Selo da lista de alvos, exceto para o Mestre e para quem tem **Visão verdadeira ou Sentir tudo** ao alcance (modos de detecção `seeAll`/`senseAll` do Token, que são os sentidos que o sistema já tem). Não existe um sentido "Detecção de [energia]" próprio; este é o equivalente barato (o Mestre também deve deixar a visibilidade da Região só para ele). Não há "descoberto" gravado: quem deixou de detectar deixa de ver.

### O que a mesa vê
Texto flutuante sobre a Região (centro da caixa dos polígonos): "Terminal: aberto" / "Selo quebrado" no sucesso, "Terminal: acesso negado" / "Selo resistiu" na falha, "Terminal: alarme!" no Alarme. Aviso leve por socket (`terminalFx`), conferido no receptor (vocabulário fixo; Diário e câmera só para os usuários que o aviso nomeia, e o Diário só abre se o usuário já é Observador). A porta mexe pelo próprio Foundry (a animação da porta é a dele). O relógio "Invasão 0:23" sobre quem invade é o de sempre.

### Hackear de nave (Abordagem F2) pelo minigame
Só com `invasionTech` ligada (desligada, o Hackear é o de antes). Quem hackeia (jogador) joga o minigame (Sorteado) na própria tela antes de o pedido sair; o resultado vai no payload `hackResult` do `boardingAction`. O Mestre (`shipHackGate`, dentro do relay) recalcula a dificuldade: **sucesso** → segue o card de pedido de sempre (Aprovar/Recusar); **falha** → card de falha da Invasão (Alarme à nave, Choque no abordador, Eu narro) e o pedido **não** é criado; sem `hackResult` o relay recusa ("jogue o minigame do Hackear primeiro"). O Mestre que aperta o botão não joga. "Virar" um card de Hackear falho cria o card de pedido.
- **Firewall da nave:** campo simples `system.firewall` (inteiro ≥ 0) no modelo de Nave/Veículo, editável **só pelo Mestre** num bloco "Firewall (Invasão)" no topo da aba Sistemas (só com a Invasão tecnológica ligada). Defesa 0 = "muito fácil". `invasionDefenseOf` de Nave/Veículo lê esse campo (contra a mágica, 0), o que também vale para um software de Invasão que mire a nave como Ator. O nível de quem hackeia é fixo em 1 (`HACK_LEVEL`): Hackear não é uma Habilidade de programa.

### Decisões que a especificação não cobria
- Câmera: o equivalente simples é levar a tela de quem invade (donos do invasor) ao Token escolhido e dar um ping; não abre a visão de outro Token (isso é o `scry`, mais pesado).
- Sem o botão "Invadir" no HUD do Token da prancha: o jogador invade pelo software (Habilidade) como em qualquer alvo; sem programa, ninguém invade.
- "Quem pode tentar" virou o `reach` do Terminal (alcance padrão quando a Habilidade não tem o próprio).
- Armadilha do alarme: "armar" (ligar) é o que o alarme faz com ela; disparar numa pessoa exigiria um Token.
- Firewall de nave por campo, não por Módulo (um Módulo de Firewall pode vir depois).

### Limites conhecidos
Um Terminal com Preparo (upload) executa o sucesso no começo do upload, não no fim; sem XP por uso contra Terminal; polígonos com buraco contam como cheios na medida de distância; a Região precisa estar na cena aberta de quem invade; o Terminal escondido não tem "descoberto" persistente; nada disto foi testado num Foundry real (só as regras puras têm teste).

## Consertos da sessão 18 (1.129.1)

- Nomes dos comportamentos de Região nos dois idiomas (`TYPES.RegionBehavior.nihilityTerminal/nihilitySelo/nihilityAboard`): a lista do Foundry mostrava o id cru. O `check.mjs` agora exige o nome em todo idioma para todo tipo registrado.
- O relay `invasionTerminal` confere também o **escondido** (`terminalVisibleTo` com a Detecção do Token de quem invade), não só o alcance.
- Abordagem: o card recusado dizia "Recusado. Recusado."; o Mestre que aperta Hackear/Desligar não recebe mais "Pedido enviado ao Mestre".
- Em aberto (pequenos): card virado mostra "sobrou 0:00 … usou 0 de 3"; o Alarme pela Voz do Mundo traz o rodapé "Mensagem privada"; um uso contra Terminal ainda posta "usou X" com Desfazer uso; a lista "o que invadir?" usa o nome da Região, não o do comportamento. Mesmo modelo de confiança do lote 1: o resultado do minigame (`result`, `hackResult`) vem do cliente de quem invade.
- **Nível de quem hackeia uma nave (dono, 28/11):** o da melhor Habilidade de Invasão tecnológica instalada na ficha (`hackerLevel`, `hackerLevelFrom` pura), ou 1 sem nenhuma; vale no cliente (minigame) e no Mestre (`shipHackGate` recalcula com a ficha).

## Senha refeita (1.130.0, decisão do dono 28/11: terminal estilo Fallout com o bônus dos colchetes)

A Senha de 1.128.0 era fácil demais (a lista riscava sozinha o impossível e o gerador garantia vitória: 0% de derrota até "difícil"). Agora (`invasion/password-rules.js`, puro, `test/invasion-minigames.test.mjs`):
- **A tela.** Linhas de 28 caracteres de "lixo" (tecnológica: pontuação; mágica: sinais soltos) com 10 a 16 **palavras-código** no meio (no máximo 2 por linha). Uma é a senha, sempre entre elas; as palavras são todas distintas. Clicar numa palavra é um **chute**. O único retorno é a **semelhança** ("3 de 6 letras certas": a mesma letra na mesma posição, `likeness`). **Nada é riscado sozinho**; o histórico de chutes (palavra + semelhança) fica à vista abaixo do terminal; uma palavra chutada fica riscada e não se chuta de novo.
- **Palavras.** `WORDS` por tamanho 5 a 8 (de 41 a 51 por tamanho, pt-BR sem acento em maiúsculas), a senha é uma sorteada e entre 0 e 40% das outras são "pistas" (parecidas com ela, ao menos 1 letra no lugar). Pele mágica: cada letra vira um glifo rúnico (`GLYPH_ALPHABET`, A-Z 1 para 1), "nomes verdadeiros"; a semelhança é idêntica. Sem garantia de vitória por construção: só que a senha está na lista e que a semelhança a distingue (só ela tem semelhança = tamanho).
- **Bônus dos colchetes.** Pares `[ ]`, `( )`, `{ }`, `< >` num trecho de lixo da **mesma linha**, em volta de lixo puro (2 ou mais símbolos entre as pontas; o par nunca atravessa uma palavra). 2 a 5 pares por tela (`round(palavras/3)`). Cada par vale uma vez. Efeito sorteado na geração (semente): 75% **tira uma palavra errada** (nunca a senha, nem uma já chutada; vira pontos), 25% **devolve um chute gasto**. Sem chute para devolver, tira uma palavra no lugar; sem palavra errada para tirar, o par se perde ("empty"). O par não gasta chute. Jogada `{type:"bracket", id}`; tira-palavra sorteia por semente + estado (determinístico).
- **Chutes.** `chutes` = quantos chutes **errados** a partida aguenta; o que acerta não gasta (o número do dono conta o chute que acerta, então fácil 5 = 4 errados). Estourou = derrota; o contador do topo mostra "chutes 3/3", e o card diz "usou N de M" como nos outros jogos. `refunds` (chutes devolvidos) abate dos erros.
- **Dificuldade** (`PASSWORD_ROWS`, índice = delta da defesa contra o nível, -3 a 3; fora disso fica na ponta). `spread` (0 a 1) escolhe palavras que não dividem letras entre si e `loner` faz da senha a palavra mais solitária: pistas fracas = mais difícil. Perda simulada de quem joga bem (escolhe ao acaso uma palavra coerente com todas as semelhanças e **ignora os colchetes**; 20 mil partidas por linha):

| delta | palavras x letras | erros que derrubam (o N-ésimo erro perde) | spread / pistas / solitária | perde (acaso) |
|---|---|---|---|---|
| -3 (muito fácil) | 10 x 5 | 4 | 0 / 40% / não | 3,0% |
| -2 (fácil) | 10 x 5 | 3 | 0 / 40% / não | 21,2% |
| -1 (fácil) | 11 x 5 | 3 | 0 / 40% / não | 24,3% |
| 0 (médio) | 12 x 6 | 2 | 0 / 40% / não | 64,9% |
| 1 (difícil) | 13 x 6 | 2 | 0,3 / 40% / não | 67,6% |
| 2 (difícil) | 14 x 7 | 2 | 0,7 / 20% / sim | 76,2% |
| 3 (muito difícil) | 16 x 8 | 2 | 1 / 0% / sim | 78,9% |

**Dono (03/12): mais difícil.** A coluna "perde" é de um jogador simulado que escolhe ao acaso entre as palavras ainda possíveis e ignora os colchetes; uma pessoa pensando e usando os colchetes perde bem menos. Por isso cada linha perdeu um erro permitido.

  Decisão tomada: a sugestão do dono para o muito difícil (3 chutes) vira **3 errados** (4 chutes no sentido dele), porque com 2 errados quem joga bem perde ~70% mesmo com as pistas mais fracas; e as pistas fracas (`spread`/`loner`) é que levam o muito difícil à faixa de 40 a 60%. O jogador que usa os colchetes se sai melhor que a simulação.
- A janela (`apps/invasion-minigame.js`, `.hbs`, `styles/21-invasion.css`): o terminal é um bloco monoespaçado (`.inv-term`, uma `div` por linha com `white-space: pre`), palavras e pares são `<button>` em linha com altura livre e cor explícita; a ajuda e o contador vêm de `gameCopy`. Casco, relógio, Desistir/Esc, broadcast e o card não mudaram.
- Ao mexer: o `minigameParams("password", d)` lê `d.delta` (não mais `size/length/attempts`); uma palavra nova vai em `WORDS` no tamanho certo (o teste confere tamanho, maiúsculas e unicidade) e a tabela muda em `PASSWORD_ROWS` (rode a simulação: um script que joga "palavra coerente ao acaso" por linha).

**Sessão 19 (03/12):** no jogo, `chutes` = o número do erro que derruba (médio 2 = o **segundo** erro perde; o contador mostra "chutes 2/2" e cai a cada erro). A simulação e a tabela acima já mediam isso. Um "jogador que raciocina" (colchetes primeiro, só palavras coerentes) venceu **6 de 12** partidas médias com cliques reais. Pequeno, em aberto: vitória com 1 erro aparece como "usou 3 de 3" (escala do card); o uso contra Terminal posta "usou X" no chat.
