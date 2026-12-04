/**
 * Skill de dano que também aplica Efeitos (1.132.0): o lado que toca o Foundry. As regras puras estão em
 * `hit-effects-rules.js`; ver lá o desenho (os Efeitos caem no Aplicar do card de dano, e o Desfazer do card os desfaz).
 *
 * `applyHitSkillEffects` roda no clique de Aplicar (só o Mestre clica) ou na hora, para alvo Nave (sem card). Refaz a
 * mecânica a partir da Skill (a ficha manda, não o card), aplica pelo MESMO `applyEffectsToActor` de uma Skill Temporária
 * num alvo (Resistência a Condição, "Fura imunidade", chance, Antimagia/Supressão, duração, periódico, Marcas) e credita a
 * XP por uso dos Efeitos. Devolve o registro para o Desfazer.
 */
import { isMagicUse, isTechUse } from "../core/config.js";
import { applyEffectsToActor } from "./effects-apply.js";
import { grantSkillUseXp } from "./skill-xp.js";
import { isCombinedSkill, combinedPartMech } from "./combined-rules.js";
import { partsBeforeAll, restoreBodyPart } from "../species/anatomy.js";
import { escapeHtml } from "../helpers/html.js";
import { reportError } from "../helpers/report.js";
import { hitEffectsForTarget, hitEffectsRecord, hitVitalsRevert } from "./hit-effects-rules.js";

const ENERGY_PATH = "system.attributes.energy.value";
const SHIELD_PATH = "system.attributes.shield.value";
const POOLS_PATH = "system.attributes.shield.pools";

/** A mecânica como objeto simples (o `system` de uma Skill é um DataModel). */
function plainMech(mech) {
  return typeof mech?.toObject === "function" ? mech.toObject() : { ...mech };
}

/**
 * A mecânica e o nome de uma Skill (ou da Sub-Skill / parte de Combinada dela), refeitos da ficha. `null` se a parte sumiu.
 * Usado por este arquivo e pelo pedido `applySkillEffects` do relay (skill-effects.js).
 * @param {Item} origin - a Skill
 * @param {{subSkillIndex?: number|null, partIndex?: number|null}} where
 */
export function skillMechFromOrigin(origin, { subSkillIndex = null, partIndex = null } = {}) {
  let mech = origin.system;
  let label = origin.name;
  if (subSkillIndex != null) {
    const sub = (origin.system.subSkills ?? [])[subSkillIndex];
    if (!sub) return null;
    mech = sub;
    label = `${origin.name} — ${sub.name}`;
  } else if (partIndex != null) {
    // Parte de uma Combinada (8c.2): a mecânica da parte, ancorada à Skill-mãe (sem índice de Sub-Skill).
    const part = isCombinedSkill(origin.system) ? origin.system.subSkills[partIndex] : null;
    if (!part) return null;
    mech = combinedPartMech(origin.system, part, { magic: isMagicUse(origin.system, origin.parent), tech: isTechUse(origin.system, origin.parent) });
    label = `${origin.name} — ${part.name}`;
  }
  return { mech, label };
}

/** A foto do alvo que o Desfazer precisa (Active Effects, Mana, Escudo, pools, partes do corpo). */
function snapshot(actor) {
  const source = actor._source ?? {};
  const number = path => {
    const value = foundry.utils.getProperty(source, path);
    return typeof value === "number" ? value : null;
  };
  return {
    effects: actor.effects.map(e => e.toObject()),
    energy: number(ENERGY_PATH),
    shield: number(SHIELD_PATH),
    pools: actor.type === "character" ? foundry.utils.deepClone(foundry.utils.getProperty(source, POOLS_PATH) ?? []) : null,
    parts: actor.type === "character" ? partsBeforeAll(actor) : null
  };
}

/**
 * Aplica no alvo os Efeitos que o card de dano guardou.
 * @param {object} plan - `damageApply.skillEffects` (ver `hitEffectsPlan`)
 * @param {Actor} targetActor
 * @param {{hitDamage?: number}} [opts] - o dano que entrou (base do "% do dano" de uma Condição)
 * @returns {Promise<{summary: string[], record: object|null}>}
 */
