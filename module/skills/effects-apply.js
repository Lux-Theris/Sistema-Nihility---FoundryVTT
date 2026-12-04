/**
 * Efeitos Temporários: criar/renovar Active Effects e Condições num alvo, e os ticks periódicos (Veneno, cura).
 * (Separado de skill-effects.js na reorganização de pastas — mesma lógica de antes.)
 */
import { SYSTEM_ID, NIHILITY, getActiveStatusConditions, getActiveTraits, getEffectTargetLabels, skillLevelBonuses, getDamageElement, getWeaponType, isTimeManipulationEnabled } from "../core/config.js";
import { makeAnchor, addAnchor, effectAnchors, finiteRemaining, serializeFinite, durationRemaining, refreshFiniteRounds, PERMANENT, ANCHORED_TARGETS_FLAG, recordAnchoredTarget } from "../combat/effect-anchors.js";
import { escapeHtml } from "../helpers/html.js";
import { applyStructuralDamage, damageCasco, repairModules } from "../starship/starship-power.js";
import { resolveConditionEffect, refreshReapplication, rollChance } from "../combat/damage-rules.js";
import { buildEffectChanges, createActiveEffects, foundryGeneration, readEffectChanges, effectDurationRounds, effectStartRound, effectRoundsUpdate } from "../helpers/foundry-compat.js";
import { isSenseTarget, SENSE_LABELS, describeSenseRange, senseRangeValue } from "../combat/senses-rules.js";
import { applyDamageReductions, averageElementContext } from "../combat/damage-roll.js";
import { SHIP_PERCENT_PATHS, resolveEffectChange } from "./effect-targets.js";
import { grantResistanceXp, registerResistanceExposure } from "../combat/resistance.js";
import { isShipLike, applyShipInstantEffect } from "../starship/ship-damage.js";
import { combatNow } from "./upkeep.js";
import { healBodyParts, healPlan } from "../species/anatomy.js";
import { skillIsMagic, skillIsTech } from "../core/magic-rules.js";
import { suppressionLevel, techSuppressionLevel } from "./dispel.js";
import { applyCurse } from "./curses.js";
import { checkOriginCondition, announceConditionLanded } from "../combat/condition-guard.js";
import { scaleEntryByResistance } from "../combat/condition-resist-rules.js";
import { effectMeasuresFor, vitalBase, grantSkillUseXp } from "./skill-xp.js";
import { resolveEffectAmount, resolveAttributePercent, ATTRIBUTE_PERCENT_TARGETS } from "../economy/consumable-rules.js";
import { hasOnlyIf, onlyIfOutcome } from "./only-if-rules.js";
import { buildModifierContext } from "../combat/conditional-context.js";
import { describeLuck, luckFromScopes } from "../combat/luck-rules.js";
import { stopRoundsFor, STOP_FLAG } from "../combat/time-stop-rules.js";
import { applyTimeRewindEntry } from "../combat/time-rewind.js";
import { clampTimeFactor, isTimeFactorActive, timeStrength, weakenTimeFactor, timeStateLabel, allowedTicks, simulateTicks } from "../combat/time-rate-rules.js";
import { runTargetHandler, HANDLED } from "./effect-target-handlers.js";
import { drainKindOf } from "./drain-rules.js";
import { effectiveChance, chanceBonusOf } from "./chance-rules.js";
import { reflectSentence } from "../combat/reflect-rules.js";
import { createDrainGain, drainGiveBack } from "./magic-pieces.js";

/** Nome curto dos efeitos de movimento (J4), para o Active Effect e o resumo. */
const MOVEMENT_MODE_NAMES = { flight: "Voando", burrow: "Escavando" };

/** Tiers cuja Regeneração também conserta próteses ("a partir da Única"). */
const PROSTHESIS_REGEN_TIERS = ["unique", "ultimate"];

/**
 * Um efeito é "periódico" (veneno/cura contínua — bate um tick de `amount` em vez de aplicar
 * uma vez só) apenas quando o alvo é HP ou Energia — atributos de combate não têm um "tick"
 * que faça sentido (só buff/debuff de duração normal). Ver effectEntrySchema() em
 * data/item-models.js.
 */
function isPeriodicEntry(entry) {
  return Boolean(entry.periodic) && PERIODIC_TARGETS.includes(entry.target);
}

/** Alvos que aceitam Periódico: Vida/Mana de Personagem e Casco/Integridade de Nave (dano contínuo, reparo por rodada). */
const PERIODIC_TARGETS = ["hp", "energy", "shipCasco", "shipHull"];

/** Alvos de Efeito de Nave que agem NA HORA (sem Active Effect): Escudo, Casco, Integridade, Preparar para impacto. */
const SHIP_INSTANT_TARGETS = ["shipShieldRestore", "shipCasco", "shipHull", "shipDamageReduction"];

/** Mesmo conjunto de elementos, independente da ordem — usado só pra separar stacks de Veneno por elemento. */
function sameElementSet(a, b) {
  const setA = new Set(a ?? []);
  const setB = new Set(b ?? []);
  if (setA.size !== setB.size) return false;
  for (const el of setA) if (!setB.has(el)) return false;
  return true;
}

/**
 * Efeito já ativo no alvo com a MESMA Condição nomeada (mesmo `conditionId`, não vazio, E
 * mesma natureza periódica/não-periódica) que este sistema criou — usado pra decidir "estender
 * duração" em vez de "criar um segundo efeito" quando a mesma Condição é reaplicada em quem já
 * está afetado por ela (ex: 2º ataque de Veneno em quem já está Envenenado soma a
 * duração/ticks, não duplica o efeito). Exige a mesma "natureza" pra nunca tentar somar
 * `ticksRemaining` num efeito que não tem motor de tick (ou vice-versa) — um GM que reusar o
 * mesmo id de Condição ora periódico ora não simplesmente ganha dois efeitos independentes.
 *
 * Pra Periódico (Veneno/cura), também exige o MESMO conjunto de `damageElements`: Veneno+Gelo e
 * Veneno+Fogo são efeitos independentes que coexistem (cada elemento reduzido pela Resistência
 * certa) — só duas aplicações com EXATAMENTE os mesmos elementos somam duração/ticks entre si.
 */
function findStackableEffect(targetActor, conditionId, periodic, damageElements = [], { onlyBy = null } = {}) {
  if (!conditionId) return null;
  return (
    targetActor.effects.find(e => {
      const flags = e.flags?.[SYSTEM_ID];
      if (!flags || flags.conditionId !== conditionId || Boolean(flags.periodic) !== periodic) return false;
      // Elementos só separam quando os dois lados dizem quais são (Veneno de Fogo × Veneno de Gelo). Sem elemento
      // = "a Condição", e renova a que existe (sessão 3, 21/11: "Ao acertar" + elemento Fogo davam duas Queimaduras).
      const own = flags.tickDamageElements ?? [];
      const theirs = damageElements ?? [];
      if (periodic && own.length && theirs.length && !sameElementSet(own, theirs)) return false;
      // Marca (Condição "É uma marca"): cada um põe a SUA (dono, 20/11: um alvo pode ter várias marcas,
      // de pessoas diferentes). Só renova a que a mesma pessoa pôs.
      if (onlyBy !== null && (flags.appliedBy ?? "") !== onlyBy) return false;
      return true;
    }) ?? null
  );
}

