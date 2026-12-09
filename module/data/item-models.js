import { NIHILITY, getXpForNextLevel, migrateStructureTarget, skillAtMaxLevel } from "../core/config.js";

const fields = foundry.data.fields;

/**
 * Bloco `shop` do Item (Lojas, G2): preço geral de referência, estoque, ajuste de preço e
 * etiquetas. Vale para o Item como ele aparece NUMA LOJA (o Ator-loja guarda os Itens dela):
 * `stock` vazio = infinito; `restockTo` = quanto o estoque volta a ter ao reabastecer (vazio =
 * não repõe); `priceOverride` (na moeda do preço) vence preço base, multiplicador e sorteio.
 * `currency` vazio = a moeda do "Valor" do Item (Item Geral) ou a primeira da lista (Módulo).
 */
function shopItemSchema() {
  return new fields.SchemaField({
    basePrice: new fields.NumberField({ required: false, initial: 0, min: 0 }),
    currency: new fields.StringField({ required: false, initial: "", blank: true }),
    stock: new fields.NumberField({ required: false, nullable: true, integer: true, initial: null, min: 0 }),
    restockTo: new fields.NumberField({ required: false, nullable: true, integer: true, initial: null, min: 0 }),
    priceOverride: new fields.NumberField({ required: false, nullable: true, initial: null, min: 0 }),
    /** Software/digital (lote C): na compra online chega na hora direto no inventário, sem depósito nem prazo. */
    digital: new fields.BooleanField({ required: false, initial: false }),
    /** Prazo de entrega próprio, em horas do mundo (vazio = o prazo da loja). Só vale para item físico. */
    deliveryHours: new fields.NumberField({ required: false, nullable: true, initial: null, min: 0 }),
    tags: new fields.ArrayField(new fields.StringField(), { required: false, initial: [] })
  });
}

/**
 * Schema reaproveitado por Item Geral, Modificação de Parte do Corpo e Módulo de
 * Nave: uma Habilidade opcional concedida enquanto equipado/instalado/online.
 * Tier travado em NIHILITY.ITEM_GRANTABLE_SKILL_TIERS (nunca Único/Ultimate —
 * essas só nascem de fusão/narrativa, nunca de um item). Presença = `name` não vazio.
 *
 * Carrega a Skill INTEIRA (a mesma mecânica de uma Sub-Skill — dano, efeitos, alcance, custo
 * por rodada, animação…) mais uma lista plana de Sub-Skills. Antes guardava só nome/descrição/
 * custo/tier, então a Skill chegava na ficha sem mecânica nenhuma, e qualquer edição feita lá
 * se perdia ao desequipar e equipar de novo. Itens salvos no formato antigo continuam válidos:
 * os campos novos só ganham seus valores iniciais.
 */
function grantedSkillSchema() {
  return new fields.SchemaField({
    ...skillMechanicsFields(),
    name: new fields.StringField({ required: false, initial: "" }),
    tier: new fields.StringField({
      required: true,
      initial: "normal",
      choices: NIHILITY.ITEM_GRANTABLE_SKILL_TIERS
    }),
    subSkills: new fields.ArrayField(subSkillSchema(), { required: false, initial: [] })
  });
}

/**
 * Modificadores Condicionais ("Quando → Então"), em Título, Skill e Item Geral. A regra de quando
 * cada um vale e o que faz mora em conditional-modifiers.js; aqui só a forma salva.
 *  - `when.kind`: WHEN_KINDS; `when.value`: id de Traço/Condição/Elemento; `when.threshold`: % de Vida
 *  - `then.kind`: THEN_KINDS; `then.target`: atributo ("any" = qualquer) ou alvo de Resistência
 *    ("general"/id de elemento); `then.value`: número
 *  - `perEach`: multiplica pelo número de Condições no oponente/em si mesmo
 *  - `perLevels`/`timesDarkness`: escala (1.120.0), ver combat/conditional-modifiers.js
 *  - `activeState`: só numa Skill Ativa — "on" (ligada, o padrão), "off" (desligada) ou "always"
 */
function conditionalModifiersSchema() {
  return new fields.ArrayField(
    new fields.SchemaField({
      when: new fields.SchemaField({
        kind: new fields.StringField({ required: true, initial: "always" }),
        value: new fields.StringField({ required: false, initial: "", blank: true }),
        threshold: new fields.NumberField({ required: false, initial: 50 })
      }),
      then: new fields.SchemaField({
        kind: new fields.StringField({ required: true, initial: "damagePercent" }),
        target: new fields.StringField({ required: false, initial: "any", blank: true }),
        value: new fields.NumberField({ required: false, initial: 10 })
      }),
      perEach: new fields.StringField({ required: false, initial: "", blank: true }),
      /** "A cada N níveis da Skill" (1.120.0): vezes = ⌊nível ÷ N⌋, mínimo 1. 0 = sem escala. Só conta em Skill (a fonte tem nível). */
      perLevels: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0 }),
      /** "Vezes a escuridão" (1.120.0): multiplica o valor pela escuridão da cena do Token (0–1) e arredonda no fim. */
      timesDarkness: new fields.BooleanField({ required: false, initial: false }),
      /** Skill Ativa (8c.1): "on" só ligada, "off" só desligada, "always"; vazio = "on" (como sempre foi). */
      activeState: new fields.StringField({ required: false, initial: "", blank: true })
    }),
    { required: false, initial: [] }
  );
}

/**
 * Modificador PERMANENTE de HP/Mana (não usa duração/Active Effect — soma direto
 * na fórmula sempre que a fonte estiver ativa: Skill possuída, Item equipado,
 * Modificação instalada). Reaproveitado por SkillDataModel, GenericItemDataModel
 * e cada entrada de installedMods do BodyPartDataModel.
 */
/**
 * "Regeneração por rodada" (prancha 7): % da máxima que volta no início do turno, em combate —
 * energia (Mana, Ki…) e Vida (com o tipo: Cura ou Regeneração). Em Skill (escala com o Poder do
 * nível; Ativa só ligada), Título e Item Geral (só equipado). Ver regen-rules.js.
 */
function regenSchema() {
  return new fields.SchemaField({
    energyPercent: new fields.NumberField({ required: false, initial: 0, min: 0 }),
    hpPercent: new fields.NumberField({ required: false, initial: 0, min: 0 }),
    hpKind: new fields.StringField({ required: false, initial: "cura", choices: ["cura", "regeneracao"] })
  });
}

function statModifiersSchema() {
  return new fields.SchemaField({
    hp: new fields.NumberField({ required: true, integer: true, initial: 0 }),
    energy: new fields.NumberField({ required: true, integer: true, initial: 0 }),
    /** Invasão (1.127.0): soma na Firewall e na Proteção arcana de quem leva a fonte (ver invasion-rules.js). */
    firewall: new fields.NumberField({ required: false, integer: true, initial: 0 }),
    arcane: new fields.NumberField({ required: false, integer: true, initial: 0 })
  });
}

/**
 * Bônus PERMANENTE em Atributos de Combate concedido por um Item equipado ou uma
 * Modificação instalada: [{ attribute, amount }]. Ao contrário do bônus de Título,
 * NUNCA entra no cálculo de HP/Mana Máximo (que usa só `points` do jogador + Título)
 * — soma apenas em `effectiveTotal`/rolagem, junto com buffs temporários de Skill.
 * Reaproveitado por GenericItemDataModel e cada entrada de installedMods do BodyPart.
 */
function attributeBonusesSchema() {
  return new fields.ArrayField(
    new fields.SchemaField({
      attribute: new fields.StringField({ required: true, choices: NIHILITY.COMBAT_ATTRIBUTES }),
      amount: new fields.NumberField({ required: true, integer: true, initial: 0 })
    }),
    { required: false, initial: [] }
  );
}

/**
 * Campos de uso compartilhados por `SkillDataModel` e `subSkillSchema()`, além da mecânica em
 * si (effectType/damageFormula/effects/etc.):
 *  - `hasUpkeep`/`upkeepCost`: cobrem uma Skill "Ativa". O `cost` (campo separado, já existente
 *    em cada schema) é gasto UMA VEZ ao ligar, e passa a drenar `upkeepCost` a CADA rodada (via
 *    `tickActorUpkeepSkills` em upkeep.js, chamada do mesmo hook `updateCombat` que já
 *    tica Veneno/cura) até ser desativada de novo pelo botão "Usar" ou até a Energia zerar
 *    sozinha. `active` é estado de EXECUÇÃO, não configuração — nunca copiado ao clonar/fundir
 *    uma Skill (skill-snapshot.js), sempre nasce `false`.
 *  - `animationPath`: caminho opcional de vídeo/imagem/som tocado ao usar, via o módulo
 *    opcional Sequencer (ver module/vfx.js) — "" = sem animação, e sem o Sequencer instalado
 *    o campo simplesmente não faz nada (nunca quebra o uso da Skill).
 */
