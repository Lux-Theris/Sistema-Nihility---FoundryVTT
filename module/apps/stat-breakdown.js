/**
 * Janela "De onde vem": explica um Atributo de combate ou a Vida/Mana máxima de um Personagem,
 * parcela por parcela, com a fonte de cada uma e o que cada bloco afeta (Vida/Mana, rolagem,
 * Pool de d20). Aberta pelo botão ⓘ na ficha — visível para quem vê a ficha, porque são as
 * fontes do próprio personagem (as defesas de um ALVO continuam escondidas: ver o rastro de dano,
 * só do Mestre, em damage-apply.js).
 *
 * Só lê. As contas vêm de stat-explain.js (puro) sobre as mesmas listas que a preparação da ficha
 * soma (titleBonusSources/itemAttributeSources/statModifierSources em character-model.js).
 */
import { collectLuckSources } from "../combat/luck-sources.js";
import { LUCK_SCOPES, LUCK_SCOPE_LABELS, luckPercentText } from "../combat/luck-rules.js";
import { SYSTEM_ID, NIHILITY, getDamageElement, getAttributeLabel, getVitalFormula, getEnergyLabelForActor, isMovementEnabled, describeMovement, getNpcTierConfig } from "../core/config.js";
import { NPC_TIER_LABELS } from "../npc/npc-generator-rules.js";
import { readEffectChanges, effectModes } from "../helpers/foundry-compat.js";
import { titleBonusSources, itemAttributeSources, statModifierSources, itemStatSources, originBonusSources } from "../data/character-model.js";
import { conditionalModifierSources, buildModifierContext } from "../combat/conditional-context.js";
import { sumConditionalModifiers, percentOfTotal, ruleScaleText, matchesWhen } from "../combat/conditional-modifiers.js";
import { explainAttribute, explainVital, explainResistance } from "../combat/stat-explain.js";
import { resistanceBreakdown } from "../combat/resistance.js";
import { regenExplainRows } from "../combat/regeneration.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const KIND_LABELS = { points: "Pontos", title: "Título", species: "Espécie", lineage: "Linhagem", heritage: "Herança", set: "Conjunto", skill: "Skill", item: "Item", mod: "Modificação", effect: "Efeito", conditional: "Quando → Então", predation: "Predação" };

function appId(actor, stat) {
  return `nihility-breakdown-${stat}-${actor.uuid.replace(/[^a-zA-Z0-9]/g, "-")}`;
}

const signed = value => (value >= 0 ? `+${value}` : `−${Math.abs(value)}`);

/** Parcelas de Active Effects que somam (ADD) num campo; MULTIPLY/OVERRIDE ficam no "não identificado". */
function effectSources(actor, key) {
  const M = effectModes();
  const effects = actor.appliedEffects ?? actor.effects.filter(e => !e.disabled);
  const list = [];
  for (const effect of effects) {
    let value = 0;
    for (const change of readEffectChanges(effect)) {
      if (change.key === key && change.mode === M.ADD) value += Number(change.value) || 0;
    }
    if (!value) continue;
    let from = "";
    try {
      from = effect.origin ? fromUuidSync(effect.origin)?.name ?? "" : "";
    } catch (err) {
      from = "";
    }
    list.push({ label: effect.name, detail: from && from !== effect.name ? `de ${from}` : "", value, kind: "effect" });
  }
  return list;
}

