/**
 * Cobertura da mecânica de Skill pelas runas (Magia, Lote 0). PURO: só dados.
 *
 * Todo campo da mecânica de uma Skill (os de `usageFields()` e `skillMechanicsFields()`, em data/item-models.js, e os de
 * um Efeito, `effectEntrySchema()`) tem que estar AQUI: numa runa que o compila (`MECHANIC_FIELD_RUNES`) ou na lista
 * "sem runa" com o motivo (`MECHANIC_FIELDS_WITHOUT_RUNE`). O teste (test/circuits.test.mjs) falha se um campo novo
 * aparecer no schema sem estar numa das duas, no molde do FEATURE_LAYOUT: quem cria um campo de Skill decide, na hora,
 * se ele vira runa. Motivos: "estado" (muda no uso), "identidade", "decisão" (o dono decidiu que não é runa),
 * "pendente" (ainda sem runa; a runa Livre cobre até o lote dele).
 */

/** Campo da Skill -> as runas (ids do catálogo, ou `kind:` para uma família) que o escrevem. */
export const MECHANIC_FIELD_RUNES = Object.freeze({
  cost: ["control:cost"],
  hasUpkeep: ["control:while"],
  upkeepCost: ["control:while"],
  range: ["control:range"],
  areaDistance: ["control:area"],
  areaShape: ["form:circle", "form:cone", "form:ray", "form:zone"],
  areaAngle: ["form:cone"],
  zoneRounds: ["form:zone"],
  areaOrigin: ["form:circle", "form:cone", "form:ray", "form:zone"],
  areaAffects: ["control:target"],
  targetType: ["form:self", "form:targeted", "form:circle", "form:cone", "form:ray", "form:zone", "kind:structure"],
  effectType: ["effect:damage", "kind:effect", "kind:condition", "kind:structure"],
  damageFormula: ["effect:damage"],
  scalingAttribute: ["effect:damage"],
  isMagicDamage: ["effect:damage"],
  isAbsoluteDamage: ["effect:damage"],
  damageElements: ["kind:element"],
  effects: ["kind:effect", "kind:condition"],
  structureId: ["kind:structure"],
  structurePlace: ["kind:structure"],
  strikes: ["control:repeat"],
  onlyIf: ["control:if"],
  subSkills: ["control:sub"],
  combined: ["control:sub"]
});

/** Campo da Skill sem runa, com o motivo. */
export const MECHANIC_FIELDS_WITHOUT_RUNE = Object.freeze({
  uid: "identidade: o uid estável do sub-círculo vem do próprio circuito",
  name: "identidade: o nome é do circuito",
  tier: "decisão: o circuito nasce Normal (Repetição → Skill); o Tier só entra na complexidade",
  level: "decisão: o nível do circuito é o da Manipulação de quem lança",
  description: "identidade: texto do jogador, não mecânica",
  animationPath: "decisão: o círculo é a animação (Lote 5)",
  variableMana: "decisão: todo circuito se lança infundindo Mana; sai sempre ligado",
  magicTag: "decisão: vem da natureza do circuito (mágico ou técnico)",
  isMagic: "decisão: vem da natureza do circuito (mágico ou técnico)",
  isTech: "decisão: vem da natureza do circuito (mágico ou técnico)",
  engineering: "decisão: é Skill do sistema (Engenharia), não circuito",
  active: "estado: ligada ou desligada",
  investRatio: "estado: Mana investida ÷ Custo",
  activeTargetUuid: "estado: alvo escolhido ao ligar",
  markFactor: "estado: fator da Marca",
  cooldownRemaining: "estado: turnos para usar de novo",
  cooldown: "decisão: nenhuma runa de Recarga; o tempo vem do desenho e do Desgaste (plano, 30)",
  prepTurns: "pendente: sai do tempo de desenhar pela complexidade (Lote 4)",
  weaponStrike: "pendente: golpe de arma como runa (depois do primeiro círculo jogável)",
  strikeRequiresWeapon: "pendente: junto do golpe de arma",
  areaFreeLevel: "pendente: progressão por nível da Skill, não do circuito",
  areaPerLevel: "pendente: progressão por nível da Skill, não do circuito",
  structureSize: "pendente: Estrutura com tamanho próprio (Livre cobre)",
  structureRegen: "pendente: runa Auto-reparo (Lote 5)",
  structureRegenCost: "pendente: runa Auto-reparo (Lote 5)",
  structureFollows: "pendente: aura que segue quem lançou",
  lifeSteal: "pendente: o Drenar de Vida como runa",
  chainChance: "pendente: Corrente / Saltar entre alvos como runa",
  chainRadius: "pendente: Corrente / Saltar entre alvos como runa",
  chainRepeat: "pendente: Corrente / Saltar entre alvos como runa",
  zoneDarkens: "pendente: Zona que escurece o mapa",
  predationTakes: "decisão: Predação é Skill, não circuito",
  endsWhenTargetFalls: "pendente: Ativa com alvo (duelo)",
  intruderRule: "pendente: Ativa com Estrutura fechada (duelo)",
  rerollWho: "decisão: Rerrolar é Skill, não circuito",
  rerollKeep: "decisão: Rerrolar é Skill, não circuito",
  rerollKinds: "decisão: Rerrolar é Skill, não circuito",
  formActorUuid: "decisão: Forma é a ficha inteira de outro corpo; é Skill, não circuito",
  resistanceTarget: "decisão: Resistência é Skill passiva, não circuito",
  damageScale: "pendente: Escala de dano (Pessoa × Nave)"
});