function usageFields() {
  return {
    hasUpkeep: new fields.BooleanField({ required: false, initial: false }),
    upkeepCost: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0 }),
    /**
     * Golpe de arma (H6): "" = nenhum; senão o id de um Tipo de arma ("unarmed" = golpe desarmado). Uma Skill de
     * dano com isto conta como ataque daquele tipo: a Maestria que o cobre multiplica o dano, rende XP e conta
     * para aprender pela prática. Uma Sub-Skill com o campo vazio herda o da Skill-mãe (resolveWeaponStrike).
     */
    weaponStrike: new fields.StringField({ required: false, initial: "", blank: true }),
    /**
     * O golpe de arma (não desarmado) exige uma arma compatível equipada (a do tipo ou de um subtipo dele).
     * Sub-Skill que herda o golpe da Skill-mãe herda também esta marca. Desligado = usa sem arma.
     */
    strikeRequiresWeapon: new fields.BooleanField({ required: false, initial: true }),
    active: new fields.BooleanField({ required: false, initial: false }),
    animationPath: new fields.StringField({ required: false, initial: "" }),
    /** Aceita investir mais (ou menos) Mana que o Custo — ver manaInvestmentPower em config.js. */
    variableMana: new fields.BooleanField({ required: false, initial: false }),
    /**
     * Marca "Mágica" (antimagia): "auto" = mágica quando custa a energia do personagem ou tem Dano
     * Mágico; "magic"/"mundane" forçam. Nave nunca é mágica no automático. Ver isMagicUse.
     */
    magicTag: new fields.StringField({ required: false, initial: "auto", choices: ["auto", "magic", "mundane"] }),
    /**
     * Natureza (caixas "Mágico" e "Tecnológico"; as duas = tecnomágico, nenhuma = analógico).
     * `null` = ainda não escolhida: vale a regra antiga (`magicTag` + automático) e, para
     * tecnológico, só Nave/Veículo. Ao salvar a ficha viram true/false. Ver isMagicUse/isTechUse.
     */
    isMagic: new fields.BooleanField({ required: false, nullable: true, initial: null }),
    isTech: new fields.BooleanField({ required: false, nullable: true, initial: null }),
    /**
     * Engenharia (Lote 9): quem tem esta Skill pode "Consertar…" uma placa danificada (a dele ou, com o
     * aval do Mestre, a de outra pessoa). Configuração da Skill, não estado: vai nas listas de cópia.
     */
    engineering: new fields.BooleanField({ required: false, initial: false }),
    /**
     * Estado de uso: Mana investida ÷ Custo na última vez que a Skill foi LIGADA (Habilidade
     * Ativa). O Custo por rodada é cobrado vezes esta razão enquanto ela estiver ligada.
     */
    investRatio: new fields.NumberField({ required: false, initial: 1, min: 0 }),
    /** Recarga: depois de usada, a Skill fica bloqueada por N turnos do dono (só em combate). 0 = sem. */
    cooldown: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0 }),
    /** Preparo: fica pronta em N rodadas; o Custo é pago em N partes, uma por turno de preparo. 0 = na hora. */
    prepTurns: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0 }),
    /** Alcance em metros (H4). 0 = sem limite — tudo salvo antes continua igual. */
    range: new fields.NumberField({ required: false, initial: 0, min: 0 }),
    /**
     * Origem da forma de área (Emissão/Zona): "caster" sai de quem lança (ou da Marca), "free" é posta
     * onde se quiser. `null` (Skill salva antes do H4) vale "free", o comportamento de sempre; uma
     * Skill NOVA criada pela ficha nasce "caster".
     */
    areaOrigin: new fields.StringField({ required: false, nullable: true, initial: null, choices: ["caster", "free"] }),
    /** A partir deste nível a forma presa em quem lança passa a ser livre (0 = nunca). */
    areaFreeLevel: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0 }),
    /**
     * Quem a área (Emissão/Zona) atinge: "all" todos (o de sempre), "notCaster" todos menos quem
     * lançou, "allies" quem lançou e o mesmo lado (disposição do Token), "enemies" só o outro lado.
     * Morto nunca é atingido por área. Ver `areaAffectsTarget` (area-geometry.js).
     */
    areaAffects: new fields.StringField({ required: false, initial: "all", choices: ["all", "notCaster", "allies", "enemies", "othersExceptTarget"] }),
    /**
     * "Só se…" da Skill inteira (8c.1): conferido depois de escolher o alvo e ANTES de pagar o Custo
     * (ex.: "só se o alvo tem a Marca do Duelo posta por mim"). `kind` vazio = sempre. Desligar uma
     * Ativa nunca é barrado. Mesma forma do `onlyIf` de um Efeito; ver skills/only-if-rules.js.
     */
    onlyIf: new fields.SchemaField({
      kind: new fields.StringField({ required: false, initial: "", blank: true }),
      value: new fields.StringField({ required: false, initial: "", blank: true }),
      threshold: new fields.NumberField({ required: false, initial: 50 })
    }),
    /**
     * Estrutura (Mecânica "structure"): de onde sai (8c.2). "click" = quem usa a põe no mapa (o de sempre);
     * "caster" = sem clique, o centro é quem usa; "target" = sem clique, o centro é o alvo escolhido.
     */
    structurePlace: new fields.StringField({ required: false, initial: "click", choices: ["click", "caster", "target"] }),
    /**
     * "+ por nível" (1.118.0): metros que a área (Emissão, Zona ou Estrutura) ganha a cada nível da Skill além do
     * primeiro. Tamanho efetivo = base + por nível × (nível − 1); a base é `areaDistance` (Emissão/Zona) ou o tamanho
     * do catálogo (Estrutura). 0 = o tamanho não cresce (tudo salvo antes).
     */
    areaPerLevel: new fields.NumberField({ required: false, initial: 0, min: 0 }),
    /** "Raio base" da Estrutura (1.119.0): o tamanho de partida desta Skill; 0 = o do catálogo de Estruturas. */
    structureSize: new fields.NumberField({ required: false, initial: 0, min: 0 }),
    /**
     * "Roubo de vida" (1.119.0): % do dano que entrou na Vida do alvo que volta, em cura, para quem usou (0 = nada).
     * Sai no Aplicar do card de dano e o Desfazer o desfaz. Ver combat/life-steal-rules.js.
     */
    lifeSteal: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0, max: 100 }),
    /**
     * Golpes N (1.123.0): o dano/efeito sai N vezes no mesmo uso (1 a 10), sem pagar de novo; cada golpe é uma rolagem e um card.
     * `chainChance`/`chainRadius`/`chainRepeat` ligam a corrente "Saltar entre alvos": depois de cada golpe, cada alvo até
     * `chainRadius` m do último rola a chance e o raio salta para o mais perto que passou (`chainRepeat`: o mesmo alvo de novo
     * entra na disputa). 0 = sem corrente. Ver skills/strikes-rules.js.
     */
    strikes: new fields.NumberField({ required: false, integer: true, initial: 1, min: 1, max: 10 }),
    chainChance: new fields.NumberField({ required: false, initial: 0, min: 0, max: 100 }),
    chainRadius: new fields.NumberField({ required: false, initial: 0, min: 0 }),
    chainRepeat: new fields.BooleanField({ required: false, initial: false }),
    /** Zona (1.120.0): a Zona escurece o mapa de verdade (luz negativa do Foundry no lugar dela, apagada com ela); quem está dentro conta como "no escuro". */
    zoneDarkens: new fields.BooleanField({ required: false, initial: false }),
    /** Predação (1.120.0): "all" = Skills, pontos e forma (como sempre); "forms" = só formas (a Skill guarda o molde como Sub-Skill de Forma, sem rolar Skills, metade dos pontos). */
    predationTakes: new fields.StringField({ required: false, initial: "all", choices: ["all", "forms"] }),
    /** Estrutura: "Segue quem lançou" — a instância anda junto com o Token de quem a ergueu (aura). */
    structureFollows: new fields.BooleanField({ required: false, initial: false }),
    /** Ativa: desliga quando o alvo escolhido ao ligar cai (Caído, Inconsciente, morto). Quem usa cair já desliga. */
    endsWhenTargetFalls: new fields.BooleanField({ required: false, initial: false }),
    /**
     * Ativa com Estrutura fechada em volta (o duelo): o que acontece se alguém além de quem usa e do alvo
     * termina um movimento dentro dela. "break" desliga a Skill; "include" aplica a ele as partes que miram o alvo.
     */
    intruderRule: new fields.StringField({ required: false, initial: "", blank: true, choices: ["", "break", "include"] }),
    /**
     * Mecânica "reroll" (8d.2): usada no chat DEPOIS de ver uma rolagem. `rerollWho`: de quem ("own" só as
     * minhas, "allies", "any" inclui as do Mestre); `rerollKeep`: o que fica ("new", "best", "worst" e, só numa
     * Skill Ultimate, "choose" = escolhe na hora); `rerollKinds`: que tipos de rolagem alcança. Ver reroll-rules.js.
     */
    rerollWho: new fields.StringField({ required: false, initial: "own", choices: ["own", "allies", "any"] }),
    rerollKeep: new fields.StringField({ required: false, initial: "new", choices: ["new", "best", "worst", "choose"] }),
    rerollKinds: new fields.SchemaField({
      attribute: new fields.BooleanField({ required: false, initial: true }),
      initiative: new fields.BooleanField({ required: false, initial: true }),
      damage: new fields.BooleanField({ required: false, initial: true }),
      chances: new fields.BooleanField({ required: false, initial: true })
    }),
    /** Estado: uuid do alvo escolhido ao ligar (`endsWhenTargetFalls`/`intruderRule`). Nunca copiado. */
    activeTargetUuid: new fields.StringField({ required: false, initial: "", blank: true }),
    /** Estado: fator do custo de ter ligado esta Ativa pela Marca (1 = normal). Nunca copiado. */
    markFactor: new fields.NumberField({ required: false, initial: 1, min: 1 }),
    /** Estado: turnos do dono até poder usar de novo (ver cooldown-rules.js). Nunca copiado ao clonar/fundir. */
    cooldownRemaining: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0 })
  };
}

/**
 * Uma entrada de `effects[]` (Efeito Temporário de uma Skill/Sub-Skill) — reaproveitada por
 * `subSkillSchema()` e `SkillDataModel.effects`.
 *  - `conditionId`: "" = sem Condição nomeada (debuff/buff numérico genérico, como sempre foi).
 *    Qualquer outro valor = id de getActiveStatusConditions() (config.js) — dá nome/ícone
 *    reconhecível (ícone de status no token, via `ActiveEffect.statuses`) só pra flavor/UI;
 *    não bloqueia nenhuma ação sozinho (ver skill-effects.js).
 *  - `periodic`: quando true, `amount` é aplicado A CADA TICK (não uma vez só) — só faz
 *    sentido pra target "hp"/"energy" (veneno/cura contínua); `durationRounds` vira "quantos
 *    ticks restam" nesse caso, em vez de "quantos rounds até expirar".
 *  - `tickUnit`: só relevante quando `periodic`. "combatRound" tica sozinho a cada turno do
 *    Ator dono do efeito; "manual" espera um clique no botão "Aplicar Tick" da ficha (cobre
 *    cura/dano de longo prazo fora de combate).
 *  - `damageElements`: só relevante quando `periodic` E `amount` negativo (tick de dano, tipo
 *    Veneno) — 0+ ids de getActiveDamageElements(), usados só pra Resistência Elemental reduzir
 *    o tick (ver `tickPeriodicEffect` em effects-apply.js). Cura periódica (`amount` positivo)
 *    ignora esse campo e sempre aplica o valor cheio — não existe conceito de "resistir à
 *    própria cura" neste sistema. Diferente do dano "normal" (`rollSkillDamage`), um tick nunca
 *    passa por Defesa Mágica — só Resistência Geral/Elemental reduzem (decisão de balanceamento
 *    deliberada: Veneno Mágico ignora Defesa Mágica de propósito), por isso não existe um
 *    `isMagicDamage` aqui.
 *  Reaplicar a MESMA Condição (mesmo `conditionId`, não vazio) em quem já está afetado por ela
 *  NÃO cria um segundo Active Effect — soma `durationRounds`/ticks restantes no existente (ver
 *  `applyEffectsToActor` em effects-apply.js).
 */
/** Sorte (8d.1): `{attributes, damage, chances}` em % (negativo = azar). Ver combat/luck-rules.js. */
function luckSchema() {
  return new fields.SchemaField({
    attributes: new fields.NumberField({ required: false, initial: 0 }),
    damage: new fields.NumberField({ required: false, initial: 0 }),
    chances: new fields.NumberField({ required: false, initial: 0 })
  });
}