/**
 * Aplica cada entrada de `mech.effects` num único Ator e devolve o resumo textual (sem postar
 * chat) — compartilhado entre alvo único e Emissão. `originSkill` só empresta `img`/`uuid` pro
 * Active Effect criado (mesmo quando `mech` é o snapshot de uma Sub-Skill). Reaplicar a mesma
 * Condição nomeada em quem já a tem estende a duração/ticks restantes em vez de duplicar.
 *
 * Qualquer entrada de `mech.effects` (buff/debuff comum OU Periódico/Veneno/cura) tem dois
 * modos de duração, decididos pela Skill inteira via `mech.hasUpkeep` — nunca por
 * `entry.durationRounds` quando esse for o caso:
 *  - Sem Habilidade Ativa: dura `entry.durationRounds` rounds/ticks (buff sem duração vira pra
 *    sempre, se 0), igual sempre foi — custo pago uma vez, sem acompanhamento nenhum depois.
 *  - Com Habilidade Ativa: contribui SEMPRE 0 de duração (nunca infla `durationRounds`/ticks de
 *    outra fonte) e vira uma "âncora" que segura o efeito vivo até a Skill ser desativada
 *    (manual ou por falta de Energia, ver `removeUpkeepLinkedEffects`/`useSkillEffect`/
 *    `tickActorUpkeepSkills`). Os dois tipos guardam as âncoras em `activeAnchors` (por uuid da
 *    Skill, ver effect-anchors.js). Buff/debuff comum ancorado fica sem duração do Foundry; o
 *    prazo de aplicações comuns da mesma Condição corre em paralelo na flag `finite`.
 *    Periódico (Veneno/cura): os ticks de OUTRAS fontes
 *    (finitas) continuam decaindo normalmente; quando chegam a 0, se ainda sobrar alguma âncora
 *    o efeito continua tickando (só sustentado por ela) em vez de expirar. Isso evita que
 *    reaplicar uma Skill Ativa em cima de um Veneno já ativo fique "estendendo" a duração pra
 *    sempre — ela só marca presença, quem realmente decai são as fontes de duração fixa.
 *    Duas aplicações de Veneno com elementos DIFERENTES (ex: Veneno+Gelo vs Veneno+Fogo) nunca
 *    somam entre si — só contam como a mesma "pilha" quando os elementos são exatamente iguais
 *    (ver `findStackableEffect`). Um alvo pego numa área de Emissão fica com o efeito mesmo
 *    saindo do lugar no canvas depois — a área só serviu pra ESCOLHER quem foi afetado no
 *    momento de usar, o efeito em si vive no Ator, não no espaço.
 */
/** Nome da Condição/Traço escolhido num "Só se…" (cai no id se sumiu do catálogo). */
export function onlyIfLabelOf(kind, value) {
  if (kind === "otherTrait") return getActiveTraits().find(t => t.id === value)?.label ?? value;
  return getActiveStatusConditions().find(c => c.id === value)?.label ?? value;
}

/** A chance de um efeito em uso: a base mais os pontos que a progressão por chance deu a este efeito (por id estável). */
export function entryChanceOf(entry, mech) {
  const base = Number(entry?.chance);
  if (!(base > 0 && base < 100)) return base;
  return effectiveChance(base, entry.id ? chanceBonusOf(mech?.chanceBonus, `effect:${entry.id}`) : 0);
}

/** Alvos de Efeito que aceitam "% do máximo do alvo". */
const PERCENT_TARGETS = ["hp", "energy", "shield", "heal", "restoreEnergy", "revive"];

export async function applyEffectsToActor(mech, label, originSkill, targetActor, subSkillIndex = null) {
  const rawEntries = mech.effects ?? [];
  const ctx = buildEffectContext(mech, label, originSkill, targetActor, subSkillIndex);
  const { summary, xp } = ctx;

  for (let entry of scaleEntriesByLevelPower(rawEntries, ctx.levelPower)) {
    entry = resolvePercentAmounts(entry, targetActor);
    // Empurrar/Puxar (J1) não é um efeito que fica no alvo: quem usa a Skill (applySkillEffects*) move o
    // Token pelo Mestre (forced-movement.js). Chegando aqui por outro caminho, nada acontece.
    if (entry.target === "push") continue;
    // "Cria superfície" (8.2) também não fica no alvo: quem usa a Skill pede ao Mestre (environment/surfaces.js).
    if (entry.target === "createSurface") continue;
    // "Espaço" (8f, Saltar e Trocar) também não fica no alvo: quem usa a Skill pede ao Mestre (combat/space.js).
    if (entry.target === "space") continue;
    // "Só se…" (8.1a): o efeito só pega se o alvo (ou quem usou) está como a condição pede.
    if (hasOnlyIf(entry.onlyIf)) {
      const gate = onlyIfOutcome(entry.onlyIf, buildModifierContext(originSkill?.parent ?? null, targetActor), onlyIfLabelOf);
      if (!gate.ok) {
        summary.push(`${getEffectTargetLabels()[entry.target] ?? entry.target}: ${gate.reason}`);
        continue;
      }
    }
    // Chance (1.121.0, para todo efeito desde a 1.123.0): um efeito com `chance` abaixo de 100 só pega nessa porcentagem das
    // vezes (a Zona de breu do Dragão de Trevas: chance de Cegueira; "40% de deixar Atordoado"). O padrão é 100, então nada
    // que já existia muda. A Magia enfraquecida usa o mesmo campo com outro sentido e fica de fora.
    // A progressão por chance (1.124.0) soma os pontos ganhos por id do efeito (`chanceBonus`, guardado na Skill-mãe).
    const entryChance = entryChanceOf(entry, mech);
    if (entry.target !== "magicDampen" && entryChance > 0 && entryChance < 100 && !rollChance(entryChance)) {
      const name = entry.conditionId ? getActiveStatusConditions().find(c => c.id === entry.conditionId)?.label ?? entry.conditionId : getEffectTargetLabels()[entry.target] ?? entry.target;
      summary.push(`${name}: não pegou (${entryChance}% de chance)`);
      continue;
    }
    if (ctx.shielded(entry)) {
      summary.push(`${getEffectTargetLabels()[entry.target] ?? entry.target}: sem efeito (${targetActor.name} está Suprimido)`);
      continue;
    }
    // Condições na origem (1.117.0, por exposição desde a 1.119.0): Imunidade/Resistência da Espécie, Linhagem ou
    // Herança. Ponto único por onde uma Condição pega (Skill, elemento por chance, "ao acertar", reação, superfície,
    // duelo, Armadilha). A marca à mão do Mestre (`ignoreOriginConditions`) aplica mesmo assim; quem já checou por
    // fora (ambiente, Contágio) manda a resistência em `mech.originResist` (fração 0-1) e aqui só se reduz.
    let resistFraction = 0;
    let renewal = false;
    // Purificar e Dissipar usam o campo da Condição para ESCOLHER o que tirar, não para pôr: a resistência não conta.
    const removesCondition = entry.target === "purify" || entry.target === "dispelMagic";
    if (entry.conditionId && !mech.ignoreOriginConditions && !removesCondition) {
      const outcome = await checkOriginCondition(targetActor, entry.conditionId, { pierce: Boolean(entry.piercesCondition) });
      if (!outcome.lands) {
        const name = getActiveStatusConditions().find(c => c.id === entry.conditionId)?.label ?? entry.conditionId;
        summary.push(`${name}: ${outcome.kind === "immune" ? "imune" : `resistindo (${outcome.hits}/${outcome.needed})`}`);
        continue;
      }
      resistFraction = outcome.kind === "resist" ? 1 - outcome.factor : 0;
      renewal = Boolean(outcome.renewal);
    } else if (entry.conditionId && !removesCondition && Number(mech.originResist) > 0) {
      resistFraction = Math.min(1, Number(mech.originResist));
    }
    // Pegou resistindo: força e duração × (1 − X). Roda depois do padrão da Condição (abaixo), com o número final.
    // Ritmo do tempo, Marcar, Dissipar, Antimagia e PEM (ver effect-target-handlers.js, estágio "pre").
    if (await runTargetHandler("pre", entry, ctx) === HANDLED) continue;
    const condition = entry.conditionId ? getActiveStatusConditions().find(c => c.id === entry.conditionId) : null;
    // Maldição (prancha 6): vários efeitos num só, sem prazo, paga pela Mana da vítima.
    if (condition?.curse?.enabled) {
      if (targetActor.type !== "character") {
        summary.push(`${condition.label}: não se aplica a ${targetActor.name}`);
        continue;
      }
      summary.push(await applyCurse(targetActor, condition, { level: ctx.sourceLevel, label, onUnpaid: entry.curseOnUnpaid || "", partId: entry.healBlockPartId || "", caster: originSkill?.parent?.name ?? "", appliedBy: ctx.appliedBy }));
      xp.push({ flat: true });
      continue;
    }
    // Condição com efeito padrão e valor 0 na entrada: usa o padrão da Condição (ver
    // resolveConditionEffect em damage-rules.js). Sem golpe de onde tirar "% do dano", fica só o ícone.
    if (condition?.effect?.kind && !Number(entry.amount)) {
      const resolved = resolveConditionEffect(condition, {
        hitDamage: entry.hitDamage,
        targetMax: { hp: targetActor.system?.attributes?.hp?.max ?? 0, energy: targetActor.system?.attributes?.energy?.max ?? 0 },
        attributeTotal: key => targetActor.system?.attributes?.combat?.[key]?.total ?? 0
      });
      if (resolved) entry = { ...entry, ...resolved };
    }
    if (resistFraction > 0) {
      const before = { amount: Number(entry.amount) || 0, rounds: Number(entry.durationRounds) || 0 };
      entry = scaleEntryByResistance(entry, resistFraction);
      if (!renewal) await announceConditionLanded(targetActor, entry.conditionId, { resistPercent: Math.round(resistFraction * 100), before, after: { amount: entry.amount, rounds: entry.durationRounds }, periodic: isPeriodicEntry(entry) });
    }
    const view = {
      condition,
      targetLabel: getEffectTargetLabels()[entry.target] ?? entry.target,
      sign: entry.amount >= 0 ? "+" : ""
    };
    // Curar/Recuperar Mana na hora e Escudo (estágio "post").
    if (await runTargetHandler("post", entry, ctx, view) === HANDLED) continue;

    // Drenar atributo (1.123.0): os dois efeitos ligados levam o mesmo `drainId`; o ganho de quem usa nasce logo depois da perda.
    const drainsAttribute = drainKindOf(entry) === "attribute" && Boolean(originSkill?.parent);
    if (drainsAttribute) entry = { ...entry, drainId: foundry.utils.randomID() };
    await applyActiveEffectEntry(entry, ctx, view);
    if (drainsAttribute && targetActor.effects.some(e => e.flags?.[SYSTEM_ID]?.drainId === entry.drainId)) {
      const line = await createDrainGain(entry, { caster: originSkill.parent, targetActor, origin: ctx.origin, mech, subSkillIndex, label, sourceLevel: ctx.sourceLevel, sourceMagic: ctx.sourceMagic, sourceTech: ctx.sourceTech, appliedBy: ctx.appliedBy });
      if (line) summary.push(line);
    }
  }

  summary.xp = xp;
  return summary;
}

