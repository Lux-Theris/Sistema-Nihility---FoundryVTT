/**
 * "Regras desta mesa" (backlog L6; canvas "Ferramentas da Mesa", prancha 3): lê o que está ligado
 * e os números deste mundo e cria (ou atualiza) o Diário "Regras desta mesa", com os jogadores
 * como Observador. As páginas geradas levam o flag `tableRulesPage` e são reescritas a cada
 * "Atualizar"; a página "Notas da mesa" é do Mestre e nunca é tocada.
 */
import {
  SYSTEM_ID,
  NIHILITY,
  isFeatureEnabled,
  getFeatureOption,
  getVitalFormula,
  getAttributeLabel,
  getVisibleAttributes,
  getCharacterEnergyLabel,
  getActiveStatusConditions,
  getActiveDamageElements,
  getActiveTraits,
  getSensorTuning,
  getBoardingDragMargin
} from "./config.js";
import { buildTableRulesPages, conditionSentence } from "./table-rules-text.js";
import { reactionSentence } from "../combat/reaction-rules.js";
import { surfaceSentence } from "../environment/surface-rules.js";

const setting = (key, fallback) => {
  try {
    const value = game.settings.get(SYSTEM_ID, NIHILITY.SETTINGS[key] ?? key);
    return value ?? fallback;
  } catch (err) {
    return fallback;
  }
};

/** Os dados do mundo que as páginas usam. */
export function gatherTableRules() {
  const vital = getVitalFormula();
  const elements = getActiveDamageElements();
  const byId = Object.fromEntries(elements.map(e => [e.id, e.label]));
  const features = Object.fromEntries(Object.keys(NIHILITY.FEATURES).map(key => [key, isFeatureEnabled(key)]));
  return {
    date: new Date().toLocaleDateString("pt-BR"),
    systemVersion: game.system.version,
    energyLabel: getCharacterEnergyLabel(),
    attributes: getVisibleAttributes().map(a => a.label),
    vital: {
      hp: vital.hp.map(getAttributeLabel),
      energy: vital.energy.map(getAttributeLabel),
      multiplier: vital.multiplier,
      floor: vital.floor,
      energyEnabled: vital.energyEnabled
    },
    xpFormula: String(setting("xpFormula", "100 * @nivel")).replace(/@nivel/g, "nível"),
    attributePool: features.attributePool,
    pointsStart: setting("attributePointsStarting", 35),
    pointsPerLevel: setting("attributePointsPerLevel", 5),
    skills: {
      powerPerLevel: setting("skillPowerPerLevel", 10),
      discountPerLevel: setting("skillDiscountPerLevel", 20),
      cyclePower: setting("skillCyclePower", 2),
      cycleDiscount: setting("skillCycleDiscount", 2),
      cycleChance: setting("skillCycleChance", 1),
      chancePoints: setting("skillChancePoints", 10),
      costFloor: setting("skillCostFloorPercent", 10)
    },
    initiative: getAttributeLabel(setting("initiativeAttribute", "dexterity")),
    movement: features.movement
      ? { base: getFeatureOption("movement", "movementBase"), step: getFeatureOption("movement", "movementStep"), cap: getFeatureOption("movement", "movementCap") }
      : null,
    // Resistência a Condição (1.119.0): quantas rodadas sem exposição zeram a conta.
    conditionResistResetRounds: getFeatureOption("environment", "conditionResistResetRounds"),
    incapacitation: features.incapacitation
      ? { deathRounds: getFeatureOption("incapacitation", "deathRounds"), wakeRounds: getFeatureOption("incapacitation", "wakeRounds"), npcDies: getFeatureOption("incapacitation", "npcDiesAtZero") }
      : null,
    // Maestria de arma (H6): os números que o texto cita.
    mastery: features.weaponMastery
      ? {
          percentPerLevel: getFeatureOption("weaponMastery", "masteryPercentPerLevel"),
          maxLevel: getFeatureOption("weaponMastery", "masteryMaxLevel"),
          evolvedPercent: getFeatureOption("weaponMastery", "masteryEvolvedPercent"),
          subtypeFactor: getFeatureOption("weaponMastery", "masterySubtypeFactor"),
          detailed: getFeatureOption("weaponMastery", "weaponTypesDetailed")
        }
      : null,
    features,
    magicLabel: getAttributeLabel("magic"),
    // Sensores e Abordagem de naves (F1/F2): os números desta mesa.
    sensors: features.shipSensors ? getSensorTuning() : null,
    boardingMargin: features.boarding ? getBoardingDragMargin() : null,
    // Reações elementais (8.1): uma frase por reação do catálogo, no que o jogador lê.
    reactions: features.reactions
      ? elements.flatMap(e =>
          Object.entries(e.reactions ?? {}).map(([carriedId, reaction]) =>
            reactionSentence(e.id, carriedId, reaction, { element: id => byId[id] ?? id, condition: id => getActiveStatusConditions().find(c => c.id === id)?.label ?? id })
          )
        )
      : [],
    // Superfícies (8.2): uma frase por elemento que deixa algo no chão.
    surfaces: features.surfaces
      ? elements
          .filter(e => e.surface?.enabled)
          .map(e => surfaceSentence(e.label, e.surface, { condition: id => getActiveStatusConditions().find(c => c.id === id)?.label ?? id, trait: id => getActiveTraits().find(t => t.id === id)?.label ?? id }))
      : [],
    conditions: getActiveStatusConditions().map(c => ({ label: c.label, sentence: conditionSentence(c, { attributeLabel: getAttributeLabel, energyLabel: getCharacterEnergyLabel() }), explanation: c.explanation ?? "" })),
    elements: elements.map(e => ({ label: e.label, parent: e.parent ? byId[e.parent] ?? "" : "" })),
    // Só os blocos de cima (um sub-bloco desligado com o pai desligado não repete).
    disabled: Object.entries(NIHILITY.FEATURES)
      .filter(([key, f]) => !features[key] && (!f.parent || features[f.parent]) && f.group !== "gm")
      .map(([, f]) => f.name)
  };
}