function effectEntrySchema() {
  return new fields.SchemaField({
    /**
     * Id estável do efeito (1.124.0): a progressão por chance guarda os pontos por id, nunca por posição na lista
     * (reordenar ou apagar um efeito não troca de dono as chances dos outros). Vazio até a primeira gravação da Skill
     * (`withStableIds`, skills/chance-rules.js); copiado junto com o efeito.
     */
    id: new fields.StringField({ required: false, initial: "", blank: true }),
    /**
     * "Drenar" (1.123.0): num efeito negativo de Vida/Mana (na hora ou periódico) ou de um atributo de combate, quem usa
     * recebe o que o alvo perdeu (atributo: o mesmo X pelo mesmo tempo, dois efeitos ligados). Ver skills/drain-rules.js.
     */
    drain: new fields.BooleanField({ required: false, initial: false }),
    /** Só no alvo "reflect" (Refletir, 1.123.0): `amount` = % devolvido; marcado, só o que o Escudo segurou conta. Ver combat/reflect-rules.js. */
    reflectShieldOnly: new fields.BooleanField({ required: false, initial: false }),
    /** Só no alvo "luck" (Sorte, 8d.1): `amount` = % de sorte (negativo = azar); estes são os escopos onde vale. */
    luckScopes: new fields.SchemaField({
      attributes: new fields.BooleanField({ required: false, initial: false }),
      damage: new fields.BooleanField({ required: false, initial: false }),
      chances: new fields.BooleanField({ required: false, initial: false })
    }),
    /** Alvos "weaponElement" e "bodyElement": o Elemento que as armas causam / que o alvo passa a ser. */
    elementId: new fields.StringField({ required: false, initial: "", blank: true }),
    /** Alvo "unarmedType": o Tipo de arma (id de getActiveWeaponTypes) em que o ataque desarmado se transforma. */
    weaponTypeId: new fields.StringField({ required: false, initial: "", blank: true }),
    target: new fields.StringField({ required: true, choices: NIHILITY.EFFECT_TARGETS }),
    amount: new fields.NumberField({ required: true, integer: true, initial: 1 }),
    /**
     * Vida, Mana e Escudo: "flat" = `amount` em pontos (como sempre foi); "percentMax" = `amount` %
     * do máximo do alvo (Vida máxima para Vida e Escudo, Mana máxima para Mana), resolvido na hora
     * de aplicar — uma Poção de 25% vale igual no nível 1 e no 50 (ver resolveEffectAmount).
     */
    amountMode: new fields.StringField({ required: false, initial: "flat", choices: ["flat", "percentMax"] }),
    /**
     * Só relevante pros EFFECT_TARGETS "de Nave" (NIHILITY.SHIP_EFFECT_TARGETS): "flat" soma
     * `amount` direto no resultado (ADD); "multiplier" multiplica (MULTIPLY) — `amount` nesse
     * caso é lido como percentual (ex: 20 = ×1.20), ver `applyEffectsToActor` em effects-apply.js.
     */
    modifierType: new fields.StringField({
      required: false,
      initial: "flat",
      blank: true,
      choices: NIHILITY.EFFECT_MODIFIER_TYPES
    }),
    durationRounds: new fields.NumberField({ required: true, integer: true, initial: 1, min: 0 }),
    conditionId: new fields.StringField({ required: false, initial: "", blank: true }),
    /**
     * Ícone deste efeito específico. "" (padrão) HERDA o ícone da Condição escolhida — e, sem
     * Condição, o da própria Skill. Preenchido, sobrescreve os dois. É o mesmo arranjo que os
     * sistemas grandes do Foundry usam: a Condição define o visual padrão, o efeito pontual pode
     * divergir (um Veneno de ácido e um Veneno de mordida não precisam do mesmo ícone).
     */
    icon: new fields.StringField({ required: false, initial: "", blank: true }),
    periodic: new fields.BooleanField({ required: false, initial: false }),
    tickUnit: new fields.StringField({
      required: false,
      initial: "combatRound",
      blank: true,
      choices: NIHILITY.PERIODIC_TICK_UNITS
    }),
    damageElements: new fields.ArrayField(new fields.StringField(), { required: false, initial: [] }),
    /**
     * Só pro alvo "shield": luz acesa no Token de quem recebe o Escudo (ver lights.js), no formato
     * de `normalizeLightConfig`. `null` = sem luz.
     */
    light: new fields.ObjectField({ required: false, nullable: true, initial: null }),
    /**
     * Só pro alvo "shield" numa Habilidade Ativa (Escudo que se mantém, ex.: Barreiras
     * Múltiplas): quanto o Escudo regenera no início de cada turno de quem mantém a Skill, e o
     * teto do total do Escudo (0 = sem teto). Ver sustainedShieldGain em damage-rules.js.
     */
    shieldRegen: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0 }),
    shieldCap: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0 }),
    /**
     * Só num Periódico de Vida positivo (cura), com "Ferimentos por parte" ligado: o que a cura faz
     * nas Partes do Corpo — "cura" (feridas), "regeneracao" (também refaz partes perdidas; numa
     * Skill Única/Ultimate conserta próteses) ou "reparo" (só próteses). Ver partHealing.
     */
    healKind: new fields.StringField({ required: false, initial: "cura", blank: true }),
    /**
     * Só quando a Condição é uma Maldição: o que fazer quando a vítima não tem Mana para pagar,
     * só para esta Skill ("" = o que a Maldição do catálogo diz). Ver curse-rules.js.
     */
    curseOnUnpaid: new fields.StringField({ required: false, initial: "", blank: true }),
    /**
     * "Fura imunidade e resistência a Condição" (1.119.0): só quando o efeito tem Condição. A Condição pega mesmo em
     * quem é Imune e sem a demora e a redução da Resistência (a Skill que faz sangrar o que não sangra). Vale por
     * efeito, não pela Skill inteira. Ver combat/condition-guard.js.
     */
    piercesCondition: new fields.BooleanField({ required: false, initial: false }),
    /**
     * Só no alvo "push" (Empurrar/Puxar, J1): `amount` são METROS; "push" afasta de quem usou (ou do
     * centro da área), "pull" aproxima, "choose" pergunta ao usar. `immuneTraits`: Traços (ids) de
     * quem não sai do lugar. Ver forced-movement-rules.js.
     */
    pushDirection: new fields.StringField({ required: false, initial: "push", blank: true, choices: ["push", "pull", "choose"] }),
    immuneTraits: new fields.ArrayField(new fields.StringField(), { required: false, initial: [] }),
    /**
     * Só no alvo "magicDampen" (Magia enfraquecida, 8c.2): a chance (%) de cada uso mágico de quem tem o
     * efeito sair com a força em `amount` % (50 = metade). 100 = sempre.
     */
    chance: new fields.NumberField({ required: false, initial: 100, min: 0, max: 100 }),
    /**
     * Só no alvo "dispelMagic" (Dissipar, 8d.2): o que termina. "all" = todo efeito mágico do alvo de nível ≤
     * o da Skill; "marks" = só as marcas; "condition" = só a Condição em `conditionId`.
     */
    dispelScope: new fields.StringField({ required: false, initial: "all", blank: true, choices: ["all", "marks", "condition"] }),
    /**
     * Só no alvo "timeRate" (Ritmo do tempo, 8e): o fator. Maior que 1 acelera (×N), menor que 1 desacelera;
     * 1 não muda nada. A duração é a `durationRounds` do efeito (0 numa Ativa = enquanto ligada). Ver combat/time-rate.js.
     */
    timeFactor: new fields.NumberField({ required: false, initial: 2, min: 0.01, max: 1000 }),
    /** Só no alvo "timeRate": PARAR o tempo do alvo (fator 0, 8e.4). Ignora `timeFactor`. A duração (rodadas de quem lançou) é a `durationRounds`. Ver combat/time-stop.js. */
    timeStop: new fields.BooleanField({ required: false, initial: false }),
    /** Só no alvo "timeRate": REVERTER o tempo do alvo (8e.7/8e.8). Ignora `timeFactor`. `durationRounds` = quantas rodadas voltam (teto: Regras desta mesa). Ver combat/time-rewind.js. */
    timeRewind: new fields.BooleanField({ required: false, initial: false }),
    /**
     * Só no alvo "space" (Espaço, 8f): o modo. "jump" = Saltar, "swap" = Trocar (lote 1), "portal" (lote 3), "pocket" = Bolso (lote 4) e
     * "domain" = Domínio (lote 5). O alcance é o `range` da Skill; a duração do Portal e do Domínio é a `durationRounds`.
     * Ver combat/space.js e combat/space-rules.js.
     */
    spaceMode: new fields.StringField({ required: false, initial: "jump", blank: true, choices: ["jump", "swap", "portal", "pocket", "domain"] }),
    /** Só no alvo "space": o teleporte RESPEITA paredes (padrão falso: ignora, como o empurrão). Parede no caminho recusa o uso. */
    spaceWalls: new fields.BooleanField({ required: false, initial: false }),
    /** Só no alvo "space" modo Trocar: troca o alvo com OUTRO Token escolhido (em vez de com quem usa). */
    spaceSwapOther: new fields.BooleanField({ required: false, initial: false }),
    /** Só no alvo "space" modo Portal (lote 3): o portal pode levar a OUTRA cena (escolhida ao abrir). */
    spaceOtherScene: new fields.BooleanField({ required: false, initial: false }),
    /** Só no alvo "space" modos Portal e Domínio: o raio em metros (0 = o padrão: 1 m no Portal, 10 m no Domínio). A duração é a `durationRounds`. */
    spaceRadius: new fields.NumberField({ required: false, initial: 0, min: 0 }),
    /** Só no alvo "space" modo Domínio (lote 5): ritmo do tempo lá dentro (1 = o normal; só vale com o bloco de tempo ligado). */
    spaceTimeRate: new fields.NumberField({ required: false, initial: 1, min: 0.0000000001, max: 1000000 }),
    /** Só no alvo "space" modo Bolso (lote 4): espaços do Bolso no nível 1 e quantos a mais por nível. O peso dentro é sempre 100% reduzido. */
    pocketBase: new fields.NumberField({ required: false, integer: true, initial: 5, min: 0 }),
    pocketPerLevel: new fields.NumberField({ required: false, integer: true, initial: 5, min: 0 }),
    /**
     * "Só se…" (8.1a): o efeito só pega quando isto vale no alvo (ou em quem usou). `kind` vazio =
     * sempre. Mesma linguagem do "Quando" do "Quando → Então"; ver skills/only-if-rules.js.
     */
    onlyIf: new fields.SchemaField({
      kind: new fields.StringField({ required: false, initial: "", blank: true }),
      value: new fields.StringField({ required: false, initial: "", blank: true }),
      threshold: new fields.NumberField({ required: false, initial: 50 })
    })
  });
}

/**
 * Snapshot mecânico completo de UM componente consumido numa Fusão — os mesmos campos de
 * mecânica que uma Skill de verdade tem (Tier/Nível/Custo/Descrição/Resistência/Mecânica ao
 * Usar/Dano/Efeitos/Alcance), só que congelados no momento da Fusão: editar a Sub-Skill aqui
 * não muda a Skill original (se ainda existir em algum Compêndio) nem vice-versa. "Usar
 * Habilidade" numa Skill com Sub-Skills deixa escolher qual componente disparar — cada um
 * rola/aplica com os próprios campos daqui (ver `useSkillEffect` em skill-effects.js), igual
 * as Skills Únicas do Tensura, que têm várias sub-habilidades nomeadas dentro de uma só Skill
 * "guarda-chuva". Nunca aninha: se um componente já era ele mesmo uma Fusão, os Sub-Skills
 * DELE entram achatados aqui direto (ver `buildGenericFusionData` em skill-economy.js) — a lista
 * final é sempre plana, nunca uma árvore.
 */
function subSkillSchema() {
  return new fields.SchemaField(skillMechanicsFields());
}

/**
 * Os campos mecânicos de uma Skill, como objeto solto: base de `subSkillSchema` e de
 * `grantedSkillSchema`, que precisam do mesmo conjunto (as duas são "uma Skill guardada dentro
 * de outro documento").
 */
