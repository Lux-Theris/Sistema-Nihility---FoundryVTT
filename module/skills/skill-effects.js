/**
 * "Usar Habilidade": aplica a mecânica de uma Skill (system.effectType).
 *  - "damage": rola `damageFormula` (fórmula livre do Foundry) e posta no chat
 *    PÚBLICO (diferente da Voz do Mundo, que é só pra progressão/meta).
 *  - "temporary": aplica cada entrada de `effects` — atributos/HP/Mana viram
 *    Active Effects de verdade com duração (expiram sozinhos, nunca alteram o
 *    HP/Mana Máximo mesmo quando o alvo é um atributo); "shield" é somado
 *    direto, sem duração, gasto na mão pelo jogador conforme absorve dano.
 */
import { SYSTEM_ID, actorToken, sameActor, getActiveStatusConditions, getEnergyLabelForActor, isEnergyPoolEnabled, isMentalStrainEnabled, effectiveSkillCost, isStructureMechanic, manaInvestmentPower, getManaInvestConfig, isMagicUse, isTechUse, technomagicFactor, getTechnomagicPower, isInterferenceEnabled } from "../core/config.js";
import { manaDensityFor } from "../environment/environment.js";
import { castPowerFromDensity, densitySustainsMagic } from "../environment/environment-rules.js";
import { chargeAntimagic, placementTargets, fieldGate, creditManipulation } from "../combat/antimagic.js";
import { suppressionLevel, techSuppressionLevel } from "../core/suppression.js";
import { skillIsMagic, skillIsTech } from "../core/magic-rules.js";
import { createZone } from "../combat/area-effects.js";
import { grantSkillUseXp, vitalBase, withXpBatch } from "./skill-xp.js";
import { afterSkillStrike, strikeBlockReason } from "../combat/weapon-mastery.js";
import { resolveWeaponStrike } from "../combat/weapon-mastery-rules.js";
import { blockIfIncapacitated, knockUnconscious, isDead } from "../combat/incapacitation.js";
import { reviveBlockReason } from "./revive-rules.js";
import { strikeCount, hasChain, chainChance, chainRadius, chainStep } from "./strikes-rules.js";
import { chanceBonusOf, subChanceBonus } from "./chance-rules.js";
import { rollChance } from "../combat/damage-rules.js";
import { luckOf } from "../combat/luck-rules.js";
import { scryRefusal } from "../combat/scry.js";
import { blockIfTimeStopped } from "../combat/time-stop-state.js";
import { skillOnlyIfBlock, reportOnlyIfRefusal } from "./skill-only-if.js";
import { useBlockReason, startPreparation, applyCooldownAfterUse, inStartedCombat, settleTimersByReserve } from "./preparation.js";
import { prepCoveredByReserve, spendReserve, noteReservePrep } from "../combat/time-rate.js";
import { packUseOptions, preparationPayments, overdrawInfo, investCeiling } from "./cooldown-rules.js";
import { playSkillAnimation } from "../core/vfx.js";
import { requestStructure, dispelStructuresInArea } from "../structures/structures.js";
import { promptManaInvestment, confirmOverdraw } from "../apps/mana-invest-dialog.js";
import { rollSkillDamage, rollSkillDamageArea } from "../combat/damage-roll.js";
import { markedCost } from "../combat/range-rules.js";
import { rangeChecksActive, measureTokenDistance } from "../combat/range.js";
import { runSkillPushes, pushOriginFor } from "../combat/forced-movement.js";
import { planSpaceUse, runSkillSpace } from "../combat/space.js";
import { spaceEntriesOf } from "../combat/space-rules.js";
import { runSkillSurfaces, surfaceEffectsOf } from "../environment/surfaces.js";
import { applyEffectsToActor } from "./effects-apply.js";
import { skillMechFromOrigin } from "./hit-effects.js";
import { hitEffectsPlan } from "./hit-effects-rules.js";
import { isShipLike } from "../starship/ship-damage.js";
import { publicRollModeOption } from "../helpers/foundry-compat.js";
import { skillStateUpdate, energyValuePath, currentEnergyValue, warnInsufficientEnergy } from "./skill-state.js";
import { removeUpkeepLinkedEffects } from "./upkeep.js";
import { recordSkillUse } from "./skill-undo.js";
import { rewindEnergyShortfall } from "../combat/time-rewind.js";
import { mechHasRewind } from "../combat/time-rewind-rules.js";
import { escapeHtml } from "../helpers/html.js";
import { runAsGm } from "../helpers/gm-relay.js";
import { RELAY_REASONS, refuse, relayFailureMessage } from "../helpers/gm-relay-rules.js";
import { applyEffectChoices, normalizeEffectRequest, splitByWriteAccess } from "./effect-relay-rules.js";
import { requestTransform } from "./forms.js";
import { useAnalysis } from "./analysis.js";
import { usePredation } from "./predation.js";
import { performReroll } from "./reroll.js";
import { applyBorrowedCooldown, isBorrowedUseAllowed, borrowedVia } from "./borrowed-skills.js";
import { isCombinedSkill, combinedPartMech, combinedSentence, resolveMagicDampen, dampenLine } from "./combined-rules.js";
import { reportError } from "../helpers/report.js";
import { invasionProgramOf } from "../invasion/invasion-state.js";
import { skillAffinity, payWith, growAffinityAfterUse, postAffinityLine } from "../magic/element-affinity.js";

/**
 * Ponto de entrada único de "Usar Habilidade".
 *  - `targetType: "targeted"` (padrão): usa `options.targetActor` (1 Ator, escolhido via
 *    dropdown em actor-sheet.js) — comportamento de sempre.
 *  - `targetType: "emission"`: usa `options.targetActors` (lista já resolvida pela forma
 *    posicionada no canvas via module/area-effects.js) — sem alvo único envolvido.
 *  - `options.subSkillIndex`: quando a Skill tem Sub-Skills (só existe em Skills Fundidas —
 *    ver skill-economy.js#fuseSkills), a mecânica usada é a daquele componente específico
 *    (`system.subSkills[i]`, que carrega seu próprio effectType/damageFormula/effects/
 *    targetType/etc.) em vez da mecânica própria da Skill — igual as Skills Únicas do
 *    Tensura, que têm várias sub-habilidades nomeadas dentro de uma só Skill "guarda-chuva".
 *    `skills/skill-use-flow.js` já resolve qual índice antes de chamar isto (ver `promptSubSkillChoice`).
 *
 * Custo de Energia (`mech.cost`) é cobrado UMA VEZ aqui, sempre — inclusive em Skills
 * "Descritiva" (effectType "none"), que agora também são "usáveis" (postam um anúncio simples
 * no chat em vez de só um toast). Skills "Ativas" (`mech.hasUpkeep`) alternam ligado/desligado a
 * cada clique: ligar cobra `cost` e passa a drenar `upkeepCost` por rodada (ver
 * `tickActorUpkeepSkills`, chamada do hook `updateCombat`); desligar (clique com `mech.active`
 * já true) nunca cobra de novo nem re-executa a mecânica — só para o dreno.
 * @param {Actor} sourceActor - dono da skill
 * @param {string} skillId
 * @param {{targetActor?: Actor, targetActors?: Actor[], subSkillIndex?: number}} [options]
 */
export async function useSkillEffect(sourceActor, skillId, options = {}) {
  // `timers`: o que o uso conta para a Recarga e a Sobrecarga (preenchido por runSkillEffect).
  const timers = { ratio: 1, skip: false, overdraw: null };
  // Desfazer uso (skill-undo.js): fotografa antes/depois e guarda o registro no card. A recarga e a
  // queda por passar da Mana são gravadas DENTRO do embrulho, para o Desfazer levá-las junto.
  return recordSkillUse(sourceActor, skillId, options, async () => {
    const result = await runSkillEffect(sourceActor, skillId, options, timers);
    if (result && !timers.skip) {
      // Skill emprestada (7a): a Recarga é gravada na Skill do DONO (pelo Mestre, se quem usa não é dono).
      if (options.borrowedSkill) await applyBorrowedCooldown(sourceActor, options.borrowedSkill, options.subSkillIndex ?? null, timers.ratio);
      else await applyCooldownAfterUse(sourceActor, sourceActor.items.get(skillId), options.subSkillIndex ?? null, timers.ratio);
    }
    // A Mana foi gasta (e foi além do que havia): d100 e Inconsciente, qualquer que tenha sido o resultado.
    if (timers.overdraw) await resolveOverdraw(sourceActor, skillId, options, timers.overdraw);
    return result;
  });
}

/** O d100 público de quem foi além da Mana, o aviso de quanto passou, e a queda para Inconsciente. */
async function resolveOverdraw(sourceActor, skillId, options, info) {
  const skill = options.borrowedSkill ?? sourceActor.items.get(skillId);
  const sub = options.subSkillIndex != null ? (skill?.system?.subSkills ?? [])[options.subSkillIndex] : null;
  const label = skill ? (sub ? `${skill.name} — ${sub.name}` : skill.name) : "a Habilidade";
  const energy = escapeHtml(getEnergyLabelForActor(sourceActor));
  const roll = await new Roll("1d100").evaluate();
  await roll.toMessage(
    {
      speaker: ChatMessage.getSpeaker({ actor: sourceActor }),
      flags: { [SYSTEM_ID]: { nihilityRoll: { kind: "overdraw", actorUuid: sourceActor.uuid, formula: roll.formula, total: roll.total } } },
      flavor: `<strong>${escapeHtml(sourceActor.name)}</strong> foi além do que tinha de ${energy} em <strong>${escapeHtml(label)}</strong>: investiu ${info.invested} tendo ${Math.floor(info.current)} — <strong>+${info.percent}% além</strong>. O Mestre diz o que o d100 significa; ${energy} vai a 0 e a pessoa cai Inconsciente.`
    },
    publicRollModeOption()
  );
  await knockUnconscious(sourceActor);
}

