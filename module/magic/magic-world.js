/**
 * Magia, Lote 4a, lado Foundry: a semente do mundo, o catálogo de runas deste mundo, as runas conhecidas, o grimório, o
 * registro de aprovações e a tradução de um circuito para o Mestre. As regras estão nos `*-rules.js` desta pasta; aqui só
 * se lê e se grava o mundo. Ver `docs/claude/magia.md`, "Lote 4a".
 */
import {
  SYSTEM_ID,
  NIHILITY,
  getActiveDamageElements,
  getActiveStatusConditions,
  getEffectTargetLabels,
  getStructures
} from "../core/config.js";
import { isDesignatedGm } from "../helpers/gm-relay.js";
import { generateSeed, resolveWorldSeed } from "./circuit-seed.js";
import { buildRuneCatalog } from "./rune-rules.js";
import { compileCircuit } from "./circuit-compiler.js";
import { validateCircuit } from "./circuit-validator.js";
import { circleSpec } from "./circle-spec.js";
import { ONLY_IF_KINDS } from "../skills/only-if-rules.js";
import { skillSummary } from "../skills/skill-summary.js";
import { summaryBaseContext } from "../skills/skill-summary-ui.js";
import { skillSize, mindApplies, mindStateOf } from "./mind.js";
import { parseRegistry, sanitizeGrimoire, grimoireSaved, grimoireRemoved, approvalFor } from "./grimoire-rules.js";
import { sanitizeKnown, knownAdded, knownRemoved } from "./known-runes.js";

const S = () => NIHILITY.SETTINGS;

/* --------------------------------------------------------------------------------------------- a semente */

/** O texto da semente do mundo; sem semente gravada ainda, uma fixa (todos veem o mesmo até o Mestre sortear). */
export function getMagicSeed() {
  let stored = "";
  try {
    stored = game.settings.get(SYSTEM_ID, S().magicSeed);
  } catch (err) {
    stored = "";
  }
  return resolveWorldSeed(stored, () => 0.5).seed;
}

/** Grava a primeira semente do mundo (Mestre designado, no `ready`). Nunca troca uma semente que já existe. */
export async function ensureMagicSeed() {
  if (!isDesignatedGm()) return;
  let stored = "";
  try {
    stored = game.settings.get(SYSTEM_ID, S().magicSeed);
  } catch (err) {
    return;
  }
  if (String(stored ?? "").trim()) return;
  await game.settings.set(SYSTEM_ID, S().magicSeed, generateSeed());
}

/** "Re-sortear o alfabeto": uma semente nova; todo desenho de runa muda (o Mestre confirma antes). */
export async function rerollMagicSeed() {
  if (!game.user?.isGM) return null;
  const seed = generateSeed();
  await game.settings.set(SYSTEM_ID, S().magicSeed, seed);
  return seed;
}

/* ------------------------------------------------------------------------------------------- o catálogo */

function readSetting(key, fallback) {
  try {
    return game.settings.get(SYSTEM_ID, key) ?? fallback;
  } catch (err) {
    return fallback;
  }
}

/** Uma setting guardada como texto JSON (as runas e os ajustes do Mestre); texto quebrado cai no padrão. */
function readJsonSetting(key, fallback) {
  const raw = readSetting(key, "");
  if (typeof raw !== "string") return raw ?? fallback;
  try {
    return JSON.parse(raw || "null") ?? fallback;
  } catch (err) {
    return fallback;
  }
}

/** O catálogo de runas deste mundo (semente, elementos, Condições, alvos de Efeito, Estruturas, runas e ajustes do Mestre). */
export function getRuneCatalog() {
  return buildRuneCatalog({
    seed: getMagicSeed(),
    elements: getActiveDamageElements(),
    conditions: getActiveStatusConditions(),
    effectTargets: NIHILITY.EFFECT_TARGETS,
    effectLabels: getEffectTargetLabels(),
    structures: getStructures(),
    gmRunes: readJsonSetting(S().magicGmRunes, []),
    overrides: readJsonSetting(S().magicRuneOverrides, {})
  });
}

/* ------------------------------------------------------------------------------------ runas conhecidas */

export function knownRunesOf(actor) {
  return sanitizeKnown(actor?.system?.magic?.knownRunes);
}