function skillMechanicsFields() {
  return {
    /** Id estável da Sub-Skill (1.124.0): chave das chances guardadas na Skill-mãe (`chanceBonus`). Vazio até a primeira gravação. */
    uid: new fields.StringField({ required: false, initial: "", blank: true }),
    name: new fields.StringField({ required: true, initial: "" }),
    tier: new fields.StringField({ required: false, initial: "normal", choices: NIHILITY.SKILL_TIERS }),
    level: new fields.NumberField({ required: false, integer: true, initial: 1, min: 1 }),
    cost: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0 }),
    ...usageFields(),
    description: new fields.HTMLField({ required: false, initial: "" }),
    resistanceTarget: new fields.StringField({ required: false, initial: "" }),
    effectType: new fields.StringField({ required: false, initial: "none", choices: NIHILITY.SKILL_EFFECT_TYPES }),
    damageFormula: new fields.StringField({ required: false, initial: "" }),
    scalingAttribute: new fields.StringField({ required: false, initial: "", blank: true }),
    isMagicDamage: new fields.BooleanField({ required: false, initial: false }),
    isAbsoluteDamage: new fields.BooleanField({ required: false, initial: false }),
    damageScale: new fields.StringField({ required: false, initial: "", blank: true }),
    damageElements: new fields.ArrayField(new fields.StringField(), { required: false, initial: [] }),
    effects: new fields.ArrayField(effectEntrySchema(), { required: false, initial: [] }),
    targetType: new fields.StringField({ required: false, initial: "targeted", choices: ["targeted", "self", "emission", "zone", "structure"] }),
    /** Só pra Mecânica "structure": id do catálogo de Estruturas (getStructures em config.js). */
    structureId: new fields.StringField({ required: false, initial: "", blank: true }),
    structureRegen: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0 }),
    structureRegenCost: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0 }),
    /** Mecânica "form" (H5): uuid da ficha-molde da forma. */
    formActorUuid: new fields.StringField({ required: false, initial: "", blank: true }),
    // `blank: true` é obrigatório aqui: um StringField com `choices` some com o `blank: true`
    // implícito que todo StringField normal tem — sem isso, o próprio "" inicial falha a
    // validação ("may not be a blank string") assim que o campo não é setado explicitamente.
    areaShape: new fields.StringField({ required: false, initial: "", blank: true, choices: ["", "circle", "cone", "ray"] }),
    areaDistance: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0 }),
    areaAngle: new fields.NumberField({ required: false, integer: true, initial: 53, min: 1, max: 360 }),
    zoneRounds: new fields.NumberField({ required: false, integer: true, initial: 3, min: 1 })
  };
}

/**
 * Habilidade (Skill). Suporta Tiers, Sub-Skills (só existem em Skills Fundidas — snapshot dos
 * componentes consumidos, ver `subSkillSchema`) e a linhagem de fusão (só os NOMES, pra
 * auditoria/exibição — quem quiser o efeito de um componente usa o snapshot em `subSkills`,
 * não `fusionSources`), usada pelo AI Helper e pela regra geral de consumo por tier (uma
 * skill só funde fontes de tier ≤ o dela).
 */
/**
 * Estrutura deixou de ser Tipo de Alvo e virou Mecânica ao Usar (1.38). Converte o molde da
 * Skill e as Sub-Skills dele, onde quer que estejam guardados.
 */
function migrateGrantedStructure(grant) {
  if (!grant || typeof grant !== "object") return;
  migrateStructureTarget(grant);
  for (const sub of grant.subSkills ?? []) migrateStructureTarget(sub);
}

export class SkillDataModel extends foundry.abstract.TypeDataModel {
  /** @override */
  static migrateData(source) {
    migrateGrantedStructure(source);
    return super.migrateData(source);
  }

  /** Mesmo teto do XP de Personagem, aplicado na preparação — ver `deriveExperience` em character-model.js. */
  prepareDerivedData() {
    const max = getXpForNextLevel(this.level);
    this.xpMax = max;
    this.xp = Math.clamp(this.xp ?? 0, 0, max);
    // Nível máximo (1.124.0): no máximo o XP para de entrar, como na Maestria evoluída (só a Evolução continua).
    this.atMaxLevel = !this.resistanceTarget && !this.weaponMastery && skillAtMaxLevel(this);
    this.xpReady = this.xp >= max && !this.atMaxLevel;
    this.xpPercent = max > 0 ? Math.round((this.xp / max) * 100) : 0;
  }

  static defineSchema() {
    return {
      tier: new fields.StringField({
        required: true,
        initial: "normal",
        choices: NIHILITY.SKILL_TIERS
      }),
      level: new fields.NumberField({ required: true, integer: true, initial: 1, min: 1 }),

      /**
       * XP acumulado rumo ao próximo nível DESTA Skill — mesma regra do XP de Personagem: trava
       * no teto do nível atual e para de acumular até o Mestre subir o nível (o botão de Level Up
       * da Skill é GM-only). É isso que impede farmar uso repetido e chegar com vários níveis
       * pagos adiantados.
       */
      xp: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0 }),

      /**
       * Progressão por chance (1.124.0): os pontos de chance que o Chance do ciclo de níveis já deu, por chave estável
       * (`jump`, `effect:<id>`, `sub:<uid>:effect:<id>`, `element:<id>:<n>`…). ESTADO (como o `xp`): fica fora de todas
       * as listas de cópia; a Evolução e a Fusão recomeçam do melhor que existia (skills/chance-rules.js).
       */
      chanceBonus: new fields.ObjectField({ required: false, initial: () => ({}) }),
      /**
       * "Sem limite" (1.124.0, só o Mestre marca): a Skill não tem nível máximo; passado o que seria o máximo, todo nível
       * é Poder. Também fora de todas as listas de cópia (como `coreSkill`): Fusão e Evolução não herdam.
       */
      unlimitedLevel: new fields.BooleanField({ required: false, initial: false }),

      /** Custo de Energia pra "Usar" a skill (não confundir com o Ponto de Habilidade gasto pra criá-la — esse é fixo em 1, ver skill-economy.js). */
      cost: new fields.NumberField({ required: true, integer: true, initial: 0, min: 0 }),
      ...usageFields(),
      description: new fields.HTMLField({ required: false, initial: "" }),

      /** Sub-Skills — só existem em Skills Fundidas, ver `subSkillSchema()` acima. */
      subSkills: new fields.ArrayField(subSkillSchema(), { required: false, initial: [] }),

      /**
       * Combinada (8c.2): um uso dispara TODAS as Sub-Skills em ordem, nos mesmos alvos, com o Custo da
       * Skill-mãe pago uma vez. Desligado (o padrão), "Usar" pergunta qual Sub-Skill disparar.
       */
      combined: new fields.BooleanField({ required: false, initial: false }),

      /** Nomes/uuids das skills consumidas em uma fusão (linhagem), para auditoria e regras de consumo. */
      fusionSources: new fields.ArrayField(new fields.StringField(), { required: false, initial: [] }),

      /**
       * Nome da Skill que esta substituiu ao Evoluir — diferente de Fusão (2+ fontes viram
       * Sub-Skills usáveis dentro do resultado), Evolução é 1-pra-1: a Skill antiga não
       * sobrevive como componente algum, só fica esse registro histórico. "" = nunca evoluiu.
       */
      evolvedFrom: new fields.StringField({ required: false, initial: "" }),

      /**
       * Skill pré-feita do sistema ("manaManipulation" | "manaDetection", ver CORE_SKILLS). "" = comum.
       * De propósito fora das listas de cópia de mecânica (fusão/evolução não a herdam).
       */
      coreSkill: new fields.StringField({ required: false, initial: "" }),

      /** Gatilho emocional que originou uma Skill Única (preenchido manual ou via IA). */
      emotionTrigger: new fields.StringField({ required: false, initial: "" }),

      /** Marca se esta skill foi produzida por fusão (vs. concedida manualmente). */
      isFused: new fields.BooleanField({ required: false, initial: false }),

      /**
       * true quando esta skill foi concedida automaticamente por um Item/Modificação/
       * Módulo (equipar/instalar/ligar). Nunca pode ser selecionada pra fusão, e some
       * sozinha quando a fonte é desequipada/removida/desligada.
       */
      isItemGranted: new fields.BooleanField({ required: false, initial: false }),

      /** Bônus "Quando → Então" (ver conditionalModifiersSchema). Habilidade Ativa: só enquanto ligada. */
      /** Contêiner dado pela Skill (bolsa dimensional, estômago do Slime): slots, ilimitado e redução de peso. */
      grantsContainer: new fields.SchemaField({
        enabled: new fields.BooleanField({ required: false, initial: false }),
        slots: new fields.NumberField({ required: false, integer: true, initial: 10, min: 0 }),
        unlimited: new fields.BooleanField({ required: false, initial: false }),
        weightReduction: new fields.NumberField({ required: false, integer: true, initial: 100, min: 0, max: 100 })
      }),

      conditionalModifiers: conditionalModifiersSchema(),

