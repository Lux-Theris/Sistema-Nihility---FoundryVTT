/**
 * Mente mínima (1.133.0), lado Foundry: o Desgaste mental. As regras (capacidade, peso, p², queda, frases) estão em
 * `mind-rules.js`; aqui se lê o mundo e se grava. Ver `docs/claude/magia.md`, "Mente mínima".
 *
 * Fluxo de um uso (`skills/skill-effects.js`, importado sob demanda):
 *  - `checkMindLimit` (ANTES de pagar): com o Desgaste na capacidade, o que conta não se usa; avisa e não gasta nada.
 *  - `commitMindStrain` (junto do pagamento): soma o Desgaste do uso, ajusta o efeito "Desgaste mental" na Magia, mostra a
 *    frase de dor de cabeça na tela de quem usou e, ao chegar no limite, manda ao Mestre o card "chegou ao limite da mente".
 *  - `tickMindStrain` (passo `mentalStrain` do início de turno, Mestre designado): o Desgaste cai por rodada e cada
 *    Habilidade Ativa soma o dela de novo.
 *  - Descanso zera (`resetMind`, chamado de `applyRest`); fora de combate o Desgaste cai com o tempo do mundo.
 *
 * Estado: `system.mind.strain` (número, o único dado salvo) e o flag `mindLimitCard` (o card do limite já saiu; cai quando
 * o Desgaste volta a ficar abaixo da capacidade). Desligar o bloco só para de contar; nada salvo é apagado.
 */
import {
  SYSTEM_ID,
  isMentalStrainEnabled,
  getMindTuning,
  isMagicUse,
  isTechUse,
  technomagicFactor,
  getTechnomagicPower,
  getSkillCostManaPerPoint,
  getStructures,
  getActiveStatusConditions,
  getEffectTargetLabels,
  getAttributeLabel,
  combatantIsActor
} from "../core/config.js";
import { manipulationLevelOf } from "../core/magic-rules.js";
import { suggestSkillCost } from "../skills/skill-cost-rules.js";
import { collectActiveUpkeepSources } from "../skills/upkeep.js";
import { knockUnconscious } from "../combat/incapacitation.js";
import { showVoiceBanner } from "../core/voice-banner.js";
import { isDesignatedGm } from "../helpers/gm-relay.js";
import { buildEffectChanges, createActiveEffects, effectModes } from "../helpers/foundry-compat.js";
import { escapeHtml } from "../helpers/html.js";
import { reportError } from "../helpers/report.js";
import {
  mindCapacity,
  useWeight,
  strainGain,
  clampStrain,
  availableCapacity,
  strainDecay,
  strainDecayPerRound,
  mindDebuff,
  atMindLimit,
  headacheLoad,
  headachePhrase,
  strainSourceFactor,
  grantSourceIsImplant,
  heldWeight,
  mindView
} from "./mind-rules.js";

const STRAIN_PATH = "system.mind.strain";
const MAGIC_BUFF_KEY = "system.attributes.combat.magic.buffDelta";
const CARD_FLAG = "mindLimitCard";
const EFFECT_FLAG = "mentalStrain";

/** O bloco está ligado e o Ator tem Mente (só Personagem)? */
export function mindApplies(actor) {
  return isMentalStrainEnabled() && actor?.type === "character" && Boolean(actor.system?.attributes?.combat);
}

/* ------------------------------------------------------------------ o quanto uma Habilidade pesa */

/** O tamanho de uma Habilidade: o custo sugerido (o mesmo do editor); sem sugestão, o Custo escrito nela. */
export function skillSize(actor, mech) {
  const structures = getStructures();
  const conditions = getActiveStatusConditions();
  const suggestion = suggestSkillCost(typeof mech?.toObject === "function" ? mech.toObject() : mech, {
    manaPerPoint: getSkillCostManaPerPoint(),
    technomagicFactor: technomagicFactor(isMagicUse(mech, actor), isTechUse(mech, actor), getTechnomagicPower()),
    structureHp: id => structures.find(s => s.id === id)?.hp ?? 0,
    conditionLabel: id => conditions.find(c => c.id === id)?.label ?? id,
    targetLabel: key => getEffectTargetLabels()[key] ?? key,
    attributeLabel: key => getAttributeLabel(key)
  });
  return suggestion.cost > 0 ? suggestion.cost : Number(mech?.cost) || 0;
}

