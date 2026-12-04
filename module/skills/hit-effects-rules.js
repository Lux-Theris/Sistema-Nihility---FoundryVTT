/**
 * Skill de dano que também aplica Efeitos (1.132.0), a parte pura e testada.
 *
 * Uma Skill `effectType: "damage"` pode carregar `effects[]`. Os Efeitos NÃO caem na hora do uso: o card de dano guarda um
 * "plano" (`damageApply.skillEffects`) e eles caem no Aplicar do card, alvo a alvo (alvo único e área, igual), pelo mesmo
 * caminho dos Efeitos de uma Skill Temporária num alvo (`applyEffectsToActor`). Sem Aplicar não cai nada; o Desfazer do card
 * desfaz o dano e os Efeitos juntos. Alvo Nave não tem card (a cascata aplica na hora): os Efeitos caem na hora também.
 *
 * Nada aqui toca o Foundry: o que precisa de Ator/Item está em `hit-effects.js`.
 */
import { diffEffects, diffFields, revertFields, revertPools } from "./skill-undo-rules.js";

/** Alvos de Efeito que movem Tokens ou pedem escolha na hora do uso: não saem junto do dano. */
export const HIT_EFFECT_SKIP_TARGETS = ["push", "space", "createSurface"];

/** Entradas que de fato caem no Aplicar (as que movem no mapa ficam de fora). */
export function hitEffectEntries(mech) {
  if (mech?.effectType !== "damage") return [];
  return (Array.isArray(mech.effects) ? mech.effects : []).filter(e => e && !HIT_EFFECT_SKIP_TARGETS.includes(e.target));
}

/** A Skill de dano tem algo para aplicar junto? */
export function hasHitEffects(mech) {
  return hitEffectEntries(mech).length > 0;
}

/**
 * O plano guardado no card de dano: de onde refazer a mecânica (a Skill e a parte) e a força do uso. `null` sem Efeitos.
 * Só ids e números (cabe numa flag de mensagem); a mecânica é lida da Skill na hora do Aplicar.
 * @param {object} mech - a mecânica com a força já resolvida (`investPower`, `level`)
 * @param {{sourceUuid:string, subSkillIndex?:number|null, partIndex?:number|null, casterUuid?:string, zoneTick?:boolean}} from
 */
export function hitEffectsPlan(mech, { sourceUuid, subSkillIndex = null, partIndex = null, casterUuid = "", zoneTick = false } = {}) {
  if (!sourceUuid || !hasHitEffects(mech)) return null;
  return {
    sourceUuid: String(sourceUuid),
    subSkillIndex: Number.isInteger(subSkillIndex) ? subSkillIndex : null,
    partIndex: Number.isInteger(partIndex) ? partIndex : null,
    investPower: Number(mech.investPower) > 0 ? Number(mech.investPower) : 1,
    level: Math.max(0, Math.round(Number(mech.level) || 0)),
    casterUuid: String(casterUuid || ""),
    ...(zoneTick ? { zoneTick: true } : {})
  };
}

/**
 * Os Efeitos prontos para o alvo: sem os que movem no mapa, com o dano do golpe em cada um (base do "% do dano" de uma
 * Condição) e, numa Zona, a duração de 1 rodada (como os Efeitos de uma Zona Temporária; periódico fica).
 */
export function hitEffectsForTarget(mech, { hitDamage = 0, zoneTick = false } = {}) {
  const damage = Math.max(0, Number(hitDamage) || 0);
  return hitEffectEntries(mech).map(e => {
    const entry = { ...e };
    if (entry.hitDamage === undefined) entry.hitDamage = damage;
    if (zoneTick && !entry.periodic) entry.durationRounds = 1;
    return entry;
  });
}

/** Uma linha só para o card de dano: "com efeitos (caem ao Aplicar)". */
export function hitEffectsFlavor(plan) {
  return plan ? " — com efeitos (caem ao Aplicar)" : "";
}

/**
 * O que os Efeitos mudaram no alvo (antes × depois), para o Desfazer do card: Active Effects criados/mudados/apagados, Mana,
 * Escudo e pools de Escudo pessoal. `null` se nada mudou. A Vida não entra: o Desfazer do dano já devolve a Vida de antes.
 * @param {{effects:object[], energy:number|null, shield:number|null, pools:object[]|null, parts?:any}} before
 */
export function hitEffectsRecord(before, after) {
  const effects = diffEffects(before?.effects ?? [], after?.effects ?? []);
  const vitals = diffFields({ energy: before?.energy ?? null, shield: before?.shield ?? null }, { energy: after?.energy ?? null, shield: after?.shield ?? null });
  const samePools = JSON.stringify(before?.pools ?? null) === JSON.stringify(after?.pools ?? null);
  const samePartsAfter = JSON.stringify(before?.parts ?? null) === JSON.stringify(after?.parts ?? null);
  const hasEffects = effects.created.length || effects.deleted.length || effects.changed.length;
  const hasVitals = Object.keys(vitals).length > 0;
  if (!hasEffects && !hasVitals && samePools && samePartsAfter) return null;
  return {
    ...(hasEffects ? { effects } : {}),
    ...(hasVitals ? { vitals: Object.entries(vitals) } : {}),
    ...(samePools ? {} : { pools: { before: before?.pools ?? [], after: after?.pools ?? [] } }),
    ...(samePartsAfter ? {} : { partsBefore: before?.parts ?? [] })
  };
}

/**
 * O que gravar nos vitais para desfazer o registro, sobre os valores de agora (`current`: `{energy, shield, pools}`).
 * Devolve `{energy?, shield?, pools?}` (só o que muda). Mesma conta do Desfazer uso (números pela diferença).
 */
export function hitVitalsRevert(record, current = {}) {
  const out = {};
  if (record?.vitals?.length) {
    const reverted = revertFields({ energy: current.energy, shield: current.shield }, record.vitals);
    if ("energy" in reverted) out.energy = reverted.energy;
    if ("shield" in reverted) out.shield = reverted.shield;
  }
  if (record?.pools) {
    out.pools = revertPools(current.pools ?? [], record.pools.before, record.pools.after);
    const sum = out.pools.reduce((s, p) => s + (p.value ?? 0), 0);
    const total = out.shield ?? current.shield ?? 0;
    if (sum > total) out.shield = sum;
  }
  return out;
}
