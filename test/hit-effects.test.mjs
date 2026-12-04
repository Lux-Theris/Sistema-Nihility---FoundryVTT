/**
 * Skill de dano que também aplica Efeitos (1.132.0): plano guardado no card, Efeitos do alvo, registro do Desfazer,
 * frase, custo sugerido, complexidade, aviso do editor assistido e saneamento da IA.
 * Critério e como rodar: ver o cabeçalho de test/setup.mjs.
 */
import "./setup.mjs";
import test from "node:test";
import assert from "node:assert/strict";

import { hasHitEffects, hitEffectEntries, hitEffectsPlan, hitEffectsForTarget, hitEffectsRecord, hitVitalsRevert, hitEffectsFlavor } from "../module/skills/hit-effects-rules.js";
import { skillSummary } from "../module/skills/skill-summary.js";
import { suggestSkillCost } from "../module/skills/skill-cost-rules.js";
import { skillComplexity } from "../module/skills/skill-complexity-rules.js";
import { lintSkill } from "../module/skills/skill-lint-rules.js";
import { sanitizeSkillMechanics } from "../module/ai/ai-mechanics.js";

const slow = { target: "movement", amount: -3, durationRounds: 2, conditionId: "slow" };
const damage = (extra = {}) => ({ effectType: "damage", damageFormula: "2d6", effects: [slow], ...extra });

test("hit-effects: só Skill de dano com efeito que cai no alvo tem plano", () => {
  assert.equal(hasHitEffects(damage()), true);
  assert.equal(hasHitEffects({ ...damage(), effects: [] }), false);
  assert.equal(hasHitEffects({ effectType: "temporary", effects: [slow] }), false, "Temporária segue o caminho de sempre");
  // Empurrar, Espaço e Cria superfície não saem junto do dano.
  assert.deepEqual(hitEffectEntries(damage({ effects: [slow, { target: "push", amount: 3 }, { target: "space" }, { target: "createSurface" }] })), [slow]);
  assert.equal(hasHitEffects(damage({ effects: [{ target: "push", amount: 3 }] })), false);
  assert.equal(hitEffectsPlan(damage({ effects: [] }), { sourceUuid: "Actor.a.Item.s" }), null);
  assert.equal(hitEffectsPlan(damage(), { sourceUuid: "" }), null);
});

test("hit-effects: o plano leva só ids e números (Skill, parte, força do uso)", () => {
  const plan = hitEffectsPlan(damage({ investPower: 1.5, level: 4 }), { sourceUuid: "Actor.a.Item.s", subSkillIndex: 2, casterUuid: "Actor.a" });
  assert.deepEqual(plan, { sourceUuid: "Actor.a.Item.s", subSkillIndex: 2, partIndex: null, investPower: 1.5, level: 4, casterUuid: "Actor.a" });
  assert.equal(hitEffectsPlan(damage(), { sourceUuid: "x" }).investPower, 1);
  assert.equal(hitEffectsPlan(damage(), { sourceUuid: "x", partIndex: 1 }).partIndex, 1);
  assert.equal(hitEffectsPlan(damage(), { sourceUuid: "x", zoneTick: true }).zoneTick, true);
  assert.match(hitEffectsFlavor(plan), /Aplicar/);
  assert.equal(hitEffectsFlavor(null), "");
});

test("hit-effects: os Efeitos do alvo levam o dano do golpe; Zona dura 1 rodada (periódico fica)", () => {
  const entries = hitEffectsForTarget(damage({ effects: [slow, { target: "hp", amount: -2, periodic: true, durationRounds: 3 }] }), { hitDamage: 17 });
  assert.equal(entries[0].hitDamage, 17);
  assert.equal(entries[0].durationRounds, 2);
  assert.equal(slow.hitDamage, undefined, "não muda a Skill");
  const zone = hitEffectsForTarget(damage({ effects: [slow, { target: "hp", amount: -2, periodic: true, durationRounds: 3 }] }), { hitDamage: 5, zoneTick: true });
  assert.equal(zone[0].durationRounds, 1);
  assert.equal(zone[1].durationRounds, 3);
  // um hitDamage já escrito na entrada é respeitado
  assert.equal(hitEffectsForTarget(damage({ effects: [{ ...slow, hitDamage: 9 }] }), { hitDamage: 17 })[0].hitDamage, 9);
});

test("hit-effects: o registro do Desfazer guarda só a diferença dos Efeitos", () => {
  const e1 = { _id: "e1", name: "Lentidão", flags: {} };
  const e2 = { _id: "e2", name: "Escudo", flags: {} };
  const before = { effects: [e2], energy: 20, shield: 0, pools: [], parts: [] };
  assert.equal(hitEffectsRecord(before, { ...before }), null, "nada mudou, nada a desfazer");
  const record = hitEffectsRecord(before, { effects: [e1, e2], energy: 14, shield: 0, pools: [], parts: [] });
  assert.deepEqual(record.effects.created, [{ id: "e1", name: "Lentidão" }]);
  assert.deepEqual(record.vitals, [["energy", [20, 14]]]);
  assert.equal(record.pools, undefined);
  // o que foi apagado (Purificar) volta
  const purged = hitEffectsRecord({ ...before, effects: [e1, e2] }, { ...before, effects: [e2] });
  assert.equal(purged.effects.deleted[0]._id, "e1");
});

