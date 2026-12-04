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

1. **Lote 4 enxuto** (editor com modo lista, círculo no mapa, aba Magia, grimório, aprovação), antes dele **Mente mínima** (Manipulação e Detecção, capacidade simples) e o setting da semente.
2. Marco: **primeira magia jogável** (sessão de teste com um mago).
3. NPCs magos, depois afinidade (Lote 10), Encantamento, pergaminho, ritual/Colaboração, ilusões (3 tipos), Trabalho (Lote 3) quando precisar.
4. O **tradutor de volta** (mecânica -> grafo) só entra se o dono pedir (é ele que sustenta os Circuitos-modelo e a repetição -> Skill ao contrário).

## Respostas do dono sobre o Lote 0 (03/12)

1. **Uma Skill de dano pode aplicar efeitos também.** **Feito na 1.132.0** (detalhe em `skills.md`, "Dano que também aplica Efeitos"). Pedido original: o uso de uma Skill `effectType: "damage"` passa a aplicar os `effects[]` nos alvos (no mesmo momento em que o dano cai, pelo card "Aplicar"), e o compilador deixa de dar o erro `damageAndEffects`. Mapear antes: Marcas e "ao acertar", Desfazer uso, Resistência a Condição, área, Emissão, Combinada, XP por uso, a frase da Skill, custo sugerido, IA.
2. **Pesos da complexidade de partida: ok por enquanto** (controle 1, forma 2, elemento 2, efeito 3, Condição 3, estrutura 4, Livre 5, Repetir ×(1 + 0,5·(N−1)), nível +10%).
3. Semente do mundo (`magicSeed`): o dono deixou a escolha ao Claude — **fica para o lote do editor do círculo (Lote 4)**, quando os glifos aparecem pela primeira vez.