/**
 * `runSkillEffect` é uma sequência de passos; cada passo devolve `null` (segue) ou `{ stop: true, value }`
 * (o uso acaba ali e `runSkillEffect` devolve `value`, exatamente como o `return` que havia no lugar).
 * `ctx` leva o que um passo calcula e os seguintes leem (`ctx.options` pode ser trocado por `checkUseBlocks`).
 */
const stopUse = (value) => ({ stop: true, value });

async function runSkillEffect(sourceActor, skillId, options = {}, timers = { ratio: 1, skip: false, overdraw: null }) {
  const resolved = resolveUsedSkill(sourceActor, skillId, options);
  if (!resolved) return null;
  const ctx = { sourceActor, skillId, options, timers, ...resolved };

  for (const step of [toggleOffIfActive, checkUseBlocks, checkPlaceAndField, checkSpacePlan, checkScryMark, checkReviveTarget, checkInvasionTarget, checkMindLimitStep]) {
    const stop = await step(ctx);
    if (stop) return stop.value;
  }

  const paying = await resolveCostAndInvestment(ctx);
  if (paying.stop) return paying.value;
  Object.assign(ctx, paying);

  for (const step of [payDeviceReserve, startPreparationIfNeeded, checkRewindEnergy, payUseCost, invasionGate]) {
    const stop = await step(ctx);
    if (stop) return stop.value;
  }

  await activateAndAnnounce(ctx);
  const mech = await resolveUsePower(ctx);

  // Circuito lançado (Magia, Lote 4b): o card do lançamento e, com erro em execução, a retenção até o Mestre decidir.
  const held = await circuitLaunchStep(ctx, mech);
  if (held) return held.value;

  const { skill, label, viaMark, options: finalOptions } = ctx;
  if (ctx.combined) return runCombinedParts({ sourceActor, skill, skillId, parentMech: mech, label, options: finalOptions, viaMark, investPower: mech.investPower });
  return dispatchMechanic({ sourceActor, skill, skillId, mech, label, options: finalOptions, viaMark });
}

/** A Skill usada (própria ou emprestada), a mecânica (Sub-Skill ou a da Skill), o rótulo e se é Combinada. */
function resolveUsedSkill(sourceActor, skillId, options) {
  // Skill emprestada (7a, Corredor de alma ou Pacto): a mecânica e o nível são da Skill do DONO, mas
  // quem lança, paga a Mana e tem Token, alcance, campos e Supressão é quem usa (`sourceActor`).
  const skill = options.borrowedSkill ?? sourceActor.items.get(skillId);
  if (!skill) return null;
  if (options.borrowedSkill && !isBorrowedUseAllowed(sourceActor, skill, options.borrowedVia)) {
    ui.notifications?.warn("Este vínculo não vale mais (ou a Skill não pode ser emprestada).");
    return null;
  }

  let mech = skill.system;
  let label = skill.name;
  if (options.subSkillIndex != null) {
    const sub = (skill.system.subSkills ?? [])[options.subSkillIndex];
    if (sub) {
      mech = sub;
      label = `${skill.name} — ${sub.name}`;
      // Golpe de arma (H6): a Sub-Skill sem o próprio herda o da Skill-mãe (arte marcial com vários golpes).
      const strike = resolveWeaponStrike(sub.weaponStrike, skill.system.weaponStrike);
      if (strike !== (sub.weaponStrike ?? "")) mech = { ...(typeof sub.toObject === "function" ? sub.toObject() : sub), weaponStrike: strike };
    }
  }

  // Combinada (8c.2): um uso dispara todas as Sub-Skills. A mecânica de Custo, Ativa e nível é a da Skill-mãe.
  const combined = Boolean(options.combined) && options.subSkillIndex == null && isCombinedSkill(skill.system);
  // Chances que a progressão por chance (1.124.0) deu: guardadas na Skill-mãe; a Sub-Skill lê as dela (chaves com o prefixo tirado).
  if (options.subSkillIndex != null && mech !== skill.system) mech = { ...(typeof mech.toObject === "function" ? mech.toObject() : mech), chanceBonus: subChanceBonus(skill.system.chanceBonus, mech.uid) };
  // Software de Invasão (1.127.0): o upload (Preparo) vem do programa, e a Skill leva a natureza da versão (o PEM/Interferência
  // barram a tecnológica, a Antimagia a mágica) mesmo que a marca tenha sido tirada à mão.
  const invasion = options.borrowedSkill ? null : invasionProgramOf(sourceActor, skill);
  if (invasion) {
    const patch = {};
    if (invasion.invasion.prepRounds > 0 && !(Number(mech.prepTurns) > 0)) patch.prepTurns = invasion.invasion.prepRounds;
    if (invasion.version === "magic" && mech.isMagic !== true) patch.isMagic = true;
    if (invasion.version === "tech" && mech.isTech !== true) patch.isTech = true;
    if (Object.keys(patch).length) mech = { ...plainMech(mech), ...patch };
  }
  return { skill, mech, label, combined };
}

/** Parado no tempo e clique numa Ativa ligada: desliga (sem cobrar nem rodar a mecânica) e acaba. */
async function toggleOffIfActive(ctx) {
  const { sourceActor, skill, mech, label, options, timers } = ctx;
  // Parado no tempo (8e.4): não faz nada, nem desligar uma Ativa.
  if (blockIfTimeStopped(sourceActor, "usar Habilidades")) return stopUse(null);

  if (mech.hasUpkeep && mech.active) {
    timers.skip = true;
    await skill.update(skillStateUpdate(skill, options.subSkillIndex, { active: false, markFactor: 1, activeTargetUuid: "" }));
    await removeUpkeepLinkedEffects(skill, options.subSkillIndex ?? null);
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: sourceActor }),
      content: `<p><strong>${escapeHtml(sourceActor.name)}</strong> desativou <strong>${escapeHtml(label)}</strong>.</p>`
    });
    return stopUse(true);
  }
  return null;
}

/** Quem não pode usar agora: incapacitado, Rerrolar fora do chat, Recarga/Preparo, "Só se…", Supressão. */
async function checkUseBlocks(ctx) {
  const { sourceActor, skill, mech, label } = ctx;

  // Caído/Inconsciente (incapacitation.js): não usa Habilidade nenhuma.
  if (blockIfIncapacitated(sourceActor, "usar Habilidades")) return stopUse(null);

  // Rerrolar (8d.2): só se usa pelo botão do card da rolagem, no chat — nunca da ficha nem da hotbar.
  if (mech.effectType === "reroll" && !ctx.options.reroll) {
    ui.notifications?.info(`${label} é usada no chat: clique em "Rerrolar" no card da rolagem que ela alcança.`);
    return stopUse(null);
  }

  // Acelerado (8e.2): a reserva de tempo paga a Recarga ou o Preparo em andamento, quando basta.
  if (!ctx.options.prepaid && !ctx.options.borrowedSkill) {
    const settled = await settleTimersByReserve(sourceActor, skill, ctx.options.subSkillIndex ?? null);
    if (settled?.prepaid) ctx.options = { ...ctx.options, prepaid: settled.prepaid };
  }
  const options = ctx.options;

  // Recarga ou Preparo em andamento (H3). O disparo de um Preparo (`prepaid`) já passou por aqui.
  if (!options.prepaid) {
    const blocked = useBlockReason(sourceActor, skill, options.subSkillIndex ?? null) ?? strikeBlockReason(sourceActor, skill, options.subSkillIndex ?? null);
    if (blocked) {
      ui.notifications?.warn(blocked);
      return stopUse(null);
    }
  }

  // "Só se…" da Skill inteira (8c.1): de novo aqui, para quem chega por outro caminho (hotbar, Preparo disparado).
  if (!options.prepaid) {
    const onlyIfMessage = skillOnlyIfBlock(sourceActor, mech, options.targetActor ?? null);
    if (onlyIfMessage) {
      reportOnlyIfRefusal(sourceActor, label, onlyIfMessage);
      return stopUse(null);
    }
  }

  // Suprimido (Antimagia): Skill mágica de nível ≤ a supressão não se usa — nem liga, se for Ativa.
  const suppression = sourceActor.type === "character" ? suppressionLevel(sourceActor) : null;
  if (suppression !== null && skillIsMagic({ ...mech, tier: skill.system.tier }) && (Number(mech.level) || 0) <= suppression) {
    ui.notifications?.warn(`${sourceActor.name} está Suprimido (Antimagia nv ${suppression}): ${label} não funciona.`);
    return stopUse(null);
  }

  // Suprimido (Tecnologia, o PEM): Skill tecnológica de nível ≤ a supressão também não funciona.
  const techSuppression = sourceActor.type === "character" ? techSuppressionLevel(sourceActor) : null;
  if (techSuppression !== null && skillIsTech({ ...mech }, sourceActor) && (Number(mech.level) || 0) <= techSuppression) {
    ui.notifications?.warn(`${sourceActor.name} está Suprimido (Tecnologia nv ${techSuppression}): ${label} não funciona.`);
    return stopUse(null);
  }
  return null;
}

