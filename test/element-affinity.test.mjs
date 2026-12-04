import "./setup.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_AFFINITY_TUNING,
  affinityTuning,
  normalizeAffinity,
  affinityTotal,
  sumOriginBonuses,
  cleanOriginRows,
  affinityTable,
  rollOneAffinity,
  missingAffinityIds,
  rollAffinityFor,
  rerollKeepingUse,
  affinityFraction,
  averageAffinity,
  discountFactor,
  discountPercent,
  payAfterAffinity,
  skillElementIds,
  gmAffinityText,
  useGain,
  growthAfterUse,
  predationGain,
  predationUpdates,
  measureValues,
  normalizeMeasure,
  measureDateText,
  formatPercent,
  playerChips,
  measureCardRows
} from "../module/magic/element-affinity-rules.js";

/** Um "aleatório" que devolve os valores dados, na ordem. */
const seq = (...values) => {
  let i = 0;
  return () => values[i++ % values.length];
};

test("a afinação: o que falta vem do padrão e os valores absurdos são cortados", () => {
  assert.deepEqual(affinityTuning(), { ...DEFAULT_AFFINITY_TUNING });
  const t = affinityTuning({ exponent: 3, bigMin: 30, bigMax: 5, bigOneIn: 0 });
  assert.equal(t.exponent, 3);
  assert.equal(t.bigOneIn, 1);
  assert.ok(t.bigMax >= t.bigMin);
  assert.equal(affinityTuning({ exponent: "x" }).exponent, 2);
});

test("o dado guardado: só {rolled, use} válidos, sem negativo", () => {
  assert.deepEqual(normalizeAffinity({ fire: { rolled: 14, use: 0.3 }, ice: { rolled: -5, use: "a" }, bad: 3, "": {} }), {
    fire: { rolled: 14, use: 0.3 },
    ice: { rolled: 0, use: 0 }
  });
  assert.deepEqual(normalizeAffinity(null), {});
});

test("o total = rolado + origem + uso, com teto 100 e sem negativo", () => {
  assert.equal(affinityTotal({ rolled: 14, use: 0.3 }, 4), 18.3);
  assert.equal(affinityTotal({ rolled: 90, use: 30 }, 10), 100);
  assert.equal(affinityTotal({ rolled: 5, use: 0 }, -50), 5);
  assert.equal(affinityTotal(undefined, 0), 0);
  assert.equal(affinityTotal({ rolled: 150, use: 0 }, 0, { cap: 100 }), 100);
});

test("a origem soma por elemento (Espécie + Linhagem + Título) e ignora o que não é positivo", () => {
  const map = sumOriginBonuses([{ element: "fire", amount: 4 }], [{ element: "fire", amount: 6 }, { element: "ice", amount: 3 }], [{ element: "fire", amount: -9 }, { element: "", amount: 5 }]);
  assert.deepEqual(map, { fire: 10, ice: 3 });
  assert.deepEqual(cleanOriginRows([{ element: " fire ", amount: "5" }, { element: "ice", amount: 0 }, { element: "", amount: 3 }, null]), [{ element: "fire", amount: 5 }]);
});

test("a tabela de um Ator: o filho (subtipo do Físico) tem o próprio valor", () => {
  const table = affinityTable(["physical", "slashing", "fire"], { slashing: { rolled: 6, use: 0.1 }, fire: { rolled: 14, use: 0.3 } }, { fire: 4 });
  assert.equal(table.slashing.total, 6.1);
  assert.equal(table.physical.total, 0);
  assert.equal(table.fire.total, 18.3);
  assert.equal(table.fire.origin, 4);
});

test("a rolagem: 1 a 10%, com 1 chance em 6 de 10 a 25%", () => {
  // Sem cair na faixa alta (primeiro sorteio ≠ 0): o valor vai de 1 a 10.
  assert.equal(rollOneAffinity(seq(0.5, 0), DEFAULT_AFFINITY_TUNING), 1);
  assert.equal(rollOneAffinity(seq(0.5, 0.999), DEFAULT_AFFINITY_TUNING), 10);
  // Caindo na faixa alta (primeiro sorteio no 1º sexto): de 10 a 25.
  assert.equal(rollOneAffinity(seq(0, 0), DEFAULT_AFFINITY_TUNING), 10);
  assert.equal(rollOneAffinity(seq(0.1, 0.999), DEFAULT_AFFINITY_TUNING), 25);
  // Mil sorteios reais ficam todos entre 1 e 25 e a faixa alta aparece.
  let high = 0;
  for (let i = 0; i < 1000; i++) {
    const v = rollOneAffinity(Math.random, DEFAULT_AFFINITY_TUNING);
    assert.ok(v >= 1 && v <= 25 && Number.isInteger(v));
    if (v > 10) high++;
  }
  assert.ok(high > 40 && high < 400, `faixa alta ${high}`);
});