/**
 * Preparação única por chamada de `applyEffectsToActor`: tudo o que não depende da entrada.
 *  - `summary`/`xp`: acumuladores (XP por uso, skill-xp.js: o que cada entrada que PEGOU fez neste alvo;
 *    volta pendurado no `summary` como `summary.xp`, pra quem chama somar e creditar na Skill uma vez só);
 *  - `levelPower`, `origin`, `sourceLevel`/`sourceMagic`/`sourceTech`/`appliedBy`, `shielded(entry)`.
 */
function buildEffectContext(mech, label, originSkill, targetActor, subSkillIndex) {
  // O Poder do nível também vale pros valores de Efeito — um buff/veneno de Skill nível 10 é
  // mais forte que o mesmo de nível 1, igual acontece com o dano.
  const levelPower = skillLevelBonuses(mech).power * (mech.investPower ?? 1);

  // Condição aplicada por elemento (sem Skill de origem) — ícone e origem vêm da própria Condição.
  const origin = originSkill ?? { id: null, uuid: null, img: null };

  // Nível e magia de quem aplicou, guardados em cada efeito criado (prancha 8): a Antimagia corta só
  // o que alcança e uma cura forte passa por cima de um bloqueio de nível menor. Sem Skill de origem
  // (marcado à mão) = nível 0; elemento = nível do golpe (`sourceLevel`/`sourceMagic` vindos de quem chama).
  const sourceLevel = Math.max(0, Number(mech.sourceLevel ?? (originSkill?.parent ? mech.level : 0)) || 0);
  const sourceMagic = mech.sourceMagic ?? (originSkill?.parent ? skillIsMagic({ ...mech, tier: mech.tier ?? originSkill.system?.tier }) : false);
  const sourceTech = mech.sourceTech ?? (originSkill?.parent ? skillIsTech({ ...mech }, originSkill.parent) : false);
  // Quem pôs o efeito (8c.1): base do "o alvo tem a Condição posta por mim". Marcar à mão no Token
  // (sem Skill de origem) não guarda ninguém; uma Condição ao acertar traz o atacante em `mech.appliedBy`.
  const appliedBy = mech.appliedBy ?? originSkill?.parent?.uuid ?? "";
  // Quem está Suprimido (Antimagia) não sente Skill mágica nem cura de nível ≤ a supressão; quem
  // está Suprimido (Tecnologia, PEM) não sente Skill tecnológica de nível ≤ a supressão.
  const suppressed = targetActor.type === "character" ? suppressionLevel(targetActor) : null;
  const techSuppressed = targetActor.type === "character" ? techSuppressionLevel(targetActor) : null;
  const shielded = entry => {
    if (entry.target === "antimagic" || entry.target === "emp" || entry.target === "mark" || !originSkill?.parent) return false;
    const isHeal = entry.target === "hp" && Number(entry.amount) > 0;
    if (suppressed !== null && (sourceMagic || isHeal) && sourceLevel <= suppressed) return true;
    return techSuppressed !== null && sourceTech && sourceLevel <= techSuppressed;
  };

  return { mech, label, originSkill, targetActor, subSkillIndex, summary: [], xp: [], levelPower, origin, sourceLevel, sourceMagic, sourceTech, appliedBy, shielded };
}

/**
 * Poder do nível sobre as entradas. Entrada de tipo "multiplicador" (só os alvos de arma de Nave) fica de
 * fora: ali `amount` é um percentual, e escalá-lo significaria outra coisa.
 */
function scaleEntriesByLevelPower(rawEntries, levelPower) {
  return levelPower === 1
    ? rawEntries
    : rawEntries.map(entry =>
        // Sentido: o alcance em metros não cresce com o Poder do nível nem com o investimento.
        entry.modifierType === "multiplier" || isSenseTarget(entry.target) || ["magicDampen", "timeRate", "reflect", "purify", "scry", "analyzeAffinity"].includes(entry.target)
          ? entry
          : {
              ...entry,
              amount: Math.round((Number(entry.amount) || 0) * levelPower),
              shieldRegen: Math.round((Number(entry.shieldRegen) || 0) * levelPower),
              shieldCap: Math.round((Number(entry.shieldCap) || 0) * levelPower)
            }
      );
}

/** "% do máximo do alvo" e "% do total" de um atributo: viram pontos agora, com os números DESTE alvo. */
function resolvePercentAmounts(entry, targetActor) {
  // "% do máximo do alvo" (Poção de 25%): vira pontos agora, com o máximo DESTE alvo. Periódico
  // guarda o valor resolvido no tick. Escudo usa a Vida máxima como referência.
  if (entry.amountMode === "percentMax" && PERCENT_TARGETS.includes(entry.target)) {
    const max = ["energy", "restoreEnergy"].includes(entry.target) ? targetActor.system?.attributes?.energy?.max : targetActor.system?.attributes?.hp?.max;
    entry = { ...entry, amount: resolveEffectAmount(entry.amount, "percentMax", max), amountMode: "flat" };
  }
  // "% do total" de um atributo (8c.1): vira pontos agora, sobre o total DESTE alvo (o Poder do nível já
  // escalou o percentual, como nos vitais; −100% é o teto do que se tira).
  if (entry.amountMode === "percentMax" && ATTRIBUTE_PERCENT_TARGETS.includes(entry.target)) {
    const total = targetActor.system?.attributes?.combat?.[entry.target]?.total;
    if (total !== undefined) entry = { ...entry, amount: resolveAttributePercent(entry.amount, total), amountMode: "flat" };
  }
  return entry;
}

/**
 * Caminho padrão de uma entrada: Efeito de Nave na hora, Periódico (Veneno/cura contínua) ou Active Effect
 * (criar, ou renovar o que já existe). Recebe a entrada já resolvida (porcentagem, padrão da Condição).
 */