test("hit-effects: desfazer devolve a Mana pela diferença e tira o pool de Escudo que os Efeitos deram", () => {
  const pool = { holderUuid: "a", skillId: "s", subSkillIndex: null, value: 10 };
  const record = hitEffectsRecord({ effects: [], energy: 20, shield: 0, pools: [], parts: [] }, { effects: [], energy: 12, shield: 10, pools: [pool], parts: [] });
  // outra coisa gastou 3 de Mana no meio-tempo: devolve só o que os Efeitos tiraram (8)
  const revert = hitVitalsRevert(record, { energy: 9, shield: 10, pools: [pool] });
  assert.equal(revert.energy, 17);
  assert.equal(revert.shield, 0);
  assert.deepEqual(revert.pools, []);
  assert.deepEqual(hitVitalsRevert(null, { energy: 5 }), {});
});

test("hit-effects: a frase da Skill de dano diz o que ela aplica", () => {
  const conditions = { slow: "Lentidão" };
  const text = skillSummary({ ...damage(), targetType: "targeted", cost: 5 }, { conditions, targets: { movement: "Deslocamento" } });
  assert.match(text, /2d6 e aplica Lentidão/);
  // sem Efeitos a frase é a de sempre
  assert.doesNotMatch(skillSummary({ ...damage({ effects: [] }), cost: 5 }, { conditions }), /aplica/);
  // a Temporária não ganhou "aplica": segue como era
  assert.doesNotMatch(skillSummary({ effectType: "temporary", effects: [slow], cost: 5 }, { conditions }), /aplica/);
});

test("hit-effects: o custo sugerido soma o peso dos Efeitos ao do dano", () => {
  const plain = suggestSkillCost({ effectType: "damage", damageFormula: "2d6" });
  const withEffects = suggestSkillCost(damage());
  assert.ok(withEffects.points > plain.points, "os Efeitos pesam");
  assert.ok(withEffects.rows.some(r => /Condição/.test(r.label)), "a Condição aparece na conta");
  // a Temporária com o mesmo efeito soma só o efeito (sem o dano)
  const temp = suggestSkillCost({ effectType: "temporary", effects: [slow] });
  assert.ok(Math.abs(withEffects.points - plain.points - temp.points) < 1e-6);
  // área multiplica o conjunto
  const area = suggestSkillCost(damage({ targetType: "emission", areaShape: "circle", areaDistance: 4 }));
  assert.ok(area.points > withEffects.points);
});

test("hit-effects: a complexidade conta os Efeitos de uma Skill de dano", () => {
  assert.equal(skillComplexity({ effectType: "damage", damageFormula: "2d6" }).score, 0);
  assert.ok(skillComplexity(damage()).score > 0);
  assert.equal(skillComplexity(damage()).score, skillComplexity({ effectType: "temporary", effects: [slow] }).score);
});

test("hit-effects: o editor avisa do que não sai junto do dano e de nada mais", () => {
  const clean = lintSkill(damage(), {});
  assert.equal(clean.some(w => w.code === "damageEffectNoMap"), false);
  const pushed = lintSkill(damage({ effects: [slow, { target: "push", amount: 2 }] }), {});
  const warn = pushed.find(w => w.code === "damageEffectNoMap");
  assert.ok(warn);
  assert.equal(warn.level, "soft");
  assert.equal(warn.effect, 1, "aponta o efeito certo");
  // numa Temporária, empurrar é normal
  assert.equal(lintSkill({ effectType: "temporary", effects: [{ target: "push", amount: 2 }] }, {}).some(w => w.code === "damageEffectNoMap"), false);
});

test("hit-effects: a IA mantém os Efeitos numa Skill de dano (e tira os que movem no mapa)", () => {
  const catalogs = { elements: [{ id: "fire" }], conditions: [{ id: "slow" }], attributes: [{ id: "strength" }], structures: [] };
  const m = sanitizeSkillMechanics({ effectType: "damage", damageFormula: "2d6", effects: [{ target: "movement", amount: -3, durationRounds: 2, conditionId: "slow" }, { target: "push", amount: 3 }] }, catalogs);
  assert.equal(m.effectType, "damage");
  assert.equal(m.effects.length, 1);
  assert.equal(m.effects[0].conditionId, "slow");
  // dano sem Efeitos continua dano; Temporária sem Efeito continua virando Descritiva
  assert.equal(sanitizeSkillMechanics({ effectType: "damage", damageFormula: "2d6" }, catalogs).effectType, "damage");
  assert.equal(sanitizeSkillMechanics({ effectType: "temporary", effects: [] }, catalogs).effectType, "none");
});