      /**
       * "Ao acertar" (8c.1, passivo): todo golpe de dano de quem tem esta Skill põe a Condição no alvo
       * (no Aplicar do card, como as Condições de elemento). `when`: "always", "on" (só ligada) ou "off"
       * (só desligada); os dois últimos só fazem sentido numa Skill Ativa. `conditionId` vazio = nada.
       */
      onHit: new fields.SchemaField({
        conditionId: new fields.StringField({ required: false, initial: "", blank: true }),
        chance: new fields.NumberField({ required: false, initial: 100, min: 0, max: 100 }),
        rounds: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0 }),
        when: new fields.StringField({ required: false, initial: "always", blank: true }),
        /** "Fura imunidade e resistência a Condição" (1.119.0): a Condição do "ao acertar" ignora Imune e a Resistência. */
        pierce: new fields.BooleanField({ required: false, initial: false })
      }),

      /**
       * Mecânica ao "Usar" a skill — ver NIHILITY.SKILL_EFFECT_TYPES:
       * "none" (padrão, só descritiva), "damage" (rola damageFormula e posta no
       * chat público, com elemento(s) opcional(is)) ou "temporary" (aplica cada
       * entrada de `effects` — buffs/debuffs/drawbacks somam nos 7 Atributos ou em
       * HP/Mana via Active Effect com duração; "shield" é somado direto, sem duração).
       */
      effectType: new fields.StringField({
        required: true,
        initial: "none",
        choices: NIHILITY.SKILL_EFFECT_TYPES
      }),

      damageFormula: new fields.StringField({ required: false, initial: "" }),

      /**
       * Atributo de Combate que escala o dano desta Skill: o resultado da fórmula é multiplicado
       * por `(Atributo.Total)² ÷ divisor` (ver `damageScalingMultiplier` em config.js). Quadrático
       * porque o HP também é — escala linear não acompanha a curva de HP e o combate iria ficando
       * mais longo a cada nível.
       *
       * `""` (padrão) = sem escala: a fórmula vale exatamente como escrita. Toda Skill criada
       * antes desta regra fica nesse estado, então nada de conteúdo antigo muda de dano sozinho.
       * Sem `choices` fixo porque a lista de atributos visíveis é configurável em runtime.
       */
      scalingAttribute: new fields.StringField({ required: false, initial: "", blank: true }),

      /**
       * Independente dos elementos abaixo: só essa flag decide se o dano é reduzido pela
       * Defesa Mágica do alvo (ver `rollSkillDamage` em damage-roll.js). Uma skill pode ser
       * mágica sem elemento (ex: força arcana pura), elemental sem ser mágica (ex: espada em
       * chamas — dano físico com flavor de fogo, não reduzido), ou os dois ao mesmo tempo.
       */
      isMagicDamage: new fields.BooleanField({ required: false, initial: false }),

      /**
       * Dano Absoluto: não pode ser resistido (ignora Defesa Mágica, Resistências, Imunidade e o
       * Escudo pessoal), só desviado — contra Nave a Evasão ainda vale, e o que acerta vai direto
       * na Integridade Estrutural. Ver resolveDamageParts em damage-rules.js.
       */
      isAbsoluteDamage: new fields.BooleanField({ required: false, initial: false }),

      /** Escala do golpe (id de getScaleConfig().scales); vazio = a de quem usa a Skill. */
      damageScale: new fields.StringField({ required: false, initial: "", blank: true }),

      /** 0+ ids de NIHILITY/getActiveDamageElements() — só flavor no chat (pode ter vários ao mesmo tempo). */
      damageElements: new fields.ArrayField(new fields.StringField(), { required: false, initial: [] }),

      /** [{ target, amount, durationRounds, conditionId, periodic, tickUnit }] — ver effectEntrySchema() acima. */
      effects: new fields.ArrayField(effectEntrySchema(), { required: false, initial: [] }),

      /**
       * "targeted" (padrão — pede 1 Ator via dropdown, como sempre foi) ou "emission" (sem
       * alvo manual — o usuário posiciona uma forma no canvas e a Skill afeta quem estiver
       * dentro dela, ver module/area-effects.js).
       */
      targetType: new fields.StringField({
        required: true,
        initial: "targeted",
        choices: ["targeted", "self", "emission", "zone", "structure"]
      }),

      /** Só pra Mecânica "structure": id do catálogo de Estruturas (getStructures em config.js). */
      structureId: new fields.StringField({ required: false, initial: "", blank: true }),
      structureRegen: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0 }),
      structureRegenCost: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0 }),
      formActorUuid: new fields.StringField({ required: false, initial: "", blank: true }),

      /** Só relevante quando targetType === "emission". "" = ainda não configurada. */
      // `blank: true` é obrigatório aqui: um StringField com `choices` some com o `blank: true`
    // implícito que todo StringField normal tem — sem isso, o próprio "" inicial falha a
    // validação ("may not be a blank string") assim que o campo não é setado explicitamente.
    areaShape: new fields.StringField({ required: false, initial: "", blank: true, choices: ["", "circle", "cone", "ray"] }),

      /** Raio (circle) ou distância (cone/ray), na unidade de grid da cena. */
      areaDistance: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0 }),

      /** Só relevante pra areaShape "cone" — ângulo em graus. */
      areaAngle: new fields.NumberField({ required: false, integer: true, initial: 53, min: 1, max: 360 }),

      /** Só relevante quando targetType === "zone": por quantas rodadas de combate a Zona fica na cena. */
      zoneRounds: new fields.NumberField({ required: false, integer: true, initial: 3, min: 1 }),

      /** Modificador PERMANENTE de HP/Mana, sempre ativo enquanto a skill estiver na ficha. */
      statModifiers: statModifiersSchema(),
      regen: regenSchema(),

      /**
       * Bônus/penalidade PERMANENTE de Atributo (Passiva sem ativar): mesma regra dos Itens
       * equipados — soma por fora na rolagem (`itemBonus`), nunca entra em HP/Mana.
       */
      attributeBonuses: attributeBonusesSchema(),

      /**
       * "" = não é Skill de Resistência (a maioria das skills). "general" = reduz qualquer
       * dano recebido. Qualquer outro valor = um id de getActiveDamageElements() (já inclui
       * "physical" — cortes/contusões/etc.) = resistência só a esse elemento específico.
       * Sem `choices` fixo porque a lista de elementos é configurável em runtime pela setting
       * `damageElementsData`, não dá pra travar em tempo de definição de schema.
       * Progressão: 10%/nível (ver `computeResistancePercent` em resistance.js). Resistência
       * Geral tem teto no nível 5 (50%, nunca vira Imunidade — seria OP demais); Resistência a
       * um Elemento específico tem teto no nível 10 (100% = Imunidade, e o nome muda sozinho).
       */
      resistanceTarget: new fields.StringField({ required: false, initial: "" }),

      /**
       * Maestria de arma (H6, `FEATURES.weaponMastery`): "" = a Skill não é uma Maestria; senão, o id de
       * um Tipo de arma do catálogo (`getActiveWeaponTypes`). Uma Maestria é passiva (como a Resistência):
       * sem "Usar", fora do ciclo Poder/Desconto, e dá +% de dano com as armas daquele tipo. Sem `choices`:
       * o catálogo é editável em runtime. `masteryRank` 1 = a de sempre, com níveis; 2+ = evoluída (por
       * Evolução), com um % fixo e sem níveis. Ver combat/weapon-mastery-rules.js.
       */
      weaponMastery: new fields.StringField({ required: false, initial: "", blank: true }),
      masteryRank: new fields.NumberField({ required: false, integer: true, initial: 1, min: 1 })
    };
  }
}

/**
 * Parte do Corpo. HP próprio, estado de dano e slot de modificações/próteses instaladas.
 */
export class BodyPartDataModel extends foundry.abstract.TypeDataModel {
  /** @override */
  static migrateData(source) {
    for (const mod of source?.installedMods ?? []) migrateGrantedStructure(mod?.grantsSkill);
    return super.migrateData(source);
  }

  static defineSchema() {
    return {
      slot: new fields.StringField({ required: true, initial: "torso" }),
      speciesOrigin: new fields.StringField({ required: false, initial: "" }),
      hp: new fields.SchemaField({
        value: new fields.NumberField({ required: true, integer: true, initial: 10, min: 0 }),
        max: new fields.NumberField({ required: true, integer: true, initial: 10, min: 0 })
      }),
      status: new fields.StringField({
        required: true,
        initial: "intact",
        choices: NIHILITY.BODY_PART_STATUS
      }),
      isProsthetic: new fields.BooleanField({ required: false, initial: false }),

      /**
       * Vida em % da Vida máxima do personagem (com buffs). 0 = Vida fixa (`hp.max`, dados de antes).
       * Com %, o que fica salvo é `integrity` (a proporção, 0–1); `hp.max`/`hp.value` são calculados
       * na preparação do personagem (ver derivePartVitals em character-model.js) e quem grava
       * `system.hp.value` tem o valor convertido em proporção (ver `_preUpdate`).
       */
      hpPercent: new fields.NumberField({ required: false, initial: 0, min: 0 }),
      integrity: new fields.NumberField({ required: false, initial: 1, min: 0, max: 1 }),
      /** Perdida: a parte não existe mais (decepada). Só Regeneração refaz; sob uma prótese, fica o coto. */
      lost: new fields.BooleanField({ required: false, initial: false }),

      /**
       * Funções desta parte (ids do catálogo Funções de Parte: visao, manipulacao, locomocao…) —
       * vêm da Espécie; com "Ferimentos por parte" ligado, perder a parte desliga as Funções dela.
       */
      functions: new fields.ArrayField(new fields.StringField(), { required: false, initial: [] }),

      /**
       * Modificações/próteses instaladas nesta parte: [{ name, description, grantsSkill }].
       * `grantsSkill` é opcional — quando preenchida e "concedida" (botão na ficha), gera
       * uma Skill de verdade na ficha do Ator, travada em tier Normal por padrão.
       */
      installedMods: new fields.ArrayField(
        new fields.SchemaField({
          /** Id estável da modificação (gravado ao instalar): é como a placa de um implante é endereçada (`<parte>~<uid>`, ver device-state.js). Peça antiga não tem. */
          uid: new fields.StringField({ required: false, initial: "", blank: true }),
          name: new fields.StringField({ required: true, initial: "" }),
          description: new fields.HTMLField({ required: false, initial: "" }),
          grantsSkill: grantedSkillSchema(),
          skillGranted: new fields.BooleanField({ required: false, initial: false }),
          /** Modificador PERMANENTE de HP/Mana enquanto esta modificação estiver instalada. */
          statModifiers: statModifiersSchema(),
          /** Bônus PERMANENTE de Atributo (rolagem) enquanto esta modificação estiver instalada — nunca entra no HP/Mana. */
          attributeBonuses: attributeBonusesSchema(),
          /** "implant" (aprimora a parte natural) | "prosthesis" (substitui a parte). Dados antigos = implante. */
          kind: new fields.StringField({ required: false, initial: "implant", blank: true }),
          /** Onde, dentro da parte (só descreve: "Mão", "Olho esquerdo"). */
          location: new fields.StringField({ required: false, initial: "", blank: true }),
          /** Funções que repõe (prótese) ou soma (implante). */
          functions: new fields.ArrayField(new fields.StringField(), { required: false, initial: [] }),
          /** Mágico (copiado do Item ao instalar): a Antimagia suprime esta modificação. */
          magic: new fields.BooleanField({ required: false, initial: false }),
          /** Tecnológico (copiado do Item ao instalar): o PEM suprime esta modificação. */
          tech: new fields.BooleanField({ required: false, initial: false }),
          /** O Item de onde veio (para voltar ao inventário ao remover). */
          sourceItem: new fields.ObjectField({ required: false, nullable: true, initial: null }),
          /** Vida máxima da parte natural antes da prótese (volta ao remover a prótese). */
          naturalHpMax: new fields.NumberField({ required: false, nullable: true, initial: null }),
          /** % e proporção da parte natural antes da prótese (Vida em %): voltam ao remover. */
          naturalHpPercent: new fields.NumberField({ required: false, nullable: true, initial: null }),
          naturalIntegrity: new fields.NumberField({ required: false, nullable: true, initial: null })
        }),
        { required: false, initial: [] }
      )
    };
  }

  prepareDerivedData() {
    // Parte com Vida em %: o personagem recalcula máximo, valor e estado depois de ter a própria Vida
    // máxima (derivePartVitals). Aqui fica só o caso da Vida fixa (e o de uma parte fora de ficha).
    this.hp.value = Math.clamp(this.hp.value, 0, this.hp.max);
    if (this.lost && !this.isProsthetic) {
      this.hp.value = 0;
      this.status = "lost";
    } else if (this.hp.value <= 0) this.status = "destroyed";
    else if (this.hp.value < this.hp.max) this.status = "damaged";
    else this.status = "intact";
  }

  /**
   * Parte com Vida em %: quem grava `system.hp.value` (ficha, dano, cura, tick) grava, na verdade, a
   * proporção — `hp.max` aqui já é o calculado na preparação. Escrita que já traz `integrity` manda.
   * @override
   */
  async _preUpdate(changes, options, user) {
    const allowed = await super._preUpdate?.(changes, options, user);
    if (allowed === false) return false;
    if (!(Number(this.hpPercent) > 0) && !(Number(changes?.system?.hpPercent ?? changes?.["system.hpPercent"]) > 0)) return;
    const sys = changes?.system;
    const flatValue = changes?.["system.hp.value"];
    const value = sys?.hp?.value ?? flatValue;
    const hasIntegrity = sys?.integrity !== undefined || changes?.["system.integrity"] !== undefined;
    if (value === undefined || hasIntegrity) return;
    // A ficha reenvia o valor calculado em todo submit: igual ao de agora, não é uma mudança.
    if (Number(value) === Number(this.hp.value)) return;
    const max = Number(this.hp.max) || 0;
    const integrity = max > 0 ? Math.min(1, Math.max(0, Number(value) / max)) : 1;
    if (sys) sys.integrity = integrity;
    else changes["system.integrity"] = integrity;
  }
}

