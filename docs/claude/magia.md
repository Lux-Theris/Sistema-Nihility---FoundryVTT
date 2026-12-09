# Sistema de Magia (circuitos e runas)

Desenho completo em `temp/plano-magia.md` (não editar; mockup aprovado) e decisões posteriores em `temp/magia-preparacao.md` (**o mais novo vence** quando os dois discordam). Este arquivo diz só o que **existe no código** e o que vem depois.

## O que existe (1.131.0, Lote 0 enxuto: tudo puro, sem tela)

Nada aparece no mundo. As chaves abaixo nascem **desligadas** e aparecem em Módulos do Sistema com a frase "Em desenvolvimento".

| Chave (`FEATURES`) | O que será |
|---|---|
| `circuits` | geral dos circuitos (pai das duas peles) |
| `magicCircuits` (filha) | círculo mágico, grimório, runas conhecidas |
| `techCircuits` (filha) | placa de circuito e programas |
| `affinity` | Afinidade elemental (Lote 10, **feita na 1.137.0**: ver "Afinidade (1.137.0)" abaixo) |
| `workTime` | Trabalho e tempo (Lote 3) |

Ficaram de fora, de propósito, `crafting` (forja/engenharia), `illusions` e as subchaves ritual/encantamento: o plano enxuto ainda não precisa delas (cada lote registra a sua).

`module/magic/` (nenhum arquivo importa o Foundry nem `config.js`; os catálogos entram por parâmetro):

| Arquivo | O quê |
|---|---|
| `circuit-seed.js` | semente do mundo (`generateSeed`, `resolveWorldSeed`), hash e RNG determinísticos, **glifos reais** (1.136.0): `assignGlyphs(seed, keys, {fixed, attempts})` distribui o conjunto `glyph-pool.js` por grupo (`glyphGroupOf`: elemento → alquímicos/astrológicos, controle e forma → matemáticos, o resto → Futhark/Ogham), `glyphByChar`; ver "Glifos reais" abaixo |
| `glyph-pool.js` | dado GERADO (não editar): `GLYPH_POOL` = `{char, group, path}`, `path` = contorno preenchido numa caixa 24 × 32; `fonts-OFL.txt` ao lado é a licença das fontes |
| `rune-rules.js` | `buildRuneCatalog({seed, elements, conditions, effectTargets, effectLabels, structures, gmRunes, overrides})`: um catálogo só, cada runa com `id` estável (`element:fire`, `condition:poison`, `effect:heal`, `structure:stone-wall`, `form:circle`, `control:repeat`, `gm:juramento`), nome **mágico** e **técnico**, significado, grupo de origem, `everyoneKnows`, glifo, `supported` (se o compilador sabe escrever). `sanitizeGmRunes` = o formato guardado das runas do Mestre (compilam como parte Livre com o texto pronto) |
| `circuit-rules.js` | o grafo: nós `{uid, rune, params, x, y}` e ligações `{from, to}`; tudo imutável (`addNode`, `removeNode`, `connect`, `disconnect`, `setParam`, `moveNode`), recusa segunda Ignição, ligação em si, repetida, entrada na Ignição e ciclos (repetir é a runa Repetir). Número liga-se a uma runa em qualquer direção. Sub-círculos (`addSubCircuit`, `subAsCircuit`, `replaceSubCircuit`): viram Sub-Skills, sem aninhar. `circuitSignature` = a "forma lógica" (ignora posição e uid) para a aprovação por circuito |
| `circuit-compiler.js` | `compileCircuit(circuit, catalog, ctx)` -> `{ok, mechanic, errors, warnings, freeParts}`; **uma direção só** (não há tradutor de volta) |
| `circuit-complexity.js` | `circuitComplexity` (peso das runas + ramos, × Repetir) e `skillComplexity(basico, tier, nivel)` com Tier ×5/×10/×30/×100 (Racial = Normal) e `1 + 0,1 × (nível − 1)`; todo número é parâmetro (`DEFAULT_COMPLEXITY_TUNING`, vão para as Regras desta mesa) |
| `circuit-validator.js` | `validateCircuit` -> erros e avisos em pt-BR (nó solto, Número solto, sem alvo, Repetir sem limite, runa desconhecida de quem lança, acima da capacidade, partes Livres) e o veredito `ok`/`check`/`broken` (`verdictText`: "Pode aprovar" / "Confira N pontos" / "Não funciona como está") |
| `circle-spec.js` | `circleSpec`: só os **dados** do círculo (centro, polígono, vértices, anéis, tracejado, selos, anel externo); o SVG é do Lote 4 |
| `rune-coverage.js` | o teste de cobertura (abaixo) |

### O que o compilador escreve

Dano (`effectType damage`, `damageFormula` por Número ou fórmula, `damageElements`, `scalingAttribute`/`isMagicDamage` na natureza mágica, `isAbsoluteDamage`), Efeito temporário (`effects[]` com `id` estável `fx-<uid do nó>`, `target`, `amount`, `amountMode`, `durationRounds`, `periodic`, `pushDirection`, `drain`, `chance`, `piercesCondition`, `conditionId`, `onlyIf`), Estrutura (`structureId`, `structurePlace`), forma (`targetType`, `areaShape`, `areaDistance`, `areaAngle`, `areaOrigin`, `areaAffects`, `zoneRounds`), `range`, `cost` (runa Mana, ou o custo sugerido passado em `ctx.suggestCost`), `strikes` (Repetir 1 a 10), `hasUpkeep`/`upkeepCost` (Enquanto), `onlyIf` (Se, da Skill inteira ou de um efeito), `subSkills` (uid estável) e `combined`; natureza vira `isMagic`/`isTech`/`magicTag`; `variableMana` sempre ligado.

Alvos de Efeito que compilam: os 8 atributos de combate, `hp`, `energy`, `heal`, `restoreEnergy`, `shield`, `movement`, `push`. Os outros alvos viram runa (catálogo derivado), mas **compilam num erro `unsupportedRune`**, nunca numa exceção. Dano e Efeitos no mesmo círculo compilam numa **só Skill de dano com `effects[]`** (1.132.0; o erro `damageAndEffects` não existe mais). Os Efeitos caem no Aplicar do dano (ver `skills.md`, "Dano que também aplica Efeitos"); `push`/Espaço/Cria superfície não saem por aí e dão o aviso `damageEffectNoMap` (ponha-os num sub-círculo com Combinada). Um Se que protege o dano vale para a Skill inteira; um Se só sobre um efeito fica no efeito.

### O teste de cobertura (a regra que vale daqui para a frente)

`test/circuits.test.mjs` lê `usageFields()`, `skillMechanicsFields()` e `effectEntrySchema()` de `data/item-models.js` e **falha se um campo novo não estiver** em `MECHANIC_FIELD_RUNES` (tem runa) **ou** em `MECHANIC_FIELDS_WITHOUT_RUNE` (sem runa, com motivo `estado:`/`identidade:`/`decisão:`/`pendente:`), com as listas gêmeas para o Efeito, todo em `module/magic/rune-coverage.js`. Também confere que o compilador escreve de fato cada campo "coberto" e que a mecânica compilada bate com o schema (tipos, inteiros, min/max, `choices`). Quem criar um campo de Skill decide, na hora, se ele vira runa. Os campos de `GRANTED_MECHANIC_FIELDS` (agora exportada de `skill-snapshot.js`) também precisam estar decididos.

