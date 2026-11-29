/**
 * Invasão — a leitura do estado, leve de propósito (só config, regras puras e a leitura das placas): o passo de uso de
 * Skill (`skills/skill-effects.js`) a importa sem puxar a janela do minigame nem os cards. Quem joga e quem posta é
 * `invasion/invasion.js`.
 */
import { SYSTEM_ID, isInvasionTechEnabled, isInvasionMagicEnabled, isInvasionEnabled, getFeatureOption } from "../core/config.js";
import { itemIsMagic, itemIsTech, skillIsMagic, skillIsTech, manipulationLevelOf } from "../core/magic-rules.js";
import { deviceSkillHost, deviceOf } from "../economy/device-state.js";
import { normalizeInvasion, invasionVersion, invasionFacts, versionEnabled } from "./invasion-rules.js";

/**
 * O programa de Invasão que concede esta Skill: `{host, uid, program, invasion, hostNature, version}` ou null (a
 * Skill não vem de um programa de Invasão). Lê a placa viva (o Item ou o implante instalado).
 */
export function invasionProgramOf(actor, skill) {
  if (!actor || skill?.parent?.uuid !== actor.uuid) return null;
  const found = deviceSkillHost(actor, skill, SYSTEM_ID);
  const program = found?.entry?.sourceItem?.system?.program;
  const invasion = normalizeInvasion(program?.invasion);
  if (!found || !program?.enabled || !invasion.enabled) return null;
  const hostNature = deviceOf(found.host)?.nature ?? "tech";
  return { host: found.host, uid: found.uid, program, invasion, hostNature, version: invasionVersion({ hostNature, target: invasion.target }) };
}

/** A versão (tech | magic) está ligada nas Regras da Mesa? */
export function invasionVersionOn(version) {
  return versionEnabled(version, { tech: isInvasionTechEnabled(), magic: isInvasionMagicEnabled() });
}

export { isInvasionEnabled };

/** Segundos de Preparo (upload) de uma Skill de Invasão, em rodadas; 0 se não é ou não tem. */
export function invasionPrepRounds(actor, skill) {
  return invasionProgramOf(actor, skill)?.invasion.prepRounds ?? 0;
}

/** Escala do tempo dos minigames (%) pelas Regras da Mesa. */
export function invasionTimePercent() {
  return Number(getFeatureOption("invasionTech", "invasionTimePercent")) || 100;
}

/** Rodadas do "deck travado" pelas Regras da Mesa. */
export function invasionLockRounds() {
  return Math.max(1, Math.floor(Number(getFeatureOption("invasionTech", "invasionLockRounds")) || 2));
}

/**
 * Contagens do que o Ator tem, para `invasionFacts` (puro): Nave/Veículo, Itens de tecnologia equipados, implantes,
 * próteses, Skills tecnológicas, Traço mecânico e o lado mágico (Skills, Itens equipados e implantes mágicos).
 */
export function invasionFactCounts(actor, { traits = [] } = {}) {
  const counts = { ship: false, techItems: 0, techMods: 0, prostheses: 0, techSkills: 0, mechanicalTrait: false, magicSkills: 0, magicItems: 0, magicMods: 0 };
  if (!actor) return counts;
  counts.ship = actor.type === "starship" || actor.type === "vehicle";
  counts.mechanicalTrait = traits.includes("mechanical");
  for (const item of actor.items ?? []) {
    if (item.type === "skill") {
      if (skillIsTech(item.system, actor) && item.system.isTech === true) counts.techSkills++;
      // Skill mágica: marcada à mão, ou (sem marca) que gasta energia/mantém Ativa; Resistência e passivo sem custo não contam.
      const sys = item.system;
      if (skillIsMagic(sys) && (sys.isMagic === true || (typeof sys.isMagic !== "boolean" && ((Number(sys.cost) || 0) > 0 || sys.hasUpkeep)))) counts.magicSkills++;
    } else if (item.type === "item" && item.system.equipped) {
      if (itemIsTech(item.system)) counts.techItems++;
      if (itemIsMagic(item.system)) counts.magicItems++;
    } else if (item.type === "body_part") {
      if (item.system.isProsthetic) counts.prostheses++;
      for (const mod of item.system.installedMods ?? []) {
        if (mod?.tech) counts.techMods++;
        if (mod?.magic) counts.magicMods++;
      }
    }
  }
  return counts;
}

/** `invasionFacts` do Ator (lê a ficha). */
export function invasionFactsOf(actor, traits = []) {
  return invasionFacts(invasionFactCounts(actor, { traits }));
}

/**
 * A defesa de um Ator contra a versão: Firewall (tecnológica) ou Proteção arcana (mágica), já com os bônus. Nave/Veículo:
 * o campo `system.firewall` (a base que o Mestre define na aba Sistemas); contra a versão mágica, 0.
 */
export function invasionDefenseOf(actor, version) {
  if (actor?.type === "starship" || actor?.type === "vehicle") {
    return version === "magic" ? 0 : Math.max(0, Math.floor(Number(actor.system?.firewall) || 0));
  }
  const entry = actor?.system?.invasionDefense?.[version === "magic" ? "arcane" : "firewall"];
  return Math.max(0, Math.floor(Number(entry?.total) || 0));
}

/** Nível de Manipulação de Mana de quem invade (a Skill mais alta com a marca de Manipulação; a concedida conta). */
export function invaderManipulationLevel(actor) {
  return manipulationLevelOf((actor?.items ?? []).filter(i => i.type === "skill").map(i => i.system));
}