/**
 * Título concedido a um personagem. Não existe "título ativo": todo Título que o
 * Ator possuir aplica seus bônus permanentemente (somados nos atributos de combate).
 */
export class TitleDataModel extends foundry.abstract.TypeDataModel {
  static defineSchema() {
    return {
      description: new fields.HTMLField({ required: false, initial: "" }),
      grantedBy: new fields.StringField({ required: false, initial: "" }),
      regen: regenSchema(),
      luck: luckSchema(),
      rarity: new fields.StringField({ required: false, initial: "comum" }),

      /** Bônus permanentes concedidos: [{ attribute, amount }], attribute em NIHILITY.TITLE_BONUS_TARGETS (os atributos de combate + hp/energy diretos). */
      bonuses: new fields.ArrayField(
        new fields.SchemaField({
          attribute: new fields.StringField({ required: true, choices: NIHILITY.TITLE_BONUS_TARGETS }),
          amount: new fields.NumberField({ required: true, integer: true, initial: 0 })
        }),
        { required: false, initial: [] }
      ),

      /**
       * Resistência a dano concedida permanentemente pelo Título: [{ target, amount }].
       * `target` = "general" (reduz qualquer dano) ou um id de getActiveDamageElements().
       * `amount` é um percentual fixo (0-100) digitado pelo Mestre — Títulos não têm nível,
       * então não seguem a progressão por nível das Skills de Resistência; soma com a
       * Resistência de Skill que o Ator já tiver pro mesmo alvo (ver skill-effects.js).
       */
      resistances: new fields.ArrayField(
        new fields.SchemaField({
          target: new fields.StringField({ required: true, initial: "general" }),
          amount: new fields.NumberField({ required: true, integer: true, initial: 0, min: 0, max: 100 })
        }),
        { required: false, initial: [] }
      ),

      /**
       * Afinidade elemental (1.137.0): bônus fixo, em pontos de %, somado à afinidade de quem tem o Título:
       * [{ element, amount }]. Lido ao vivo (nunca copiado para a ficha). Só vale com o bloco Afinidade ligado.
       */
      elementAffinity: new fields.ArrayField(
        new fields.SchemaField({
          element: new fields.StringField({ required: true, initial: "" }),
          amount: new fields.NumberField({ required: true, initial: 0, min: 0, max: 100 })
        }),
        { required: false, initial: [] }
      ),

      /** Bônus "Quando → Então" (ver conditionalModifiersSchema) — ex.: Caçador de Dragões. */
      conditionalModifiers: conditionalModifiersSchema()
    };
  }
}

/** Módulo instalável em uma Nave Espacial (arma, escudo, motor, utilidade...). */
export class StarshipModuleDataModel extends foundry.abstract.TypeDataModel {
  /** @override */
  static migrateData(source) {
    migrateGrantedStructure(source?.grantsSkill);
    // Implantes de antes da Vida em %: a Vida da prótese era fixa.
    if (source?.implant?.enabled && source.implant.hpMode === undefined) source.implant.hpMode = "fixed";
    return super.migrateData(source);
  }

  static defineSchema() {
    return {
      /**
       * Id de uma Categoria do catálogo editável (`getModuleCategories` em config.js) — sem
       * `choices` fixo, porque o Mestre cria Categorias novas no jogo. O que o código entende é
       * a Função da Categoria (`moduleRole`), não o id.
       */
      category: new fields.StringField({ required: true, initial: "utility" }),
      /** Conjunto (J12): id de um conjunto de Nave/Veículo do catálogo; vazio = nenhum. O Módulo instalado conta para a faixa. */
      itemSet: new fields.StringField({ required: false, initial: "", blank: true }),
      description: new fields.HTMLField({ required: false, initial: "" }),
      powerConsumption: new fields.NumberField({ required: true, integer: true, initial: 0, min: 0 }),
      status: new fields.StringField({
        required: true,
        initial: "online",
        choices: ["online", "offline", "damaged"]
      }),
      slot: new fields.StringField({ required: false, initial: "" }),

      /**
       * Porte do Módulo (Compacto..Colossal, ver NIHILITY.MODULE_SIZES) — Arma reaproveita
       * este MESMO campo pro seu próprio Porte, não é uma escala separada. Checado contra o
       * Porte da Nave/Veículo (`rank` da linha do Porte) na instalação: um Módulo maior que
       * o Porte do casco não cabe.
       */
      moduleSize: new fields.StringField({
        required: true,
        initial: "standard",
        choices: NIHILITY.MODULE_SIZES
      }),

      /**
       * Vida estrutural do Módulo em si — todo Módulo tem (não só Casco). Alvo do dano por
       * sobrecarga (Porte overhaul, Fase 3) e do ajuste manual do Mestre (Fase 6); ao chegar a
       * 0 o Módulo desliga sozinho e só religa depois de reparado a 15%+ do máximo.
       */
      hp: new fields.SchemaField({
        value: new fields.NumberField({ required: true, integer: true, initial: 20, min: 0 }),
        max: new fields.NumberField({ required: true, integer: true, initial: 20, min: 0 })
      }),

      /**
       * Só relevante pra category "armor" (Casco) — percentual fixo de redução de dano
       * recebido pela Nave, igual Resistência a Dano de Título/Skill de Personagem, mas
       * comprado/trocado como Módulo (mais fácil de reequipar num estaleiro do que
       * "comprar" resistência via Skill). Slot único: ver ShipSystemsDataModel.armorModule.
       */
      armorReduction: new fields.NumberField({ required: true, integer: true, initial: 0, min: 0, max: 100 }),

      /**
       * Resistência à Penetração (%), de Escudo e de Casco: tirada da Penetração da arma, em
       * pontos percentuais, no estágio daquela camada (Penetração 40% contra 15% = 25%). A Classe
       * da Nave soma um bônus próprio pra cada camada. Ver resolveShipCascade em damage-rules.js.
       */
      penetrationResist: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0, max: 100 }),
      /** Arma lançadora: dispara Munição do porão (tipos aceitos em `ammoTypes`). */
      usesAmmo: new fields.BooleanField({ required: false, initial: false }),
      ammoTypes: new fields.ArrayField(new fields.StringField(), { required: false, initial: [] }),
      /** Porão: multiplicador dos slots do Porte (Porão compactado 1,5; carga frágil 0,75). */
      cargoMultiplier: new fields.NumberField({ required: false, initial: 1, min: 0 }),