**Lista "sem runa" hoje** (resumo): estado (`active`, `investRatio`, `activeTargetUuid`, `markFactor`, `cooldownRemaining`); identidade (`uid`, `name`, `description`); decisão do dono (`tier`/`level` do circuito, `variableMana`, natureza, `engineering`, `cooldown` sem runa de Recarga, Predação, Rerrolar, Forma, Resistência, `animationPath`); pendentes (`prepTurns`, `weaponStrike`, `lifeSteal`, a Corrente, `structureRegen`, `structureFollows`, `zoneDarkens`, `endsWhenTargetFalls`, `intruderRule`, `damageScale`, `areaPerLevel`…) e a maior parte dos campos de Efeito (Espaço, Tempo, Sorte, Refletir, Escudo mantido, luz…).

## Decisões do dono que já valem aqui

- **Um catálogo só**, nome mágico e técnico por runa (26, A1). Tecnologia = o mesmo motor, outra pele.
- **Runa e Skill são coisas diferentes** (26/11): nenhuma Skill concede runa sozinha; pacotes de runas para o Mestre dar continuam possíveis.
- **Lote 0 numa direção** (26/11): só o compilador grafo -> mecânica; **o tradutor de volta ainda não existe** (e com ele o teste de ida e volta e os Circuitos-modelo, que dependiam dele).
- Runa do Mestre = texto fixo que compila como parte Livre; elemento novo em Tipos de Dano ganha runa e glifo sozinho.
- Complexidade por Tier ×5/×10/×30/×100 mais um tanto por nível; números nas Regras desta mesa quando houver tela.
- Afinidade (técnica, feita na 1.137.0): desconta só o que se **paga**, a força `r` é calculada sobre o custo **sem** desconto, piso de 1 de Mana.
- Chances novas só entram com chave estável (`effects[].id`, `subSkills[].uid`); o compilador já deriva o id do efeito do uid do nó, então recompilar não perde os pontos de chance.

## Glifos reais (1.136.0)

Decisão do dono (04/12): o desenho de uma runa é um **símbolo de verdade**, não um traço procedural. O gerador de traços (grade 3×4) saiu.

- **Fonte dos desenhos:** Noto Sans Runic, Ogham, Symbols, Symbols 2 e Math (SIL Open Font License 1.1; texto em `module/magic/fonts-OFL.txt`, aviso de copyright no cabeçalho de `glyph-pool.js`). Só os **contornos** foram convertidos em dados de caminho SVG (`fill`, sem traço): nenhuma fonte é carregada em tempo de execução, então o círculo no mapa (textura SVG) e o card funcionam.
- **Grupos do conjunto** (≈358 símbolos): `element` ≈111 (alquímicos 🜂🜄🜁🜃… e astrológicos ☉☽♂♀…), `math` ≈143 (∞ ∑ ∏ ∫ ∂ ∇ √ ∴ ∵ ⊕ ⊗ ⊙ ∅ ≡ ≈ ∝ ∀ ∃ ⊥ ∠ △ ◇ …), `rune` ≈104 (Futhark antigo e novo, medievais, Ogham). Contornos complexos demais (siglas alquímicas) ou achatados demais ficam de fora.
- **Quem sorteia de onde** (`glyphGroupOf(runeId)`): `element:*` → element; `control:*` e `form:*` → math; `condition`, `effect`, `structure`, `gm` → rune. Grupo esgotado (Mestre com centenas de runas): sobra de qualquer grupo.
- **Sorteio:** a lista de cada grupo é embaralhada pela semente; cada chave tem um ponto preferido (hash de semente + chave) e toma o próximo livre. Mesma semente, mesmo alfabeto; semente nova, outro. "Redesenhar" (`glyphAttempt`) muda o ponto de partida na mesma lista.
- **Guardado:** o que o mundo guarda é o **caractere** (`overrides[id].glyph` = `"∞"`), nunca o caminho. `rune.glyph` no catálogo é o item do conjunto `{char, group, path}`.
- **Onde aparece:** com **selo** (`ring: true`: anel com marcas, símbolo dourado) na paleta, no Catálogo de runas e nos chips da aba Magia; **sem selo** dentro dos nós do Círculo, nas linhas da Lista e no anel externo do círculo mágico (já são redondos).
- **Mudou o alfabeto → telas abertas:** as settings `magicSeed`/`magicGmRunes`/`magicRuneOverrides`/`circuitApprovals` disparam `nihilityMagicChanged` em todos os clientes; o editor redesenha todas as partes (antes só a lateral, bug B2), as fichas redesenham a aba Magia e os cards de chat com círculo são redesenhados a partir do catálogo atual.
- **Regenerar o conjunto:** `node scripts/build-glyph-pool.mjs <pasta-das-fontes>` (zero dependências, leitor de TrueType próprio: cmap 4/12, glyf simples e compostos, curvas quadráticas). Reescreve `glyph-pool.js` e copia a OFL. Não roda no `check.mjs`; o arquivo gerado é versionado. Trocar os caracteres escolhidos muda o alfabeto de mundos existentes.
- **Limite:** o símbolo preenchido não tem a espessura uniforme dos antigos traços (cada fonte tem o seu peso); símbolos largos (∞, ≫) saem menores no selo que os altos.

## Armadilhas e limites conhecidos

- Glifo: duas runas nunca dividem o mesmo caractere. A posição preferida de cada chave vem do hash (semente + chave), e as chaves são tratadas em ordem alfabética: acrescentar uma runa só empurra outra quando as duas caem no mesmo ponto da lista do grupo (raro). A saída é o glifo **travado** pelo Mestre (`overrides[id].glyph` = o **caractere**, ex. `"🜂"`; objeto antigo é ignorado).
- O `Se` só protege o que vem **depois** dele no fluxo; a Forma e os parâmetros (Alcance, Área, Mana…) nunca ficam atrás de um Se. Um `Se` que cobre só parte do dano dá o erro `ifPartial`.
- Uma Condição "pura" compila como efeito de `hp` com `amount` 0 (a Condição nomeada faz o trabalho); confirmar no Foundry se o uso aceita.
- A semente do mundo (`magicSeed`) é gravada desde o Lote 4a (ver abaixo). Glossário, Regras desta mesa e Validar Mundo (grimórios com runa que sumiu do catálogo) já falam dos círculos.

## O que vem depois (ordem enxuta de `temp/magia-preparacao.md`, seção 7)

1. **Lote 4a feito na 1.134.0** (editor com modo lista, aba Magia, grimório, aprovação, runas conhecidas) e **Lote 4b feito na 1.135.0** (lançar, Infundir, erro em execução, círculo no mapa, NPC mago; ver abaixo). Antes deles, **Mente mínima (1.133.0)**.
2. Marco: **primeira magia jogável** (uma só sessão de teste com um mago: Mente + editor + aprovação + lançar + erro + NPC mago; ver o roteiro 1.135.0).
3. Depois (a afinidade, Lote 10, já saiu na 1.137.0): Encantamento, pergaminho, ritual/Colaboração, ilusões (3 tipos), Trabalho (Lote 3) quando precisar.
4. O **tradutor de volta** (mecânica -> grafo) só entra se o dono pedir (é ele que sustenta os Circuitos-modelo e a repetição -> Skill ao contrário).

## Encantamento de arma (1.138.0)