/** Densidade de mana do lugar e o portão do Campo de Antimagia/Interferência; guarda `ctx.manaDensity`. */
async function checkPlaceAndField(ctx) {
  const { sourceActor, mech, label } = ctx;
  // Densidade de mana do lugar (environment.js). Mana interna: quem lança usa a própria Mana, então
  // mana rarefeita não impede nem enfraquece o lançamento (só a Antimagia bloqueia); mana densa
  // reforça a Skill, junto com o investimento. O que não se sustenta em densidade 0 é a Habilidade
  // Ativa mágica: não liga aqui (e desliga no início do turno de quem está lá — upkeep.js).
  const rawDensity = isMagicUse(mech, sourceActor) ? manaDensityFor(sourceActor) : 1;
  if (mech.hasUpkeep && !densitySustainsMagic(rawDensity)) {
    ui.notifications?.warn(`Não há mana neste lugar para sustentar ${label}.`);
    return stopUse(null);
  }
  ctx.manaDensity = castPowerFromDensity(rawDensity);

  // Dentro de um Campo de Antimagia/Interferência (ou sob Selo): nada acontece e nada se gasta, a menos
  // que a Manipulação deixe passar (o extra é cobrado junto com o Custo, mais abaixo). De fora para
  // dentro, o uso é pago e some ou paga o extra (chargeAntimagic, depois do pagamento).
  const earlyGate = fieldGate(sourceActor, mech);
  if (earlyGate.blocked) {
    ui.notifications?.warn(earlyGate.blocked);
    return stopUse(null);
  }
  return null;
}

/**
 * Espaço (8f, Saltar e Trocar): o ponto de chegada (ou o outro Token) se escolhe ANTES de pagar. Recusa de alcance, parede, Parado ou
 * Âncora é aviso na tela e nada é gasto. Pela Marca (a distância dobrada), o Custo sobe como nas formas (`options.viaMark`).
 * Uma Skill com Preparo escolhe ao disparar (o disparo volta aqui com `prepaid`); sem plano, `runSkillSpace` planeja depois.
 */
async function checkSpacePlan(ctx) {
  const { sourceActor, mech, label, options, combined } = ctx;
  if (combined || !spaceEntriesOf(mech).length) return null;
  if (Number(mech.prepTurns) > 0 && !options.prepaid) return null;
  const planned = await planSpaceUse({ sourceActor, mech, label, options });
  if (planned.stop) return stopUse(null);
  ctx.options = { ...options, spacePlan: planned.plan, ...(planned.via && !options.viaMark ? { viaMark: planned.via } : {}) };
  return null;
}

/**
 * Reviver (sessão 9, 28/11): uma Skill que SÓ revive, num alvo único que não pode reviver (vivo, consumido,
 * não Personagem), é recusada ANTES de pagar. Com outros efeitos junto, o uso segue e o Reviver só recusa no resumo.
 */
async function checkReviveTarget(ctx) {
  const { mech, label, options, combined } = ctx;
  const effects = mech.effects ?? [];
  if (combined || mech.effectType !== "temporary" || !effects.length || !effects.every(e => e?.target === "revive")) return null;
  const target = options.targetActor ?? null;
  if (!target) return null;
  const refusal = reviveBlockReason({ dead: isDead(target), predated: Boolean(target.getFlag?.(SYSTEM_ID, "predated")), isCharacter: target.type === "character" && Boolean(target.system?.attributes?.hp) });
  if (!refusal) return null;
  ui.notifications?.warn(`${escapeHtml(label)}: ${escapeHtml(target.name)} ${refusal}. Nada foi gasto.`);
  return stopUse(null);
}

/**
 * Software de Invasão (1.127.0), ANTES de pagar: a versão está ligada? há alvo? o alvo tem tecnologia (ou magia)? Recusa com aviso
 * e sem gastar nada. Guarda o plano (versão, dificuldade, minigame) em `ctx.invasionPlan` para `invasionGate`. Uma Skill que
 * não é de Invasão passa direto.
 */
async function checkInvasionTarget(ctx) {
  const { sourceActor, skill, mech, label, options, combined } = ctx;
  if (combined || options.borrowedSkill || !invasionProgramOf(sourceActor, skill)) return null;
  if (options.invasionTerminal) {
    const { planTerminalInvasion } = await import("../invasion/terminal.js");
    const planned = planTerminalInvasion({ sourceActor, skill, mech, label, terminal: options.invasionTerminal, subSkillIndex: options.subSkillIndex ?? null });
    if (!planned.ok) return stopUse(null);
    ctx.invasionPlan = planned.plan;
    return null;
  }
  const { planInvasion } = await import("../invasion/invasion.js");
  const planned = planInvasion({ sourceActor, skill, mech, label, targetActor: options.targetActor ?? null, subSkillIndex: options.subSkillIndex ?? null });
  if (!planned) return null;
  if (!planned.ok) return stopUse(null);
  ctx.invasionPlan = planned.plan;
  return null;
}

/**
 * Mente mínima (1.133.0), ANTES de pagar: com o Desgaste na capacidade, uma Habilidade que conta (mágica, ou tecnologia de
 * implante) não se usa; avisa, manda ao Mestre o card do limite (uma vez) e não gasta nada. Bloco desligado: passa direto.
 */
async function checkMindLimitStep(ctx) {
  if (!isMentalStrainEnabled()) return null;
  const { checkMindLimit } = await import("../magic/mind.js");
  return (await checkMindLimit(ctx)) ? stopUse(null) : null;
}

/** Mente mínima: depois de pagar, soma o Desgaste do uso (e a frase de dor de cabeça). Desligado: nada. */
async function commitMindIfCounted(ctx) {
  if (!isMentalStrainEnabled()) return;
  const { commitMindStrain } = await import("../magic/mind.js");
  // O que o Desgaste mediu (carga, ganho) fica no uso: o lançamento de um circuito lê a carga (Magia, Lote 4b).
  ctx.mindResult = await commitMindStrain(ctx);
}

/**
 * A Invasão acontece DEPOIS de pagar (a falha gasta o custo do mesmo jeito): abre o minigame no cliente de quem usa e
 * espera. Falhou, o uso acaba aqui (devolve `true`: o custo foi gasto e a Recarga conta, e o Desfazer uso continua
 * valendo); deu certo, os efeitos caem pelo caminho de sempre, com XP por uso. Um uso que só começa o Preparo (upload)
 * ainda não chegou aqui: o minigame abre no disparo.
 */
async function invasionGate(ctx) {
  const plan = ctx.invasionPlan;
  if (!plan) return null;
  // Disparo de um Preparo cujo minigame já foi vencido no começo do upload (ver startPreparationIfNeeded).
  // Terminal/Selo (lote 3): o que o sucesso faz o Mestre executa pelo relay (sem Ator para os efeitos da Skill cair): o uso acaba aqui.
  if (ctx.options.invasionPassed) return plan.kind === "terminal" ? stopUse(true) : null;
  const { playInvasion } = await import("../invasion/invasion.js");
  const outcome = await playInvasion(plan);
  ctx.invasionOutcome = outcome;
  return outcome.success && plan.kind !== "terminal" ? null : stopUse(true);
}

/**
 * "Virar para sucesso" no card do Mestre: os efeitos da Skill caem agora no alvo, sem cobrar o custo de novo (já foi pago na
 * falha) e sem a Recarga. Roda no cliente do Mestre. Devolve se aplicou.
 */
export async function landInvasionSuccess({ sourceActor, skillId, subSkillIndex = null, targetActor }) {
  const options = { targetActor, subSkillIndex };
  const resolved = resolveUsedSkill(sourceActor, skillId, options);
  if (!resolved || !targetActor) return false;
  const ctx = {
    sourceActor, skillId, options, ...resolved,
    investRatio: 1, markFactor: 1, cost: 0, paid: 0, viaMark: null, investConfig: getManaInvestConfig(), manaDensity: 1
  };
  const mech = await resolveUsePower(ctx);
  return Boolean(await dispatchMechanic({ sourceActor, skill: ctx.skill, skillId, mech, label: ctx.label, options, viaMark: null }));
}

/**
 * Circuito lançado (Magia, Lote 4b), DEPOIS de pagar: posta o card do lançamento (o círculo para todos, a tradução só para o
 * Mestre) e mostra o círculo sob o Token. Com erro em execução (erro de sintaxe, ou a carga passou de 100% da capacidade livre),
 * os efeitos ficam RETIDOS num card do Mestre (Falha, Sai torto, Explode) e o uso acaba aqui com o custo já pago. Uma Skill
 * que não é de circuito passa direto, sem importar nada.
 */
async function circuitLaunchStep(ctx, mech) {
  const meta = ctx.skill?.flags?.[SYSTEM_ID]?.circuit;
  if (!meta || ctx.options.borrowedSkill || ctx.combined) return null;
  const { afterCircuitPaid } = await import("../magic/cast.js");
  const held = await afterCircuitPaid({ ctx, mech, meta });
  if (!held) return null;
  // Uma "Enquanto" retida não fica ligada: nada saiu, então nada a sustentar.
  if (mech.hasUpkeep) await ctx.skill.update(skillStateUpdate(ctx.skill, ctx.options.subSkillIndex, { active: false, markFactor: 1, activeTargetUuid: "" }));
  return stopUse(true);
}

/**
 * O Mestre decidiu "Sai torto" num uso retido: os efeitos caem agora, como a mecânica compilou, sem cobrar de novo e sem a
 * Recarga. Roda no cliente do Mestre; devolve se aplicou. Mesmo molde de `landInvasionSuccess`.
 */
export async function landHeldCast({ sourceActor, skillId, mech, options }) {
  const skill = sourceActor?.items?.get(skillId);
  if (!skill || !mech) return false;
  return Boolean(await dispatchMechanic({ sourceActor, skill, skillId, mech, label: skill.name, options, viaMark: options.viaMark ?? null }));
}

/** Ver pela Marca (1.123.0): sem uma Marca de quem usa no alvo (ou com o recurso desligado), o uso é recusado ANTES de pagar. */
async function checkScryMark(ctx) {
  const { sourceActor, mech, label, options, combined } = ctx;
  if (combined || mech.effectType !== "temporary" || !(mech.effects ?? []).some(e => e?.target === "scry")) return null;
  const target = options.targetActor ?? null;
  if (!target) return null;
  const refusal = scryRefusal(sourceActor, target);
  if (refusal) {
    ui.notifications?.warn(`${label}: ${refusal}. Nada foi gasto.`);
    return stopUse(null);
  }
  return null;
}