async function applyActiveEffectEntry(entry, ctx, { condition, targetLabel, sign }) {
  const { mech, label, originSkill, origin, targetActor, subSkillIndex, summary, xp, sourceLevel, sourceMagic, sourceTech, appliedBy } = ctx;
    // Condição com tick de Vida que cai numa Nave (Queimadura de Plasma): a "Vida" da Nave é a
    // Integridade Estrutural.
    if (isShipLike(targetActor) && entry.periodic && entry.target === "hp") entry = { ...entry, target: "shipHull" };
    const shipTarget = SHIP_INSTANT_TARGETS.includes(entry.target);
    if (shipTarget && !isShipLike(targetActor)) {
      summary.push(`${targetLabel}: não se aplica a ${targetActor.name}`);
      return;
    }
    if (shipTarget && !isPeriodicEntry(entry)) {
      summary.push(await applyShipInstantEffect(targetActor, entry, label));
      xp.push({ flat: true });
      return;
    }

    // Tick de Nave (Casco/Integridade) não mexe em campo nenhum por Active Effect: é só o flag
    // do tick, lido por tickPeriodicEffect.
    if (isSenseTarget(entry.target) && !shipTarget && !isShipLike(targetActor) && foundryGeneration() < 14) {
      // Sentidos mudam o Token por um Active Effect de Token, que só existe na V14.
      summary.push(`${SENSE_LABELS[entry.target]}: precisa do Foundry V14`);
      return;
    }
    const change = shipTarget ? { isMultiplier: false } : resolveEffectChange(entry, targetActor);
    if (!change) {
      // Antes era silencioso: "Força" numa Nave virava um efeito que não fazia nada.
      summary.push(`${targetLabel}: não se aplica a ${targetActor.name}`);
      return;
    }
    const isMultiplier = change.isMultiplier;
    if (change.movementMode || change.magicDampen || change.luck || change.reflect) xp.push({ flat: true });

    const periodic = isPeriodicEntry(entry);
    // Periódico conta a cada tick (tickPeriodicEffect); aqui só a Condição, se houver.
    if (periodic) {
      if (entry.conditionId) xp.push({ flat: true });
    } else {
      xp.push(...effectMeasuresFor(entry, targetActor, { hasCondition: Boolean(entry.conditionId) }));
    }
    const tiedToActive = Boolean(mech.hasUpkeep);
    const anchor = makeAnchor({ skillUuid: origin.uuid, skillId: origin.id, subSkillIndex });
    // Antes de ancorar: quem segura a Skill anota este alvo, para o desligar achar o efeito sem
    // varrer o mundo (ver removeUpkeepLinkedEffects). Antes, e não depois: se a anotação faltasse
    // e o efeito existisse, ele ficaria ancorado para sempre.
    if (tiedToActive) await rememberAnchoredTarget(originSkill?.parent, anchor, targetActor.uuid);
    // Voando/Escavando: um só efeito de cada por Ator — reaplicar renova (e soma a âncora), não duplica.
    const isMarkCondition = Boolean(entry.conditionId && getActiveStatusConditions().find(c => c.id === entry.conditionId)?.isMark);
    const existing = findStackableEffect(targetActor, entry.conditionId, periodic, entry.damageElements, { onlyBy: isMarkCondition ? appliedBy : null })
      ?? (change.movementMode ? targetActor.effects.find(e => e.flags?.[SYSTEM_ID]?.movementMode === change.movementMode) ?? null : null)
      ?? (change.senseMode ? targetActor.effects.find(e => e.flags?.[SYSTEM_ID]?.senseMode === change.senseMode) ?? null : null)
      // Magia enfraquecida: um efeito por quem pôs (reaplicar renova com os valores novos, não duplica).
      // Sorte: um efeito por quem pôs (reaplicar renova com os valores novos).
      ?? (change.luck ? targetActor.effects.find(e => e.flags?.[SYSTEM_ID]?.luck && (e.flags[SYSTEM_ID].appliedBy ?? "") === appliedBy) ?? null : null)
      ?? (change.magicDampen ? targetActor.effects.find(e => e.flags?.[SYSTEM_ID]?.magicDampen && (e.flags[SYSTEM_ID].appliedBy ?? "") === appliedBy) ?? null : null)
      // Refletir (1.123.0): um efeito por quem pôs; reaplicar renova com o % novo.
      ?? (change.reflect ? targetActor.effects.find(e => e.flags?.[SYSTEM_ID]?.reflect && (e.flags[SYSTEM_ID].appliedBy ?? "") === appliedBy && (e.flags[SYSTEM_ID].sourceSkillId ?? null) === (origin.id ?? null)) ?? null : null);

    if (existing) {
      const existingFlags = existing.flags[SYSTEM_ID];
      // Reaplicar passa a Condição para quem aplicou por último (a Marca "posta por mim" segue o mais recente).
      if (appliedBy && existingFlags.appliedBy !== appliedBy) await existing.update({ [`flags.${SYSTEM_ID}.appliedBy`]: appliedBy });
      // Reaplicar com nível maior sobe o nível guardado (a Antimagia e o bloqueio de cura leem ele).
      if (sourceLevel > (Number(existingFlags.sourceLevel) || 0)) {
        await existing.update({ [`flags.${SYSTEM_ID}.sourceLevel`]: sourceLevel, [`flags.${SYSTEM_ID}.magic`]: Boolean(sourceMagic || existingFlags.magic), [`flags.${SYSTEM_ID}.tech`]: Boolean(sourceTech || existingFlags.tech) });
      }

      if (change.magicDampen) await existing.update({ [`flags.${SYSTEM_ID}.magicDampen`]: change.magicDampen });
      if (change.luck) await existing.update({ [`flags.${SYSTEM_ID}.luck`]: change.luck });
      if (change.reflect) await existing.update({ [`flags.${SYSTEM_ID}.reflect`]: change.reflect });

      // Sentido já ativo: fica o MAIOR alcance (sem limite vence), como o resto reaplicado só renova.
      if (change.senseMode) {
        const old = readEffectChanges(existing).find(c => c.key === change.key);
        if (old && senseRangeValue(old.value) < senseRangeValue(change.value)) {
          await existing.update(buildEffectChanges([{ key: change.key, mode: change.mode, value: change.value }, ...(change.extra ?? [])]));
        }
      }

      if (periodic) {
        // Uma aplicação "Ativa" nunca soma ticks (contribui 0 de duração) — só registra sua
        // própria fonte como uma "âncora" que segura o efeito vivo. Os ticks de outras fontes
        // (finitas) continuam contando normalmente; quando chegarem em 0, se ainda sobrar
        // alguma âncora, o efeito continua tickando (agora só sustentado por ela) em vez de
        // expirar — é assim que "até desativar" nunca fica refém de reaplicações infinitas.
        if (tiedToActive) {
          const anchors = existingFlags.activeAnchors ?? [];
          const next = addAnchor(anchors, anchor);
          if (next.length !== anchors.length) {
            await existing.update({ [`flags.${SYSTEM_ID}.activeAnchors`]: next });
          }
          summary.push(`${condition?.label ?? targetLabel}: mantido ativo (até desativar)`);
        } else {
          // Reaplicar RENOVA o contador, sem somar, e fica com o valor mais forte (ver
          // refreshReapplication em damage-rules.js).
          const next = refreshReapplication(
            { rounds: existingFlags.ticksRemaining ?? 0, amount: existingFlags.tickAmount ?? 0 },
            { rounds: Math.max(1, entry.durationRounds), amount: entry.amount }
          );
          await existing.update({
            [`flags.${SYSTEM_ID}.ticksRemaining`]: next.rounds,
            [`flags.${SYSTEM_ID}.tickAmount`]: next.amount
          });
          summary.push(`${condition?.label ?? targetLabel}: renovado (${next.rounds} tick(s))`);
        }
      } else {
        // Buff/debuff comum: mesmo modelo do periódico (effect-anchors.js). Cada Skill Ativa é uma
        // âncora a mais; uma aplicação comum renova o prazo finito, que conta em paralelo. Enquanto
        // houver âncora, a duração do Foundry fica vazia e o prazo mora na flag `finite`.
        const combat = game.combat;
        const now = combatNow();
        const anchors = effectAnchors(existingFlags, existing.origin);
        const current = anchors.length ? finiteRemaining(existingFlags.finite, now) : durationRemaining({ rounds: effectDurationRounds(existing), startRound: effectStartRound(existing) }, combat ? combat.round ?? 0 : null);
        const nextAnchors = tiedToActive ? addAnchor(anchors, anchor) : anchors;
        const nextFinite = tiedToActive ? current : refreshFiniteRounds(current, entry.durationRounds);
        const name = condition?.label ?? targetLabel;

        if (nextAnchors.length) {
          await existing.update({
            ...effectRoundsUpdate(0),
            [`flags.${SYSTEM_ID}.activeAnchors`]: nextAnchors,
            [`flags.${SYSTEM_ID}.tiedToActive`]: true,
            [`flags.${SYSTEM_ID}.finite`]: serializeFinite(nextFinite, now)
          });
          const finiteText = nextFinite === PERMANENT ? "sem prazo" : nextFinite > 0 ? `${nextFinite} rodada(s)` : "";
          summary.push(tiedToActive ? `${name}: mantido ativo (até desativar)` : `${name}: renovado${finiteText ? ` (${finiteText})` : ""}, mantido por Skill Ativa`);
        } else {
          const update = effectRoundsUpdate(nextFinite === PERMANENT ? 0 : nextFinite, { combat });
          await existing.update(update);
          summary.push(`${name}: renovado (${nextFinite === PERMANENT ? "sem prazo" : `${nextFinite} rodada(s)`})`);
        }
      }
      return;
    }

    if (periodic) {
      await targetActor.createEmbeddedDocuments("ActiveEffect", [
        {
          name: condition?.label ?? `${label}: ${targetLabel}`,
          img: entry.icon || condition?.icon || origin.img || "icons/svg/aura.svg",
          origin: origin.uuid ?? undefined,
          statuses: entry.conditionId ? [entry.conditionId] : [],
          flags: {
            [SYSTEM_ID]: {
              skillEffect: true,
              periodic: true,
              conditionId: entry.conditionId || "",
              tickTarget: entry.target,
              tickAmount: entry.amount,
              // Drenar por rodada (1.123.0): o que o tick tira do alvo volta, a cada tick, para quem usou.
              drain: drainKindOf(entry)?.startsWith("tick-") ?? false,
              tickUnit: entry.tickUnit || "combatRound",
              // Uma aplicação "Ativa" começa com 0 de duração própria (nunca infla o contador) —
              // só existe indefinidamente porque `activeAnchors` não está vazio (ver
              // tickPeriodicEffect: só expira quando ticksRemaining chega a 0 E não sobra âncora).
              ticksRemaining: tiedToActive ? 0 : Math.max(1, entry.durationRounds),
              activeAnchors: tiedToActive ? [anchor] : [],
              // Snapshot no momento da aplicação (mesma filosofia de Sub-Skill) — só usado
              // quando o tick é dano (amount negativo); cura periódica nunca é reduzida.
              tickDamageElements: Array.isArray(entry.damageElements) ? entry.damageElements : [],
              sourceLevel,
              magic: sourceMagic,
              tech: sourceTech,
              appliedBy,
              healBlockPartId: entry.healBlockPartId || "",
              // Cura nas partes do corpo (Ferimentos por parte): o tipo e, numa Regeneração de Skill
              // Única ou Ultimate, se ela também conserta próteses.
              healKind: NIHILITY.HEAL_KINDS.includes(entry.healKind) ? entry.healKind : "cura",
              repairsProsthesis: entry.healKind === "regeneracao" && PROSTHESIS_REGEN_TIERS.includes(mech.tier),
              // Cura focada numa parte (escolhida ao usar): ela enche primeiro.
              focusPartId: entry.focusPartId || ""
            }
          }
        }
      ]);
      const unitLabel = entry.tickUnit === "manual" ? "manual" : "por rodada de combate";
      const durationLabel = tiedToActive ? "até desativar" : `${Math.max(1, entry.durationRounds)} tick(s)`;
      summary.push(`${condition?.label ?? targetLabel} ${sign}${entry.amount}/tick (${durationLabel}, ${unitLabel})`);
      return;
    }

    await createActiveEffects(targetActor, [
      {
        name: condition?.label ?? (change.luck ? `${label}: ${describeLuck(luckFromScopes(change.luck.value, change.luck.scopes))}` : change.reflect ? `${label}: ${reflectSentence(change.reflect.percent, change.reflect.shieldOnly)}` : change.magicDampen ? `${label}: Magia enfraquecida` : change.senseMode ? `${label}: ${SENSE_LABELS[change.senseMode]}` : change.movementMode ? `${label}: ${MOVEMENT_MODE_NAMES[change.movementMode]}` : change.bodyElement ? `${label}: ${getDamageElement(change.bodyElement)?.label ?? change.bodyElement}` : `${label}: ${targetLabel} ${sign}${entry.amount}`),
        img: entry.icon || condition?.icon || origin.img || "icons/svg/aura.svg",
        origin: origin.uuid ?? undefined,
        statuses: entry.conditionId ? [entry.conditionId] : [],
        duration: !tiedToActive && entry.durationRounds > 0 ? { rounds: entry.durationRounds } : {},
        // Formato V13 (`changes` + `mode`) ou V14 (`system.changes` + `type`): ver foundry-compat.js.
        ...(change.key ? buildEffectChanges([{ key: change.key, mode: change.mode, value: change.value }, ...(change.extra ?? [])]) : {}),
        flags: {
          [SYSTEM_ID]: {
            skillEffect: true,
            conditionId: entry.conditionId || "",
            tiedToActive,
            activeAnchors: tiedToActive ? [anchor] : [],
            sourceSkillId: origin.id,
            sourceSubSkillIndex: subSkillIndex,
            bodyElement: change.bodyElement ?? "",
            movementMode: change.movementMode ?? "",
            senseMode: change.senseMode ?? "",
            magicDampen: change.magicDampen ?? null,
            luck: change.luck ?? null,
            reflect: change.reflect ?? null,
            // Drenar atributo (1.123.0): o lado que perde; o lado que ganha nasce em `createDrainGain`.
            ...(entry.drainId ? { drainId: entry.drainId, drainRole: "loss", drainCasterUuid: originSkill?.parent?.uuid ?? "", drainTargetUuid: targetActor.uuid } : {}),
            sourceLevel,
            magic: sourceMagic,
            tech: sourceTech,
            appliedBy,
            healBlockPartId: entry.healBlockPartId || ""
          }
        }
      }
    ]);
    const valueText =
      ["weaponElement", "bodyElement"].includes(entry.target) ? `→ ${getDamageElement(entry.elementId)?.label ?? entry.elementId}`
      : change.luck ? describeLuck(luckFromScopes(change.luck.value, change.luck.scopes))
      : change.magicDampen ? `${change.magicDampen.chance}% das magias saem com ${change.magicDampen.percent}% da força`
      : change.reflect ? reflectSentence(change.reflect.percent, change.reflect.shieldOnly)
      : change.senseMode ? describeSenseRange(Number(change.value))
      : entry.target === "unarmedType" ? `→ ${getWeaponType(entry.weaponTypeId)?.label ?? entry.weaponTypeId}`
      : ["weaponMagic", "weaponAbsolute"].includes(entry.target) || change.movementMode ? ""
      : isMultiplier ? `×${(1 + entry.amount / 100).toFixed(2)}`
      : `${sign}${entry.amount}${SHIP_PERCENT_PATHS[entry.target] || entry.target === "movement" ? "%" : ""}`;
    // Só a Condição (valor 0): o texto é o nome dela, sem "Destreza +0".
    const head = change.luck ? `Sorte: ${valueText}` : change.reflect ? `Refletir: ${valueText}` : change.magicDampen ? `Magia enfraquecida: ${valueText}` : change.senseMode ? `${SENSE_LABELS[change.senseMode]} ${valueText}` : condition?.label && !Number(entry.amount) && !valueText.replace(/[+\-0%]/g, "").trim() ? condition.label : `${targetLabel} ${valueText}`;
    summary.push(
      tiedToActive
        ? `${head} (até desativar)`
        : `${head}${entry.durationRounds > 0 ? ` (${entry.durationRounds} ${entry.durationRounds === 1 ? "rodada" : "rodadas"})` : ""}`
    );
}