- Com **Circuitos mágicos** ligados, a Skill de fábrica **Encantamento** permite gravar um encanto permanente numa arma individual do inventário. No editor, **Fixação** troca a runa inicial sem desfazer as ligações. Ligue **Ferir** (com fórmula ou Número) e um único elemento, como Fogo. A runa Mana pode definir o custo. Envie o desenho para aprovação e use **Encantar** no editor, na aba Magia ou no grimório.
- Fora de combate, escolha uma arma livre, infunda ao menos o custo do circuito e registre o tempo de trabalho combinado com o Mestre. O relay `weaponEnchantment` confere a aprovação, a arma e a reserva do personagem antes de gravar. O valor investido dividido pelo custo multiplica o dano extra.
- A arma mostra o encanto na própria ficha. Contra Personagem, o dano extra tem dados, elemento e Defesa Mágica próprios, usa as resistências e afinidade do alvo e entra no mesmo card de Aplicar/Desfazer. A Antimagia suprime a parcela extra. A arma encantada fica fora de pilhas.
- Este lote cobre um encantamento permanente de dano elemental por arma. Temporários, tolerância/desencantar, Desgaste mental da gravação, escopo de armaduras e dano extra contra naves ou em disparos absolutos ficam para outros lotes.

## Mente mínima (1.133.0): o Desgaste mental

Bloco `mentalStrain` ("Desgaste mental", grupo Personagem, **desligado por padrão**). Desligado: sem Desgaste, sem recusa, sem frase, sem painel; **nada salvo é apagado** (o `system.mind.strain` e o efeito "Desgaste mental" ficam como estão; o Mestre encerra o efeito pela janela Efeitos). Os números são **opções do bloco** (`FEATURES.mentalStrain.options`, lidas por `getMindTuning()`): `mindMagicFactor` 2, `mindManipulationFactor` 10, `mindCapacityFloor` 10, `mindWeightPercent` 30, `mindStrainFactor` 0,5, `mindRecoveryHours` 3, `mindTechPercent` 50.

### Decisões do dono (final)

- **Capacidade** = Magia **base** (`attributes.combat.magic.total`, sem o Desgaste) × 2 + nível da Manipulação de Mana (`manipulationLevelOf`) × 10.
- **Peso** de uma Habilidade pronta = 30% do tamanho, o tamanho sendo o **custo sugerido** (`suggestSkillCost`, mesmo contexto do editor; sem sugestão, o Custo escrito). `useWeight({kind: "circuit"})` já existe e devolve a complexidade inteira (circuito desenhado na hora; ainda não se lança).
- **p = peso ÷ capacidade; Desgaste por uso = F × capacidade × p²** (F = 0,5). O quadrado é o ponto: 1% cem vezes cansa muito menos que 70% dez vezes (teste).
- O Desgaste **tira da capacidade que sobra** (disponível = capacidade − Desgaste − o que as Ativas seguram) e **enfraquece a Magia**: um só Active Effect "Desgaste mental" em `system.attributes.combat.magic.buffDelta` (ADD negativo, proporcional a Desgaste ÷ capacidade; no limite a Magia vai a 0). `buffDelta` nunca entra na Vida/Mana máximas. Criado por `buildEffectChanges`/`createActiveEffects`, reescrito (nunca empilha; cópias a mais são apagadas), sem duração, flag `mentalStrain`.
- **Recuperação (dono, 04/12: "100% desgastado leva algumas horas"):** a mente volta do Desgaste cheio em **`mindRecoveryHours` horas de jogo (padrão 3)**, no mesmo ritmo em combate e fora dele: por rodada cai capacidade × 6 s ÷ (horas × 3600), `strainDecayPerRound` (no passo `mentalStrain` do início do turno de quem tem Desgaste, depois de `upkeepDrain`); **fora de combate** cai com o tempo do mundo (hook `updateWorldTime`, o mesmo ritmo, uma rodada a cada `CONFIG.time.roundTime`, 6 s; quem está em combate começado é pulado, o Foundry já conta as rodadas dele); **o Descanso zera** (`applyRest`, curto e completo).
- **Ativas** (`collectActiveUpkeepSources`) **seguram** o peso delas enquanto ligadas (reduz o disponível) e **somam Desgaste a cada rodada** com a mesma fórmula, no passo de turno.
- **Quem conta** (`strainSourceFactor`, pura): mágico (`isMagicUse`) 100%; **tecnologia só de implante**, a 50%: programa numa placa que mora num implante instalado (ref `<parte>~<uid>`) ou num Item implante, e qualquer Habilidade concedida por implante/prótese (`grantedBySource` = `<parte>:<n>` de Parte do Corpo, ou Item com `implant.enabled`; `grantSourceIsImplant`). Placa fora do corpo, Skill física não mágica e o corpo nativo da Espécie não contam. O 50% multiplica o **peso** (então o Desgaste cai a um quarto, pelo quadrado).
- **Limite:** Desgaste ≥ capacidade e nada que conta se usa (passo `checkMindLimitStep`, ANTES de pagar, como `checkReviveTarget`; aviso e nada gasto). O **card sussurrado ao Mestre** "X chegou ao limite da mente" (Desmaiar (Inconsciente) por `knockUnconscious`, ou Deixar acordado) sai **uma vez por cruzamento** (flag `mindLimitCard` no Ator, cai quando o Desgaste volta abaixo da capacidade). Abaixo do limite não há trava: um uso com peso maior que o disponível sai, com muito Desgaste pelo p².
- **Dor de cabeça:** depois de um uso que conta, o usuário vê o cartão dourado da tela (`showVoiceBanner`, label "Mente", só no cliente de quem usou) com a frase pela carga = peso ÷ disponível **antes** do uso: até 70% nada; 70-90% "uma pressão nas têmporas"; 90-100% "uma dor de cabeça forte"; acima, "a cabeça parece rachar". Sem número nenhum. As Ativas por rodada não dão frase.
- **Painel do Mestre** (só ele): bloco "A mente de X" no topo da janela Efeitos (`mindPanelFor`, `templates/apps/effects-list.hbs`, `styles/22-mind.css`): capacidade, barra (listrado = Desgaste, verde = sobra, azul = seguro pelas Ativas), Desgaste, Magia de → para, o que as Ativas seguram. O jogador só enxerga o efeito na Magia e a frase.
- **Desfazer uso:** `system.mind.strain` está em `UNDO_VITAL_PATHS.character` (volta pela diferença) e o efeito volta pelo diff de efeitos.

### Onde fica

| Arquivo | O quê |
|---|---|
| `magic/mind-rules.js` | puro: `mindCapacity`, `useWeight`, `strainRatio`, `strainGain`, `clampStrain`, `availableCapacity`, `strainDecay`/`strainDecayPerRound`, `mindDebuff`, `atMindLimit`, `headacheLoad`/`headachePhrase`, `strainSourceFactor`, `grantSourceIsImplant`, `heldWeight`, `mindView`; testes em `test/mind.test.mjs` |
| `magic/mind.js` | Foundry: `mindStateOf`, `mindPanelFor`, `checkMindLimit`, `commitMindStrain`, `tickMindStrain`, `resetMind`, o efeito (`syncEffect`), o card do limite, `registerMentalStrain()` (no `init`: o card no `renderChatMessageHTML` e o `updateWorldTime`) |
| `skills/skill-effects.js` | `checkMindLimitStep` (antes de pagar) e `commitMindIfCounted` (no fim de `payUseCost` e no começo do Preparo; o disparo de um Preparo, `prepaid`, não conta de novo) |
| `combat/turn-start.js` / `turn-start-rules.js` | passo `mentalStrain` em `TURN_STEP_IDS` (depois de `upkeepDrain`) |
| `combat/regeneration.js` | `applyRest` chama `resetMind` |
| `core/config/defaults/features.js`, `features.js` | o bloco, as opções, `isMentalStrainEnabled`, `getMindTuning` |
| `data/character-model.js` | `system.mind.strain` (só Personagem) |