      /**
       * Endurecimento (%): reduz a chance de um efeito de sistema pegar neste Módulo (Derrubar
       * Módulo; no Reator, Drenar energia; no Escudo/Casco, Baixar resistência). A Classe soma o dela.
       */
      hardening: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0, max: 100 }),

      /**
       * Throttle de energia do Módulo (Overhaul de Naves, Fase 3) — sem teto de propósito.
       * Escala linearmente o consumo (Demanda Total do Distribuidor, ver `totalConsumption` em
       * starship-model.js) e as capacidades da categoria (Vida/Regen de Escudo, Aceleração/
       * Rotação de Motor, Fator de Dobra de FTL — `effectiveModuleStat` no mesmo arquivo; Dano/
       * Penetração/Recarga de Arma entram na Fase 5). Reator reaproveita o MESMO campo como seu
       * próprio clock, mas com limiar de sobrecarga diferente (ver
       * NIHILITY.OVERLOAD_THRESHOLD_REACTOR); Distribuidor/Bateria não usam este campo.
       */
      powerAllocationPercent: new fields.NumberField({ required: true, integer: true, initial: 100, min: 0 }),

      /**
       * Prioridade de energia do Distribuidor (menor = atendido primeiro) — só importa quando a
       * Demanda Total da Nave/Veículo passa da Capacidade de Transferência e nem a Reserva da
       * Bateria cobre o déficit (ver `powerShortfall` em starship-model.js). Editável, sem
       * tabela fixa por categoria: quem decide a ordem é o jogador/Mestre.
       */
      /**
       * Número 1–5 de antes da fila dinâmica. Só é lido quando `powerGroup` está vazio ou aponta
       * pra um grupo que a Nave não tem (ver powerGroupIndex em config.js); nada mais o grava.
       */
      powerPriority: new fields.NumberField({ required: true, integer: true, initial: 3, min: 0 }),

      /**
       * Grupo da fila de prioridade de energia da Nave onde este Módulo está — id de um item de
       * `system.powerGroups` da Nave (aba Prioridade). Decisão da tripulação daquela Nave, então é
       * trocado pelo chip de prioridade da ficha da Nave, não pela ficha do Módulo.
       */
      powerGroup: new fields.StringField({ required: false, initial: "", blank: true }),

      /**
       * Só relevante pra category "shield" — Vida Máxima e Regen do Escudo a 100% de throttle,
       * mais quantas rodadas o Escudo fica em Recarga (0% de proteção) depois de zerar, antes
       * de religar e voltar a regenerar (ver `shields.rechargeRemaining` em starship-model.js).
       */
      shieldCapacity: new fields.NumberField({ required: true, integer: true, initial: 0, min: 0 }),
      shieldRegen: new fields.NumberField({ required: true, integer: true, initial: 0, min: 0 }),
      shieldRechargeRounds: new fields.NumberField({ required: true, integer: true, initial: 0, min: 0 }),
      /**
       * Escudo adaptativo: cada golpe que chega no Escudo de pé soma `adaptStep` pontos de
       * resistência àquele elemento + frequência de quem atacou, até `adaptCap` (máx. 95). A
       * adaptação mora no flag `shieldAdaptation` DESTE Módulo instalado e se perde quando o
       * Escudo cai ou o Módulo desliga (ver starship-power.js).
       */
      /** Elemento(s) do Escudo (Escudo de plasma): a vantagem entre elementos vale contra ele. */
      shieldElements: new fields.ArrayField(new fields.StringField(), { required: false, initial: [] }),
      adaptive: new fields.BooleanField({ required: false, initial: false }),
      adaptStep: new fields.NumberField({ required: false, integer: true, initial: 10, min: 0, max: 95 }),
      adaptCap: new fields.NumberField({ required: false, integer: true, initial: 75, min: 0, max: 95 }),

      /** Só relevante pra category "engine" — Aceleração/Rotação a 100% de throttle. */
      acceleration: new fields.NumberField({ required: true, integer: true, initial: 0, min: 0 }),
      rotation: new fields.NumberField({ required: true, integer: true, initial: 0, min: 0 }),

      /** Só relevante pra category "reactor" — Output a 100% de clock (antes do throttle acima). */
      reactorOutput: new fields.NumberField({ required: true, integer: true, initial: 0, min: 0 }),

      /** Só relevante pra category "battery" — Capacidade de armazenamento, vira `powerGrid.capacitor.max` (ver prepareDerivedData em starship-model.js). */
      batteryCapacity: new fields.NumberField({ required: true, integer: true, initial: 0, min: 0 }),

      /**
       * Só relevante pra category "distributor" — multiplicador aplicado ao baseline de Porte
       * pra achar a Capacidade de Transferência (ver `transferCapacity` em starship-model.js).
       */
      transferFactor: new fields.NumberField({ required: true, initial: 1, min: 0 }),

      /**
       * Só relevante pra category "ftl". Sub-tipo Dobra ("warp", padrão): propulsão contínua,
       * usa `warpFactor`. Sub-tipo Salto ("jump", raro): usa `jumpRange` + `chargeTime`/
       * `chargeRemaining` (mesmo padrão de cooldownRounds/cooldownRemaining de Arma, Fase 5,
       * decrementado por rodada). Os dois sub-tipos competem pelo MESMO slot único — nunca os
       * dois instalados ao mesmo tempo.
       */
      ftlType: new fields.StringField({ required: true, initial: "warp", choices: ["warp", "jump"] }),
      warpFactor: new fields.NumberField({ required: true, initial: 1, min: 0 }),
      jumpRange: new fields.NumberField({ required: true, integer: true, initial: 0, min: 0 }),
      chargeTime: new fields.NumberField({ required: true, integer: true, initial: 0, min: 0 }),
      chargeRemaining: new fields.NumberField({ required: true, integer: true, initial: 0, min: 0 }),
      /**
       * Interdição (8f.2): Módulo tecnológico (Função Utilitário) que, ONLINE, impede o salto FTL das Naves cujo Token está
       * dentro deste alcance (unidades da cena). 0 = não interdita. Mesmo cálculo da Âncora, mas é outra coisa no jogo:
       * tecnologia (o PEM o derruba junto com o Módulo) e só mexe com FTL. Ver combat/space.js `shipInterdiction`.
       */
      interdictRange: new fields.NumberField({ required: false, initial: 0, min: 0 }),

      /**
       * Funções extras do Módulo (F1/F2): um mesmo Módulo pode ter mais de uma ("sensor", "camouflage", "scanBlock",
       * "teleporter", "dock"). Cada uma liga um bloco de campos na ficha do Módulo; a Categoria continua mandando na
       * Função mecânica de sempre (Escudo, Arma…). Ver starship/sensor-rules.js e boarding-rules.js.
       */
      functions: new fields.ArrayField(new fields.StringField(), { required: false, initial: [] }),
      /** Função Sensor: alcance (unidades da cena), Resolução (0 a 10) e consumo de energia no modo passivo (o ativo é o consumo normal). */
      sensorRange: new fields.NumberField({ required: false, initial: 0, min: 0 }),
      sensorResolution: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0, max: 10 }),
      sensorPassiveConsumption: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0 }),
      /** Função Camuflagem: a Assinatura (%) da nave enquanto o Módulo está ligado e com energia. O consumo é o normal do Módulo. */
      camoSignature: new fields.NumberField({ required: false, initial: 10, min: 0 }),
      /**
       * Bloqueio de leitura (0 a 10): o quanto o Módulo atrapalha o Escanear. Escudo conta só com Escudo acima de 0 e
       * Blindagem sempre; um Módulo com a função "Bloqueio de varredura" conta como a Ocultação de uma nave.
       */
      scanBlock: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0, max: 10 }),
      /** Arma: quanto a Assinatura da nave sobe (%) por 1 rodada quando ela dispara. */
      fireSignature: new fields.NumberField({ required: false, initial: 50, min: 0 }),
      /** Função Teletransportador (tecnológico): alcance da abordagem por teleporte, nas unidades da cena. */
      teleportRange: new fields.NumberField({ required: false, initial: 0, min: 0 }),

      /**
       * Só relevante pra category "weapon" (Overhaul de Naves, Fase 5) — dano/penetração/recarga
       * NA PRÓPRIA Módulo, disparado pela action `fireWeapon` (ver `fireStarshipWeapon` em
       * skill-effects.js), independente de qualquer Habilidade que ela conceda. `penetration` é
       * 0-100 (%), igual `armorReduction`. `cooldownRounds` 0 = sempre disponível pra disparar;
       * `cooldownRemaining` é estado (setado ao disparar, decrementado por rodada em
       * starship-power.js), não editável à mão aqui — só pelo popover do Mestre (Fase 6).
       * Arma usa o MESMO `powerAllocationPercent` genérico, mas com regra própria: throttle
       * acima de 100% NÃO dana o Módulo (diferente da regra geral de sobrecarga) — em vez disso
       * escala `damageFormula`/`penetration` pra cima E escala `cooldownRounds` na mesma
       * proporção (arredondado pra cima, mínimo 1): sobrecarregar bate mais forte/penetra mais,
       * mas demora mais pra disparar de novo.
       */
      damageFormula: new fields.StringField({ required: false, initial: "" }),
      penetration: new fields.NumberField({ required: true, integer: true, initial: 0, min: 0, max: 100 }),
      /** Elementos do dano da Arma (Phaser, Plasma…) — mesma regra de elemento de Skill e arma pessoal. */
      damageElements: new fields.ArrayField(new fields.StringField(), { required: false, initial: [] }),
      /** Dano Absoluto: passa por Escudo e Casco direto pra Integridade Estrutural (a Evasão ainda vale). */
      isAbsoluteDamage: new fields.BooleanField({ required: false, initial: false }),
      cooldownRounds: new fields.NumberField({ required: true, integer: true, initial: 0, min: 0 }),
      cooldownRemaining: new fields.NumberField({ required: true, integer: true, initial: 0, min: 0 }),
      /** Alcance da Arma em QUADRADOS da cena (H4); 0 = sem limite. Convertido por `scene.grid.distance`. */
      range: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0 }),

      /** Habilidade opcional concedida à Nave enquanto o módulo estiver "online" (ver grantedSkillSchema). */
      grantsSkill: grantedSkillSchema(),

      /** Preço e estoque numa loja (ver shopItemSchema). */
      shop: shopItemSchema()
    };
  }
}

/** Item genérico (equipamento, consumível, tesouro...). */
export class GenericItemDataModel extends foundry.abstract.TypeDataModel {
  /** @override */
  static migrateData(source) {
    migrateGrantedStructure(source?.grantsSkill);
    return super.migrateData(source);
  }