/**
 * Ritmo do tempo (8e.1/8e.3): põe (ou renova) o efeito Acelerado/Desacelerado no alvo. O fator guardado já vem
 * enfraquecido pelo nível do alvo (`timeStrength`: cheio até o nível da Skill, zero no dobro) e reforçado pela
 * Mana investida. Nave/Veículo recusam; com o bloco desligado nada novo nasce (o que existe segue).
 * Devolve a linha do resumo.
 */
export async function applyTimeRateEntry(entry, { mech, label, originSkill, origin, targetActor, subSkillIndex, sourceLevel, sourceMagic, sourceTech, appliedBy, xp }) {
  if (!isTimeManipulationEnabled()) return "Ritmo do tempo: o bloco Manipulação do tempo está desligado";
  if (isShipLike(targetActor) || targetActor.type !== "character") return `Ritmo do tempo: não se aplica a ${targetActor.name}`;
  if (entry.timeRewind) return applyTimeRewindEntry(entry, { mech, label, originSkill, targetActor, sourceLevel, xp });
  if (entry.timeStop) return applyTimeStopEntry(entry, { mech, label, originSkill, origin, targetActor, subSkillIndex, sourceLevel, sourceMagic, sourceTech, appliedBy, xp });
  let base = clampTimeFactor(entry.timeFactor);
  if (!isTimeFactorActive(base)) return "Ritmo do tempo: fator 1 não muda nada";
  const invest = Number(mech.investPower ?? 1);
  if (Number.isFinite(invest) && invest > 0 && invest !== 1) base = clampTimeFactor(1 + (base - 1) * invest);
  const targetLevel = Number(targetActor.system?.attributes?.level) || 0;
  const strength = timeStrength(sourceLevel, targetLevel);
  const factor = weakenTimeFactor(base, strength);
  if (!isTimeFactorActive(factor)) return `Ritmo do tempo: ${targetActor.name} é forte demais (nível ${targetLevel} contra nível ${sourceLevel}): sem efeito`;
  const stateName = timeStateLabel(factor);
  const weakNote = strength < 1 ? `, enfraquecido (${Math.round(strength * 100)}%)` : "";
  const rounds = Math.max(0, Math.floor(Number(entry.durationRounds) || 0));
  const tiedToActive = Boolean(mech.hasUpkeep);
  const anchor = makeAnchor({ skillUuid: origin.uuid, skillId: origin.id, subSkillIndex });
  if (tiedToActive) await rememberAnchoredTarget(originSkill?.parent, anchor, targetActor.uuid);
  const existing = targetActor.effects.find(e => e.flags?.[SYSTEM_ID]?.timeRate && (e.flags[SYSTEM_ID].appliedBy ?? "") === appliedBy && (e.flags[SYSTEM_ID].sourceSkillId ?? null) === (origin.id ?? null));
  xp.push({ flat: true });
  const condition = entry.conditionId ? getActiveStatusConditions().find(c => c.id === entry.conditionId) : null;
  if (existing) {
    const flags = existing.flags[SYSTEM_ID];
    const patch = {
      name: `${label}: ${stateName}`,
      [`flags.${SYSTEM_ID}.timeRate`]: { factor },
      [`flags.${SYSTEM_ID}.sourceLevel`]: Math.max(sourceLevel, Number(flags.sourceLevel) || 0),
      [`flags.${SYSTEM_ID}.magic`]: Boolean(sourceMagic || flags.magic),
      [`flags.${SYSTEM_ID}.tech`]: Boolean(sourceTech || flags.tech)
    };
    if (tiedToActive) {
      const anchors = flags.activeAnchors ?? [];
      Object.assign(patch, effectRoundsUpdate(0), { [`flags.${SYSTEM_ID}.activeAnchors`]: addAnchor(anchors, anchor), [`flags.${SYSTEM_ID}.tiedToActive`]: true });
    } else if (!(flags.activeAnchors ?? []).length) Object.assign(patch, effectRoundsUpdate(rounds, { combat: game.combat }));
    await existing.update(patch);
    return `${stateName}: renovado${tiedToActive ? " (até desativar)" : rounds > 0 ? ` (${rounds} rodada(s))` : ""}${weakNote}`;
  }
  await createActiveEffects(targetActor, [
    {
      name: `${label}: ${stateName}`,
      img: entry.icon || condition?.icon || origin.img || "icons/svg/clockwork.svg",
      origin: origin.uuid ?? undefined,
      statuses: entry.conditionId ? [entry.conditionId] : [],
      duration: !tiedToActive && rounds > 0 ? { rounds } : {},
      flags: {
        [SYSTEM_ID]: {
          skillEffect: true,
          conditionId: entry.conditionId || "",
          tiedToActive,
          activeAnchors: tiedToActive ? [anchor] : [],
          sourceSkillId: origin.id,
          sourceSubSkillIndex: subSkillIndex,
          timeRate: { factor },
          sourceLevel,
          magic: sourceMagic,
          tech: sourceTech,
          appliedBy,
          healBlockPartId: ""
        }
      }
    }
  ]);
  return `${stateName}${tiedToActive ? " (até desativar)" : rounds > 0 ? ` (${rounds} ${rounds === 1 ? "rodada" : "rodadas"})` : ""}${weakNote}`;
}

