/**
 * O compilador do circuito (Magia, Lote 0): grafo -> mecânica de Skill, numa direção só (o tradutor de volta não
 * existe ainda; ver docs/claude/magia.md). PURO: recebe o catálogo de runas e o que mais precisar por parâmetro.
 *
 * A saída tem a forma que o SkillDataModel guarda, só com os campos que o circuito decide (o resto fica no
 * padrão do schema). Runa sem tradução (um alvo de Efeito que o compilador ainda não sabe escrever) vira um erro em
 * pt-BR, nunca uma exceção; o que o sistema não calcula (Livre e runas do Mestre) sai em `freeParts`, para o Mestre.
 */
import { attachedNumbers, findSubCircuit, flowOrder, ignitionNodes, subAsCircuit } from "./circuit-rules.js";
import { ATTRIBUTE_EFFECT_TARGETS } from "./rune-rules.js";

/** Alvos de Efeito em que `amount` pode ser "% do máximo do alvo". */
const PERCENT_TARGETS = ["hp", "energy", "shield", "heal", "restoreEnergy"];
/** Alvos que são cura/recuperação (valor positivo, sem duração por padrão). */
const INSTANT_TARGETS = ["heal", "restoreEnergy", "shield"];
const DICE = /^\d+d\d+([+-]\d+)?$/i;
const AFFECTS = ["all", "notCaster", "allies", "enemies", "othersExceptTarget"];

/** O id estável de um efeito compilado: vem do uid do nó, para a progressão por chance não perder a chave ao recompilar. */
export function effectIdOf(nodeUid) {
  return `fx-${nodeUid}`;
}

/**
 * @typedef {object} CompileContext
 * @param {string[]} [onlyIfKinds] - tipos válidos de "Se" (ONLY_IF_KINDS); sem lista, qualquer tipo não vazio serve
 * @param {(mech: object) => number} [suggestCost] - custo sugerido, usado quando o circuito não tem a runa Mana
 */

/**
 * Compila um circuito.
 * @param {object} circuit
 * @param {{byId: Record<string, object>}} catalog - buildRuneCatalog()
 * @param {CompileContext} [ctx]
 * @param {{isSub?: boolean}} [internal]
 * @returns {{ok: boolean, mechanic: object, errors: Array<{code: string, message: string, nodeUid?: string}>,
 *   warnings: Array<{code: string, message: string, nodeUid?: string}>, freeParts: Array<{text: string, nodeUid: string}>}}
 */