/** Cria ou atualiza o Diário e o abre. Só o Mestre. */
export async function generateTableRulesJournal() {
  if (!game.user.isGM) return ui.notifications.warn("Só o Mestre gera as Regras desta mesa.");
  const pages = buildTableRulesPages(gatherTableRules());
  const pageData = pages.map((p, i) => ({
    name: p.name,
    type: "text",
    sort: (i + 1) * 1000,
    text: { content: p.html, format: CONST.JOURNAL_ENTRY_PAGE_FORMATS?.HTML ?? 1 },
    flags: { [SYSTEM_ID]: { tableRulesPage: p.key } }
  }));
  const observer = CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER;
  let journal = game.journal.find(j => j.getFlag(SYSTEM_ID, "tableRules"));
  if (!journal) {
    journal = await JournalEntry.create({
      name: "Regras desta mesa",
      ownership: { default: observer },
      flags: { [SYSTEM_ID]: { tableRules: true } },
      pages: [
        ...pageData,
        { name: "Notas da mesa", type: "text", sort: 100000, text: { content: "<p>Escreva aqui as regras da casa. O botão Atualizar nunca mexe nesta página.</p>", format: CONST.JOURNAL_ENTRY_PAGE_FORMATS?.HTML ?? 1 } }
      ]
    });
  } else {
    const old = journal.pages.filter(p => p.getFlag(SYSTEM_ID, "tableRulesPage")).map(p => p.id);
    if (old.length) await journal.deleteEmbeddedDocuments("JournalEntryPage", old);
    await journal.createEmbeddedDocuments("JournalEntryPage", pageData);
    if ((journal.ownership?.default ?? 0) < observer) await journal.update({ "ownership.default": observer });
  }
  ui.notifications.info(`"Regras desta mesa" ${pages.length} página(s) atualizada(s). Os jogadores podem abrir pelo Diário.`);
  journal.sheet.render(true);
  return journal;
}