export async function applyHitSkillEffects(plan, targetActor, { hitDamage = 0 } = {}) {
  try {
    const origin = await fromUuid(plan?.sourceUuid);
    if (origin?.documentName !== "Item" || origin.type !== "skill" || !origin.parent) return { summary: ["a Skill de origem não existe mais: nenhum efeito caiu"], record: null };
    const found = skillMechFromOrigin(origin, plan);
    if (!found) return { summary: ["a parte da Skill de origem não existe mais: nenhum efeito caiu"], record: null };
    const base = plainMech(found.mech);
    // Mesma força do uso: o investimento de Mana (e o nível efetivo de uma área com Concentração) vêm no plano.
    const mech = {
      ...base,
      effects: hitEffectsForTarget(base, { hitDamage, zoneTick: Boolean(plan.zoneTick) }),
      investPower: Number(plan.investPower) > 0 ? Number(plan.investPower) : 1,
      ...(plan.level > 0 ? { level: plan.level } : {}),
      ...(plan.casterUuid ? { appliedBy: plan.casterUuid } : {})
    };
    if (!mech.effects.length) return { summary: [], record: null };

    const before = snapshot(targetActor);
    const summary = await applyEffectsToActor(mech, found.label, origin, targetActor, plan.subSkillIndex ?? null);
    const record = hitEffectsRecord(before, snapshot(targetActor));
    // XP por uso dos Efeitos: a do dano já saiu na rolagem; esta soma a dela (ver docs/claude/dano.md).
    await grantSkillUseXp(origin, summary.xp ?? []);
    if (summary.length) {
      await ChatMessage.create({
        speaker: ChatMessage.getSpeaker({ actor: origin.parent }),
        content: `<p><strong>${escapeHtml(found.label)}</strong> em <strong>${escapeHtml(targetActor.name)}</strong>: ${summary.map(line => escapeHtml(String(line))).join(", ")}.</p>`
      });
    }
    return { summary: summary.map(String), record };
  } catch (err) {
    reportError(`Falha ao aplicar os Efeitos do golpe em ${targetActor?.name ?? "o alvo"}.`, err);
    return { summary: ["falha ao aplicar os efeitos"], record: null };
  }
}

/** Desfaz o que `applyHitSkillEffects` fez (o registro de `hitEffectsRecord`). Roda ANTES de o Desfazer do dano restaurar a Vida. */
export async function undoHitSkillEffects(actor, record) {
  if (!actor || !record) return;
  // Um objeto NOVO por gravação (o Foundry escreve no objeto de operação e, reaproveitado, a gravação seguinte é recusada).
  const options = () => ({ nihilityUndo: true });
  const effects = record.effects ?? {};
  const created = (effects.created ?? []).map(e => e.id).filter(id => actor.effects.has(id));
  if (created.length) await actor.deleteEmbeddedDocuments("ActiveEffect", created, options());
  const changed = (effects.changed ?? []).filter(e => actor.effects.has(e._id));
  if (changed.length) await actor.updateEmbeddedDocuments("ActiveEffect", changed, { ...options(), recursive: false });
  const deleted = (effects.deleted ?? []).filter(e => !actor.effects.has(e._id));
  if (deleted.length) await actor.createEmbeddedDocuments("ActiveEffect", deleted, { ...options(), keepId: true, nihilityConfigured: true });

  const current = snapshot(actor);
  const revert = hitVitalsRevert(record, current);
  const update = {};
  if (revert.energy !== undefined) update[ENERGY_PATH] = revert.energy;
  if (revert.shield !== undefined) update[SHIELD_PATH] = revert.shield;
  if (revert.pools !== undefined) update[POOLS_PATH] = revert.pools;
  if (Object.keys(update).length) await actor.update(update, options());
  for (const before of record.partsBefore ?? []) await restoreBodyPart(actor, before);
}