Estado nunca entra nas listas de cópia da Skill. A janela da mesa (Regras desta mesa) e o Glossário falam em termos, sem número ("Desgaste mental").

### Limites conhecidos

- Uma escrita de mente por Ator de cada vez só dentro de um cliente (fila em memória); dois clientes escrevendo juntos (uso do jogador e passo do Mestre) podem se sobrepor, raro.
- O Desgaste guardado acima da capacidade (a Magia caiu) é lido já cortado na capacidade.
- Capacidade mínima (`mindCapacityFloor`, 10) é decisão nossa: sem ela quem tem Magia 0 (um ciborgue) ficaria travado para sempre.
- A frase de dor de cabeça só aparece para quem usou e é dono do Ator (o Mestre vê a de qualquer uso que ele fez).
- O Desfazer uso de uma Skill já passada de um turno do Mestre não devolve o que o decaimento tirou depois (pela diferença, devolve só o que o uso somou).
- Não vale ainda: focos paralelos, pergaminho/Trabalho, análise de cristal, peso de Circuito (a função existe; nenhum circuito se lança).
- Sem checagem no Validar Mundo: o único dado é um número que é cortado ao ler, e nada referencia catálogo.

## Lote 4a (1.134.0): editor do círculo, grimório, aprovação, runas conhecidas

Primeira tela da Magia. **Tudo atrás de `circuits` + `magicCircuits`** (nascem desligados): desligado = sem aba Magia, sem aba Grimório no Item, sem card no menu do Mestre, sem validação de grimório no Validar Mundo; **nada salvo é apagado**. **Lançar não está neste lote** (é o 4b, abaixo). Pranchas: Editor do círculo (círculo), Editor em modo lista, Aprovar, Aba Magia e Catálogo de runas (mínimo).

### Onde fica

| Arquivo | O quê |
|---|---|
| `magic/circuit-outline.js` (puro) | o circuito como linhas (`buildOutline`: cada runa sob quem a liga, Número como campo da runa dona, elemento de Ferir como tag, "também ligada a", "soltas"), as ações da lista sobre o grafo (`addBelow`, `setNodeNumber`, `removeKeepChildren` = quem estava abaixo sobe, `moveUnder`), `paramFieldsFor` (os campos de cada runa) e `autoLayout` (dá lugar só a quem não tem posição; a Ignição é o centro; ramos em fatias do círculo) |
| `magic/grimoire-rules.js` (puro) | `circuitFingerprint` (impressão = hash da forma lógica `circuitSignature`, sem posição, uid nem nome), `sanitizeCircuit` (circuito vindo de fora: forma conhecida, no máximo 80 nós, uma Ignição), o registro de aprovações (`parseRegistry`, `approvalFor`, `registrySubmitted`, `registryDecided`), o grimório (`sanitizeGrimoire`, `grimoireSaved`, `grimoireRemoved`, `grimoireEntryView`) |
| `magic/known-runes.js` (puro) | `paletteRunes` (só o que quem edita conhece; o Mestre conhece tudo; Ignição e Sub-círculo fora), categorias da paleta, `givableRunes`, `knownRuneRows` |
| `magic/magic-svg.js` (puro) | `glyphSvg(glyph, {size, ring})` (o símbolo preenchido; `ring: true` põe o selo em volta: anel, anel tracejado, 8 marcas, caixa quadrada), `glyphPathData` (só aceita caracteres de caminho) e `circleSvg` (o círculo a partir de `circleSpec`: mesmo desenho no editor, no card e no mapa) |
| `magic/magic-world.js` | Foundry: semente (`getMagicSeed`, `ensureMagicSeed`, `rerollMagicSeed`), `getRuneCatalog`, runas conhecidas, grimório, registro, `circuitContext`/`translateCircuit` (compila, valida, escreve a frase da Skill) |
| `magic/circuit-approval.js` | `sendCircuitToGm` (relay `circuitSubmit`), o card sussurrado ao Mestre, `decideCircuit`, o aviso na tela de quem enviou (broadcast `circuitDecision`) |
| `apps/circuit-editor.js` + `templates/apps/circuit-editor-{head,palette,main,side}.hbs` + `parts/circuit-fields.hbs` | o editor (ApplicationV2, quatro partes) |
| `apps/rune-catalog.js` + `rune-catalog.hbs` | o Catálogo de runas (só o Mestre; card "Catálogo de runas" no menu, ou `game.nihility.openRuneCatalog()`) |
| `sheets/magic-tab.js` + `parts/actor-magic.hbs` | a aba Magia da ficha |
| `styles/23-magic.css` | o CSS de tudo isto |

### Onde cada coisa é guardada (e por quê)

- **Semente do alfabeto:** setting de mundo `magicSeed` (escondida), sorteada no primeiro `ready` pelo Mestre designado se estiver vazia (`ensureMagicSeed`; antes disso todos veem uma semente fixa, então nunca há dois alfabetos). "Re-sortear o alfabeto" (Catálogo de runas, com confirmação) troca a semente: **todo desenho muda, as runas conhecidas continuam as mesmas** (o id da runa é estável). Entra no exportar/importar da configuração (o alfabeto viaja com ela); `circuitApprovals` fica de fora (é estado do mundo, como `timelines`).
- **Runas do Mestre e ajustes** (`magicGmRunes`, `magicRuneOverrides`, texto JSON): o catálogo já os lê; **ainda sem tela** (ver limites).
- **Runas conhecidas:** `system.magic.knownRunes` no Personagem (lista de ids). Campo de sistema e não flag porque é estado de personagem que viaja com a ficha (cópia, exportar, snapshot). Só o Mestre escreve (botões "Dar runa…" e ✕ da aba Magia, que só ele vê); o jogador nunca. O Mestre editando conhece todas.
- **Grimório:** Item Geral com `system.grimoire = {enabled, circuits: [{uid, name, description, circuit, savedAt}]}` (aba "Grimório" do Item, só com o bloco ligado). O dono escreve direto (é a ficha dele); **sempre se regrava a lista inteira** (nunca um índice). Gravar sem grimório avisa. Com mais de um, pergunta qual.
- **Aprovação:** registro do mundo `circuitApprovals` (texto JSON: impressão → `{status, name, note, actorName, actorUuid, at}`), **escrito só pelo Mestre** (decisão do dono nº 17: o jogador poderia forjar uma marca no próprio Item). O estado de cada circuito do grimório é **derivado**: `approvalFor(registro, circuito)`. A impressão ignora posição, uid e nome; muda com qualquer runa, ligação ou número, então **mexer no circuito = circuito novo = "Novo" de novo**, e voltar ao desenho igual reaproveita a aprovação antiga. Estados: Novo, Com o Mestre, Aprovado, Pediu mudança (com a nota), Recusado. Regra otimista para o 4b: impressão aprovada lança na hora.
- **Relay:** uma ação nova, `circuitSubmit` (jogador manda o circuito; o Mestre confere que o `user` do servidor é dono do Ator, limpa com `sanitizeCircuit`, marca "Com o Mestre" e posta o card). As escritas no grimório não precisam de relay: o dono escreve no próprio Item e o Mestre escreve em tudo. A decisão (Aprovar/Pedir mudança/Recusar) é um clique do Mestre no card e grava direto no registro.

### O editor