test("elemento novo no catálogo: só o que falta rola, e o que saiu do catálogo não se apaga", () => {
  const stored = { fire: { rolled: 8, use: 1 }, gone: { rolled: 5, use: 0 } };
  assert.deepEqual(missingAffinityIds(stored, ["fire", "ice", "ice", "wind"]), ["ice", "wind"]);
  assert.deepEqual(missingAffinityIds({}, ["a", "b"]), ["a", "b"]);
  const rolled = rollAffinityFor(["ice"], () => 0.5, DEFAULT_AFFINITY_TUNING);
  assert.deepEqual(Object.keys(rolled), ["ice"]);
  assert.equal(rolled.ice.use, 0);
});

test("rolar de novo mantém o que foi treinado no uso", () => {
  const out = rerollKeepingUse({ fire: { rolled: 14, use: 2.5 } }, ["fire", "ice"], () => 0.9, DEFAULT_AFFINITY_TUNING);
  assert.equal(out.fire.use, 2.5);
  assert.equal(out.ice.use, 0);
  assert.ok(out.fire.rolled >= 1);
});

test("o desconto é quadrático: custo × (1 − A²), com o expoente nas opções", () => {
  assert.equal(affinityFraction(18.3), 0.183);
  assert.ok(Math.abs(discountFactor(0.183, 2) - (1 - 0.183 ** 2)) < 1e-12);
  assert.equal(discountFactor(0, 2), 1);
  assert.equal(discountFactor(1, 2), 0);
  assert.ok(Math.abs(discountFactor(0.5, 3) - (1 - 0.125)) < 1e-12);
  assert.equal(discountPercent(1 - 0.183 ** 2), 3);
  assert.equal(discountPercent(1), 0);
});

test("o custo pago: depois do nível, sem o piso do nível, piso final 1, custo 0 fica 0", () => {
  assert.equal(payAfterAffinity(100, 0.9), 90);
  assert.equal(payAfterAffinity(3, 0.5), 2);
  assert.equal(payAfterAffinity(1, 0.01), 1);
  assert.equal(payAfterAffinity(10, 0.0), 1);
  assert.equal(payAfterAffinity(0, 0.5), 0);
  assert.equal(payAfterAffinity(7, 1), 7);
  assert.equal(payAfterAffinity(7.5, 1), 7.5);
});

test("vários elementos usam a média; sem elemento, nenhum desconto", () => {
  assert.equal(averageAffinity(["fire", "wind"], { fire: 18, wind: 9 }), 0.135);
  assert.equal(averageAffinity(["fire", "wind", "fire"], { fire: 20, wind: 0 }), 0.1);
  assert.equal(averageAffinity(["ice"], {}), 0);
  assert.equal(averageAffinity([], { fire: 50 }), 0);
});

test("os elementos de uma Skill: dano e elementos dos Efeitos; a Combinada soma as partes", () => {
  const mech = { damageElements: ["fire"], effects: [{ damageElements: ["fire", "ice"] }, { damageElements: [] }, null], subSkills: [{ damageElements: ["wind"] }] };
  assert.deepEqual(skillElementIds(mech), ["fire", "ice"]);
  assert.deepEqual(skillElementIds(mech, { withSubSkills: true }), ["fire", "ice", "wind"]);
  assert.deepEqual(skillElementIds({}), []);
});

test("a parte do Mestre do card: \"afinidade Fogo 18% → −3%\"", () => {
  const f = discountFactor(0.183, 2);
  assert.equal(gmAffinityText({ rows: [{ label: "Fogo", total: 18 }], average: 0.18, factor: f }), "afinidade Fogo 18% → −3%");
  assert.equal(
    gmAffinityText({ rows: [{ label: "Fogo", total: 18 }, { label: "Vento", total: 9 }], average: 0.135, factor: discountFactor(0.135, 2) }),
    "afinidade Fogo 18%, Vento 9% (média 13,5%) → −2%"
  );
  assert.equal(gmAffinityText({ rows: [] }), "");
});