  static defineSchema() {
    return {
      description: new fields.HTMLField({ required: false, initial: "" }),
      quantity: new fields.NumberField({ required: true, integer: true, initial: 1, min: 0 }),
      weight: new fields.NumberField({ required: true, initial: 0, min: 0 }),
      equipped: new fields.BooleanField({ required: false, initial: false }),
      /**
       * Conjunto (J12): o id de um conjunto do catálogo (`getActiveItemSets`); vazio = não é peça de nenhum. É assim que a
       * ficha reconhece a peça (a cópia no Ator leva o campo). Equipado (ou implante instalado) conta para a faixa.
       */
      itemSet: new fields.StringField({ required: false, initial: "", blank: true }),
      /** Mágico: a Antimagia suprime os bônus deste Item (e do implante feito dele) enquanto durar. */
      magic: new fields.BooleanField({ required: false, initial: false }),
      /**
       * Tecnológico: o PEM suprime os bônus deste Item. `null` = padrão: implante, prótese e
       * aparelho do PAD já são tecnológicos (ver itemIsTech).
       */
      tech: new fields.BooleanField({ required: false, nullable: true, initial: null }),
      value: new fields.SchemaField({
        amount: new fields.NumberField({ required: true, initial: 0, min: 0 }),
        currency: new fields.StringField({ required: false, initial: "gold" })
      }),

      /**
       * PAD (celular in-game, ver hasPadDevice() em pad-crew.js): marca este Item como um
       * dispositivo PAD físico. Um Ator só ganha o botão "Abrir PAD" na própria ficha se possuir
       * ao menos um Item com essa flag — não exige `equipped:true`, um celular não precisa estar
       * "equipado" pra ser usado, só precisa estar com o personagem. O Mestre sempre tem acesso
       * ao PAD independente desta flag (ferramenta de Mestre, não posse física).
       */
      isPadDevice: new fields.BooleanField({ required: false, initial: false }),

      /**
       * "Marca o tempo" (J9, relógio do mundo): a linha do inventário mostra a hora do mundo. É a
       * única forma, além do PAD, de um jogador ver a hora. Tecnológico suprimido mostra "--:--".
       */
      marksTime: new fields.BooleanField({ required: false, initial: false }),

      /** Até quanto empilha num slot (inventário). Quantidade acima disso ocupa mais slots. */
      stackSize: new fields.NumberField({ required: false, integer: true, initial: 20, min: 1 }),
      /** Contêiner (mochila, bolsa…) que guarda este Item: id de um Item ou Skill contêiner do dono; vazio = solto. */
      containerId: new fields.StringField({ required: false, initial: "", blank: true }),
      /** Este Item é um contêiner: slots próprios e redução do peso do que está dentro. Ocupa 1 slot. */
      container: new fields.SchemaField({
        enabled: new fields.BooleanField({ required: false, initial: false }),
        slots: new fields.NumberField({ required: false, integer: true, initial: 6, min: 0 }),
        weightReduction: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0, max: 100 })
      }),
      /**
       * Munição (Torpedo Fotônico, Flecha…): fica no porão/inventário; o lançador que aceita o
       * `type` dela rola a fórmula DELA e gasta 1 da pilha (ver fireStarshipWeapon).
       */
      ammo: new fields.SchemaField({
        enabled: new fields.BooleanField({ required: false, initial: false }),
        type: new fields.StringField({ required: false, initial: "", blank: true }),
        damageFormula: new fields.StringField({ required: false, initial: "" }),
        damageElements: new fields.ArrayField(new fields.StringField(), { required: false, initial: [] }),
        isAbsoluteDamage: new fields.BooleanField({ required: false, initial: false }),
        penetrationBonus: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0, max: 100 }),
        minLauncherSize: new fields.StringField({ required: false, initial: "", blank: true }),
        /**
         * Unidade aberta (arma pessoal com Carregador): 0 = cheia, enche o carregador; > 0 = os
         * disparos que sobraram quando ela foi tirada da arma numa troca (ver reloadPlan). Aberta
         * nunca empilha com cheia.
         */
        rounds: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0 }),
        /**
         * Carga: quantos disparos uma unidade cheia dá numa arma com Carregador (Célula grande = 20,
         * pequena = 10). 0 = enche até o carregador da arma (`weapon.magazineSize`).
         */
        capacity: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0 })
      }),

      /**
       * Arma: quando `enabled`, a ficha do Personagem ganha um botão "Atacar" nesta linha, que
       * rola `damageFormula` pelo MESMO caminho do dano de Skill (Escala por Atributo, Defesa
       * Mágica, Resistências, botões de Aplicar dano no chat — ver `useWeaponAttack` em
       * skill-effects.js). Não é um tipo de Item à parte: uma espada é um Item Geral com este
       * bloco ligado, o que mantém peso/valor/equipar/bônus de atributo iguais aos de qualquer item.
       * Sem nível nem Custo de Energia — arma não sobe de nível nem gasta Mana. Todo item criado
       * antes deste campo nasce `enabled: false`, então nada existente muda.
       */
      weaponEnchantment: new fields.SchemaField({
        name: new fields.StringField({ initial: "" }),
        elementId: new fields.StringField({ initial: "" }),
        formula: new fields.StringField({ initial: "" }),
        power: new fields.NumberField({ initial: 1, min: 0 })
      }),
      weapon: new fields.SchemaField({
        enabled: new fields.BooleanField({ required: false, initial: false }),
        damageFormula: new fields.StringField({ required: false, initial: "" }),
        scalingAttribute: new fields.StringField({ required: false, initial: "", blank: true }),
        isMagicDamage: new fields.BooleanField({ required: false, initial: false }),
        isAbsoluteDamage: new fields.BooleanField({ required: false, initial: false }),
        /** "Roubo de vida" (1.119.0): % do dano que entrou na Vida do alvo que cura quem atacou. 0 = nada. */
        lifeSteal: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0, max: 100 }),
        /** Escala do golpe; vazio = a de quem ataca (uma bazuca anti-tanque pode ser "Veículo"). */
        damageScale: new fields.StringField({ required: false, initial: "", blank: true }),
        damageElements: new fields.ArrayField(new fields.StringField(), { required: false, initial: [] }),
        /**
         * Carregador (ver consumables.js): 0 = sem carregador, ataque infinito (como toda arma
         * antes disto). Cada Atacar gasta 1 de `loaded`; "Recarregar" gasta 1 Item de munição
         * (Item Geral com o bloco `ammo`) de um tipo em `ammoTypes` (vazio = qualquer) e enche.
         * `loadedAmmo` guarda a munição que está dentro (fórmula/elementos/Absoluto dela valem no
         * disparo), porque o Item de munição já foi gasto.
         */
        magazineSize: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0 }),
        /** Alcance em metros (H4); 0 = sem limite. */
        range: new fields.NumberField({ required: false, initial: 0, min: 0 }),
        /**
         * Modo da arma (J1): "damage" (padrão) rola dano; "gravity" é uma arma dedicada a empurrar e
         * puxar (cada disparo pergunta qual) por `pushMeters` metros, sem rolar dano.
         */
        mode: new fields.StringField({ required: false, initial: "damage", blank: true, choices: ["damage", "gravity"] }),
        pushMeters: new fields.NumberField({ required: false, initial: 0, min: 0 }),
        /** Tipo de arma (H6): id do catálogo `getActiveWeaponTypes`; "" = sem tipo (nenhuma Maestria vale). */
        weaponType: new fields.StringField({ required: false, initial: "", blank: true }),
        /**
         * "Reforça o desarmado" (H6): equipado, o item NÃO ganha botão Atacar; a fórmula dele soma à do
         * ataque desarmado, os elementos dele (se tiver) trocam o elemento, o `weaponType` (se tiver)
         * troca o tipo (soco-inglês com lâmina = Lâminas) e mágico/tecnologia/Absoluto dele valem.
         */
        augmentsUnarmed: new fields.BooleanField({ required: false, initial: false }),
        loaded: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0 }),
        ammoTypes: new fields.ArrayField(new fields.StringField(), { required: false, initial: [] }),
        loadedAmmo: new fields.ObjectField({ required: false, nullable: true, initial: null })
      }),

      /**
       * Consumível (granada, poção, kit médico — ver consumables.js): "Usar" no inventário aplica
       * a mecânica e gasta 1 (ou 1 carga). Mesmo vocabulário da Skill: Efeito (as mesmas entradas
       * de efeito) ou Dano (fórmula com Escala por Atributo, para acompanhar a curva quadrática
       * da Vida), em si / num alvo / numa área. Sem Custo, sem XP, sem nível (vale nível 1).
       */
      consumable: new fields.SchemaField({
        enabled: new fields.BooleanField({ required: false, initial: false }),
        effectType: new fields.StringField({ required: false, initial: "temporary", choices: ["temporary", "damage"] }),
        targetType: new fields.StringField({ required: false, initial: "self", choices: ["self", "targeted", "emission"] }),
        areaShape: new fields.StringField({ required: false, initial: "circle", choices: ["circle", "cone", "ray"] }),
        areaDistance: new fields.NumberField({ required: false, integer: true, initial: 3, min: 0 }),
        areaAngle: new fields.NumberField({ required: false, integer: true, initial: 53, min: 1, max: 360 }),
        effects: new fields.ArrayField(effectEntrySchema(), { required: false, initial: [] }),
        damageFormula: new fields.StringField({ required: false, initial: "" }),
        scalingAttribute: new fields.StringField({ required: false, initial: "", blank: true }),
        isMagicDamage: new fields.BooleanField({ required: false, initial: false }),
        damageElements: new fields.ArrayField(new fields.StringField(), { required: false, initial: [] }),
        /** Usos por unidade (kit de 5 usos). 0 ou 1 = cada uso gasta uma unidade da pilha. */
        charges: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0 }),
        /** Cargas já gastas da unidade aberta. */
        chargesUsed: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0 }),
        /** Arremessável (granada, H4): o alcance é `throwBase` m + ⌊Força ÷ passo⌋ (só nos modos Num alvo e Área). */
        thrown: new fields.BooleanField({ required: false, initial: false }),
        throwBase: new fields.NumberField({ required: false, initial: 10, min: 0 }),
        /** Célula de energia (Lote 9): gastar 1 destas enche a Reserva de uma placa que aceita Célula (ver device-rules.js). */
        energyCell: new fields.BooleanField({ required: false, initial: false })
      }),

      /**
       * Cristal de análise (Afinidade, 1.137.0): "Usar" este Item mede a afinidade de quem usa, grava a medida na ficha
       * (`elementAffinityMeasure`) e posta o card. `visibility`: "whisper" = só quem toca e o Mestre; "public" = a mesa.
       * `topOnly`: mostra só os 4 maiores. Não gasta o Item. Só vale com o bloco Afinidade ligado.
       */
      affinityScan: new fields.SchemaField({
        enabled: new fields.BooleanField({ required: false, initial: false }),
        visibility: new fields.StringField({ required: false, initial: "whisper", choices: ["whisper", "public"] }),
        topOnly: new fields.BooleanField({ required: false, initial: false })
      }),

      /**
       * Placa (Lote 9, ver device-rules.js): este Item tem encaixes para programas e uma Reserva própria.
       * Tecnológica (`nature: "technomagic"` = também mágica; `"magic"` = o Foco arcano da Invasão: sem Reserva, a Mana paga). `programs` guarda os programas
       * instalados (`{uid, sourceItem}`, o Item inteiro para voltar ao inventário); regrave a lista inteira.
       * `state`: normal | off (curto leve) | damaged (curto grave/desastre, até consertar).
       */
      device: new fields.SchemaField({
        enabled: new fields.BooleanField({ required: false, initial: false }),
        nature: new fields.StringField({ required: false, initial: "tech", choices: ["tech", "technomagic", "magic"] }),
        slots: new fields.NumberField({ required: false, integer: true, initial: 2, min: 0 }),
        reserveMax: new fields.NumberField({ required: false, integer: true, initial: 50, min: 0 }),
        reserve: new fields.NumberField({ required: false, integer: true, initial: 50, min: 0 }),
        accepts: new fields.StringField({ required: false, initial: "any", choices: ["any", "invasion", "weapon"] }),
        rechargeRest: new fields.BooleanField({ required: false, initial: true }),
        rechargeCell: new fields.BooleanField({ required: false, initial: true }),
        rechargeAction: new fields.BooleanField({ required: false, initial: false }),
        actionAmount: new fields.NumberField({ required: false, integer: true, initial: 10, min: 0 }),
        infinite: new fields.BooleanField({ required: false, initial: false }),
        state: new fields.StringField({ required: false, initial: "normal", choices: ["normal", "off", "damaged"] }),
        /** Como o "off" acaba: "combat" (no fim do combate `offCombatId`) ou "time" (`offRounds` rodadas depois de `offSince`, em segundos do relógio do mundo). */
        offMode: new fields.StringField({ required: false, initial: "", blank: true }),
        offCombatId: new fields.StringField({ required: false, initial: "", blank: true }),
        offSince: new fields.NumberField({ required: false, initial: 0 }),
        offRounds: new fields.NumberField({ required: false, integer: true, initial: 3, min: 1 }),
        programs: new fields.ArrayField(
          new fields.SchemaField({
            uid: new fields.StringField({ required: true, blank: false }),
            sourceItem: new fields.ObjectField({ required: false, nullable: true, initial: null })
          }),
          { required: false, initial: [] }
        )
      }),

      /**
       * Grimório (Magia, Lote 4a, ver magic/grimoire-rules.js): este Item guarda circuitos desenhados. `circuits` é a lista
       * `[{uid, name, description, circuit, savedAt}]` (regrave a lista inteira, nunca um índice). A APROVAÇÃO não mora aqui:
       * está no registro do mundo, que só o Mestre escreve (o dono poderia forjar uma marca no próprio Item).
       */
      grimoire: new fields.SchemaField({
        enabled: new fields.BooleanField({ required: false, initial: false }),
        circuits: new fields.ArrayField(new fields.ObjectField(), { required: false, initial: [] })
      }),

      /**
       * Programa (Lote 9): instalado numa placa, dá os bônus deste Item (passivo) e/ou a Habilidade Concedida
       * (ativo), que paga o Custo da Reserva da placa. `costPerUse` > 0 troca o Custo da Habilidade por esse valor
       * de Reserva. `invasion` fica guardado para o lote da Invasão.
       */
      program: new fields.SchemaField({
        enabled: new fields.BooleanField({ required: false, initial: false }),
        slotsUsed: new fields.NumberField({ required: false, integer: true, initial: 1, min: 1 }),
        costPerUse: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0 }),
        fits: new fields.StringField({ required: false, initial: "any", choices: ["any", "weapon"] }),
        invasion: new fields.SchemaField({
          enabled: new fields.BooleanField({ required: false, initial: false }),
          /** sequence | circuit | password | trace | random (random sorteia um dos quatro a cada uso). */
          minigame: new fields.StringField({ required: false, initial: "sequence", blank: true }),
          /** tech | magic | terminal | both (Ator com tecnologia / com magia / Terminal ou Selo / os dois). */
          target: new fields.StringField({ required: false, initial: "tech", blank: true }),
          prepRounds: new fields.NumberField({ required: false, integer: true, initial: 0, min: 0 })
        })
      }),

      /**
       * Implante/prótese (board 5): arrastado para uma Parte do Corpo na aba Anatomia, vira uma
       * modificação daquela parte. `fitsSlots` vazio = cabe em qualquer parte. Bônus, Vida/Mana e
       * Habilidade Concedida deste Item valem enquanto instalado.
       */
      implant: new fields.SchemaField({
        enabled: new fields.BooleanField({ required: false, initial: false }),
        kind: new fields.StringField({ required: false, initial: "implant", choices: ["implant", "prosthesis"] }),
        fitsSlots: new fields.ArrayField(new fields.StringField(), { required: false, initial: [] }),
        location: new fields.StringField({ required: false, initial: "", blank: true }),
        functions: new fields.ArrayField(new fields.StringField(), { required: false, initial: [] }),
        /** Vida da prótese: "percent" = `hp` % da Vida máxima do portador (cresce com ele); "fixed" = `hp` pontos. */
        hpMode: new fields.StringField({ required: false, initial: "percent", choices: ["percent", "fixed"] }),
        hp: new fields.NumberField({ required: false, integer: true, initial: 20, min: 1 })
      }),

      /** Habilidade opcional concedida ao dono enquanto o item estiver "equipado" (ver grantedSkillSchema). */
      grantsSkill: grantedSkillSchema(),

      /** Modificador PERMANENTE de HP/Mana enquanto o item estiver "equipado". */
      statModifiers: statModifiersSchema(),
      regen: regenSchema(),

      /** Bônus PERMANENTE de Atributo (rolagem) enquanto o item estiver "equipado" — nunca entra no HP/Mana. */
      attributeBonuses: attributeBonusesSchema(),

      /** Bônus "Quando → Então" (ver conditionalModifiersSchema), só enquanto equipado. */
      conditionalModifiers: conditionalModifiersSchema(),

      /** Preço geral de referência, estoque e ajuste numa loja (ver shopItemSchema). */
      shop: shopItemSchema()
    };
  }
}