/** "Quando → Então" contínuos (attributeFlat) que valem AGORA, por Item de origem. */
function conditionalSources(actor, key) {
  const hp = actor.system.attributes.hp;
  const ctx = buildModifierContext(actor, null, { hpPercent: hp.max > 0 ? (hp.value / hp.max) * 100 : 0 });
  const list = [];
  for (const { item, mods } of conditionalModifierSources(actor)) {
    const total = actor.system.attributes.combat?.[key]?.total ?? 0;
    const value = sumConditionalModifiers(mods, "attributeFlat", ctx, { attribute: key })
      + percentOfTotal(sumConditionalModifiers(mods, "attributePercent", ctx, { attribute: key }), total);
    // Escala (1.120.0): "a cada N níveis" e "vezes a escuridão" mostram a conta de cada regra que vale agora.
    const detail = mods.filter(mod => matchesWhen(mod.when, ctx) && (mod.timesDarkness || Number(mod.perLevels) > 0)).map(mod => ruleScaleText(mod, ctx)).filter(Boolean).join("; ");
    if (value) list.push({ label: item.name, detail, value, uuid: item.uuid, kind: "conditional" });
  }
  return list;
}

/** Linha pronta para o template. */
function row(source) {
  return {
    label: source.label,
    detail: source.detail || "",
    kind: source.unknown ? "?" : KIND_LABELS[source.kind] ?? "",
    value: signed(source.value),
    uuid: source.uuid || "",
    unknown: Boolean(source.unknown)
  };
}

export class StatBreakdownApp extends HandlebarsApplicationMixin(ApplicationV2) {
  #hookIds = [];

  constructor(actor, stat, options = {}) {
    super({ id: appId(actor, stat), ...options });
    this.actor = actor;
    this.stat = stat;
  }

  static DEFAULT_OPTIONS = {
    classes: [SYSTEM_ID, "nihility-config-app", "nihility-stat-breakdown"],
    window: { title: "De onde vem", resizable: true },
    position: { width: 460, height: "auto" },
    actions: {
      openSource: StatBreakdownApp.#onOpenSource
    }
  };

  static PARTS = {
    body: { template: `systems/${SYSTEM_ID}/templates/apps/stat-breakdown.hbs`, scrollable: [".sb-body"] }
  };

  /** Abre (ou traz pra frente) a janela deste Ator e deste valor. */
  static open(actor, stat) {
    const existing = foundry.applications.instances?.get(appId(actor, stat));
    if (existing) {
      existing.render({ force: true });
      existing.bringToFront?.();
      return existing;
    }
    return new StatBreakdownApp(actor, stat).render({ force: true });
  }

  get title() {
    return `${this.#statLabel()} — ${this.actor.name}`;
  }