Duas formas do MESMO grafo (`circuit-rules.js`), alternadas por "◯ Círculo | ☰ Lista" sem perder nada (no Círculo as runas sem posição ganham lugar sozinhas):
- **Círculo:** paleta à esquerda (busca, chips de categoria; clique põe abaixo da runa marcada e liga, arrastar para o desenho larga a runa SOLTA no lugar), Ignição no centro, ferramentas Selecionar/Ligar (arrastar de uma runa a outra liga; Shift + arrastar liga em Selecionar; clicar numa linha desliga), Número como nó pequeno com o valor, Livre com o balão de texto, painel da runa marcada embaixo (campos e "Tirar"). Nunca a posição muda número.
- **Lista:** esboço indentado a partir da Ignição; ⋮⋮ arrasta para baixo de outra linha, ↳ marca a linha (a próxima runa da paleta entra abaixo dela), ✕ tira (quem estava abaixo sobe). Elementos de Ferir são tags com "+ elemento". "Soltas" lista o que não liga à Ignição, com "ligar a…".
- **Lado direito:** nome, "O que você quer que faça", estado (Novo/Com o Mestre/Aprovado/Pediu mudança/Recusado), "Mana pura" (selecionada) e "Tinta" (desligada: "pergaminho · depois"), o círculo (`circleSpec` + `circleSvg`), Lançar (desligado), Gravar no grimório, Enviar ao Mestre (grava antes no grimório, se houver um). **O Mestre vê, além disso, uma linha do validador** (veredito, complexidade e a frase da Skill); **o jogador desenha às cegas** e nunca vê validador, tradução nem número de complexidade.
- Desfazer (60 passos), uma janela por Ator (abrir outro circuito com mudanças pergunta antes).
- Re-renderização: mudar estrutura redesenha `head`+`main`+`side`; mudar só um valor, `side`; nome e descrição, nada (o foco não se perde).

### O card do Mestre (prancha Aprovar)

Sussurrado aos Mestres, com o círculo (desenhado no `renderChatMessageHTML`, não vai no HTML salvo: o SVG não depende da limpeza do chat), o que o jogador quer, a **Tradução** (a frase da Skill do circuito compilado, a mesma da ficha), o veredito do validador numa linha (+ complexidade) e "ver detalhes" (erros e avisos). Botões: **Aprovar**, **Pedir mudança** (pede uma nota curta), **Recusar**. A decisão grava no registro, marca o card e o jogador recebe o aviso na tela dele (`ui.notifications`, só o dono do Ator).

### Decisões do Claude neste lote (a conferir com o dono)

- Sub-círculo não está na paleta do editor (o puro já o suporta; a tela fica para depois).
- Ignição não está na paleta (já está no centro/topo).
- A paleta agrupa Alcance/Área/Quem atinge em "Forma" e Mana/Repetir/Enquanto/Se em "Controle"; os chips são Todas, Elemento, Forma, Efeito, Número, Controle, Livre.
- A aprovação é **global por impressão** (não por personagem): o mesmo circuito aprovado para um vale para quem o desenhar igual.
- O botão "Enviar ao Mestre" funciona também sem grimório (avisa que o circuito não ficou guardado).
- **Zoom e arrastar a vista (pedido do dono, 04/12, feito pelo Claude na 1.135.0):** a roda do mouse aproxima/afasta no cursor (30% a 200%), os botões − · 100% · + da barra (o "100%" volta e centraliza), e arrastar a vista com o **botão do meio** em qualquer lugar ou com o esquerdo no fundo vazio. O palco é escalado por `transform: scale` dentro de `.ce-stage-size` (o tamanho escalado, para a rolagem); `#stagePoint` divide pelo zoom, então soltar, mover e ligar runas continuam certos. Muda sem redesenhar a janela (`#setZoom`); o zoom fica enquanto a janela está aberta.

### Limites conhecidos

- Não edita runa nem trava glifo no Catálogo de runas; as runas do Mestre e os ajustes (`magicGmRunes`, `magicRuneOverrides`) são lidos, mas sem tela de edição.
- Sem sub-círculos, Combinada, Tinta/pergaminho, afinidade, Lançar (4b).
- Sem teste automático de tela: arrastar, ligar e o card dependem do Foundry (ver o roteiro 1.134.0).
- O desempate de glifos parecidos continua o do Lote 0 (ver "Armadilhas").
- Dois circuitos iguais com nomes diferentes dividem a mesma aprovação.

## Lote 4b (1.135.0): lançar, Infundir, erro em execução, círculo no mapa, NPC mago

Tudo atrás de `circuits` + `magicCircuits` (desligados por padrão). Pranchas: Editor (painel direito: Mana pura, Infundir, Lançar), Card do lançamento (13), Erro em execução (4), Aba Magia.

### Como o lançamento pluga no fluxo único (e por quê)

Um circuito **não tem fluxo de uso próprio**. `castCircuit` (`magic/cast.js`) compila o grafo (`circuit-compiler.js`) e grava a mecânica numa **Skill escondida** do Ator: Item `skill` com `isItemGranted: true` (já fora de fusão, XP e Predação) e a marca `flags.nihility-rpg-system.circuit = {key, fingerprint, sig, graph, complexity, errors, free}`. Uma por circuito do grimório (chave `entry:<uid>`; sem grimório, `fp:<impressão>`), **refeita só quando a assinatura da mecânica muda** (apaga e cria de novo: um circuito mudado é um circuito novo; Recarga volta ao zero). Depois chama `useSkillFlow`, o mesmo das Skills: alvo, área, Estrutura, Zona, Mana variável, Antimagia, Supressão, Recarga, "Enquanto", Desfazer uso e Mente saem de graça.

*Por que não um Item transitório na memória (`new Item.implementation(data, {parent})`):* o fluxo grava na Skill (Ativa, Recarga, `skillStateUpdate`), o Mestre re-lê a Skill por uuid nos relays de efeito e o Desfazer fotografa pelo uuid; um Item que não existe no banco quebra os três. A Skill escondida é o caminho que não duplica nada. A ficha a esconde (`isCircuitSkill`, em `actor-sheet.js`: lista de Skills, lista de XP, "Conceder XP").

Dois pontos de `skills/skill-effects.js` tratam o que é só do circuito: `commitMindIfCounted` guarda a carga em `ctx.mindResult`, e `circuitLaunchStep` (logo depois de `resolveUsePower`, ou seja, **depois de pagar**) chama `afterCircuitPaid`; se devolve "retido", o uso acaba ali (custo gasto, Recarga conta, Desfazer uso vale). `useSkillFlow` ganhou a opção `manaInvested` (o "Infundir" do editor; vale o piso e o teto de sempre).

### Regras

