/**
 * Complexidade de um circuito (Magia, Lote 0). PURO; todo número de tuning vem por parâmetro (os padrões abaixo são os
 * valores de partida que vão para as Regras desta mesa, plano 32).
 *
 * A complexidade do CIRCUITO soma o peso das runas, dos ramos e das repetições. A de uma SKILL (a tradução de uma
 * Skill inata em circuito) é essa mesma conta do circuito básico equivalente multiplicada pelo Tier e pelo nível
 * (×5 / ×10 / ×30 / ×100): é por isso que um mago não "copia" uma Skill como circuito (plano, seção 21).
 */
import { attachedNumbers, flowChildren, flowOrder, findSubCircuit, subAsCircuit } from "./circuit-rules.js";

export const DEFAULT_COMPLEXITY_TUNING = Object.freeze({
  /** Peso de cada grupo de runa. */
  groupWeight: Object.freeze({ control: 1, form: 2, element: 2, effect: 3, condition: 3, structure: 4, gm: 5 }),
  /** Peso de algumas runas de controle que pesam diferente do grupo. */
  runeWeight: Object.freeze({ "control:ignition": 1, "control:number": 0.5, "control:free": 5, "control:if": 2, "control:sub": 3 }),
  /** Cada saída a mais de um nó (um ramo) soma isto. */
  branchWeight: 2,
  /** Repetir N multiplica o circuito por 1 + fator * (N - 1). */
  repeatFactor: 0.5,
  /** Multiplicador por Tier da Skill (a Racial vale como a Normal). */
  tierMultiplier: Object.freeze({ extra: 5, normal: 10, racial: 10, unique: 30, ultimate: 100 }),
  /** "Mais um tanto por nível": 1 + levelStep * (nível - 1). */
  levelStep: 0.1
});

function tuneOf(tuning) {
  return { ...DEFAULT_COMPLEXITY_TUNING, ...(tuning ?? {}) };
}

/**
 * A complexidade de um circuito (sem Tier nem nível: é o que o mago processa).
 * @param {object} circuit
 * @param {{byId: Record<string, object>}} catalog
 * @param {object} [tuning]
 * @returns {{runes: number, runeWeight: number, branches: number, branchWeight: number, repeat: number, total: number}}
 */
export function circuitComplexity(circuit, catalog, tuning) {
  const t = tuneOf(tuning);
  const weightOf = node => {
    const rune = catalog?.byId?.[node.rune];
    return t.runeWeight[node.rune] ?? t.groupWeight[rune?.group] ?? 1;
  };
  let runes = 0;
  let runeWeight = 0;
  let branches = 0;
  let repeat = 1;
  // Os nós alcançados da Ignição + os Números ligados a eles; o que está solto não pesa (o validador o aponta).
  const counted = new Set();
  for (const { node } of flowOrder(circuit)) {
    counted.add(node.uid);
    for (const n of attachedNumbers(circuit, node.uid)) counted.add(n.uid);
    const out = flowChildren(circuit, node.uid).length;
    if (out > 1) branches += out - 1;
    if (node.rune === "control:repeat") {
      const raw = attachedNumbers(circuit, node.uid)[0]?.params?.value ?? node.params?.value;
      const n = Math.max(1, Math.min(10, Math.round(Number(raw) || 1)));
      repeat *= 1 + t.repeatFactor * (n - 1);
    }
  }
  for (const node of circuit.nodes ?? []) {
    if (!counted.has(node.uid)) continue;
    runes += 1;
    runeWeight += weightOf(node);
    if (node.rune === "control:sub") {
      const sub = findSubCircuit(circuit, node.params?.subUid);
      if (sub) runeWeight += circuitComplexity(subAsCircuit(circuit, sub), catalog, t).total;
    }
  }
  const branchTotal = branches * t.branchWeight;
  return { runes, runeWeight, branches, branchWeight: branchTotal, repeat, total: round2((runeWeight + branchTotal) * repeat) };
}

/**
 * A complexidade de uma Skill: a do circuito básico equivalente × Tier × nível.
 * @param {number} basicComplexity - `circuitComplexity(...).total` do circuito básico
 */
export function skillComplexity(basicComplexity, tier = "normal", level = 1, tuning) {
  const t = tuneOf(tuning);
  const mult = Number(t.tierMultiplier[tier] ?? t.tierMultiplier.normal);
  const lvl = 1 + Number(t.levelStep) * (Math.max(1, Math.floor(Number(level) || 1)) - 1);
  return round2(Number(basicComplexity) * mult * lvl);
}

function round2(n) {
  return Math.round(n * 100) / 100;
}