  #statLabel() {
    if (this.stat === "luck") return "Sorte";
    if (this.stat === "invasion:firewall") return "Firewall";
    if (this.stat === "invasion:arcane") return "Proteção arcana";
    if (this.stat.startsWith("resist:")) {
      const target = this.stat.slice(7);
      return `Resistência a ${target === "general" ? "tudo (Geral)" : getDamageElement(target)?.label ?? target}`;
    }
    if (this.stat === "hp") return "Vida máxima";
    if (this.stat === "energy") return `${getEnergyLabelForActor(this.actor)} máxima`;
    return getAttributeLabel(this.stat);
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    context.statLabel = this.#statLabel();
    context.sections = this.stat.startsWith("invasion:") ? this.#invasionSections() : this.stat.startsWith("resist:") ? this.#resistSections() : this.stat === "luck" ? this.#luckSections() : this.stat === "hp" || this.stat === "energy" ? this.#vitalSections() : this.#attributeSections();
    return context;
  }

  /** Resistência (1.117.0): Skill + melhor Título/origem, fraquezas da origem por cima, sem piso. */
  #resistSections() {
    const ex = explainResistance(resistanceBreakdown(this.actor, this.stat.slice(7)));
    const pct = value => `${value > 0 ? "" : value < 0 ? "−" : ""}${Math.round(Math.abs(value) * 100)}%`;
    const rows = ex.rows.map(r => ({ label: r.label, detail: "", kind: r.kind === "skill" ? "Skill" : r.kind === "weak" ? "Fraqueza" : "Título/Origem", value: pct(r.value), uuid: "", unknown: false }));
    const total = ex.immune ? "Imunidade" : ex.net < 0 ? `fraqueza −${Math.round(-ex.net * 100)}% (leva +${Math.round(-ex.net * 100)}%)` : `${Math.round(ex.net * 100)}%`;
    return [
      {
        title: "Parcelas",
        hint: "Skill de Resistência soma com o melhor Título/Espécie; as fraquezas da origem descontam por cima (sem piso: −100% dobra o dano, −200% triplica). Imunidade (100% ou mais) vale antes da fraqueza.",
        rows: rows.length ? rows : [{ label: "Nenhuma fonte", detail: "", kind: "", value: "—", uuid: "", unknown: false }],
        result: { label: "Total", value: total }
      }
    ];
  }

  /** Firewall e Proteção arcana (Invasão, 1.127.0): a base do Mestre mais o que Skills, Itens equipados, implantes e programas somam. */
  #invasionSections() {
    const key = this.stat === "invasion:arcane" ? "arcane" : "firewall";
    const defense = this.actor.system.invasionDefense?.[key] ?? { base: 0, bonus: 0, total: 0 };
    const sources = itemStatSources(this.actor, key);
    const rows = [{ label: "Base (definida pelo Mestre)", detail: "", kind: "Base", value: String(defense.base), uuid: "", unknown: false }, ...sources.map(row)];
    return [
      {
        title: "Parcelas",
        hint: key === "firewall"
          ? "Defende contra a Invasão tecnológica: quanto maior contra o nível da Skill de quem invade, mais apertado o minigame (tempo, grade e tentativas). Fonte tecnológica suprimida (PEM) não conta."
          : "Defende contra a Invasão mágica (feitiços de quebra), do mesmo jeito. Fonte mágica suprimida (Antimagia) não conta.",
        rows,
        result: { label: "Total", value: defense.total }
      }
    ];
  }

  /** Sorte (8d.1): cada fonte e o que ela dá em cada escopo, e o total (já com o teto da mesa, se houver). */
  #luckSections() {
    const sources = collectLuckSources(this.actor);
    const total = this.actor.system.luck ?? {};
    const rows = sources.map(s => ({ label: s.label, value: LUCK_SCOPES.filter(k => s[k]).map(k => `${luckPercentText(s[k])} ${LUCK_SCOPE_LABELS[k].toLowerCase()}`).join(" · ") }));
    const sections = [{ title: "Fontes", hint: "Tudo soma. Sorte inclina cada dado: positiva puxa para as faces altas (nas chances d100, para o resultado baixo, que é o sucesso); negativa é azar.", rows: rows.length ? rows : [{ label: "Nenhuma fonte", value: "—" }] }];
    sections.push({ title: "Total", rows: LUCK_SCOPES.map(k => ({ label: LUCK_SCOPE_LABELS[k], value: luckPercentText(total[k] ?? 0) })) });
    return sections;
  }

  #attributeSections() {
    const actor = this.actor;
    const key = this.stat;
    const attr = actor.system.attributes.combat[key];
    const ex = explainAttribute({
      points: attr.points,
      pending: attr.pendingPoints,
      titles: [
        ...titleBonusSources(actor, key),
        ...originBonusSources(actor, key),
        ...(Number(attr.predationPoints) > 0 ? [{ label: "Criaturas predadas", value: Number(attr.predationPoints), kind: "predation" }] : [])
      ],
      buffs: effectSources(actor, `system.attributes.combat.${key}.buffDelta`),
      buffActual: attr.buffDelta || 0,
      conditionals: conditionalSources(actor, key),
      items: itemAttributeSources(actor, key)
    });

    const formula = getVitalFormula();
    const energy = getEnergyLabelForActor(actor);
    const usedIn = [];
    if (formula.hp.includes(key)) usedIn.push("a fórmula da Vida máxima");
    if (formula.energyEnabled && formula.energy.includes(key)) usedIn.push(`a fórmula da ${energy} máxima`);

    const sections = [
      {
        title: "Base permanente",
        hint: usedIn.length
          ? `Pontos, Títulos e a origem (Espécie/Linhagem/Herança). É o único valor que entra em ${usedIn.join(" e ")}.`
          : "Pontos, Títulos e a origem (Espécie/Linhagem/Herança). É a base de tudo o que vem abaixo.",
        rows: ex.permanent.map(row),
        result: { label: "Total", value: ex.total }
      }
    ];
    if (ex.temporary.length) {
      sections.push({
        title: "Temporário",
        hint: "Efeitos de Skills e regras \"Quando → Então\" valendo agora. Mudam a rolagem, nunca a Vida/Mana.",
        rows: ex.temporary.map(row),
        result: { label: "Efetivo", value: ex.effectiveTotal }
      });
    }
    sections.push({
      title: "Rolagem",
      hint: "Bônus = Efetivo ÷ 3, arredondado para baixo. A cada 10 de Bônus a rolagem ganha +1d20; o que sobra soma fixo.",
      rows: [
        { label: `Bônus ⌊${ex.effectiveTotal} ÷ 3⌋`, value: String(ex.bonus) },
        { label: "Dados", value: `${ex.diceCount}d20` },
        { label: "Fixo do Bônus", value: signed(ex.flat) }
      ],
      result: { label: "Rolagem", value: ex.formula }
    });
    if (ex.items.length) {
      sections.splice(sections.length - 1, 0, {
        title: "Por fora (Itens e Modificações)",
        hint: "Somam como número fixo na hora de rolar. Não aumentam o Pool de d20 nem a Vida/Mana.",
        rows: ex.items.map(row),
        result: { label: "Fixo de Itens", value: signed(ex.itemBonus) }
      });
    }

    const notes = [];
    if (ex.pending) notes.push(`${ex.pending} ponto(s) pendente(s) ainda não confirmados: confirmando, o Bônus vai para ${ex.previewBonus}.`);
    if (key === "dexterity" && isMovementEnabled() && actor.system.movement) {
      notes.push(`Deslocamento: ${describeMovement(actor.system.movement).title.replace("Deslocamento por rodada: ", "")} = ${actor.system.movement.total} m por rodada.`);
    }
    try {
      if (game.settings.get(SYSTEM_ID, NIHILITY.SETTINGS.initiativeAttribute) === key) notes.push("É o atributo que rola a Iniciativa.");
    } catch (err) {
      /* setting ausente */
    }
    if (notes.length) sections.push({ title: "Também", notes });
    return sections;
  }

  #vitalSections() {
    const actor = this.actor;
    const stat = this.stat;
    const formula = getVitalFormula();
    const vital = actor.system.attributes[stat];
    const combat = actor.system.attributes.combat;
    const pairKeys = formula[stat] ?? [];
    const ex = explainVital({
      pair: pairKeys.map(key => ({ label: getAttributeLabel(key), total: combat[key]?.total ?? 0 })),
      multiplier: formula.multiplier,
      floor: formula.floor,
      permanent: statModifierSources(actor, stat),
      buffs: effectSources(actor, `system.attributes.${stat}.buffDelta`),
      buffActual: vital.buffDelta || 0,
      enabled: stat === "hp" || formula.energyEnabled,
      named: stat === "energy" ? Number(vital.namedLoss) || 0 : 0,
      min: stat === "hp" ? 1 : 0
    });

    if (!ex.enabled) {
      return [{ title: "Desligada", notes: [`Esta campanha não usa ${getEnergyLabelForActor(actor)}: o máximo é 0 e nenhuma Skill cobra Custo.`] }];
    }

    const [a, b] = ex.pair;
    const sections = [
      {
        title: "Fórmula",
        hint: "Usa só o Total (pontos + Títulos) dos dois atributos: buffs temporários de atributo não mexem aqui.",
        rows: [
          { label: `${a.label} (Total)`, value: String(a.total) },
          { label: `× ${b.label} (Total)`, value: String(b.total) },
          { label: `× multiplicador`, value: String(ex.multiplier) },
          { label: "= resultado", value: String(ex.formulaValue) },
          ...(ex.floorApplied ? [{ label: `Abaixo do piso: vale o piso`, value: String(ex.floor) }] : [])
        ],
        result: { label: "Base", value: ex.base }
      }
    ];
    if (ex.permanent.length) {
      sections.push({
        title: "Permanentes",
        hint: "Títulos, Skills que você tem, Itens equipados e Modificações instaladas.",
        rows: ex.permanent.map(row),
        result: { label: "Soma", value: signed(ex.permanentTotal) }
      });
    }
    if (ex.temporary.length) {
      sections.push({
        title: "Temporário",
        hint: "Efeitos de Skills valendo agora.",
        rows: ex.temporary.map(row),
        result: { label: "Soma", value: signed(ex.temporaryTotal) }
      });
    }
    if (ex.namedLoss > 0) {
      sections.push({
        title: "Nomeação",
        hint: "Mana máxima perdida para sempre ao dar nomes (Corredor de alma).",
        rows: [{ label: "Nomeação", value: signed(-ex.namedLoss) }],
        result: { label: "Soma", value: signed(-ex.namedLoss) }
      });
    }
    // Nível de NPC (M6): Lacaio = 1, Elite/Chefe multiplicam o que veio acima.
    const tier = stat === "hp" ? actor.system.npcTierApplied : "";
    const tierMax = tier ? vital.max : ex.max;
    const tierRows = tier
      ? [{ label: `Nível de NPC: ${NPC_TIER_LABELS[tier]}${tier === "minion" ? " (Vida 1)" : ` ×${tier === "elite" ? getNpcTierConfig().eliteHp : getNpcTierConfig().bossHp}`}`, value: String(vital.max) }]
      : [];
    sections.push({
      title: "Máximo",
      rows: [...(ex.minApplied ? [{ label: `Abaixo de ${ex.min}: fica em ${ex.min}`, value: String(ex.min) }] : []), ...tierRows],
      result: { label: this.#statLabel(), value: tierMax }
    });
    if (tierMax !== vital.max || (tier && ex.max !== vital.hpMaxBeforeTier)) {
      sections.push({ title: "Atenção", notes: [`A ficha mostra ${vital.max}; a diferença vem de algo que esta janela não reconhece (outro módulo mexendo no valor).`] });
    }
    // Regeneração por rodada (início do turno, em combate) — de onde vem cada %.
    const regenRows = regenExplainRows(this.actor, this.stat);
    if (regenRows.length) {
      sections.push({ title: "Regeneração por rodada", hint: "No início do turno, em combate. Fora de combate, quem devolve é o Descanso.", rows: regenRows });
    }
    return sections;
  }

  /** Atualiza sozinha quando algo do Ator muda. */
  _onRender(context, options) {
    super._onRender(context, options);
    if (this.#hookIds.length) return;
    const actor = this.actor;
    const mine = doc => doc?.uuid === actor.uuid || doc?.parent?.uuid === actor.uuid;
    const refresh = doc => {
      if (mine(doc)) this.render();
    };
    for (const hook of ["updateActor", "createActiveEffect", "updateActiveEffect", "deleteActiveEffect", "createItem", "updateItem", "deleteItem"]) {
      this.#hookIds.push([hook, Hooks.on(hook, refresh)]);
    }
  }

  _onClose(options) {
    super._onClose?.(options);
    for (const [hook, id] of this.#hookIds) Hooks.off(hook, id);
    this.#hookIds = [];
  }

  static async #onOpenSource(event, target) {
    const doc = target.dataset.uuid ? await fromUuid(target.dataset.uuid) : null;
    doc?.sheet?.render(true);
  }
}