/**
 * O Custo (com Marca, Preparo e Mana variável): devolve `{ cost, paid, investRatio, overdraw, viaMark, markFactor,
 * investConfig, preparing, prepByReserve }` ou `{ stop: true, value }`. Define `timers.ratio` ao fim, como antes.
 */
async function resolveCostAndInvestment(ctx) {
  const { sourceActor, mech, label, options, timers, combined } = ctx;
  // Numa campanha sem pool de Mana/Energia (setting `energyPoolEnabled`), Personagem/Criatura
  // não paga Custo nenhum — a Habilidade continua funcionando, o recurso é que não existe.
  // Nave/Veículo ignora esse desligamento: o Grid de Energia é um sistema à parte.
  const chargesEnergy = isShipLike(sourceActor) || isEnergyPoolEnabled();
  // O Custo escrito na Skill é o do nível 1; o ciclo de nível vai descontando dele (ver
  // skillLevelBonuses em config.js). Sub-Skill usa o nível dela própria, não o da Skill-mãe.
  const cost = chargesEnergy ? effectiveSkillCost(mech.cost, mech) : 0;

  // Mana variável: quem usa escolhe quanto investir (sem teto; mínimo nas Regras da Mesa), e a
  // força da Skill segue `manaInvestmentPower`. Só pra quem paga com Mana (Nave paga com a Bateria).
  // Pela Marca (H4): o Custo pago é multiplicado por (distância ÷ alcance)², inclusive o investido, as
  // parcelas de um Preparo e a manutenção de uma Ativa (o fator fica guardado ao ligar, como o investimento).
  const viaMark = options.viaMark && rangeChecksActive() ? options.viaMark : null;
  const markFactor = viaMark ? Math.max(1, Number(viaMark.factor) || 1) : 1;
  // Afinidade (1.137.0): a Mana paga com o elemento sai com desconto, DEPOIS do desconto de nível e da Marca. `paidFull` é o
  // mesmo custo sem o desconto: a força do investimento, a Antimagia, o peso na Mente e a Reserva da placa seguem nele.
  const affinity = chargesEnergy && !isShipLike(sourceActor) ? skillAffinity(sourceActor, mech, { combined }) : null;
  const pay = amount => payWith(affinity, amount);
  let paidFull = options.prepaid ? cost : markedCost(cost, markFactor);
  let paid = options.prepaid ? cost : pay(paidFull);
  let investRatio = 1;
  let overdraw = null;
  const investConfig = getManaInvestConfig();
  const canInvest = cost > 0 && !isShipLike(sourceActor);
  // Acelerado (8e.2): com reserva de tempo que cubra o Preparo, a Skill sai na hora pagando o Custo inteiro.
  const prepByReserve = Number(mech.prepTurns) > 0 && !options.prepaid && !combined && !options.borrowedSkill && inStartedCombat(sourceActor) ? prepCoveredByReserve(sourceActor, mech.prepTurns) : 0;
  const preparing = Number(mech.prepTurns) > 0 && !options.prepaid && !combined && inStartedCombat(sourceActor) && !prepByReserve;
  if (options.prepaid) {
    // Disparo de um Preparo (H3): o Custo já foi pago, parte por turno; só a força do investimento vale.
    paid = 0;
    paidFull = 0;
    investRatio = Number(options.prepaid.ratio) || 1;
  } else if (canInvest && (mech.variableMana || options.manaInvested != null)) {
    // Investir (C2): o Custo é o piso (a Mana variável tem o mínimo dela); o teto é 2× a Mana máxima.
    // Passar da Mana que se tem pede confirmação e vira d100 + Inconsciente depois do efeito.
    const available = currentEnergyValue(sourceActor);
    const maxEnergy = Number(sourceActor.system.attributes?.energy?.max) || 0;
    const ceiling = Math.max(investCeiling(maxEnergy), Math.floor(available));
    const minimum = mech.variableMana ? Math.max(1, Math.ceil((cost * investConfig.minPercent) / 100)) : cost;
    if (mech.variableMana && available < pay(markedCost(minimum, markFactor))) {
      // O aviso mostra o custo sem desconto: o jogador não vê a afinidade (1.137.0).
      await warnInsufficientEnergy(sourceActor, label, markedCost(minimum, markFactor));
      return stopUse(null);
    }
    let invested =
      options.manaInvested ??
      (await promptManaInvestment({
        label,
        cost,
        available,
        ceiling,
        minimum,
        exponent: investConfig.exponent,
        energyLabel: getEnergyLabelForActor(sourceActor)
      }));
    if (invested == null) return stopUse(null);
    invested = Math.min(ceiling, Math.max(minimum, Math.round(Number(invested)) || minimum));
    // O que realmente sai da Mana (com a Marca) é que conta para passar do que se tem.
    const spendFull = markedCost(invested, markFactor);
    const spend = pay(spendFull);
    const over = overdrawInfo({ invested: spend, current: available, max: maxEnergy });
    if (over.over) {
      if (preparing) {
        ui.notifications?.warn(`${label} tem Preparo: o Custo é pago aos poucos e não passa do que você tem de ${getEnergyLabelForActor(sourceActor)}.`);
        return stopUse(null);
      }
      if (!(await confirmOverdraw({ label, invested: spend, current: available, percent: over.percent, energyLabel: getEnergyLabelForActor(sourceActor) }))) return stopUse(null);
      overdraw = { ...over, invested: spend, current: available, max: maxEnergy };
    }
    paid = spend;
    paidFull = spendFull;
    investRatio = invested / cost;
  }
  timers.ratio = investRatio;
  return { cost, paid, paidFull, affinity, investRatio, overdraw, viaMark, markFactor, investConfig, preparing, prepByReserve };
}

/**
 * Habilidade de um programa instalado numa placa (Lote 9): o Custo sai da Reserva da placa, não da Mana. Placa
 * tecnomágica sem Reserva suficiente gasta o resto dela e paga a diferença em Mana (que segue o caminho normal);
 * placa tecnológica sem Reserva, desligada, danificada ou suprimida bloqueia o uso. Roda antes do Preparo e do
 * pagamento de energia; `ctx.paid` passa a ser só o que falta pagar em Mana. O Desfazer uso devolve a Reserva
 * (o campo `system.device.reserve` entra na fotografia).
 */
async function payDeviceReserve(ctx) {
  if (ctx.options.prepaid) return null;
  const { planDevicePayment } = await import("../economy/devices.js");
  // A Reserva paga o custo SEM o desconto de afinidade; só a Mana que sobra (placa tecnomágica ou Foco arcano) leva o desconto.
  const plan = planDevicePayment(ctx.sourceActor, ctx.skill, ctx.paidFull ?? ctx.paid);
  if (!plan) return null;
  if (!plan.ok) return stopUse(null);
  const manaDue = payWith(ctx.affinity, plan.manaCost);
  if (manaDue > 0 && !ctx.overdraw && currentEnergyValue(ctx.sourceActor) < manaDue) {
    await warnInsufficientEnergy(ctx.sourceActor, ctx.label, plan.manaCost);
    return stopUse(null);
  }
  // A Reserva só é gravada quando o uso passa pelos outros passos (Preparo, Reverter, Custo): se um deles
  // parar o uso, nada foi gasto. `commitDevicePayment` sai em `payUseCost` ou no começo do Preparo.
  ctx.devicePlan = plan;
  ctx.paid = manaDue;
  return null;
}

/** Grava a Reserva da placa planejada em `payDeviceReserve` (uma vez só). */
async function commitDeviceIfPlanned(ctx) {
  if (!ctx.devicePlan) return;
  const plan = ctx.devicePlan;
  ctx.devicePlan = null;
  const { commitDevicePayment } = await import("../economy/devices.js");
  await commitDevicePayment(plan);
}

/** Preparo (H3): paga só a 1ª parte, guarda o uso e acaba (o disparo vem nos turnos seguintes). */
async function startPreparationIfNeeded(ctx) {
  const { sourceActor, skill, mech, label, options, timers, paid, investRatio } = ctx;
  if (!ctx.preparing) return null;
  // Preparo (H3): o Custo todo (com o investimento) é dividido em N partes; a 1ª sai agora, as outras no
  // começo de cada turno de preparo (preparation.js). Alvo e área já foram escolhidos e ficam guardados.
  const payments = preparationPayments(paid, mech.prepTurns);
  const current = currentEnergyValue(sourceActor);
  // Dentro de um campo: o extra da Manipulação (sobre o Custo todo) sai agora, junto da 1ª parte.
  const prepGate = fieldGate(sourceActor, mech, { baseCost: ctx.paidFull ?? paid });
  const firstDue = payments[0] + prepGate.extra;
  if (firstDue > 0 && current < firstDue) {
    await warnInsufficientEnergy(sourceActor, label, preparationPayments(ctx.paidFull ?? paid, mech.prepTurns)[0] + prepGate.extra);
    return stopUse(null);
  }
  if (firstDue > 0) await sourceActor.update({ [energyValuePath(sourceActor)]: current - firstDue });
  await commitDeviceIfPlanned(ctx);
  await commitMindIfCounted(ctx);
  await noteAffinityUse(ctx);
  if (prepGate.resisted) await creditManipulation(prepGate.skill);
  // Invasão com Preparo (upload, sessão 16): o minigame é jogado AGORA, no cliente de quem usa. O disparo do Preparo roda
  // no Mestre designado no começo do turno e não pode abrir a janela na tela dele. Falhou: o upload nem começa (a 1ª parte
  // do Custo já saiu, como numa falha comum). Deu certo: o disparo leva `invasionPassed` e pula o minigame.
  let prepOptions = options;
  if (ctx.invasionPlan) {
    const { playInvasion } = await import("../invasion/invasion.js");
    const outcome = await playInvasion(ctx.invasionPlan);
    ctx.invasionOutcome = outcome;
    if (!outcome.success) return stopUse(true);
    prepOptions = { ...options, invasionPassed: true };
  }
  await startPreparation({ actor: sourceActor, skill, subSkillIndex: options.subSkillIndex ?? null, payments, investRatio, options: packUseOptions(prepOptions), turns: Number(mech.prepTurns) || 0 });
  timers.skip = true;
  const energyName = escapeHtml(getEnergyLabelForActor(sourceActor));
  // O card é público: mostra o Custo e as partes SEM o desconto de afinidade (o jogador não vê a afinidade, 1.137.0).
  const shownPaid = ctx.paidFull ?? paid;
  const shownPayments = shownPaid === paid ? payments : preparationPayments(shownPaid, mech.prepTurns);
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: sourceActor }),
    content: `<p><strong>${escapeHtml(sourceActor.name)}</strong> começou a preparar <strong>${escapeHtml(label)}</strong> — pronta em ${mech.prepTurns} rodada(s)${shownPaid > 0 ? `; o Custo (${shownPaid} ${energyName}) sai em ${shownPayments.length} parte(s): ${shownPayments.join(" + ")}` : ""}.</p>`
  });
  return stopUse(true);
}