test("o crescimento por uso: +0,2 × (1 − A)² pontos, devagar e com teto", () => {
  assert.ok(Math.abs(useGain(0) - 0.2) < 1e-12);
  assert.ok(Math.abs(useGain(50) - 0.05) < 1e-12);
  assert.equal(useGain(100), 0);
  assert.ok(useGain(10) > useGain(60));
  const next = growthAfterUse(["fire", "ice"], { fire: { rolled: 14, use: 0.3 }, ice: { rolled: 100, use: 0 } }, { fire: 4 }, DEFAULT_AFFINITY_TUNING);
  assert.ok(next.fire.use > 0.3 && next.fire.use < 0.5);
  assert.equal(next.fire.rolled, 14);
  assert.equal(next.ice, undefined); // já no teto
  // Quem não tem o dado do elemento não cresce (a rolagem vem antes).
  assert.deepEqual(growthAfterUse(["x"], {}, {}, DEFAULT_AFFINITY_TUNING), {});
  // O total nunca passa do teto.
  const capped = growthAfterUse(["a"], { a: { rolled: 99.95, use: 0 } }, {}, DEFAULT_AFFINITY_TUNING);
  assert.ok(affinityTotal(capped.a, 0) <= 100);
});

test("cem usos a 5% rendem poucos pontos; mil ainda não chegam a 100% (a curva se achata)", () => {
  let data = { fire: { rolled: 5, use: 0 } };
  for (let i = 0; i < 100; i++) data = { ...data, ...growthAfterUse(["fire"], data, {}, DEFAULT_AFFINITY_TUNING) };
  const after100 = affinityTotal(data.fire, 0);
  assert.ok(after100 > 5 && after100 < 25, `após 100 usos: ${after100}`);
  for (let i = 0; i < 900; i++) data = { ...data, ...growthAfterUse(["fire"], data, {}, DEFAULT_AFFINITY_TUNING) };
  const after1000 = affinityTotal(data.fire, 0);
  assert.ok(after1000 > after100 && after1000 < 100, `após 1000 usos: ${after1000}`);
});

test("Predação: só rouba se a presa tem pelo menos X pontos a mais; ganha Y% da diferença", () => {
  assert.equal(predationGain(40, 25), 0); // diferença 15 < 20
  assert.equal(predationGain(45, 25), 2); // diferença 20 → 10% = 2
  assert.equal(predationGain(80, 10), 7);
  assert.equal(predationGain(10, 30), 0);
  assert.equal(predationGain(50, 20, { predationGap: 40, predationPercent: 50 }), 0);
  assert.equal(predationGain(70, 20, { predationGap: 40, predationPercent: 50 }), 25);
  const updates = predationUpdates(["fire", "ice"], { fire: { rolled: 10, use: 0 }, ice: { rolled: 10, use: 0 } }, { fire: 5 }, { fire: 60, ice: 20 }, DEFAULT_AFFINITY_TUNING);
  assert.deepEqual(Object.keys(updates), ["fire"]);
  assert.equal(updates.fire.use, 4.5); // (60 − 15) × 10%
});

test("a medida: arredonda, ordena e corta nos N maiores", () => {
  const values = measureValues({ fire: 18.3, wind: 9, water: 4, earth: 2, slashing: 6.1, dark: 21 }, { topN: 4 });
  assert.deepEqual(Object.keys(values), ["dark", "fire", "wind", "slashing"]);
  assert.equal(values.fire, 18);
  assert.equal(Object.keys(measureValues({ a: 1, b: 2 })).length, 2);
  assert.equal(normalizeMeasure({}), null);
  assert.deepEqual(normalizeMeasure({ date: 5, source: "Cristal", values: { fire: 18.4, x: "n" } }), { date: 5, source: "Cristal", values: { fire: 18 } });
});

test("o jogador vê só o medido, com a data, e \"?\" no resto", () => {
  const date = new Date(2026, 10, 14, 12).getTime();
  assert.equal(measureDateText(date), "14/11");
  assert.equal(measureDateText(0), "");
  const chips = playerChips({ date, source: "Cristal", values: { fire: 18, wind: 9 } }, [
    { id: "water", label: "Água" },
    { id: "wind", label: "Vento" },
    { id: "fire", label: "Fogo" }
  ]);
  assert.deepEqual(chips.map(c => [c.label, c.known, c.value, c.date]), [["Fogo", true, 18, "14/11"], ["Vento", true, 9, "14/11"], ["Água", false, null, ""]]);
  assert.ok(playerChips(null, [{ id: "a", label: "A" }]).every(c => !c.known));
  assert.deepEqual(measureCardRows({ fire: 18, dark: 21 }, id => id.toUpperCase()), [{ id: "dark", label: "DARK", value: 21 }, { id: "fire", label: "FIRE", value: 18 }]);
});

test("o número em % usa vírgula e só uma casa quando precisa", () => {
  assert.equal(formatPercent(18.3), "18,3%");
  assert.equal(formatPercent(9), "9%");
  assert.equal(formatPercent(6.14), "6,1%");
});