/**
 * Parar (8e.4): põe (ou renova) o "Parado no tempo" no alvo. Efeito sem `changes` e FORA do `incapacitates`, com o flag
 * `timeStop = {rounds, forever, casterUuid, casterName}`: o prazo é em rodadas de QUEM LANÇA (descontado no turno dele,
 * time-stop.js) e numa Ativa vale "enquanto ligada" (âncora). Contra alvo mais forte o prazo encolhe pela força
 * (`timeStrength`); numa Ativa, alvo acima do nível da Skill não pega. Antimagia, PEM e Dissipar o apagam pelo nível.
 */
async function applyTimeStopEntry(entry, { mech, label, originSkill, origin, targetActor, subSkillIndex, sourceLevel, sourceMagic, sourceTech, appliedBy, xp }) {
  const tiedToActive = Boolean(mech.hasUpkeep);
  const targetLevel = Number(targetActor.system?.attributes?.level) || 0;
  const strength = timeStrength(sourceLevel, targetLevel);
  const asked = Math.max(0, Math.floor(Number(entry.durationRounds) || 0));
  if (!tiedToActive && asked <= 0) return "Parar o tempo: sem duração, ninguém fica Parado para sempre (ponha as rodadas ou faça a Skill Ativa)";
  const rounds = tiedToActive ? 0 : stopRoundsFor(asked, strength);
  if ((tiedToActive && strength < 1) || (!tiedToActive && rounds <= 0)) return `Parar o tempo: ${targetActor.name} é forte demais (nível ${targetLevel} contra nível ${sourceLevel}): sem efeito`;
  const caster = originSkill?.parent ?? null;
  const stop = { rounds, forever: tiedToActive, casterUuid: caster?.uuid ?? appliedBy ?? "", casterName: caster?.name ?? "" };
  const weakNote = strength < 1 ? `, encurtado (${Math.round(strength * 100)}%)` : "";
  const anchor = makeAnchor({ skillUuid: origin.uuid, skillId: origin.id, subSkillIndex });
  if (tiedToActive) await rememberAnchoredTarget(caster, anchor, targetActor.uuid);
  xp.push({ flat: true });
  const existing = targetActor.effects.find(e => e.flags?.[SYSTEM_ID]?.[STOP_FLAG] && (e.flags[SYSTEM_ID].appliedBy ?? "") === appliedBy && (e.flags[SYSTEM_ID].sourceSkillId ?? null) === (origin.id ?? null));
  if (existing) {
    const flags = existing.flags[SYSTEM_ID];
    const patch = {
      [`flags.${SYSTEM_ID}.${STOP_FLAG}`]: { ...stop, rounds: tiedToActive ? 0 : Math.max(rounds, Number(flags[STOP_FLAG]?.rounds) || 0), forever: tiedToActive || Boolean(flags[STOP_FLAG]?.forever) },
      [`flags.${SYSTEM_ID}.sourceLevel`]: Math.max(sourceLevel, Number(flags.sourceLevel) || 0),
      [`flags.${SYSTEM_ID}.magic`]: Boolean(sourceMagic || flags.magic),
      [`flags.${SYSTEM_ID}.tech`]: Boolean(sourceTech || flags.tech)
    };
    if (tiedToActive) Object.assign(patch, { [`flags.${SYSTEM_ID}.activeAnchors`]: addAnchor(flags.activeAnchors ?? [], anchor), [`flags.${SYSTEM_ID}.tiedToActive`]: true });
    await existing.update(patch);
    return `Parado no tempo: renovado${tiedToActive ? " (até desativar)" : ` (${rounds} ${rounds === 1 ? "rodada" : "rodadas"})`}${weakNote}`;
  }
  await createActiveEffects(targetActor, [
    {
      name: `${label}: Parado no tempo`,
      img: entry.icon || origin.img || "icons/svg/clockwork.svg",
      origin: origin.uuid ?? undefined,
      statuses: [],
      duration: {},
      flags: {
        [SYSTEM_ID]: {
          skillEffect: true,
          conditionId: "",
          tiedToActive,
          activeAnchors: tiedToActive ? [anchor] : [],
          sourceSkillId: origin.id,
          sourceSubSkillIndex: subSkillIndex,
          [STOP_FLAG]: stop,
          sourceLevel,
          magic: sourceMagic,
          tech: sourceTech,
          appliedBy,
          healBlockPartId: ""
        }
      }
    }
  ]);
  return `${targetActor.name} fica Parado no tempo${tiedToActive ? " (até desativar)" : ` (${rounds} ${rounds === 1 ? "rodada" : "rodadas"} de quem lançou)`}${weakNote}`;
}