/** Reverter (8e.8): alvos ligados por vínculo (Nomeação, Pacto) custam o custo da Skill por parceiro: sem energia para todos, nada se paga. */
async function checkRewindEnergy(ctx) {
  const { sourceActor, mech, label, options, paid } = ctx;
  const rewindNeed = !options.prepaid ? rewindEnergyShortfall(sourceActor, mech, options.targetActor ? [options.targetActor] : options.targetActors ?? [], paid) : 0;
  if (rewindNeed > 0) {
    await warnInsufficientEnergy(sourceActor, label, rewindNeed);
    return stopUse(null);
  }
  return null;
}

/** Desconta a energia (com o extra do campo) e a reserva de tempo do Preparo adiantado; guarda o Overdraw no `timers`. */
async function payUseCost(ctx) {
  const { sourceActor, mech, label, timers, paid, overdraw, prepByReserve } = ctx;
  // Dentro de um campo, com Manipulação a curva pede um extra sobre o que se paga (0 fora de campo).
  const hold = fieldGate(sourceActor, mech, { baseCost: ctx.paidFull ?? paid });
  if (paid + hold.extra > 0) {
    const current = currentEnergyValue(sourceActor);
    if (!overdraw && current < paid + hold.extra) {
      await warnInsufficientEnergy(sourceActor, label, (ctx.paidFull ?? paid) + hold.extra);
      return stopUse(null);
    }
    await sourceActor.update({ [energyValuePath(sourceActor)]: Math.max(0, current - paid - hold.extra) });
    timers.overdraw = overdraw;
  }
  await commitDeviceIfPlanned(ctx);
  await commitMindIfCounted(ctx);
  await noteAffinityUse(ctx);
  if (hold.resisted) {
    await creditManipulation(hold.skill);
    if (hold.extra > 0) await postAntimagicPaid(sourceActor, label, ` — Manipulação no campo: +${hold.extra} ${getEnergyLabelForActor(sourceActor)}`);
  }
  if (prepByReserve) {
    await spendReserve(sourceActor, prepByReserve);
    await noteReservePrep(sourceActor, label, prepByReserve);
  }
  return null;
}

/**
 * Afinidade (1.137.0), depois de pagar com Mana: o uso soma o crescimento do elemento (uma vez por uso, só quem pagou) e, com
 * desconto, o Mestre recebe a linha "afinidade Fogo 18% → −3%". O circuito põe essa linha no card dele (cast.js).
 */
async function noteAffinityUse(ctx) {
  const { sourceActor, mech, label, skill, options } = ctx;
  if (!(ctx.paid > 0) || options.prepaid) return;
  await growAffinityAfterUse(sourceActor, mech, { combined: ctx.combined });
  if (ctx.affinity && !skill?.flags?.[SYSTEM_ID]?.circuit) await postAffinityLine(sourceActor, label, ctx.affinity);
}

/** Liga a Ativa (guardando investimento, Marca e alvo) e, se emprestada, diz de quem é a Skill. */
async function activateAndAnnounce(ctx) {
  const { sourceActor, skill, mech, label, options, investRatio, markFactor } = ctx;
  if (mech.hasUpkeep) {
    // A razão investida fica guardada: o Custo por rodada é cobrado vezes ela enquanto ligada.
    // O alvo escolhido fica guardado (desliga se ele cair; quem entra na bolha é comparado com ele).
    const activeTargetUuid = mech.endsWhenTargetFalls || mech.intruderRule ? options.targetActor?.uuid ?? "" : "";
    await skill.update(skillStateUpdate(skill, options.subSkillIndex, { active: true, investRatio: investRatio, markFactor, activeTargetUuid }));
  }
  // Skill emprestada (7a): uma linha diz de quem é a Skill (o card do uso, para o Desfazer, é o mesmo).
  if (options.borrowedSkill) {
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: sourceActor }),
      content: `<p><strong>${escapeHtml(sourceActor.name)}</strong> usa <strong>${escapeHtml(label)}</strong> ${escapeHtml(borrowedVia(options.borrowedVia, skill))}.</p>`
    });
  }
}

/** A mecânica com a força resolvida (`investPower`, `paidCost`, `fieldGated`, `viaMark`), pronta para disparar. */
async function resolveUsePower(ctx) {
  const { sourceActor, label, options, investRatio, markFactor, cost, paid, viaMark, investConfig, manaDensity } = ctx;
  let { mech } = ctx;
  // Daqui pra frente a Skill carrega a força do investimento (dano, Efeitos, Vida de Estrutura).
  // Tecnomágico (mágico E tecnológico) sai mais forte (Regras da Mesa).
  const technomagic = technomagicFactor(isMagicUse(mech, sourceActor), isTechUse(mech, sourceActor), getTechnomagicPower());
  let investPower = manaInvestmentPower(investRatio, investConfig.exponent) * manaDensity * technomagic;
  // Magia enfraquecida (8c.2): efeitos no próprio usuário sorteiam, a cada uso mágico, se a força sai menor.
  if (isMagicUse(mech, sourceActor) && !isShipLike(sourceActor)) {
    const dampened = await rollMagicDampen(sourceActor);
    if (dampened.factor !== 1) {
      investPower *= dampened.factor;
      await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor: sourceActor }), content: `<p><strong>${escapeHtml(sourceActor.name)}</strong>: <strong>${escapeHtml(label)}</strong> ${escapeHtml(dampenLine(dampened))}.</p>` });
    }
  }
  if (manaDensity > 1) ui.notifications?.info(`Mana densa aqui (×${manaDensity}): ${label} sai com essa força.`);
  // `paidCost`: o Custo realmente pago (com o investimento), base do extra de Antimagia. `fieldGated`:
  // o portão do campo já foi passado (chargeAntimagic não cobra de novo quem usa de dentro).
  const paidCost = options.prepaid ? markedCost(cost * investRatio, markFactor) : ctx.paidFull ?? paid;
  // `viaMark`: de onde o uso sai (Estruturas no caminho e campos de antimagia contam a partir do Marcado).
  mech = { ...(typeof mech.toObject === "function" ? mech.toObject() : mech), investPower, paidCost, fieldGated: true, viaMark };
  return mech;
}

/**
 * A mecânica já paga e com a força resolvida (`mech.investPower`): dispara o que ela faz. Fica à parte para a
 * Combinada rodar o mesmo caminho em cada parte, com a Skill-mãe como dona (`options.subSkillIndex` nulo).
 */