/** Campo de um Efeito -> as runas que o escrevem. */
export const EFFECT_FIELD_RUNES = Object.freeze({
  id: ["kind:effect", "kind:condition"],
  target: ["kind:effect", "kind:condition"],
  amount: ["kind:effect", "kind:condition"],
  amountMode: ["kind:effect"],
  durationRounds: ["kind:effect", "kind:condition"],
  conditionId: ["kind:condition"],
  periodic: ["kind:effect"],
  pushDirection: ["kind:effect"],
  drain: ["kind:effect"],
  piercesCondition: ["kind:condition"],
  chance: ["kind:condition"],
  onlyIf: ["control:if"]
});

/** Campo de um Efeito sem runa, com o motivo. */
export const EFFECT_FIELDS_WITHOUT_RUNE = Object.freeze({
  reflectShieldOnly: "pendente: Refletir (alvo ainda sem compilar)",
  luckScopes: "pendente: Sorte (alvo ainda sem compilar)",
  elementId: "pendente: elemento da arma / do corpo (alvos ainda sem compilar)",
  weaponTypeId: "pendente: ataque desarmado (alvo ainda sem compilar)",
  modifierType: "decisão: só vale nos alvos de Nave",
  icon: "decisão: ícone é visual, vem da Condição",
  tickUnit: "pendente: o periódico sempre tica por rodada de combate",
  damageElements: "pendente: elemento do tick periódico",
  light: "pendente: luz do Escudo",
  shieldRegen: "pendente: Escudo mantido",
  shieldCap: "pendente: Escudo mantido",
  healKind: "pendente: cura por Parte do Corpo",
  curseOnUnpaid: "pendente: Maldição",
  immuneTraits: "pendente: Traços que resistem ao Empurrar",
  dispelScope: "pendente: Dissipar (alvo ainda sem compilar)",
  timeFactor: "pendente: Ritmo do tempo (alvo ainda sem compilar)",
  timeStop: "pendente: Parar o tempo (alvo ainda sem compilar)",
  timeRewind: "pendente: Reverter o tempo (alvo ainda sem compilar)",
  spaceMode: "pendente: Espaço (alvo ainda sem compilar)",
  spaceWalls: "pendente: Espaço (alvo ainda sem compilar)",
  spaceSwapOther: "pendente: Espaço (alvo ainda sem compilar)",
  spaceOtherScene: "pendente: Espaço (alvo ainda sem compilar)",
  spaceRadius: "pendente: Espaço (alvo ainda sem compilar)",
  spaceTimeRate: "pendente: Espaço (alvo ainda sem compilar)",
  pocketBase: "pendente: Espaço (alvo ainda sem compilar)",
  pocketPerLevel: "pendente: Espaço (alvo ainda sem compilar)"
});