/** A Habilidade concedida veio de um implante ou prótese (ou de uma placa dentro do corpo)? */
function skillFromImplant(skill) {
  const holder = skill?.parent;
  const key = skill?.flags?.[SYSTEM_ID]?.grantedBySource;
  if (!holder || !key) return false;
  return grantSourceIsImplant(key, {
    isBodyPart: id => holder.items?.get(id)?.type === "body_part",
    itemIsImplant: id => Boolean(holder.items?.get(id)?.system?.implant?.enabled)
  });
}

/** O quanto o uso conta, de 0 a 1 (mágico 100%, tecnologia de implante a 50%, o resto 0). */
export function skillStrainFactor(actor, skill, mech) {
  const magic = isMagicUse(mech, actor);
  const tech = isTechUse(mech, actor);
  return strainSourceFactor({ magic, tech, fromImplant: tech && !magic && skillFromImplant(skill) }, getMindTuning());
}

/** O peso do uso (já com o fator da origem), 0 se não conta. */
export function skillStrainWeight(actor, skill, mech) {
  const factor = skillStrainFactor(actor, skill, mech);
  if (!factor) return 0;
  // Circuito (Magia, Lote 4b): pesa a complexidade INTEIRA, não os 30% de uma Habilidade pronta. O teste "sem custo" do
  // Mestre não cansa a mente de ninguém.
  const circuit = skill?.flags?.[SYSTEM_ID]?.circuit;
  if (circuit) return circuit.free ? 0 : useWeight({ kind: "circuit", complexity: circuit.complexity }, getMindTuning()) * factor;
  return useWeight({ size: skillSize(actor, mech) }, getMindTuning()) * factor;
}

/* ------------------------------------------------------------------ o estado da mente */

/** Capacidade, Desgaste, o que as Ativas seguram e o que sobra, lidos agora. */
export function mindStateOf(actor) {
  const tuning = getMindTuning();
  const magic = actor.system?.attributes?.combat?.magic;
  const magicBase = Number(magic?.total) || 0;
  const manipulation = manipulationLevelOf(actor.items.filter(i => i.type === "skill").map(i => i.system));
  const capacity = mindCapacity({ magicBase, manipulationLevel: manipulation }, tuning);
  const raw = Math.max(0, Number(actor.system?.mind?.strain) || 0);
  const strain = clampStrain(raw, capacity);
  const heldRows = [];
  for (const source of collectActiveUpkeepSources(actor)) {
    const mech = source.subSkillIndex == null ? source.skill.system : source.skill.system.subSkills?.[source.subSkillIndex];
    const weight = mech ? skillStrainWeight(actor, source.skill, mech) : 0;
    if (weight > 0) heldRows.push({ label: source.label, weight });
  }
  const held = heldWeight(heldRows.map(r => r.weight));
  return { tuning, magicBase, manipulation, capacity, raw, strain, heldRows, held, available: availableCapacity({ capacity, strain, held }) };
}

/** O que a janela do Mestre mostra (`null` com o bloco desligado ou fora de um Personagem). */
export function mindPanelFor(actor) {
  if (!mindApplies(actor)) return null;
  const state = mindStateOf(actor);
  const view = mindView({ capacity: state.capacity, strain: state.strain, held: state.held, magicBase: state.magicBase });
  return {
    ...view,
    magicLabel: getAttributeLabel("magic"),
    manipulation: state.manipulation,
    heldRows: state.heldRows.map(r => ({ label: r.label, weight: Math.round(r.weight * 10) / 10 })),
    decay: Math.round(strainDecayPerRound(state.capacity, state.tuning) * 1000) / 1000,
    recoveryHours: state.tuning.recoveryHours,
    hasDebuff: view.debuff > 0
  };
}

/* ------------------------------------------------------------------ o efeito "Desgaste mental" na Magia */

const locks = new Map();

/** Uma escrita de mente por Ator de cada vez (o efeito é um só; duas criações juntas dariam cópias). */
function serial(actor, fn) {
  const key = actor.uuid;
  const run = (locks.get(key) ?? Promise.resolve()).catch(() => {}).then(fn);
  locks.set(key, run);
  return run;
}

function mindEffects(actor) {
  return actor.effects.filter(e => e.flags?.[SYSTEM_ID]?.[EFFECT_FLAG]);
}

/**
 * Um único efeito temporário na Magia (`buffDelta`: some na rolagem, nunca na Mana ou na Vida máximas), reescrito a cada
 * mudança; sem Desgaste ele sai. Cópias a mais (de uma corrida antiga) são apagadas.
 */