async function dispatchMechanic({ sourceActor, skill, skillId, mech, label, options, viaMark }) {
  // Dispara e esquece — nunca aguardado, a animação não deve atrasar a mecânica/chat. Dano em alvo
  // único toca a animação dentro de `rollSkillDamage`, que sabe se uma Estrutura segurou o golpe
  // (a animação para na parede) e se sobrou dano pra seguir até o alvo.
  // Rerrolar (8d.2): a Skill já foi paga; refaz a rolagem do card escolhido.
  if (mech.effectType === "reroll") return performReroll(sourceActor, skill, mech, label, options);

  const damagesOneTarget = mech.effectType === "damage" && mech.targetType !== "emission" && mech.targetType !== "zone" && !isStructureMechanic(mech);
  if (!damagesOneTarget) playSkillAnimation(sourceActor, mech, { targetActor: options.targetActor ?? options.targetActors?.[0] ?? null });

  if (mech.effectType === "form") {
    // Forma (H5): a Skill já ficou ligada acima; o Mestre cria a ficha temporária e troca os Tokens.
    const outcome = await requestTransform(sourceActor, skillId, options.subSkillIndex ?? null);
    if (!outcome.ok) {
      // Não transformou: desliga a Skill (o Custo pago não volta; o uso deu errado, não foi desfeito).
      await skill.update(skillStateUpdate(skill, options.subSkillIndex, { active: false }));
      return false;
    }
    await grantSkillUseXp(skill, [{ flat: true }]);
    return true;
  }

  if (mech.effectType === "analysis" || mech.effectType === "predation") {
    // Análise e Predação (7b): sempre num alvo único. Antimagia (mágica) e PEM (tecnológica) cobram ou anulam como num Efeito.
    const target = options.targetActor ?? null;
    if (!target) {
      ui.notifications?.warn(`${label} precisa de um alvo.`);
      return false;
    }
    const am = await chargeAntimagic(sourceActor, mech, [target], { origin: viaMark?.origin ?? null });
    if (am.nulled.has(target.uuid)) return postAntimagicNulled(sourceActor, label, am.note);
    await postAntimagicPaid(sourceActor, label, am.note);
    return mech.effectType === "analysis"
      ? useAnalysis(sourceActor, skill, mech, label, target)
      : usePredation(sourceActor, skill, mech, label, target, { bypass: Boolean(options.predationBypass), subSkillIndex: options.subSkillIndex ?? null });
  }

  if (isStructureMechanic(mech)) {
    // Estrutura: a Skill ergue parede/bloco no mapa (ver structures.js). Sem mapa, só o cartão.
    // Antimagia (campo ou Selo): lançar uma Estrutura mágica para dentro ou através dele cobra o
    // extra, ou anula — a checagem é nos pontos onde ela nasceria e na linha de quem lança.
    const am = await chargeAntimagic(sourceActor, mech, placementTargets(options.structurePlacement?.points), { origin: viaMark?.origin ?? null });
    if (am.nulled.size) return postAntimagicNulled(sourceActor, label, am.note);
    await postAntimagicPaid(sourceActor, label, am.note);
    // XP por uso: o fixo ao erguer; o dano que ela segurar conta depois (hitStructure).
    const raised = await requestStructure({
      sourceActor,
      skillId,
      subSkillIndex: options.subSkillIndex ?? null,
      structureId: mech.structureId,
      placement: options.structurePlacement ?? null,
      untilDeactivated: mech.hasUpkeep,
      label,
      power: mech.investPower ?? 1
    });
    if (raised) await grantSkillUseXp(skill, [{ flat: true }]);
    return raised;
  }

  if (mech.targetType === "zone") {
    // Zona: nada é aplicado agora — o efeito só cai em quem estiver DENTRO dela no início do
    // próprio turno (ver `tickZonesForCombatant`). Aqui só nasce a área na cena.
    if (!options.zonePlacement) return null;
    const zoneArea = options.zonePlacement.area;
    const am = await chargeAntimagic(sourceActor, mech, placementTargets(zoneArea ? [{ x: zoneArea.x, y: zoneArea.y }] : []), { origin: viaMark?.origin ?? null });
    if (am.nulled.size) return postAntimagicNulled(sourceActor, label, am.note);
    await postAntimagicPaid(sourceActor, label, am.note);
    const created = await createZone(options.zonePlacement, {
      sourceActor,
      skillId,
      subSkillIndex: options.subSkillIndex ?? null,
      // Parte de uma Combinada (sessão 11): a Zona fica presa à Skill-mãe (`subSkillIndex` nulo), mas o Mestre
      // lê "Escurece o mapa" e o tamanho na Sub-Skill desta parte.
      combinedPartIndex: Number.isInteger(mech.combinedPartIndex) ? mech.combinedPartIndex : null,
      label,
      rounds: mech.zoneRounds,
      untilDeactivated: mech.hasUpkeep
    });
    // Sem Mestre ou recusada: o aviso já saiu em createZone; não anuncia uma Zona que não existe.
    if (!created) return false;
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor: sourceActor }),
      content: `<p><strong>${escapeHtml(sourceActor.name)}</strong> criou a zona <strong>${escapeHtml(label)}</strong> (${mech.hasUpkeep ? "até desativar" : `${mech.zoneRounds} rodada(s)`}) — afeta quem permanecer nela no início do próprio turno.</p>`
    });
    // XP por uso: o fixo ao criar; o que ela fizer em cada turno conta depois (tickZonesForCombatant).
    await grantSkillUseXp(skill, [{ flat: true }]);
    return true;
  }

  const isEmission = mech.targetType === "emission";
  // Concentração (1.119.0): numa Emissão, o nível EFETIVO do tamanho escolhido vale para o dano, a cura e os efeitos
  // desta área (Poder do nível; o alcance da Antimagia). O custo já foi pago pelo nível real.
  const areaLevel = isEmission ? Number(options.targetActors?.effectiveLevel) || 0 : 0;
  if (areaLevel > 0 && areaLevel !== mech.level) mech = { ...plainMech(mech), level: areaLevel };

  if (mech.effectType === "damage" || mech.effectType === "temporary") return fireStrikes({ sourceActor, skill, mech, label, options, isEmission });

  const upkeepNote = mech.hasUpkeep
    ? ` (ativada — drena ${effectiveSkillCost(mech.upkeepCost, mech)} de ${escapeHtml(getEnergyLabelForActor(sourceActor))} por rodada)`
    : "";
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: sourceActor }),
    content: `<p><strong>${escapeHtml(sourceActor.name)}</strong> usou <strong>${escapeHtml(label)}</strong>${upkeepNote}.</p>`
  });
  return true;
}

/**
 * Golpes N (1.123.0): o dano ou os efeitos saem `strikes` vezes no mesmo uso, sem pagar de novo (cada golpe é uma rolagem e um
 * card). Com a corrente "Saltar entre alvos", depois de cada golpe cada alvo até X m do último rola a chance e o raio salta
 * para o mais perto que passou; se ninguém passou, a corrente para. Sem corrente (ou numa área), os golpes caem no mesmo alvo.
 * Espaço (Saltar/Trocar) não repete: o teleporte é um só. Devolve o primeiro resultado (o que a Recarga e o XP leem).
 */
async function fireStrikes({ sourceActor, skill, mech, label, options, isEmission }) {
  const spatial = mech.effectType === "temporary" && spaceEntriesOf(mech).length > 0;
  const total = spatial ? 1 : strikeCount(mech);
  const chain = !isEmission && hasChain(mech) && options.targetActor && mech.targetType !== "self";
  const results = [];
  let target = options.targetActor ?? null;
  for (let strike = 1; strike <= total; strike++) {
    const strikeOptions = strike === 1 ? options : { ...options, targetActor: target, noAim: true, spacePlan: undefined };
    const result = await fireOnce({ sourceActor, skill, mech, label: total > 1 ? `${label} (golpe ${strike}/${total})` : label, options: strikeOptions, isEmission });
    results.push(result);
    if (strike < total && chain) {
      const next = await nextChainTarget(sourceActor, skill, mech, target);
      if (!next) {
        await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor: sourceActor }), content: `<p><strong>${escapeHtml(label)}</strong>: a corrente parou depois do golpe ${strike} (ninguém no raio passou na chance).</p>` });
        break;
      }
      target = next;
    }
  }
  return results.find(r => r) ?? results[0] ?? null;
}

/** Um golpe: a rolagem de dano (alvo único ou área) ou os efeitos (alvo ou área), com o XP por uso e a Maestria. */
async function fireOnce({ sourceActor, skill, mech, label, options, isEmission }) {
  if (mech.effectType === "damage") {
    // Dano que também aplica Efeitos (1.132.0): o plano vai no card de cada alvo e os Efeitos caem no Aplicar (ver hit-effects.js).
    const plan = hitEffectsPlan(mech, { sourceUuid: skill.uuid, subSkillIndex: options.subSkillIndex ?? null, partIndex: Number.isInteger(mech.combinedPartIndex) ? mech.combinedPartIndex : null, casterUuid: sourceActor.uuid });
    const rolling = plan ? { ...plainMech(mech), hitEffects: plan } : mech;
    const result = isEmission
      ? await rollSkillDamageArea(sourceActor, rolling, label, options.targetActors ?? [], options.rollOptions ?? null)
      : await rollSkillDamage(sourceActor, rolling, label, options.targetActor ?? null, options.rollOptions ?? null, { aim: !options.prepaid && !options.noAim });
    await grantSkillUseXp(skill, damageXpMeasures(result, options.targetActor));
    // Golpe de arma (H6): a Maestria do tipo ganha a fatia dela (ou a prática conta).
    await afterSkillStrike(sourceActor, mech, result, options.targetActor ?? null);
    return result;
  }
  // Espaço (8f): o plano escolhido antes do Custo viaja na mecânica até applySkillEffects.
  if (options.spacePlan) mech = { ...(typeof mech.toObject === "function" ? mech.toObject() : mech), spacePlan: options.spacePlan };
  return isEmission
    ? applySkillEffectsArea(sourceActor, skill, mech, label, options.targetActors ?? [], options.subSkillIndex ?? null)
    : applySkillEffects(sourceActor, skill, mech, label, options.targetActor ?? sourceActor, options.subSkillIndex ?? null);
}

/**
 * O próximo alvo da corrente: cada Token vivo até o raio do último alvo (menos quem usa) rola a chance; vence o mais perto
 * que passou. Sem mapa, ninguém. Mostra uma linha no chat com quem foi.
 */
async function nextChainTarget(sourceActor, skill, mech, last) {
  if (!canvas?.ready || !last) return null;
  const lastToken = actorToken(last);
  if (!lastToken) return null;
  const neighbors = [];
  for (const token of canvas.tokens?.placeables ?? []) {
    const actor = token.actor;
    if (!actor || token.document?.hidden || actor.type !== "character" || isDead(actor) || sameActor(actor, sourceActor)) continue;
    neighbors.push({ uuid: actor.uuid, actor, distance: token === lastToken ? 0 : measureTokenDistance(lastToken, token) });
  }
  const chance = chainChance(mech, chanceBonusOf(mech.chanceBonus, "chain"));
  const step = chainStep(neighbors, { lastUuid: last.uuid, radius: chainRadius(mech), chance, allowRepeat: Boolean(mech.chainRepeat), roll: c => rollChance(c, Math.random, luckOf(sourceActor, "chances")) });
  const picked = neighbors.find(n => n.uuid === step.picked)?.actor ?? null;
  if (picked) await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor: sourceActor }), content: `<p>Corrente: de <strong>${escapeHtml(last.name)}</strong> salta para <strong>${escapeHtml(picked.name)}</strong> (${chance}% por alvo, ${step.passed.length} de ${step.tried} passaram).</p>` });
  return picked;
}