/** O Mestre dá uma runa (só ele escreve; a ficha do jogador nunca chama isto). */
export async function giveRune(actor, runeId) {
  if (!game.user?.isGM || !actor) return false;
  await actor.update({ "system.magic.knownRunes": knownAdded(knownRunesOf(actor), runeId) });
  return true;
}

export async function takeRune(actor, runeId) {
  if (!game.user?.isGM || !actor) return false;
  await actor.update({ "system.magic.knownRunes": knownRemoved(knownRunesOf(actor), runeId) });
  return true;
}

/* ------------------------------------------------------------------------------------------- grimório */

/** Os Itens do Ator que são um grimório. */
export function grimoireItemsOf(actor) {
  return (actor?.items ?? []).filter(i => i.type === "item" && i.system?.grimoire?.enabled);
}

/** Todos os circuitos guardados nos grimórios do Ator: `[{item, entry}]`. */
export function grimoireEntriesOf(actor) {
  const out = [];
  for (const item of grimoireItemsOf(actor)) for (const entry of sanitizeGrimoire(item.system.grimoire.circuits)) out.push({ item, entry });
  return out;
}

/** Grava um circuito num grimório (o dono do Item, ou o Mestre). */
export async function saveToGrimoire(item, data) {
  const list = grimoireSaved(item.system.grimoire?.circuits, { ...data, savedAt: Date.now() });
  await item.update({ "system.grimoire.circuits": list });
}

export async function removeFromGrimoire(item, uid) {
  await item.update({ "system.grimoire.circuits": grimoireRemoved(item.system.grimoire?.circuits, uid) });
}

/* ------------------------------------------------------------------------------------------ aprovações */

export function getApprovals() {
  return parseRegistry(readSetting(S().circuitApprovals, "{}"));
}

/** Só o Mestre grava o registro (a escrita em si; quem decide o que gravar é `circuit-approval.js`). */
export async function setApprovals(registry) {
  if (!game.user?.isGM) throw new Error("Só o Mestre grava as aprovações de circuito.");
  await game.settings.set(SYSTEM_ID, S().circuitApprovals, JSON.stringify(registry));
}

export function approvalOf(circuit) {
  return approvalFor(getApprovals(), circuit);
}

/* ----------------------------------------------------------------------- compilar, validar, traduzir */

/** O contexto de compilação e validação de um circuito de `actor` (custo sugerido, "Se" válidos, o que quem lança conhece). */
export function circuitContext(actor, { forGm = false } = {}) {
  const ctx = {
    onlyIfKinds: ONLY_IF_KINDS,
    // O custo sugerido nunca derruba o editor: se a conta falhar, o circuito fica sem sugestão.
    suggestCost: mech => {
      try {
        return skillSize(actor, mech);
      } catch (err) {
        return 0;
      }
    }
  };
  if (!forGm) ctx.knownRunes = knownRunesOf(actor);
  else ctx.knownRunes = null;
  if (actor && mindApplies(actor)) ctx.capacity = mindStateOf(actor).capacity;
  return ctx;
}

/**
 * O circuito em palavras para o Mestre: a mecânica compilada, a frase da Skill (a mesma da ficha), o veredito e a
 * complexidade. Para o jogador nada disto aparece (ele desenha às cegas).
 */
export function translateCircuit(circuit, actor, catalog = getRuneCatalog(), { forGm = false } = {}) {
  const ctx = circuitContext(actor, { forGm });
  // O Mestre confere o que a pessoa conhece; sem a lista, nada é avisado.
  const validation = validateCircuit(circuit, catalog, ctx);
  const mechanic = validation.compiled.mechanic;
  let sentence = "";
  try {
    sentence = skillSummary(mechanic, { ...summaryBaseContext(actor), cost: mechanic.cost });
  } catch (err) {
    sentence = "";
  }
  return { validation, mechanic, sentence, complexity: validation.complexity, spec: circleSpec(circuit, catalog) };
}

/** Só compila (sem frase): para a linha de veredito do editor do Mestre. */
export function compileOnly(circuit, actor, catalog = getRuneCatalog()) {
  return compileCircuit(circuit, catalog, circuitContext(actor, { forGm: true }));
}