async function syncEffect(actor, { magicBase, strain, capacity }) {
  const debuff = mindDebuff({ magicBase, strain, capacity });
  const [first, ...extra] = mindEffects(actor);
  if (extra.length) await actor.deleteEmbeddedDocuments("ActiveEffect", extra.map(e => e.id));
  if (debuff <= 0) {
    if (first) await first.delete();
    return;
  }
  const changes = buildEffectChanges([{ key: MAGIC_BUFF_KEY, mode: effectModes().ADD, value: -debuff }]);
  if (first) {
    const current = Number((first.system?.changes ?? first.changes ?? [])[0]?.value);
    if (current === -debuff) return;
    await first.update(changes);
    return;
  }
  await createActiveEffects(actor, [
    {
      name: "Desgaste mental",
      img: "icons/svg/daze.svg",
      statuses: [],
      flags: { [SYSTEM_ID]: { [EFFECT_FLAG]: true } },
      ...changes
    }
  ]);
}

/** Grava o Desgaste (se mudou), ajusta o efeito e o flag do card do limite. Devolve o Desgaste gravado. */
async function writeStrain(actor, next, state) {
  const capacity = state.capacity;
  const value = clampStrain(next, capacity);
  if (value !== state.raw) await actor.update({ [STRAIN_PATH]: value });
  await syncEffect(actor, { magicBase: state.magicBase, strain: value, capacity });
  if (!atMindLimit({ strain: value, capacity }) && actor.getFlag(SYSTEM_ID, CARD_FLAG)) await actor.unsetFlag(SYSTEM_ID, CARD_FLAG);
  return value;
}

/* ------------------------------------------------------------------ o card do limite (só o Mestre) */

function gmIds() {
  return game.users.filter(u => u.isGM).map(u => u.id);
}

