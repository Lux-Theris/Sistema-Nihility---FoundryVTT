/**
 * O validador do circuito (Magia, Lote 0): uma lista de achados em pt-BR para o Mestre que não precisa saber magia.
 * PURO. Soma o que o compilador achou ao que só o grafo mostra (nó solto, runa que o personagem não conhece, peso
 * demais para a capacidade).
 *
 * Veredito (a linha de cima do card de aprovação): "ok" = pode aprovar; "check" = confira N pontos; "broken" = não
 * funciona como está.
 */
import { compileCircuit } from "./circuit-compiler.js";
import { circuitComplexity } from "./circuit-complexity.js";
import { attachedNumbers, flowOrder, ignitionNodes, subAsCircuit } from "./circuit-rules.js";
import { isWeaponEnchantment } from "./weapon-enchantment-rules.js";

/**
 * @param {object} circuit
 * @param {{byId: Record<string, object>}} catalog
 * @param {object} [ctx]
 * @param {Set<string>|string[]} [ctx.knownRunes] - ids que quem lança conhece; sem a lista, não se confere
 * @param {number} [ctx.capacity] - capacidade de processamento de quem lança; sem ela, não se confere
 * @param {object} [ctx.complexityTuning]
 * @param {string[]} [ctx.onlyIfKinds]
 * @param {(mech: object) => number} [ctx.suggestCost]
 * @returns {{ok: boolean, verdict: "ok"|"check"|"broken", errors: object[], warnings: object[], compiled: object, complexity: object}}
 */
export function validateCircuit(circuit, catalog, ctx = {}) {
  const compiled = compileCircuit(circuit, catalog, ctx);
  const errors = [...compiled.errors];
  const warnings = [...compiled.warnings];
  const complexity = circuitComplexity(circuit, catalog, ctx.complexityTuning);

  checkGraph(circuit, errors, warnings, "");
  for (const sub of circuit.subCircuits ?? []) {
    const view = subAsCircuit(circuit, sub);
    checkGraph(view, errors, warnings, `Sub-círculo "${sub.name || sub.uid}": `);
  }

  if (!isWeaponEnchantment(circuit) && compiled.mechanic.effectType !== "none" && !compiled.errors.some(e => e.code === "manyForms") && !hasForm(circuit, catalog)) {
    errors.push({ code: "noTarget", message: "Falta o alvo: ponha uma Forma (Projétil, Esfera, Cone, Linha, Zona ou Em si)." });
  }

  if (ctx.knownRunes) {
    const known = ctx.knownRunes instanceof Set ? ctx.knownRunes : new Set(ctx.knownRunes);
    const seen = new Set();
    for (const node of circuit.nodes ?? []) {
      const rune = catalog?.byId?.[node.rune];
      if (!rune || rune.everyoneKnows || known.has(node.rune) || seen.has(node.rune)) continue;
      seen.add(node.rune);
      warnings.push({ code: "unknownToCaster", message: `Quem lança não conhece a runa ${rune.name}.`, nodeUid: node.uid });
    }
  }

  if (Number.isFinite(Number(ctx.capacity)) && Number(ctx.capacity) > 0 && complexity.total > Number(ctx.capacity)) {
    warnings.push({ code: "overCapacity", message: `A complexidade (${complexity.total}) passa da capacidade de quem lança (${ctx.capacity}).` });
  }
  if (compiled.freeParts.length) {
    warnings.push({ code: "freeParts", message: `${compiled.freeParts.length} parte(s) Livre(s): o sistema não calcula, o Mestre decide.` });
  }

  const verdict = errors.length ? "broken" : warnings.length ? "check" : "ok";
  return { ok: errors.length === 0, verdict, errors, warnings, compiled, complexity };
}

/** Texto do veredito, a linha de cima do card. */
export function verdictText(result) {
  const n = (result?.errors?.length ?? 0) + (result?.warnings?.length ?? 0);
  if (result?.verdict === "broken") return "Não funciona como está";
  if (result?.verdict === "check") return `Confira ${result.warnings.length} ponto${result.warnings.length === 1 ? "" : "s"}`;
  return n ? `Confira ${n} pontos` : "Pode aprovar";
}

function hasForm(circuit, catalog) {
  return flowOrder(circuit).some(({ node }) => catalog?.byId?.[node.rune]?.kind === "form" || catalog?.byId?.[node.rune]?.kind === "structure");
}

/** O que só o grafo mostra: Ignição, nó solto, Número solto. */
function checkGraph(circuit, errors, warnings, prefix) {
  if (!ignitionNodes(circuit).length) return; // o compilador já avisou
  const reachable = new Set();
  for (const { node } of flowOrder(circuit)) {
    reachable.add(node.uid);
    for (const n of attachedNumbers(circuit, node.uid)) reachable.add(n.uid);
  }
  for (const node of circuit.nodes ?? []) {
    if (reachable.has(node.uid)) continue;
    const isNumber = node.rune === "control:number";
    errors.push({ code: isNumber ? "looseNumber" : "disconnected", message: `${prefix}${isNumber ? "Há um Número solto, sem runa ligada." : "Há uma runa solta, que não liga à Ignição: ela não entra na magia."}`, nodeUid: node.uid });
  }
}