- **Quem lança** (`castDecision`): só impressão **aprovada** em `circuitApprovals` (execução otimista: lança na hora; o Mestre recebe a tradução de todo lançamento). Novo, "Com o Mestre", "Pediu mudança" ou Recusado: recusa com o motivo. O **Mestre sempre lança** (modo de teste) e só ele vê "Lançar sem custo" (Skill escondida com custo 0, sem Mana variável, **sem Desgaste**; serve para ver tradução e erros).
- **Infundir:** campo no editor (vazio = o diálogo de sempre; mínimo = % de `manaInvestMinPercent` do custo do circuito; teto = o de sempre, 2× a Mana máxima). A Mana investida é `ctx.paid`.
- **Mente:** com `mentalStrain` ligado, `skillStrainWeight` pesa o circuito pela **complexidade inteira** (`useWeight({kind:"circuit"})`), sem os 30% de uma Skill pronta; "sem custo" pesa 0. A carga é peso ÷ capacidade livre **antes** do uso (`headacheLoad`). Sem o bloco, não há carga.
- **Erro em execução** (`executionError`): erro de sintaxe do circuito (os erros do validador, congelados na Skill escondida) **ou** carga > 100%. O custo é pago, o círculo e o card saem, e os efeitos **ficam retidos** num card sussurrado ao Mestre (flag `circuitHold`: a mecânica pronta, as opções empacotadas por uuid — `packHeldOptions` — e a Mana paga). O jogador só vê o círculo e sente a dor de cabeça (a frase do Desgaste e o cartão "Magia: algo escapou do seu controle"). Botões: **Falha** (nada acontece), **Sai torto** (`landHeldCast` em `skill-effects.js`: os efeitos caem como compilaram, sem cobrar nem Recarga; o Mestre descreve o resto), **Explode** (um card público com Aplicar/Desfazer: dano de Dano Absoluto em quem lançou igual à Mana investida), mais um "Rolar d100 (gravidade)" opcional que posta o d100 público e **sugere** (até 40 Falha, até 80 Sai torto, acima Explode) sem decidir. Uma "Enquanto" retida é desligada.
- **Card do lançamento:** **público** (círculo desenhado no `renderChatMessageHTML`, quem lança, o nome do circuito e o alvo) + **uma mensagem sussurrada ao Mestre** com a tradução (frase da Skill), estado da aprovação, custo, complexidade, Mana infundida, carga e Desgaste (decisão 18: sussurro, nunca escondido por CSS). Com erro, o card do Mestre é o de erro (leva as mesmas linhas).
- **Círculo no mapa:** o círculo (`circleSvg`) aparece sob o Token de quem lança por ~4,5 s, gira devagar e some. Vai em broadcast (`circuitCircle`: cena, token, circuito limpo; nada é salvo) e cada cliente confere `token.visible` **na hora do lançamento** (o Mestre sempre vê). Ligado com o bloco; cada navegador pode desligar em "Círculo mágico sob o Token ao lançar" (setting de cliente `magicCircleOnMap`). **Não testado no Foundry:** a posição "sob" o Token tenta o grupo primário com `elevation` um pouco abaixo; se a ordem não aceitar, cai no topo (ver o roteiro).
- **NPC mago:** o arquétipo ganhou `circuitKeys` (ids de `CIRCUIT_TEMPLATES`: Projétil de Fogo, Cura, Escudo, Raio de Gelo) e `circuitsMax` (0 a 3); o Mago (2) e o Clérigo (1) vêm com eles. Com os circuitos mágicos ligados, o rascunho sorteia os modelos (a prévia mostra "Circuito: …") e `createNpcs` chama `giveNpcCircuits`: dá as runas que o catálogo não dá a todos, cria um Item "Grimório" com os circuitos e **grava a aprovação no registro do mundo** (o Mestre cria o NPC). Os uids dos nós são fixos, então o mesmo modelo tem sempre a mesma impressão. Sem os circuitos ligados, nada muda.

### Onde fica

| Arquivo | O quê |
|---|---|
| `magic/cast-rules.js` (puro) | `castDecision`, `circuitKey`/`circuitSkillSig`/`circuitSkillData`/`isCircuitSkill`, `executionError`, `severityBand`, `explosionDamage`, `packHeldOptions`/`unpackHeldOptions`, `infuseLimits`/`infuseValue`, `gmLaunchLines` |
| `magic/cast.js` | `castCircuit`, `castGrimoireEntry`, `circuitInfuseInfo`, `afterCircuitPaid`, os cards, `decideHold`, o círculo no mapa, `registerCircuitCast()` (no `init`) |
| `magic/circuit-templates.js` (puro) | modelos de NPC, `pickTemplateIds`, `runesToTeach`, `npcGrimoireEntries`, `registryWithTemplates` |
| `magic/npc-circuits.js` | `giveNpcCircuits` (runas, grimório, aprovação) |
| `apps/circuit-editor.js` + `circuit-editor-side.hbs` | Infundir, "Lançar sem custo" (Mestre), Lançar |
| `sheets/magic-tab.js`, `parts/actor-magic.hbs`, `sheets/item-sheet.js`, `parts/item-grimoire.hbs` | "Lançar" em cada circuito aprovado |
| `test/magic-cast.test.mjs` | as regras puras, o peso do circuito e os modelos de NPC (cada um compila e passa no validador) |

### Limites conhecidos

- A Skill escondida de um circuito apagado do grimório fica no Ator (sem efeito); um circuito editado com a antiga ainda **ligada** ("Enquanto") pede desligar antes.
- "Sai torto" não tem Desfazer uso (os efeitos caem depois, do cliente do Mestre); a Explosão usa o Desfazer do card de dano. As colocações de área/Zona/Estrutura de um uso retido viajam como JSON no card (se algum dia falhar, o Mestre usa "Sai torto" de novo).
- O d100 de gravidade só sugere; o Mestre escolhe. Falha não devolve a Mana (como no desenho aprovado).
- O Desfazer uso de um lançamento retido devolve só o custo; o card de erro continua lá.
- Sem Tinta/pergaminho, Sub-círculos na paleta nem circuito de tecnologia (placa) lançável ainda.
- `magicCircleOnMap` e a posição sob o Token dependem do Foundry real.

## Sessão de teste 20 (04/12): o que achou e o que mudou

Teste no Foundry da 1.133.0 à 1.135.0 com um mago (Mestre + 2 jogadores). Passou quase tudo; consertado em seguida (ainda 1.135.0, sem commit):
- **O jogador via os cards só do Mestre** (a tradução e o erro em execução): criados no cliente de quem lança com `whisper` ao Mestre, e **o autor sempre vê o próprio sussurro**. Agora quem não é Mestre pede ao Mestre designado pelo relay **`circuitGmCard`** (`magic/cast.js`): confere o dono do Ator e que a Skill retida é uma Skill de circuito dele (`isCircuitSkill`); as linhas são só texto, cortadas e escapadas. **Regra para o futuro: card "só do Mestre" nunca é criado no cliente do jogador.**
- **Frase do banner "Mente"** quebrada ("sente a cabeça parece rachar"): agora "Nome: frase.".
- **NPC Mago com dois "Grimório"**: o do equipamento do arquétipo vira o grimório de verdade.
- **Botões do pé da coluna direita do editor cortados** em janela baixa: a coluna rola.
- **Enter num campo do editor** (Número, nome) confirma, como Tab.
- Ficaram anotados: o cartão "Magia: algo escapou" pode não aparecer junto do cartão "Mente" (fila de cartões); um Número solto não muda a impressão do circuito (o aprovado segue aprovado e cai no erro ao lançar); a Lista cresce só para baixo.

## Respostas do dono sobre o Lote 0 (03/12)

1. **Uma Skill de dano pode aplicar efeitos também.** **Feito na 1.132.0** (detalhe em `skills.md`, "Dano que também aplica Efeitos"). Pedido original: o uso de uma Skill `effectType: "damage"` passa a aplicar os `effects[]` nos alvos (no mesmo momento em que o dano cai, pelo card "Aplicar"), e o compilador deixa de dar o erro `damageAndEffects`. Mapear antes: Marcas e "ao acertar", Desfazer uso, Resistência a Condição, área, Emissão, Combinada, XP por uso, a frase da Skill, custo sugerido, IA.
2. **Pesos da complexidade de partida: ok por enquanto** (controle 1, forma 2, elemento 2, efeito 3, Condição 3, estrutura 4, Livre 5, Repetir ×(1 + 0,5·(N−1)), nível +10%).
3. Semente do mundo (`magicSeed`): o dono deixou a escolha ao Claude — **fica para o lote do editor do círculo (Lote 4)**, quando os glifos aparecem pela primeira vez.