export function compileCircuit(circuit, catalog, ctx = {}, { isSub = false } = {}) {
  const errors = [];
  const warnings = [];
  const freeParts = [];
  const err = (code, message, nodeUid) => errors.push({ code, message, ...(nodeUid ? { nodeUid } : {}) });
  const warn = (code, message, nodeUid) => warnings.push({ code, message, ...(nodeUid ? { nodeUid } : {}) });
  const nature = circuit?.nature === "tech" ? "tech" : "magic";

  const mechanic = {
    name: String(circuit?.name ?? ""),
    tier: "normal",
    level: 1,
    cost: 0,
    isMagic: nature === "magic",
    isTech: nature === "tech",
    magicTag: nature === "magic" ? "magic" : "mundane",
    variableMana: true,
    effectType: "none",
    targetType: "targeted"
  };

  const ignitions = ignitionNodes(circuit);
  if (!ignitions.length) {
    err("noIgnition", "O circuito não tem Ignição.");
    return { ok: false, mechanic, errors, warnings, freeParts };
  }
  if (ignitions.length > 1) err("manyIgnitions", "O circuito tem mais de uma Ignição.");

  const flow = flowOrder(circuit);
  const gates = new Map(); // uid do nó -> uid do "Se" (ou null)
  for (const { node, gate } of flow) {
    if (gate === "ambiguous") {
      warn("ambiguousGate", "Um nó é alcançado por caminhos com e sem \"Se\"; o \"Se\" foi ignorado nele.", node.uid);
      gates.set(node.uid, null);
    } else gates.set(node.uid, gate);
  }

  /** O valor ligado a um nó: o primeiro Número ligado, ou o parâmetro `value` do próprio nó. */
  const valueOf = node => {
    const numbers = attachedNumbers(circuit, node.uid);
    if (numbers.length > 1) warn("manyNumbers", "Há mais de um Número na mesma runa; só o primeiro vale.", node.uid);
    const raw = numbers.length ? numbers[0].params?.value : node.params?.value;
    const n = Number(raw);
    return raw === undefined || raw === null || raw === "" || !Number.isFinite(n) ? undefined : n;
  };
  const needNumber = (node, rune, what) => {
    const v = valueOf(node);
    if (v === undefined) err("needNumber", `${rune.name}: falta o Número (${what}).`, node.uid);
    return v;
  };
  const gateOf = node => gates.get(node.uid) ?? null;

  const elements = [];
  const entries = []; // { entry, gate }
  const subs = [];
  let damageNode = null;
  let damageGate = null;
  const skillLevelGates = []; // gates dos nós que são da Skill inteira (dano, forma, estrutura)
  const forms = [];
  let structure = null;
  const ifNodes = new Map();

  for (const { node } of flow) {
    const rune = catalog?.byId?.[node.rune];
    if (!rune) {
      err("unknownRune", `Runa desconhecida no catálogo: ${node.rune}.`, node.uid);
      continue;
    }
    const p = node.params ?? {};
    switch (rune.kind) {
      case "ignition":
      case "number":
        break;
      case "form": {
        forms.push({ node, rune });
        break;
      }
      case "element":
        elements.push(rune.data.elementId);
        skillLevelGates.push(gateOf(node));
        break;
      case "damage": {
        if (damageNode) err("manyDamage", "Há duas runas Ferir; use um sub-círculo para um segundo dano.", node.uid);
        damageNode = node;
        damageGate = gateOf(node);
        skillLevelGates.push(damageGate);
        const v = valueOf(node);
        const formula = String(p.formula ?? "").trim() || (v !== undefined ? `${Math.max(1, Math.round(v))}d6` : "");
        if (!formula) err("damageNoDice", "Ferir precisa dos dados: ligue um Número (N d6) ou escreva a fórmula.", node.uid);
        else if (!DICE.test(formula)) err("damageBadFormula", `Fórmula de dano inválida: ${formula}.`, node.uid);
        else mechanic.damageFormula = formula;
        if (nature === "magic") {
          mechanic.isMagicDamage = true;
          mechanic.scalingAttribute = p.scaling ?? "magic";
        } else if (p.scaling) mechanic.scalingAttribute = p.scaling;
        if (p.absolute) mechanic.isAbsoluteDamage = true;
        break;
      }
      case "condition": {
        const entry = {
          id: effectIdOf(node.uid),
          target: p.target && ATTRIBUTE_EFFECT_TARGETS.concat(["hp", "energy"]).includes(p.target) ? p.target : "hp",
          amount: Math.round(Number(p.amount) || 0),
          durationRounds: Math.max(0, Math.round(Number(p.rounds ?? 3))),
          conditionId: rune.data.conditionId
        };
        const chance = p.chance === undefined || p.chance === "" ? 100 : Number(p.chance);
        if (!Number.isFinite(chance) || chance <= 0 || chance > 100) err("badChance", `${rune.name}: a chance deve ficar entre 1 e 100.`, node.uid);
        else entry.chance = chance;
        if (p.pierces) entry.piercesCondition = true;
        entries.push({ entry, node });
        break;
      }
      case "effect": {
        if (!rune.supported) {
          err("unsupportedRune", `A runa ${rune.name} ainda não compila numa Skill.`, node.uid);
          break;
        }
        const target = rune.data.target;
        const v = needNumber(node, rune, "quanto");
        if (v === undefined) break;
        const instant = INSTANT_TARGETS.includes(target);
        let amount = Math.round(target === "push" ? Math.abs(v) : p.negative ? -Math.abs(v) : v);
        const entry = {
          id: effectIdOf(node.uid),
          target,
          amount,
          durationRounds: Math.max(0, Math.round(Number(p.rounds ?? (instant || target === "push" ? 0 : 3)))),
          amountMode: p.percent && PERCENT_TARGETS.includes(target) ? "percentMax" : "flat"
        };
        if ((target === "hp" || target === "energy") && p.periodic) entry.periodic = true;
        if (target === "push") entry.pushDirection = ["push", "pull", "choose"].includes(p.direction) ? p.direction : "push";
        if (p.drain && (target === "hp" || target === "energy") && amount < 0) entry.drain = true;
        entries.push({ entry, node });
        break;
      }
      case "structure":
        if (structure) err("manyStructures", "Há mais de uma Estrutura; use um sub-círculo para a segunda.", node.uid);
        structure = { node, rune };
        skillLevelGates.push(gateOf(node));
        break;
      case "cost": {
        const v = needNumber(node, rune, "quanto custa");
        if (v !== undefined) mechanic.cost = Math.max(0, Math.round(v));
        mechanic._costSet = true;
        break;
      }
      case "range": {
        const v = needNumber(node, rune, "metros");
        if (v !== undefined) mechanic.range = Math.max(0, v);
        break;
      }
      case "area": {
        const v = needNumber(node, rune, "metros");
        if (v !== undefined) mechanic.areaDistance = Math.max(0, Math.round(v));
        break;
      }
      case "target": {
        const who = AFFECTS.includes(p.who) ? p.who : "all";
        mechanic.areaAffects = who;
        break;
      }
      case "repeat": {
        const v = valueOf(node);
        if (v === undefined) err("repeatUnbounded", "Repetir sem limite: ligue um Número de 1 a 10.", node.uid);
        else if (v < 1 || v > 10) err("repeatRange", "Repetir aceita de 1 a 10 vezes.", node.uid);
        else mechanic.strikes = Math.round(v);
        break;
      }
      case "while": {
        const v = valueOf(node);
        if (v === undefined || v < 0) err("whileNoCost", "Enquanto precisa de um Número: o gasto por rodada.", node.uid);
        else {
          mechanic.hasUpkeep = true;
          mechanic.upkeepCost = Math.round(v);
        }
        break;
      }
      case "if": {
        const kind = String(p.kind ?? "");
        if (!kind) err("ifNoKind", "Se sem condição escolhida.", node.uid);
        else if (ctx.onlyIfKinds && !ctx.onlyIfKinds.includes(kind)) err("ifBadKind", `Condição do Se desconhecida: ${kind}.`, node.uid);
        else ifNodes.set(node.uid, { kind, value: String(p.value ?? ""), threshold: Number(p.threshold ?? 50) });
        break;
      }
      case "sub": {
        if (isSub) {
          err("nestedSub", "Um sub-círculo não guarda outro sub-círculo.", node.uid);
          break;
        }
        const sub = findSubCircuit(circuit, p.subUid);
        if (!sub) {
          err("missingSub", "Esse nó aponta para um sub-círculo que não existe.", node.uid);
          break;
        }
        const out = compileCircuit(subAsCircuit(circuit, sub), catalog, ctx, { isSub: true });
        for (const e of out.errors) errors.push({ ...e, message: `Sub-círculo "${sub.name || sub.uid}": ${e.message}` });
        for (const w of out.warnings) warnings.push({ ...w, message: `Sub-círculo "${sub.name || sub.uid}": ${w.message}` });
        freeParts.push(...out.freeParts);
        subs.push({ ...out.mechanic, uid: sub.uid, name: sub.name || out.mechanic.name });
        break;
      }
      case "free": {
        const text = String(p.text ?? "").trim();
        if (!text) warn("freeEmpty", "A runa Livre está vazia.", node.uid);
        else freeParts.push({ text, nodeUid: node.uid });
        break;
      }
      case "gm":
        freeParts.push({ text: `${rune.name}: ${rune.data.text}`, nodeUid: node.uid });
        break;
      default:
        err("unsupportedRune", `A runa ${rune.name} ainda não compila numa Skill.`, node.uid);
    }
  }

  // ---- forma / alvo
  if (forms.length > 1) err("manyForms", "Só uma Forma por circuito (Projétil, Esfera, Cone, Linha, Zona ou Em si).", forms[1].node.uid);
  const form = forms[0]?.rune;
  if (form) Object.assign(mechanic, form.data);
  if (form?.data.areaShape) {
    const sides = forms[0].node.params ?? {};
    if (form.key === "cone") mechanic.areaAngle = Math.max(1, Math.min(360, Math.round(Number(sides.angle) || 53)));
    if (form.key === "zone") mechanic.zoneRounds = Math.max(1, Math.round(Number(sides.rounds) || 3));
    if (!mechanic.areaDistance) err("areaNoSize", "A Forma de área precisa da runa Área com um Número (o tamanho em metros).", forms[0].node.uid);
    mechanic.areaOrigin = "caster";
  } else if (mechanic.areaDistance && form) warn("areaIgnored", "A runa Área só vale numa Forma de área (Esfera, Cone, Linha, Zona).");

  // ---- o que o circuito faz
  const hasEntries = entries.length > 0;
  const hasSubs = subs.length > 0;
  const ifOf = node => {
    const g = gateOf(node);
    return g && ifNodes.has(g) ? g : null;
  };
  if (structure) {
    if (damageNode || hasEntries) err("structureMixed", "Uma Estrutura não se mistura com dano nem Efeitos no mesmo círculo; use sub-círculos.", structure.node.uid);
    mechanic.effectType = "structure";
    mechanic.structureId = structure.rune.data.structureId;
    mechanic.targetType = "targeted";
    mechanic.structurePlace = structure.node.params?.place === "caster" ? "caster" : "click";
    if (form) warn("structureForm", "Uma Estrutura é posta no mapa: a Forma foi ignorada.", forms[0].node.uid);
  } else if (damageNode) {
    mechanic.effectType = "damage";
    mechanic.damageElements = [...new Set(elements)];
    // Dano com Efeitos no mesmo círculo (1.132.0): uma Skill de dano que também aplica os Efeitos quando o dano é aplicado.
    if (hasEntries) mechanic.effects = entries.map(e => e.entry);
    for (const e of entries) if (["push", "space", "createSurface"].includes(e.entry?.target)) warn("damageEffectNoMap", "Empurrar, Espaço e Cria superfície não saem junto do dano: ponha esse efeito num sub-círculo (Combinada).", e.node.uid);
    if (form?.key === "self") warn("selfDamage", "Dano em si mesmo: confira se era isso.", damageNode.uid);
  } else if (hasEntries) {
    if (elements.length) err("elementNoDamage", "Há um elemento sem a runa Ferir: o elemento só escolhe o tipo do dano.");
    mechanic.effectType = "temporary";
    mechanic.effects = entries.map(e => e.entry);
  } else if (elements.length) {
    err("elementNoDamage", "Há um elemento sem a runa Ferir: o elemento só escolhe o tipo do dano.");
  }

  // ---- "Se": da Skill inteira (tudo atrás do mesmo Se) ou só de alguns efeitos
  if (mechanic.effectType === "damage" || mechanic.effectType === "structure") {
    const gate = skillLevelGates.length ? skillLevelGates[0] : null;
    if (skillLevelGates.some(g => g !== gate)) err("ifPartial", "O Se protege só parte do dano ou da Forma; ele precisa proteger tudo ou nada.");
    else if (gate && ifNodes.has(gate)) mechanic.onlyIf = { ...ifNodes.get(gate) };
    // Os Efeitos de uma Skill de dano: o Se que protege o dano vale para a Skill inteira; um Se diferente fica só no efeito.
    if (mechanic.effectType === "damage" && hasEntries) {
      mechanic.effects = entries.map(e => {
        const g = ifOf(e.node);
        return g && g !== gate ? { ...e.entry, onlyIf: { ...ifNodes.get(g) } } : e.entry;
      });
    }
  } else if (mechanic.effectType === "temporary") {
    const gates = entries.map(e => ifOf(e.node));
    const first = gates[0];
    if (first && gates.every(g => g === first)) mechanic.onlyIf = { ...ifNodes.get(first) };
    else mechanic.effects = entries.map((e, i) => (gates[i] ? { ...e.entry, onlyIf: { ...ifNodes.get(gates[i]) } } : e.entry));
  }

  if (hasSubs) {
    mechanic.subSkills = subs;
    if (circuit.combined) mechanic.combined = true;
  }
  if (!structure && !damageNode && !hasEntries && !hasSubs && !freeParts.length && !errors.length) err("empty", "O circuito não faz nada: falta uma runa de dano, de Efeito, de Condição ou uma Estrutura.");
  if (mechanic.targetType === "targeted" && !mechanic.range && mechanic.effectType !== "none") warn("noRange", "Sem a runa Alcance: o alcance fica sem limite.");

  // ---- custo
  if (!mechanic._costSet && typeof ctx.suggestCost === "function") {
    const suggested = Number(ctx.suggestCost({ ...mechanic }));
    if (Number.isFinite(suggested) && suggested > 0) mechanic.cost = Math.round(suggested);
  }
  if (!mechanic._costSet && !mechanic.cost) warn("noCost", "Sem a runa Mana: o custo ficou em 0 (o Mestre define na aprovação).");
  delete mechanic._costSet;

  return { ok: errors.length === 0, mechanic, errors, warnings, freeParts };
}