/**
 * Magia enfraquecida (8c.2): os efeitos "magicDampen" ativos em quem usa (postos por qualquer um) sorteiam, a
 * cada uso mágico, se a força sai menor. Devolve o fator (1 = nada pegou) e o que pegou, para a linha do chat.
 */
async function rollMagicDampen(actor) {
  const dampens = (actor?.effects ?? [])
    .filter(e => !e.disabled && e.flags?.[SYSTEM_ID]?.magicDampen)
    .map(e => e.flags[SYSTEM_ID].magicDampen);
  if (!dampens.length) return { factor: 1, applied: [], missed: 0 };
  const rolls = [];
  for (const d of dampens) rolls.push(Number(d.chance) >= 100 ? 1 : (await new Roll("1d100").evaluate()).total);
  let next = 0;
  return resolveMagicDampen(dampens, () => rolls[next++] ?? 100);
}

/**
 * Combinada (8c.2): a Skill-mãe já pagou (Custo, Ativa, investimento) e já está ligada; agora cada Sub-Skill
 * dispara em ordem, nos mesmos alvos escolhidos uma vez (`options.combined.parts[i]`: a área já resolvida, a
 * colocação da Zona ou da Estrutura). As partes rodam com `subSkillIndex` nulo: o que elas prendem fica
 * ancorado à Skill-mãe, e desligá-la solta tudo.
 */
async function runCombinedParts({ sourceActor, skill, skillId, parentMech, label, options, viaMark, investPower }) {
  const parts = skill.system.subSkills ?? [];
  const nature = { magic: isMagicUse(parentMech, sourceActor), tech: isTechUse(parentMech, sourceActor) };
  const plan = options.combined?.parts ?? {};
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: sourceActor }),
    content: `<p><strong>${escapeHtml(sourceActor.name)}</strong> usou <strong>${escapeHtml(label)}</strong> (${escapeHtml(combinedSentence(skill.system))}).</p>`
  });
  let any = false;
  // A XP por uso é uma só para a Skill-mãe (a da parte que mais rende), não uma por parte.
  await withXpBatch(skill, async setPart => {
  for (const [index, part] of parts.entries()) {
    setPart(index);
    const partMech = { ...combinedPartMech(skill.system, part, nature), investPower, paidCost: 0, fieldGated: true, viaMark, combinedPartIndex: index };
    const chosen = plan[index] ?? {};
    const { combined: _combined, ...baseOptions } = options;
    const partOptions = { ...baseOptions, subSkillIndex: null };
    if (isStructureMechanic(partMech)) partOptions.structurePlacement = chosen.structurePlacement ?? null;
    else if (partMech.targetType === "zone") partOptions.zonePlacement = chosen.zonePlacement ?? null;
    else if (partMech.targetType === "emission") partOptions.targetActors = chosen.targetActors ?? [];
    else if (partMech.targetType === "self") partOptions.targetActor = sourceActor;
    const partLabel = `${label} — ${part.name}`;
    try {
      const result = await dispatchMechanic({ sourceActor, skill, skillId, mech: partMech, label: partLabel, options: partOptions, viaMark });
      if (result) any = true;
    } catch (err) {
      reportError(`Falha na parte "${part.name}" de ${label}.`, err);
    }
  }
  });
  return any;
}

/**
 * Uso anulado pelo campo (nada foi aplicado): um aviso no chat. Devolve true: o uso já foi PAGO e
 * "saiu" (gasta o consumível e começa a Recarga) — só não chegou a ninguém.
 */
async function postAntimagicNulled(sourceActor, label, note) {
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: sourceActor }),
    content: `<p><strong>${escapeHtml(sourceActor.name)}</strong> usou <strong>${escapeHtml(label)}</strong>${escapeHtml(note)}.</p>`
  });
  return true;
}

/** Custo extra de antimagia pago: uma linha curta no chat (nada se perde, só custa mais). */
async function postAntimagicPaid(sourceActor, label, note) {
  if (!note) return;
  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: sourceActor }),
    content: `<p><strong>${escapeHtml(sourceActor.name)}</strong>: <strong>${escapeHtml(label)}</strong>${escapeHtml(note)}.</p>`
  });
}

/**
 * XP por uso de uma rolagem de dano: o dano final de cada alvo sobre a "Vida" dele (Nave: Escudo +
 * Casco + Integridade). Alvo único vem de `finalDamage`; área, de `hits`.
 */
export function damageXpMeasures(result, targetActor = null) {
  if (!result) return [];
  if (Array.isArray(result.hits)) return result.hits.filter(h => h.damage > 0).map(h => ({ value: h.damage, base: vitalBase(h.actor) }));
  return targetActor && result.finalDamage > 0 ? [{ value: result.finalDamage, base: vitalBase(targetActor) }] : [];
}

/** Entrada de Efeito que é cura de Vida (Periódico, valor positivo). */
function isHealEntry(entry) {
  if (entry?.target === "heal") return Number(entry.amount) > 0;
  return entry?.target === "hp" && Boolean(entry.periodic) && Number(entry.amount) > 0;
}

/** Condição cujo bloqueio de cura fica preso numa parte (Ferida Amaldiçoada). */
function blocksPartEntry(entry, conditions = getActiveStatusConditions()) {
  return conditions.find(c => c.id === entry?.conditionId)?.healBlock?.scope === "part";
}

/** A mecânica como objeto simples (o `system` de uma Skill é um DataModel). */
function plainMech(mech) {
  return typeof mech?.toObject === "function" ? mech.toObject() : { ...mech };
}

/** Põe na mecânica as escolhas feitas ao usar (parte focada da cura, parte do bloqueio). */
function withEffectChoices(mech, choices) {
  if (!choices?.focusPartId && !choices?.healBlockPartId) return mech;
  const conditions = getActiveStatusConditions();
  return { ...plainMech(mech), effects: applyEffectChoices(mech.effects, choices, { isHeal: isHealEntry, blocksPart: e => blocksPartEntry(e, conditions) }) };
}

/**
 * Aplica os Efeitos em cada alvo e devolve `[{actor, summary, applied}]` na ordem dos alvos.
 *
 * O Foundry só deixa um cliente gravar nos Atores de que é dono. Um jogador que põe Lentidão num
 * NPC, ou um buff no personagem de outro jogador, recebia "Falha ao usar a Habilidade" — às vezes
 * com metade aplicada. Os alvos que este cliente não grava vão num só pedido ao Mestre
 * (`applySkillEffects` no relay), que refaz a mecânica a partir da Skill do lado dele e aplica.
 * O mesmo modelo de dnd5e/Midi-QOL: quem tem a permissão grava.
 */
async function applyEffectsToTargets(skill, mech, label, targets, subSkillIndex, choices = {}, sourceActor = null) {
  // Reverter (8e.8) lê o anel de fotos, que só existe no navegador de um Mestre: quem não é Mestre pede ao Mestre, até em si mesmo.
  const rewinds = mechHasRewind(mech) && !game.user.isGM;
  const { local, remote } = splitByWriteAccess(targets, target => target.isOwner && !rewinds);
  const results = new Map();
  for (const target of local) results.set(target, { summary: await applyEffectsToActor(mech, label, skill, target, subSkillIndex), applied: true });

  if (remote.length) {
    const outcome = await runAsGm(
      "applySkillEffects",
      {
        sourceUuid: skill.uuid,
        subSkillIndex,
        ...(Number.isInteger(mech.combinedPartIndex) ? { partIndex: mech.combinedPartIndex } : {}),
        targetUuids: remote.map(t => t.uuid),
        investPower: mech.investPower ?? 1,
        // Skill emprestada (7a): quem usa não é dono da Skill; o Mestre confere o vínculo.
        ...(sourceActor && skill.parent && sourceActor.uuid !== skill.parent.uuid ? { borrowerUuid: sourceActor.uuid } : {}),
        ...choices
      },
      { reply: true, timeout: 15000 }
    );
    const failure = relayFailureMessage(outcome, `aplicar ${label} em ${remote.map(t => t.name).join(", ")}`);
    if (failure) ui.notifications?.warn(failure);
    const byUuid = new Map((Array.isArray(outcome.value?.results) ? outcome.value.results : []).map(r => [r?.uuid, r]));
    const waiting = outcome.reason === RELAY_REASONS.timeout;
    for (const target of remote) {
      const got = byUuid.get(target.uuid);
      const summary = got ? (Array.isArray(got.summary) ? got.summary.map(String) : []) : [waiting ? "pedido enviado ao Mestre (sem resposta)" : "não aplicado"];
      summary.xp = got && Array.isArray(got.xp) ? got.xp : [];
      results.set(target, { summary, applied: Boolean(got) || waiting });
    }
  }
  return targets.map(actor => ({ actor, ...results.get(actor) }));
}