/**
 * Põe a Marca de `caster` em `targetActor` (H4): a Condição "Marcado" com o flag `markedBy`. É um efeito
 * MÁGICO (a Antimagia desfaz, e dentro de um campo ele acaba). Marcar de novo renova o prazo e o nível.
 * `rounds` 0 = até ser desfeita.
 */
export async function applyMark(targetActor, caster, { rounds = 0, level = 0, tech = false, origin = {} } = {}) {
  const duration = rounds > 0 ? { rounds } : {};
  const existing = targetActor.effects.find(e => e.getFlag(SYSTEM_ID, "markedBy") === caster.uuid);
  if (existing) {
    const update = { ...effectRoundsUpdate(rounds, { combat: game.combat }), [`flags.${SYSTEM_ID}.sourceLevel`]: Math.max(level, Number(existing.getFlag(SYSTEM_ID, "sourceLevel")) || 0) };
    await existing.update(update);
    return `Marca de ${caster.name} renovada em ${targetActor.name}${rounds > 0 ? ` (${rounds} rodada(s))` : ""}`;
  }
  const condition = getActiveStatusConditions().find(c => c.id === "marked");
  await createActiveEffects(targetActor, [
    {
      name: `Marcado (por ${caster.name})`,
      img: condition?.icon || "icons/svg/target.svg",
      origin: origin.uuid ?? undefined,
      statuses: condition ? ["marked"] : [],
      duration,
      flags: {
        [SYSTEM_ID]: {
          skillEffect: true,
          conditionId: "marked",
          markedBy: caster.uuid,
          appliedBy: caster.uuid,
          tiedToActive: false,
          activeAnchors: [],
          sourceSkillId: origin.id ?? null,
          sourceLevel: level,
          magic: true,
          tech: Boolean(tech)
        }
      }
    }
  ]);
  return `Marca de ${caster.name} em ${targetActor.name}${rounds > 0 ? ` (${rounds} rodada(s))` : " (até ser desfeita)"}`;
}

/**
 * Anota `targetUuid` no registro `anchoredTargets` do Ator que segura a Skill Ativa (ver
 * effect-anchors.js). Quem aplica um efeito ancorado é o dono dessa Skill (ao ligá-la) ou o Mestre
 * (Zona ticando), então a escrita é permitida; se não for, não anota — e aí não há como garantir a
 * lista, mas também nenhum caminho de hoje chega aqui assim.
 */
export async function rememberAnchoredTarget(holder, anchor, targetUuid) {
  if (!holder || !anchor?.skillUuid || !targetUuid || !holder.isOwner) return;
  const { records, changed } = recordAnchoredTarget(holder.getFlag(SYSTEM_ID, ANCHORED_TARGETS_FLAG), anchor, targetUuid);
  if (changed) await holder.setFlag(SYSTEM_ID, ANCHORED_TARGETS_FLAG, records);
}

/**
 * Aplica uma Condição que o Mestre marcou À MÃO no token (item 02) — o caminho que não passa por
 * Skill nenhuma.
 *
 * Reaproveita `applyEffectsToActor` de propósito, com uma "Skill sintética" no lugar da origem:
 * assim a Condição manual nasce com exatamente a mesma forma de flags, `statuses`, duração e
 * empilhamento que uma vinda de Skill. Se fosse montada à parte, as duas divergiriam na primeira
 * mudança de schema — e aí reaplicar Veneno por Skill em quem o Mestre marcou à mão deixaria de
 * empilhar, que é justamente o que se espera que funcione.
 * @param {Actor} actor
 * @param {string} conditionId - id de getActiveStatusConditions()
 * @param {object} entry - uma entrada no formato de `effectEntrySchema` (ver data/item-models.js)
 * @param {{force?: boolean, originResist?: number}} [options] - `force: true` não consulta Imunidade/Resistência da origem;
 *   `originResist` (0-1) é a resistência que quem chamou já contou (ambiente, Contágio): força e duração saem × (1 − X)
 */
export async function applyManualCondition(actor, conditionId, entry, { force = false, originResist = 0 } = {}) {
  const condition = getActiveStatusConditions().find(c => c.id === conditionId);
  if (!condition) return [];

  const origin = { id: `manual:${conditionId}`, img: condition.icon, uuid: undefined };
  // `force`: marcada à mão pelo Mestre, ou posta pelo ambiente/Domínio — não consulta a origem (ver condition-guard.js).
  return applyEffectsToActor({ effects: [{ ...entry, conditionId }], hasUpkeep: false, ignoreOriginConditions: force, originResist }, condition.label, origin, actor, null);
}

/**
 * Bate um único tick de um Active Effect periódico (veneno/cura contínua): aplica
 * `flags.tickAmount` direto em HP/Energia atual (clamped, sem passar pelo Máximo — igual um
 * dano/cura de verdade, não um buffDelta), decrementa `ticksRemaining` e apaga o efeito ao
 * chegar a 0. Compartilhado entre o hook automático de combate e o botão manual da ficha.
 *
 * Tick de DANO (`tickAmount` negativo) é reduzido por Resistência Geral + Elemental do próprio
 * Ator (`skipMagicDefense: true` — Defesa Mágica NUNCA reduz um tick, nem quando o Veneno é
 * mágico; decisão de balanceamento deliberada, diferente do dano "normal" de `rollSkillDamage`).
 * Tick de CURA (`tickAmount` positivo) sempre aplica o valor cheio, sem redução nenhuma — não
 * existe conceito de "resistir à própria cura" neste sistema.
 * Acelerado (8e.2): com `steps` > 1 o número passa até `steps` ticks de uma vez, limitado ao que resta do
 * prazo (uma Ativa segurando o efeito não tem limite), simulado em memória (`simulateTicks`, para na Vida 0)
 * e gravado uma vez. Com `steps` 1 é o tick de sempre.
 * @param {Actor} actor
 * @param {ActiveEffect} effect
 * @param {{steps?: number}} [options]
 */