## Afinidade (1.137.0)

Bloco `affinity` ("Afinidade elemental", grupo Personagem, **desligado por padrão**, sem pai). Mockup aprovado: `temp/design-magia/Afinidade.dc.html` (quadro 19). **Nome no código: `elementAffinity`** (`element.affinity` é a "Vantagem entre elementos" e continua sendo outra coisa); na tela é "Afinidade". Desligado: sem desconto, sem crescimento, sem rolagem, sem seção na aba Magia e sem a caixa do Cristal; **nada salvo é apagado**.

### O dado e a conta

- **Guardado no Personagem:** `system.elementAffinity = { [elementId]: { rolled, use } }` (em %, 100 = ser o próprio elemento) e `system.elementAffinityMeasure = { date, source, values: {id: %} }` (a última medida que o PERSONAGEM conhece; não se atualiza sozinha). Nave, Veículo e Pilha não têm.
- **Total** = `rolled` + **origem** + `use`, teto 100 e sem negativo (`affinityTotal`). A origem **não é guardada**: lê-se ao vivo, a soma de `passives.elementAffinity` (`[{element, amount}]`, pontos de %) das camadas de Espécie, Linhagem e Herança (`system.originLayers`, lido por `layerPassives`) e do campo `system.elementAffinity` de cada Item Título do Ator (`originRowsOf`). Por isso o NPC "puxado pela Espécie" não precisa de código: o gerador cria a ficha, a origem soma sozinha.
- **Elementos:** TODOS os do catálogo de Tipos de Dano (Físico e subtipos também); cada filho rola o seu próprio valor (não herda do pai).
- **Rolagem** (`rollOneAffinity`): 1 a `affinityRollMax` (10)%; 1 chance em `affinityBigOneIn` (6) de cair em `affinityBigMin`–`affinityBigMax` (10 a 25)%. Quando: no `preCreateActor` de um Personagem (todo o catálogo; cópia/importação com `system.elementAffinity` preservam o que tinham) e, **só no Mestre designado**, `reconcileAffinity` no `ready`, ao **ligar o bloco** e quando o setting `damageElementsData` muda (hooks `createSetting`/`updateSetting`): quem não tem valor de algum elemento rola só o que falta. Ficha sem valor nenhum rola a primeira vez; ficha com valores rola só o elemento novo, e o Mestre recebe um `ui.notifications.info` ("Afinidade: elemento novo (...): todos rolaram a afinidade dele"). **Nunca apaga** o valor de um elemento que saiu do catálogo (o Validar Mundo só avisa).
- **Crescimento** (`growAffinityAfterUse`): cada uso **pago com Mana** (`ctx.paid > 0`, uma vez por uso, no pagamento do custo e no 1º pagamento de um Preparo; o disparo `prepaid` não conta de novo) soma `affinityGrowth` (0,2) × (1 − A)² pontos percentuais ao `use` de **cada** elemento da Skill (A = total em fração, teto 100). Não depende do bloco "XP por uso" (o dono pediu "carona onde se registra o XP por uso"; usamos o mesmo momento, uma vez por uso, e não a cada alvo). **O Desfazer uso não devolve o crescimento** (só a Mana).
- **Os elementos de uma Skill** (`skillElementIds`): `damageElements` e os `damageElements` de cada Efeito (tick/escudo); a **Combinada** junta os das Sub-Skills. Skill sem elemento: sem desconto e sem crescimento.

### O desconto, e onde ele está plugado

Custo pago = custo × (1 − A^expoente) (`payAfterAffinity`; expoente `affinityExponent`, padrão 2), A = **média** das afinidades dos elementos da Skill; entra **depois do Desconto de nível** (`effectiveSkillCost`) e **sem o piso do nível**; piso final 1; custo 0 fica 0. `skillAffinity(actor, mech, {combined})` devolve `{ids, rows, average, factor}` ou `null` (bloco desligado, não é Personagem, sem elemento, afinidade 0).

| Onde | O quê |
|---|---|
| `skills/skill-effects.js` `resolveCostAndInvestment` (o ponto único) | calcula `ctx.affinity` e o par `ctx.paid` (com desconto) / `ctx.paidFull` (sem). Cobre custo, Marca, **investimento/Mana variável** (o mínimo e o gasto real de `manaInvested`, o que inclui o **Infundir** do circuito), o **Preparo em partes** (as partes saem do `paid` já com desconto) e o aviso de Mana insuficiente. A força do investimento (`investRatio`) continua em cima do investido SEM desconto |
| `payDeviceReserve` | a **Reserva** da placa paga `paidFull` (sem desconto); só a Mana que sobra (placa tecnomágica, Foco arcano) leva o desconto |
| `resolveUsePower` | `paidCost` (a base do extra da Antimagia) = `paidFull`; `fieldGate` (campo de Antimagia/PEM, também no Preparo) = `paidFull`. O peso da Mente nunca leu o custo pago (usa o tamanho sugerido / a complexidade) |
| `skills/upkeep.js` `collectActiveUpkeepSources` | cada fonte ganha `upkeepPaid` (com desconto) além de `upkeepCost` (sem). O dreno de Mana por rodada (`drainCharacterUpkeep`) usa `upkeepPaid`; a Reserva da placa, a tela e o peso da Mente seguem em `upkeepCost`. É também o custo do **Escudo mantido** |
| `structures/structures.js` `regenerateSustainedStructures` | a Mana que a regeneração de uma Estrutura mantida gasta |
| `skills/skill-use-flow.js` (2 avisos "sem energia") | o aviso de antes de pedir o alvo compara com o custo já descontado |
| `magic/cast.js` | o circuito passa por `useSkillFlow`, então o desconto vem do ponto único; `gmLaunchLines` leva a linha "Afinidade" |

**O que continua sobre o custo sem desconto:** a força (investimento), o Custo base da Antimagia (extra da Manipulação no campo), o peso da Mente, a Reserva da placa. **Desfazer uso** devolve o que foi realmente pago (já é pela diferença de Mana). **Fora do desconto, de propósito:** o custo de ligar vínculos do Reverter (`rewindEnergyShortfall` já recebe o `paid` com desconto, mas `bondCost` e o Reverter usam `effectiveSkillCost` direto), a Mana que uma placa **tecnomágica** paga por rodada de uma Ativa (o passo `upkeepDeviceStep` usa o `upkeepCost`), Nave/Veículo.

### Escondido do jogador

- O jogador nunca vê o valor real nem o desconto: a aba Magia só mostra a ele os "chips" da última medida (`playerChips`: "Fogo 18% medido 14/11", ou "Água ?"); o "De onde vem" não mostra custo (não há onde vazar); o resumo do efeito "Analisar afinidade" que vai ao chat **não leva números** (`"Afinidade medida (sussurrada)"`).
- **A parte do Mestre** ("afinidade Fogo 18% → −3%"; vários elementos mostram a média): num circuito, a linha **Afinidade** do card sussurrado de tradução; numa Skill comum, um card sussurrado só do Mestre ("Só o Mestre · Afinidade", `postAffinityLine`) a cada uso pago com desconto. Quem não é Mestre **pede ao Mestre designado** pelo relay existente `circuitGmCard` (ganhou `kind: "affinity"`; nenhuma ação nova no relay, então `relay-action-names.js` não mudou). Regra da sessão 20 mantida: card só do Mestre nunca é criado no cliente do jogador.
- Honestidade: é UI, não segurança. Um jogador que abre o console lê `actor.system.elementAffinity` da própria ficha (o dado viaja com o Ator).

