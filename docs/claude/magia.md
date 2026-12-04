# Sistema de Magia (circuitos e runas)

Desenho completo em `temp/plano-magia.md` (não editar; mockup aprovado) e decisões posteriores em `temp/magia-preparacao.md` (**o mais novo vence** quando os dois discordam). Este arquivo diz só o que **existe no código** e o que vem depois.

## O que existe (1.131.0, Lote 0 enxuto: tudo puro, sem tela)

Nada aparece no mundo. As chaves abaixo nascem **desligadas** e aparecem em Módulos do Sistema com a frase "Em desenvolvimento".

| Chave (`FEATURES`) | O que será |
|---|---|
| `circuits` | geral dos circuitos (pai das duas peles) |
| `magicCircuits` (filha) | círculo mágico, grimório, runas conhecidas |
| `techCircuits` (filha) | placa de circuito e programas |
| `affinity` | Afinidade elemental (Lote 10) |
| `workTime` | Trabalho e tempo (Lote 3) |

Ficaram de fora, de propósito, `crafting` (forja/engenharia), `illusions` e as subchaves ritual/encantamento: o plano enxuto ainda não precisa delas (cada lote registra a sua).

`module/magic/` (nenhum arquivo importa o Foundry nem `config.js`; os catálogos entram por parâmetro):

| Arquivo | O quê |
|---|---|
| `circuit-seed.js` | semente do mundo (`generateSeed`, `resolveWorldSeed`), hash e RNG determinísticos, **glifo** = função pura de (semente, chave da runa) numa grade 3×4 (3 a 5 traços ligados, ponto e arco opcionais), `glyphDistance`, `assignGlyphs` (nenhum par parecido demais; ordem alfabética das chaves, então reordenar o catálogo não muda nada; glifo travado pelo Mestre entra como está; "Redesenhar" = `attempt`) |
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
- Afinidade (técnica, ainda por fazer): desconta só o que se **paga**, a força `r` é calculada sobre o custo **sem** desconto, piso de 1 de Mana.
- Chances novas só entram com chave estável (`effects[].id`, `subSkills[].uid`); o compilador já deriva o id do efeito do uid do nó, então recompilar não perde os pontos de chance.

## Armadilhas e limites conhecidos

- O desempate de glifos parecidos é por ordem alfabética dos ids: acrescentar uma runa de id alfabeticamente antes de outra e parecida com ela pode mudar o glifo da segunda (raro). A saída é o glifo **travado** pelo Mestre (`overrides[id].glyph`).
- O `Se` só protege o que vem **depois** dele no fluxo; a Forma e os parâmetros (Alcance, Área, Mana…) nunca ficam atrás de um Se. Um `Se` que cobre só parte do dano dá o erro `ifPartial`.
- Uma Condição "pura" compila como efeito de `hp` com `amount` 0 (a Condição nomeada faz o trabalho); confirmar no Foundry se o uso aceita.
- A semente do mundo **não é gravada** ainda: `resolveWorldSeed` só calcula. O setting `magicSeed` (registrado no `init`, sorteado na primeira vez, "re-sortear o alfabeto") entra no Lote 4.
- Sem Glossário nem Regras desta mesa ainda: nada é visível. Quando o primeiro lote com tela chegar, entram os dois e o Validar Mundo (referências de runas).

## O que vem depois (ordem enxuta de `temp/magia-preparacao.md`, seção 7)

1. **Lote 4 enxuto** (editor com modo lista, círculo no mapa, aba Magia, grimório, aprovação), antes dele **Mente mínima (feita na 1.133.0, ver abaixo)** e o setting da semente.
2. Marco: **primeira magia jogável** (sessão de teste com um mago).
3. NPCs magos, depois afinidade (Lote 10), Encantamento, pergaminho, ritual/Colaboração, ilusões (3 tipos), Trabalho (Lote 3) quando precisar.
4. O **tradutor de volta** (mecânica -> grafo) só entra se o dono pedir (é ele que sustenta os Circuitos-modelo e a repetição -> Skill ao contrário).

## Mente mínima (1.133.0): o Desgaste mental

Bloco `mentalStrain` ("Desgaste mental", grupo Personagem, **desligado por padrão**). Desligado: sem Desgaste, sem recusa, sem frase, sem painel; **nada salvo é apagado** (o `system.mind.strain` e o efeito "Desgaste mental" ficam como estão; o Mestre encerra o efeito pela janela Efeitos). Os números são **opções do bloco** (`FEATURES.mentalStrain.options`, lidas por `getMindTuning()`): `mindMagicFactor` 2, `mindManipulationFactor` 10, `mindCapacityFloor` 10, `mindWeightPercent` 30, `mindStrainFactor` 0,5, `mindDecayPercent` 10, `mindTechPercent` 50.

### Decisões do dono (final)