export async function tickPeriodicEffect(actor, effect, { steps = 1 } = {}) {
  const flags = effect.flags?.[SYSTEM_ID];
  if (!flags?.periodic) return null;
  // XP por uso: cada tick credita à Skill que aplicou (`origin` é o uuid dela) o que fez agora.
  // Condição de elemento ou marcada à mão não tem Skill de origem e não dá XP a ninguém.
  const xpSource = effect.origin;

  // Nave: dano contínuo (ou reparo por rodada) no Casco ou na Integridade Estrutural. O dano leva o
  // "Dano por camada" dos elementos do tick (Plasma +15% no Casco…); o reparo nunca é reduzido.
  if (flags.tickTarget === "shipCasco" || flags.tickTarget === "shipHull") {
    const layer = flags.tickTarget === "shipCasco" ? "casco" : "hull";
    let delta;
    if (flags.tickAmount < 0) {
      const ctx = averageElementContext(flags.tickDamageElements ?? [], actor);
      const damage = Math.floor(-flags.tickAmount * Math.max(0, 1 + (ctx.layers?.[layer] || 0)));
      const dealt = layer === "casco" ? await damageCasco(actor, damage) : (await applyStructuralDamage(actor, damage)).reduce((sum, h) => sum + h.damage, 0);
      delta = -dealt;
    } else {
      delta = await repairModules(actor, flags.tickAmount, layer === "casco" ? "armor" : null);
    }
    const anchored = (flags.activeAnchors ?? []).length > 0;
    const ticksRemaining = Math.max(0, (flags.ticksRemaining ?? 1) - 1);
    const expired = ticksRemaining <= 0 && !anchored;
    if (expired) await effect.delete();
    else await effect.update({ [`flags.${SYSTEM_ID}.ticksRemaining`]: ticksRemaining });
    if (delta && xpSource) await grantSkillUseXp(xpSource, [{ value: delta, base: vitalBase(actor) }]);
    return {
      attrKey: layer,
      delta,
      newValue: null,
      ticksRemaining: anchored && ticksRemaining <= 0 ? null : ticksRemaining,
      expired,
      effectName: effect.name,
      appliedReductions: []
    };
  }

  const attrKey = flags.tickTarget === "energy" ? "energy" : "hp";
  const attr = actor.system.attributes[attrKey];

  const anchoredNow = (flags.activeAnchors ?? []).length > 0;
  const ticks = steps > 1 ? Math.max(1, allowedTicks({ steps, remaining: flags.ticksRemaining ?? 1, anchored: anchoredNow })) : 1;
  let delta = flags.tickAmount;
  let appliedReductions = [];
  let note = "";
  // Cura bloqueada (Fogo, Ácido, Maldição) contra o nível de quem curou: passa só a fração que a
  // regra deixa (ver healBlockReduction). Plano calculado uma vez para a Vida e para as partes.
  const heal = delta > 0 && attrKey === "hp" ? { kind: flags.healKind || "cura", level: Number(flags.sourceLevel) || 0, repairsProsthesis: Boolean(flags.repairsProsthesis) } : null;
  const plan = heal ? healPlan(actor, heal) : null;
  if (plan && plan.bodyFactor < 1) {
    delta = Math.floor(delta * plan.bodyFactor);
    note = plan.bodyFactor > 0 ? `cura reduzida (${Math.round((1 - plan.bodyFactor) * 100)}% bloqueado)` : "cura bloqueada";
  }
  if (delta < 0) {
    const mech = { damageElements: flags.tickDamageElements ?? [] };
    const reduction = applyDamageReductions(-delta, mech, actor, { skipMagicDefense: true, triggerConditions: false });
    delta = -reduction.finalDamage;
    appliedReductions = reduction.appliedReductions;
    await grantResistanceXp(reduction.defenders, actor);
    await registerResistanceExposure(actor, mech.damageElements, reduction.finalDamage * ticks);
  }

  // Cura de Vida com Ferimentos por parte: uma parte a 0% que este tipo de cura não conserta
  // bloqueia o % dela (braço perdido: a Cura para em 80%; a Regeneração não para). Nunca desce.
  let ceiling = attr.max;
  if (delta > 0 && plan) ceiling = Math.max(attr.value, Math.floor(attr.max * plan.cap + 1e-9));
  const sim = simulateTicks({ value: attr.value, delta, ticks, ceiling: Math.max(ceiling, attr.value) });
  const newValue = ticks > 1 ? sim.value : Math.clamp(attr.value + delta, 0, ceiling);
  const done = ticks > 1 ? sim.done : 1;
  if (newValue !== attr.value) await actor.update({ [`system.attributes.${attrKey}.value`]: newValue });
  // O que a Vida de fato subiu vai para as Partes do Corpo (a focada primeiro, o resto proporcional).
  if (delta > 0 && heal) {
    const parts = await healBodyParts(actor, newValue - attr.value, { ...heal, focusPartId: flags.focusPartId || null });
    note = [note, parts].filter(Boolean).join(" · ");
    delta = newValue - attr.value;
  }

  // `activeAnchors` não-vazio = pelo menos uma Skill "Ativa" está segurando este efeito vivo
  // (reaplicações Ativas contribuem 0 de duração — só registram a âncora, ver
  // applyEffectsToActor). Os ticks de fontes finitas continuam decaindo normalmente; ao chegar
  // em 0, só expira de verdade se NENHUMA âncora sobrar — senão fica tickando no piso até
  // `removeUpkeepLinkedEffects` remover a(s) âncora(s) restante(s).
  const anchored = (flags.activeAnchors ?? []).length > 0;
  const ticksRemaining = Math.max(0, (flags.ticksRemaining ?? 1) - done);
  const expired = ticksRemaining <= 0 && !anchored;

  if (expired) await effect.delete();
  else await effect.update({ [`flags.${SYSTEM_ID}.ticksRemaining`]: ticksRemaining });

  // Pro chamador (chat/UI), "até desativar" só faz sentido reportar quando os ticks já
  // zeraram e só a âncora está segurando — enquanto ainda há ticks finitos contando, mostra o
  // número normal mesmo que exista uma âncora em paralelo.
  const displayTicks = anchored && ticksRemaining <= 0 ? null : ticksRemaining;
  if (ticks > 1) delta = newValue - attr.value;
  if (delta && xpSource) await grantSkillUseXp(xpSource, [{ value: delta, base: attr.max }]);

  // Drenar por rodada (1.123.0): o que o tick tirou do alvo (Vida ou Mana) entra em quem usou.
  if (flags.drain && delta < 0) {
    const casterUuid = flags.appliedBy || "";
    const caster = casterUuid ? await fromUuid(casterUuid) : null;
    const line = await drainGiveBack({ key: attrKey, lost: -delta, caster, kind: attrKey === "energy" ? "mana" : "life", level: Number(flags.sourceLevel) || 0 });
    if (line) note = [note, line].filter(Boolean).join(" · ");
  }

  return { attrKey, delta, newValue, ticksRemaining: displayTicks, expired, effectName: effect.name, appliedReductions, note, ticks: done };
}

/**
 * Muda Vida ou Mana na hora (alvos "Curar Vida"/"Recuperar Mana"). Cura positiva passa pelo mesmo
 * plano do tick periódico: bloqueio de cura pelo nível de quem curou, teto das partes a 0%, e o
 * que a Vida subiu é repartido nas Partes do Corpo. Negativo tira direto (é perda, não dano: não
 * passa por defesas). Devolve o que de fato mudou.
 */
export async function restoreVital(actor, key, amount, { level = 0, focusPartId = null } = {}) {
  const attr = actor.system.attributes[key];
  let delta = amount;
  let note = "";
  let ceiling = attr.max;
  const heal = delta > 0 && key === "hp" ? { kind: "cura", level: Number(level) || 0 } : null;
  const plan = heal ? healPlan(actor, heal) : null;
  if (plan && plan.bodyFactor < 1) {
    delta = Math.floor(delta * plan.bodyFactor);
    note = plan.bodyFactor > 0 ? `cura reduzida (${Math.round((1 - plan.bodyFactor) * 100)}% bloqueado)` : "cura bloqueada";
  }
  if (delta > 0 && plan) ceiling = Math.max(attr.value, Math.floor(attr.max * plan.cap + 1e-9));
  const newValue = Math.clamp(attr.value + delta, 0, Math.max(ceiling, attr.value));
  if (newValue !== attr.value) await actor.update({ [`system.attributes.${key}.value`]: newValue });
  const change = newValue - attr.value;
  if (change > 0 && heal) {
    const parts = await healBodyParts(actor, change, { ...heal, focusPartId });
    note = [note, parts].filter(Boolean).join(" · ");
  }
  return { change, note };
}

/**
 * Tica todos os Efeitos Periódicos de `tickUnit: "combatRound"` de um Ator e posta um resumo
 * único no chat — chamado pelo hook `updateCombat` (nihility-rpg-system.js) sempre que chega a
 * vez desse Ator no combate. Efeitos `tickUnit: "manual"` nunca são tocados aqui (ver o botão
 * "Aplicar Tick" da ficha, actor-sheet.js).
 * @param {Actor} actor
 */
export async function tickCombatRoundEffects(actor, { steps = 1, notes = null } = {}) {
  if (steps <= 0) return [];
  const effects = actor.effects.filter(e => e.flags?.[SYSTEM_ID]?.periodic && e.flags[SYSTEM_ID].tickUnit !== "manual");
  const results = [];
  for (const effect of effects) {
    const result = await tickPeriodicEffect(actor, effect, { steps });
    if (result) results.push(result);
  }

  if (results.length) {
    const rows = results.map(r => {
      const attrLabel = { hp: "HP", casco: "Casco", hull: "Integridade" }[r.attrKey] ?? getEffectTargetLabels().energy;
      const statusText = r.expired ? "encerrou" : r.ticksRemaining === null ? "até desativar" : `${r.ticksRemaining} tick(s) restante(s)`;
      // Nunca revela NO CHAT que/quanto de Resistência foi aplicada no tick — só o delta final.
      return `<li><strong>${escapeHtml(r.effectName)}</strong>: ${r.delta >= 0 ? "+" : ""}${r.delta} ${escapeHtml(attrLabel)}${r.ticks > 1 ? ` em ${r.ticks} turnos` : ""} (${statusText})${r.note ? ` — ${escapeHtml(r.note)}` : ""}</li>`;
    });
    if (notes) for (const r of results) notes.push({ label: r.effectName, text: `${r.delta >= 0 ? "+" : ""}${r.delta} ${{ hp: "Vida", casco: "Casco", hull: "Integridade" }[r.attrKey] ?? getEffectTargetLabels().energy}${r.expired ? " · acabou" : ""}` });
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<p><strong>${escapeHtml(actor.name)}</strong> — início de turno, Condições ativas:</p><ul>${rows.join("")}</ul>`
    });
  }

  return results;
}