### A medida, o Cristal e a Habilidade que analisa

- **Medir** (`measureActor`): calcula os totais de agora, arredonda para % inteiro, corta nos `topN` maiores (0 = todos), grava `elementAffinityMeasure` no Ator medido (apagando antes a chave `values` com `deleteKeyUpdate` se a medida nova tem menos elementos, para não misturar com a antiga) e posta o card creme do mockup (classe `nihility-affinity-card`, 2 colunas, rodapé "Sussurro: só X e o Mestre veem..." ou "Anunciado à mesa..."). `date` é `Date.now()` (a data real; ainda não usa o calendário do mundo).
- **Cristal (Item Geral):** `system.affinityScan = {enabled, visibility: "whisper"|"public", topOnly}` (Item `item`; caixa "Cristal de análise" na aba Geral, **só o Mestre a vê**). O botão **Usar** do inventário e a hotbar passam por `useConsumable` → `useAffinityCrystal`: mede **quem usa** (o dono do Item, sempre no próprio Ator, sem relay) e **não gasta o Item**. Pode ser também um consumível (aí segue o fluxo normal depois).
- **Habilidade "Analisar afinidade":** alvo de Efeito novo `analyzeAffinity` (grupo "Magia", `amount` = só os N maiores, 0 = todos; sempre sussurro: a quem usou, ao alvo e ao Mestre). **Nenhum campo novo de Skill:** reaproveita `effects[].target`/`amount`, então as listas de cópia não mudam. Tratador `handleAnalyzeAffinity` (`skills/effect-target-handlers.js`, estágio "pre"), frase da Skill, custo sugerido (`analyzeAffinityFlat` 2), `effects-apply.js` (o `amount` não escala com o Poder). Em alvo que o usuário não é dono, o tratador roda no Mestre pelo relay `applySkillEffects` de sempre (então grava a medida no alvo). Só Personagem tem o que medir. Não vira runa (como os outros alvos sem runa, compila no erro `unsupportedRune`).

### Origem editável

- **Espécie, Linhagem, Herança:** seção "Afinidade elemental" nos Passivos do editor de Espécies/Heranças (e dentro do cartão aberto de cada Linhagem): linhas "elemento + pontos de %" no mesmo molde de Resistências (`addRow` com `data-template="affinity"`). Normalizado em `normalizePassives` (`cleanOriginRows`: some quando vazio, valores ≤ 0 saem). Só aparece com o bloco ligado.
- **Título:** `system.elementAffinity` (`[{element, amount}]`), seção na ficha do Título (`addTitleAffinity`/`deleteTitleAffinity`).

### Predação

`confirmPredation` chama `stealAffinity(predator, prey)` (o Mestre confirma; as duas fichas são lidas por ele): por elemento, se o total da presa passa o do predador por **`affinityPredationGap` (20)** pontos ou mais, o predador ganha **`affinityPredationPercent` (10)%** da diferença no `use`, com o teto. Fica **fora do anúncio da mesa**: só um card sussurrado ao Mestre ("Afinidade roubada: Fogo +4,5"). Só presa Personagem (NPC é Personagem).

### Aba Magia

`magicTabAvailable` = Personagem com **circuitos mágicos OU afinidade** ligados (as seções de runas/grimório só com `magicCircuits`; a de afinidade só com `affinity`). **Mestre:** "Afinidades de {nome}" (tabela: elemento com a cor e o pai quando é subtipo, Rolado **editável**, Origem com a fonte no tooltip, Total, Desconto, Uso, botão Rolar por linha), "Rolar tudo de novo" (confirma; o `use` fica) e a caixa "Última medida que {nome} conhece". **Jogador:** só os chips medidos e "?". Os campos "Rolado" não têm `name` (não vão no formulário da ficha): `bindMagicTab` grava por `setRolled`.

### Onde fica

| Arquivo | O quê |
|---|---|
| `magic/element-affinity-rules.js` (puro) | afinação (`affinityTuning`), total, origem, rolagem, faltantes, média, desconto, custo pago, elementos da Skill, texto do Mestre, crescimento, Predação, medida, chips do jogador; `test/element-affinity.test.mjs` |
| `magic/element-affinity.js` | Foundry: catálogo, origem, `skillAffinity`/`payWith`/`affinityPaid`, rolagem e `reconcileAffinity`, tabela do Mestre, `growAffinityAfterUse`, `stealAffinity`, `measureActor`, `useAffinityCrystal`, o card do Mestre, `registerElementAffinity()` (no `init`) e `affinityOnReady()` |
| `core/config/features.js`, `defaults/features.js` | `isAffinityEnabled`, `getAffinityTuning` e as 8 opções do bloco (expoente, faixas da rolagem, crescimento, X e Y da Predação) |
| `data/character-model.js`, `data/item-models.js` | `elementAffinity`, `elementAffinityMeasure`, o `elementAffinity` do Título e o `affinityScan` do Item Geral |
| `sheets/magic-tab.js`, `parts/actor-magic.hbs`, `styles/23-magic.css` | a aba |
| `apps/species-config.js` + `species-config.hbs`, `sheets/item-sheet.js`, `parts/item-title-details.hbs`, `parts/item-general.hbs` | os campos editáveis |
| `glossary/glossary-rules.js`, `core/table-rules-text.js`, `world/world-validator.js` | Glossário ("Afinidade", "Analisar afinidade"), Regras desta mesa (sem números do mundo) e Validar Mundo (elemento de origem/Título que não existe; valor guardado e medida de elemento que saiu do catálogo) |

### Decisões do Claude neste lote (a conferir com o dono)

- O crescimento conta **uma vez por uso pago** (não por alvo, não depende de "XP por uso"), e o Desfazer uso não o devolve.
- Elemento do desconto = elementos de dano e de tick/escudo dos Efeitos (nada para Habilidade sem elemento, mesmo que seja mágica).
- Habilidade que **analisa** sempre sussurra; só o Item (cristal) escolhe "anunciado à mesa".
- A medida guarda a data real (`Date.now()`), não a do calendário do mundo.
- Nada de migração: o campo nasce vazio e o `reconcileAffinity` rola para quem não tem (por isso "ficha antiga" é coberta ao ligar o bloco).
- Sem relay novo: a análise do alvo de outra pessoa roda no Mestre pelo `applySkillEffects`, e o cristal grava na ficha de quem o usa.

### Limites conhecidos

- Não testado no Foundry (ver o roteiro 1.137.0).
- O diálogo "Investir Mana" ainda mostra o custo e a Mana atual sem o desconto; só a Mana realmente gasta leva o desconto (e um aviso de "passar da Mana" pode aparecer em investimento que, descontado, caberia).
- Sem desconto em: Reverter (vínculos), Mana de placa tecnomágica por rodada de uma Ativa, Nave/Veículo.
- O jogador com o console aberto lê o valor (UI, não segurança).
- Elementos de uma Combinada sem elemento nas partes (só no pai) não descontam.

**Sessão 24 (teste da Afinidade):** tudo que o jogador lê (aviso de energia insuficiente, card do Preparo, card e nota do dreno da Ativa) mostra o custo **sem** o desconto; só a barra e a parte do Mestre refletem a afinidade. **Nunca** declare `ObjectField` com `initial: {}`: o Foundry devolve o mesmo objeto para todo documento (`DataField#getInitialValue` não clona) e a primeira gravação por mescla contamina as outras fichas até o F5. Use `initial: () => ({})`.