- **Capacidade** = Magia **base** (`attributes.combat.magic.total`, sem o Desgaste) × 2 + nível da Manipulação de Mana (`manipulationLevelOf`) × 10.
- **Peso** de uma Habilidade pronta = 30% do tamanho, o tamanho sendo o **custo sugerido** (`suggestSkillCost`, mesmo contexto do editor; sem sugestão, o Custo escrito). `useWeight({kind: "circuit"})` já existe e devolve a complexidade inteira (circuito desenhado na hora; ainda não se lança).
- **p = peso ÷ capacidade; Desgaste por uso = F × capacidade × p²** (F = 0,5). O quadrado é o ponto: 1% cem vezes cansa muito menos que 70% dez vezes (teste).
- O Desgaste **tira da capacidade que sobra** (disponível = capacidade − Desgaste − o que as Ativas seguram) e **enfraquece a Magia**: um só Active Effect "Desgaste mental" em `system.attributes.combat.magic.buffDelta` (ADD negativo, proporcional a Desgaste ÷ capacidade; no limite a Magia vai a 0). `buffDelta` nunca entra na Vida/Mana máximas. Criado por `buildEffectChanges`/`createActiveEffects`, reescrito (nunca empilha; cópias a mais são apagadas), sem duração, flag `mentalStrain`.
- **Recuperação:** cai 10% da capacidade por rodada (no passo `mentalStrain` do início do turno de quem tem Desgaste, depois de `upkeepDrain`); **fora de combate** cai com o tempo do mundo (hook `updateWorldTime`, o mesmo % por rodada, uma rodada a cada `CONFIG.time.roundTime`, 6 s; quem está em combate começado é pulado, o Foundry já conta as rodadas dele); **o Descanso zera** (`applyRest`, curto e completo).
- **Ativas** (`collectActiveUpkeepSources`) **seguram** o peso delas enquanto ligadas (reduz o disponível) e **somam Desgaste a cada rodada** com a mesma fórmula, no passo de turno.
- **Quem conta** (`strainSourceFactor`, pura): mágico (`isMagicUse`) 100%; **tecnologia só de implante**, a 50%: programa numa placa que mora num implante instalado (ref `<parte>~<uid>`) ou num Item implante, e qualquer Habilidade concedida por implante/prótese (`grantedBySource` = `<parte>:<n>` de Parte do Corpo, ou Item com `implant.enabled`; `grantSourceIsImplant`). Placa fora do corpo, Skill física não mágica e o corpo nativo da Espécie não contam. O 50% multiplica o **peso** (então o Desgaste cai a um quarto, pelo quadrado).
- **Limite:** Desgaste ≥ capacidade e nada que conta se usa (passo `checkMindLimitStep`, ANTES de pagar, como `checkReviveTarget`; aviso e nada gasto). O **card sussurrado ao Mestre** "X chegou ao limite da mente" (Desmaiar (Inconsciente) por `knockUnconscious`, ou Deixar acordado) sai **uma vez por cruzamento** (flag `mindLimitCard` no Ator, cai quando o Desgaste volta abaixo da capacidade). Abaixo do limite não há trava: um uso com peso maior que o disponível sai, com muito Desgaste pelo p².
- **Dor de cabeça:** depois de um uso que conta, o usuário vê o cartão dourado da tela (`showVoiceBanner`, label "Mente", só no cliente de quem usou) com a frase pela carga = peso ÷ disponível **antes** do uso: até 70% nada; 70-90% "uma pressão nas têmporas"; 90-100% "uma dor de cabeça forte"; acima, "a cabeça parece rachar". Sem número nenhum. As Ativas por rodada não dão frase.
- **Painel do Mestre** (só ele): bloco "A mente de X" no topo da janela Efeitos (`mindPanelFor`, `templates/apps/effects-list.hbs`, `styles/22-mind.css`): capacidade, barra (listrado = Desgaste, verde = sobra, azul = seguro pelas Ativas), Desgaste, Magia de → para, o que as Ativas seguram. O jogador só enxerga o efeito na Magia e a frase.
- **Desfazer uso:** `system.mind.strain` está em `UNDO_VITAL_PATHS.character` (volta pela diferença) e o efeito volta pelo diff de efeitos.

### Onde fica

| Arquivo | O quê |
|---|---|
| `magic/mind-rules.js` | puro: `mindCapacity`, `useWeight`, `strainRatio`, `strainGain`, `clampStrain`, `availableCapacity`, `strainDecay`, `mindDebuff`, `atMindLimit`, `headacheLoad`/`headachePhrase`, `strainSourceFactor`, `grantSourceIsImplant`, `heldWeight`, `mindView`; testes em `test/mind.test.mjs` |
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

## Respostas do dono sobre o Lote 0 (03/12)

1. **Uma Skill de dano pode aplicar efeitos também.** **Feito na 1.132.0** (detalhe em `skills.md`, "Dano que também aplica Efeitos"). Pedido original: o uso de uma Skill `effectType: "damage"` passa a aplicar os `effects[]` nos alvos (no mesmo momento em que o dano cai, pelo card "Aplicar"), e o compilador deixa de dar o erro `damageAndEffects`. Mapear antes: Marcas e "ao acertar", Desfazer uso, Resistência a Condição, área, Emissão, Combinada, XP por uso, a frase da Skill, custo sugerido, IA.
2. **Pesos da complexidade de partida: ok por enquanto** (controle 1, forma 2, elemento 2, efeito 3, Condição 3, estrutura 4, Livre 5, Repetir ×(1 + 0,5·(N−1)), nível +10%).
3. Semente do mundo (`magicSeed`): o dono deixou a escolha ao Claude — **fica para o lote do editor do círculo (Lote 4)**, quando os glifos aparecem pela primeira vez.