export async function applySkillEffects(sourceActor, skill, mech, label, targetActor, subSkillIndex = null) {
  if (!(mech.effects ?? []).length) {
    ui.notifications?.warn("Essa skill não tem nenhum Efeito configurado.");
    return null;
  }

  // Antimagia: Efeito mágico (buff, cura, Escudo) para dentro ou através de um campo cobra o extra, ou anula.
  const am = await chargeAntimagic(sourceActor, mech, [targetActor], { origin: mech.viaMark?.origin ?? null });
  if (am.nulled.has(targetActor.uuid)) return postAntimagicNulled(sourceActor, label, am.note);

  // Cura com Ferimentos por parte: quem usa pode focar numa parte (ela enche primeiro).
  const { promptHealFocus, promptTargetBodyPart } = await import("../species/anatomy.js");
  const focus = await promptHealFocus(targetActor, mech);
  const choices = {};
  if (focus) choices.focusPartId = focus.id;
  // Condição "Impede cura" presa na parte atingida (Ferida Amaldiçoada): quem usa escolhe a parte.
  if ((mech.effects ?? []).some(e => blocksPartEntry(e))) {
    const part = await promptTargetBodyPart(targetActor);
    if (part) choices.healBlockPartId = part.id;
  }
  const effective = withEffectChoices(mech, choices);
  const [{ summary, applied }] = await applyEffectsToTargets(skill, effective, label, [targetActor], subSkillIndex, choices, sourceActor);
  // Sem Mestre para aplicar num alvo alheio: o aviso já saiu, e não se anuncia o que não aconteceu.
  if (!applied) return false;
  // Empurrar/Puxar (J1): quem usou pede ao Mestre; o que aconteceu entra no mesmo card.
  const push = await runSkillPushes({ sourceActor, item: skill, mech: effective, label, subSkillIndex, targets: [targetActor], origin: pushOriginFor(sourceActor, effective) });
  summary.push(...push.lines);
  summary.xp = [...(summary.xp ?? []), ...Array.from({ length: Math.min(push.moved, 5) }, () => ({ flat: true }))];
  // Espaço (8f): Saltar e Trocar, pelo Mestre; a linha do que aconteceu entra no mesmo card.
  const space = await runSkillSpace({ sourceActor, item: skill, mech: effective, label, subSkillIndex, options: { targetActor } });
  summary.push(...space.lines);
  summary.xp.push(...Array.from({ length: Math.min(space.moved, 5) }, () => ({ flat: true })));
  // Cria superfície (8.2): no ponto do alvo, pelo Mestre; a XP é a fixa de um efeito de terreno.
  const surfaces = await runSkillSurfaces({ sourceActor, mech: effective, targets: [targetActor] });
  summary.push(...surfaces.lines);
  summary.xp.push(...Array.from({ length: Math.min(surfaces.created, 5) }, () => ({ flat: true })));
  await grantSkillUseXp(skill, summary.xp);

  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: sourceActor }),
    content: `<p><strong>${escapeHtml(sourceActor.name)}</strong> usou <strong>${escapeHtml(label)}</strong> em <strong>${escapeHtml(targetActor.name)}</strong>${focus ? ` (focando ${escapeHtml(focus.name)})` : ""}: ${summary.map(escapeHtml).join(", ")}${escapeHtml(am.note)}.</p>`
  });

  return true;
}

/**
 * Lado do Mestre do pedido `applySkillEffects` (ver `applyEffectsToTargets`). O pedido não é
 * confiável: a mecânica é refeita da Skill (ou do consumível) que está na ficha, quem pede tem de
 * ser dono dela, e do cliente só vêm os alvos, a força do investimento de Mana (limitada) e as
 * partes escolhidas. Devolve o resumo de cada alvo, para quem pediu postar o card e somar a XP.
 * @param {object} payload
 * @param {User} user - quem pediu (vem do servidor)
 */
export async function applySkillEffectsAsGm(payload, user) {
  const request = normalizeEffectRequest(payload);
  if (!request) return refuse(RELAY_REASONS.invalid);
  const origin = await fromUuid(request.sourceUuid);
  if (origin?.documentName !== "Item" || !origin.parent) return refuse(RELAY_REASONS.invalid);
  if (!user?.isGM && !origin.testUserPermission(user, "OWNER")) {
    // Skill emprestada (7a): quem pede é dono de QUEM USA, e o vínculo tem de valer e liberar esta Skill.
    const { borrowedRequestAllowed } = await import("./borrowed-skills.js");
    if (!(await borrowedRequestAllowed(payload?.borrowerUuid, origin, user))) return refuse(RELAY_REASONS.permission);
  }

  let mech;
  let label = origin.name;
  if (origin.type === "skill") {
    const found = skillMechFromOrigin(origin, request);
    if (!found) return refuse(RELAY_REASONS.invalid);
    ({ mech, label } = found);
  } else if (origin.system?.consumable?.enabled) {
    const { consumableMech } = await import("../economy/consumables.js");
    mech = consumableMech(origin);
  } else {
    return refuse(RELAY_REASONS.invalid);
  }
  if (mech.effectType !== "temporary") return refuse("isso não aplica Efeitos");

  mech = withEffectChoices({ ...plainMech(mech), investPower: request.investPower }, request);
  const results = [];
  for (const uuid of request.targetUuids) {
    const target = await fromUuid(uuid);
    if (target?.documentName !== "Actor") continue;
    const summary = await applyEffectsToActor(mech, label, origin, target, request.subSkillIndex);
    results.push({ uuid, summary: summary.map(String), xp: summary.xp ?? [] });
  }
  return { ok: true, value: { results } };
}

/**
 * Versão em Emissão (área) de `applySkillEffects`: aplica a mesma lista de `effects` em cada
 * Ator encontrado na área, numa única mensagem de chat consolidada.
 * @param {Actor} sourceActor
 * @param {Item} skill
 * @param {object} mech
 * @param {string} label
 * @param {Actor[]} targetActors
 */
export async function applySkillEffectsArea(sourceActor, skill, mech, label, targetActors, subSkillIndex = null) {
  if (!(mech.effects ?? []).length) {
    ui.notifications?.warn("Essa skill não tem nenhum Efeito configurado.");
    return null;
  }
  // Antimagia em Emissão também desfaz as Estruturas que a área toca, mesmo sem ninguém dentro.
  const area = targetActors.area ?? null;
  const dispelsStructures = Boolean(area) && (mech.effects ?? []).some(e => e.target === "antimagic" || (e.target === "emp" && isInterferenceEnabled()));
  // "Cria superfície" (8.2) também vale numa área vazia: o ponto onde a Emissão foi colocada.
  const placesSurface = Boolean(area) && surfaceEffectsOf(mech).length > 0;
  if (!targetActors.length && !dispelsStructures && !placesSurface) {
    ui.notifications?.warn("Nenhum alvo encontrado na área.");
    return null;
  }

  // Antimagia (campo ou Selo): paga o extra uma vez, ou anula os alvos sob ela.
  const am = await chargeAntimagic(sourceActor, mech, targetActors, { origin: targetActors.origin ?? null });
  const live = targetActors.filter(t => !am.nulled.has(t.uuid));
  const rows = targetActors.filter(t => am.nulled.has(t.uuid)).map(t => `<li><strong>${escapeHtml(t.name)}</strong>: anulado pela antimagia</li>`);
  if (targetActors.length && !live.length) return postAntimagicNulled(sourceActor, label, am.note);

  const results = live.length ? await applyEffectsToTargets(skill, mech, label, live, subSkillIndex, {}, sourceActor) : [];
  // Ninguém recebeu nada (todos alheios e sem Mestre): o aviso já saiu.
  if (live.length && !results.some(r => r.applied)) return false;
  const xp = [];
  for (const { actor: targetActor, summary } of results) {
    xp.push(...(summary.xp ?? []));
    rows.push(`<li><strong>${escapeHtml(targetActor.name)}</strong>: ${summary.map(escapeHtml).join(", ")}</li>`);
  }
  // Empurrar/Puxar (J1): cada alvo é empurrado a partir do centro da área (puxar = em direção a ele).
  if (live.length) {
    const push = await runSkillPushes({ sourceActor, item: skill, mech, label, subSkillIndex, targets: live, origin: pushOriginFor(sourceActor, mech, targetActors.origin ?? null) });
    for (const line of push.lines) rows.push(`<li>${escapeHtml(line)}</li>`);
    xp.push(...Array.from({ length: Math.min(push.moved, 5) }, () => ({ flat: true })));
  }
  // Cria superfície (8.2): uma vez, no centro da área (o ponto onde a Emissão foi colocada).
  if (live.length || targetActors.origin) {
    const surfaces = await runSkillSurfaces({ sourceActor, mech, targets: live, origin: targetActors.origin ?? null, area: Boolean(targetActors.origin) });
    for (const line of surfaces.lines) rows.push(`<li>${escapeHtml(line)}</li>`);
    xp.push(...Array.from({ length: Math.min(surfaces.created, 5) }, () => ({ flat: true })));
  }
  if (dispelsStructures) {
    const lines = await dispelStructuresInArea(skill, subSkillIndex, area);
    for (const line of lines) {
      rows.push(`<li>${escapeHtml(line)}</li>`);
      xp.push({ flat: true });
    }
  }
  await grantSkillUseXp(skill, xp);

  await ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: sourceActor }),
    content: `<p><strong>${escapeHtml(sourceActor.name)}</strong> usou <strong>${escapeHtml(label)}</strong> (Emissão) em ${live.length} alvo(s)${escapeHtml(am.note)}:</p><ul>${rows.join("")}</ul>`
  });

  return true;
}


// ---------------------------------------------------------------------------
// Ações do relay do Mestre (ver helpers/gm-relay.js). Juntadas em core/relay-actions.js.
// Todas recebem `(payload, user)`; `user` é dito pelo servidor, nunca pelo payload.
// ---------------------------------------------------------------------------
export const RELAY_HANDLERS = {
  /**
   * Aplica os Efeitos de uma Skill (ou consumível) em Atores que quem usou não possui — Lentidão
   * num NPC, buff no personagem de outro jogador. A mecânica é refeita da Skill do lado do Mestre
   * e quem pede tem de ser dono dela; ver applySkillEffectsAsGm em skill-effects.js.
   */
  async applySkillEffects(payload, user) {
    return applySkillEffectsAsGm(payload, user);
  }
};