/** "Fulano chegou ao limite da mente", sussurrado ao Mestre, uma vez por cruzamento. */
async function postLimitCard(actor, magicLabel) {
  if (actor.getFlag(SYSTEM_ID, CARD_FLAG)) return;
  await actor.setFlag(SYSTEM_ID, CARD_FLAG, true);
  const name = escapeHtml(actor.name);
  await ChatMessage.create({
    whisper: gmIds(),
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="nihility-mind-card"><h5><i class="fa-solid fa-brain"></i> ${name} chegou ao limite da mente</h5><p>O Desgaste encheu toda a capacidade: não sai mais nenhuma magia. ${escapeHtml(magicLabel)} caiu a 0.</p><div class="nmc-actions"></div><small>Só o Mestre recebe. O sistema avisa; quem decide é você.</small></div>`,
    flags: { [SYSTEM_ID]: { [CARD_FLAG]: { actorUuid: actor.uuid, done: "" } } }
  });
}

function renderLimitCard(message, html) {
  const card = message.getFlag(SYSTEM_ID, CARD_FLAG);
  if (!card || !game.user.isGM) return;
  const bar = html.querySelector?.(".nmc-actions");
  if (!bar) return;
  const actor = fromUuidSync(card.actorUuid);
  if (card.done) {
    const done = document.createElement("span");
    done.className = "damage-applied";
    done.textContent = card.done === "faint" ? "✓ Desmaiou (Inconsciente)" : "✓ Segue acordado";
    bar.append(done);
    return;
  }
  const add = (label, tone, onClick) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = tone;
    button.textContent = label;
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await onClick();
      } catch (err) {
        reportError("Mente: não foi possível resolver o card do limite.", err);
        button.disabled = false;
      }
    });
    bar.append(button);
  };
  add("Desmaiar (Inconsciente)", "nmc-faint", async () => {
    if (actor) await knockUnconscious(actor);
    await message.setFlag(SYSTEM_ID, CARD_FLAG, { ...card, done: "faint" });
  });
  add("Deixar acordado", "nmc-awake", () => message.setFlag(SYSTEM_ID, CARD_FLAG, { ...card, done: "awake" }));
}

/* ------------------------------------------------------------------ o uso de uma Habilidade */

/**
 * ANTES de pagar: com o Desgaste na capacidade, uma Habilidade que conta não se usa. Avisa e devolve true (o uso acaba, nada
 * se gasta). O card do Mestre sai uma vez, mesmo se o limite foi posto à mão. Pura leitura quando o bloco está desligado.
 */
export async function checkMindLimit({ sourceActor, skill, mech, label, options }) {
  if (!mindApplies(sourceActor) || options?.prepaid) return false;
  if (!skillStrainFactor(sourceActor, skill, mech)) return false;
  const state = mindStateOf(sourceActor);
  if (!atMindLimit({ strain: state.strain, capacity: state.capacity })) return false;
  ui.notifications?.warn(`${sourceActor.name} chegou ao limite da mente: ${label} não sai. Nada foi gasto.`);
  await postLimitCard(sourceActor, getAttributeLabel("magic"));
  return true;
}

/**
 * Depois de pagar: soma o Desgaste do uso e mostra a dor de cabeça. `weight` e `available` são lidos ANTES de gravar
 * (a frase mede o uso contra o que sobrava). Um erro aqui nunca derruba o uso.
 */
export async function commitMindStrain({ sourceActor, skill, mech, options }) {
  let result = null;
  try {
    if (!mindApplies(sourceActor) || options?.prepaid) return null;
    const weight = skillStrainWeight(sourceActor, skill, mech);
    if (weight <= 0) return null;
    await serial(sourceActor, async () => {
      const state = mindStateOf(sourceActor);
      const load = headacheLoad(weight, state.available);
      const gain = strainGain({ weight, capacity: state.capacity }, state.tuning);
      const next = await writeStrain(sourceActor, state.strain + gain, state);
      result = { load, gain, weight, available: state.available };
      const phrase = headachePhrase(load);
      if (phrase && sourceActor.isOwner) showVoiceBanner({ label: "Mente", body: `${sourceActor.name}: ${phrase}.`, key: `mind-${sourceActor.uuid}` });
      if (atMindLimit({ strain: next, capacity: state.capacity })) await postLimitCard(sourceActor, getAttributeLabel("magic"));
    });
  } catch (err) {
    reportError("Desgaste mental: não foi possível registrar o uso.", err, { notify: false });
  }
  return result;
}

/* ------------------------------------------------------------------ rodadas, Descanso e tempo */

/**
 * Início do turno de quem tem Desgaste: o Desgaste cai `steps` rodadas e cada Habilidade Ativa que conta soma o dela de
 * novo (a mesma conta do uso, uma vez por rodada). Só o Mestre designado (o passo do início de turno).
 */
export async function tickMindStrain(actor, { steps = 1 } = {}) {
  if (!mindApplies(actor) || !(Number(steps) > 0)) return;
  await serial(actor, async () => {
    const state = mindStateOf(actor);
    if (state.raw <= 0 && !state.heldRows.length) return;
    let strain = strainDecay({ strain: state.strain, capacity: state.capacity, rounds: steps }, state.tuning);
    for (let i = 0; i < Math.max(1, Math.round(steps)); i++) {
      for (const row of state.heldRows) strain = clampStrain(strain + strainGain({ weight: row.weight, capacity: state.capacity }, state.tuning), state.capacity);
    }
    if (strain === state.strain && strain === state.raw) return;
    const next = await writeStrain(actor, strain, state);
    if (atMindLimit({ strain: next, capacity: state.capacity })) await postLimitCard(actor, getAttributeLabel("magic"));
  });
}

/** Descanso (curto ou completo): o Desgaste zera e o efeito sai. */
export async function resetMind(actor) {
  if (!mindApplies(actor)) return;
  await serial(actor, async () => {
    const state = mindStateOf(actor);
    if (state.raw <= 0 && !mindEffects(actor).length) return;
    await writeStrain(actor, 0, state);
  });
}

/** Fora de combate o Desgaste cai com o tempo do mundo, no mesmo ritmo do combate (uma rodada a cada `CONFIG.time.roundTime`, 6 s). */
async function onWorldTime(worldTime, delta) {
  if (!isDesignatedGm() || !isMentalStrainEnabled()) return;
  const seconds = Number(delta);
  if (!(seconds > 0)) return;
  const rounds = seconds / (Number(CONFIG.time?.roundTime) || 6);
  const inCombat = actor => (game.combats?.contents ?? []).some(c => c.started && c.combatants.some(cb => combatantIsActor(cb, actor)));
  for (const actor of game.actors) {
    if (actor.type !== "character" || !(Number(actor.system?.mind?.strain) > 0) || inCombat(actor)) continue;
    try {
      await serial(actor, async () => {
        const state = mindStateOf(actor);
        const next = strainDecay({ strain: state.strain, capacity: state.capacity, rounds }, state.tuning);
        if (next !== state.raw) await writeStrain(actor, next, state);
      });
    } catch (err) {
      reportError(`Desgaste mental: falha ao passar o tempo de ${actor.name}.`, err, { gmOnly: true, notify: false });
    }
  }
}

export function registerMentalStrain() {
  Hooks.on("renderChatMessageHTML", renderLimitCard);
  Hooks.on("updateWorldTime", onWorldTime);
}
