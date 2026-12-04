/**
 * Afinidade elemental (Lote 10, 1.137.0): regras PURAS (nenhum acesso ao Foundry; toda afinação entra por parâmetro).
 * O nome no código é `elementAffinity` para não colidir com a "Vantagem entre elementos" (`element.affinity`); na tela
 * continua "Afinidade". Ver `docs/claude/magia.md`, "Afinidade (1.137.0)".
 *
 * O dado guardado no Ator: `{ [elementId]: { rolled, use } }`, em % (100 = ser o próprio elemento). O total é
 * rolled + origem (Espécie, Linhagem, Herança, Título; lida ao vivo) + use, com teto 100 e sem negativo.
 */

/** Os números de partida (as opções do bloco `affinity` sobrescrevem; ver `getAffinityTuning`). */
export const DEFAULT_AFFINITY_TUNING = Object.freeze({
  exponent: 2,
  rollMax: 10,
  bigOneIn: 6,
  bigMin: 10,
  bigMax: 25,
  growth: 0.2,
  predationGap: 20,
  predationPercent: 10,
  cap: 100
});

const num = (v, fallback = 0) => (Number.isFinite(Number(v)) ? Number(v) : fallback);

/** A afinação completa: o que faltar vem do padrão. */
export function affinityTuning(partial = {}) {
  const out = { ...DEFAULT_AFFINITY_TUNING };
  for (const key of Object.keys(out)) {
    const v = Number(partial?.[key]);
    if (partial?.[key] !== undefined && partial?.[key] !== null && partial?.[key] !== "" && Number.isFinite(v)) out[key] = v;
  }
  out.exponent = Math.max(0.1, out.exponent);
  out.bigOneIn = Math.max(1, Math.round(out.bigOneIn));
  out.rollMax = Math.max(1, Math.round(out.rollMax));
  out.bigMin = Math.max(1, Math.round(out.bigMin));
  out.bigMax = Math.max(out.bigMin, Math.round(out.bigMax));
  out.cap = Math.max(1, out.cap);
  return out;
}

/* ------------------------------------------------------------------ o dado guardado */

/** O que o Ator guarda, limpo: só `{rolled, use}` com números válidos (≥ 0). */
export function normalizeAffinity(raw) {
  const out = {};
  if (!raw || typeof raw !== "object") return out;
  for (const [id, entry] of Object.entries(raw)) {
    if (!id || !entry || typeof entry !== "object") continue;
    out[id] = { rolled: Math.max(0, num(entry.rolled)), use: Math.max(0, num(entry.use)) };
  }
  return out;
}

/** O total de um elemento, em %: rolled + origem + use, sem negativo e com teto. */
export function affinityTotal(entry, origin = 0, tuning = DEFAULT_AFFINITY_TUNING) {
  const cap = num(tuning.cap, 100);
  const total = Math.max(0, num(entry?.rolled)) + Math.max(0, num(origin)) + Math.max(0, num(entry?.use));
  return Math.min(cap, Math.max(0, total));
}

/** As linhas de origem `[{element, amount}]` somadas por elemento. `amount` negativo é ignorado (a afinidade nunca desce). */
export function sumOriginBonuses(...lists) {
  const out = {};
  for (const list of lists) {
    for (const row of Array.isArray(list) ? list : []) {
      const id = String(row?.element ?? "").trim();
      const amount = num(row?.amount);
      if (id && amount > 0) out[id] = (out[id] ?? 0) + amount;
    }
  }
  return out;
}

/** Uma lista de origem limpa (para o catálogo da Espécie/Título): só `{element, amount}` com elemento e valor > 0. */
export function cleanOriginRows(list) {
  const rows = [];
  for (const row of Array.isArray(list) ? list : []) {
    const element = String(row?.element ?? "").trim();
    const amount = Math.round(num(row?.amount) * 10) / 10;
    if (element && amount > 0) rows.push({ element, amount });
  }
  return rows;
}

/** Os totais por elemento de um Ator: `{id: {rolled, origin, use, total}}` para os ids dados. */
export function affinityTable(ids, stored, originMap = {}, tuning = DEFAULT_AFFINITY_TUNING) {
  const data = normalizeAffinity(stored);
  const table = {};
  for (const id of ids) {
    const entry = data[id] ?? { rolled: 0, use: 0 };
    const origin = Math.max(0, num(originMap[id]));
    table[id] = { rolled: entry.rolled, origin, use: entry.use, total: affinityTotal(entry, origin, tuning) };
  }
  return table;
}

/* ------------------------------------------------------------------ a rolagem */

/** Um sorteio: 1 a `rollMax`%, com 1 chance em `bigOneIn` de cair em `bigMin` a `bigMax`%. `rand` devolve [0, 1). */
export function rollOneAffinity(rand, tuning = DEFAULT_AFFINITY_TUNING) {
  const t = affinityTuning(tuning);
  const big = Math.floor(rand() * t.bigOneIn) === 0;
  const min = big ? t.bigMin : 1;
  const max = big ? t.bigMax : t.rollMax;
  return min + Math.floor(rand() * (max - min + 1));
}

/** Os ids do catálogo que o Ator ainda não tem (não apaga o que sobrou de elemento que saiu do catálogo). */
export function missingAffinityIds(stored, catalogIds) {
  const have = normalizeAffinity(stored);
  return [...new Set(catalogIds ?? [])].filter(id => id && !have[id]);
}

/** Rola só os ids dados e devolve `{id: {rolled, use: 0}}` (para mesclar no que o Ator já tem). */
export function rollAffinityFor(ids, rand, tuning = DEFAULT_AFFINITY_TUNING) {
  const out = {};
  for (const id of ids ?? []) out[id] = { rolled: rollOneAffinity(rand, tuning), use: 0 };
  return out;
}

/** O que o Mestre rola de novo por linha: o `rolled` muda, o `use` fica (o que se treinou não some). */
export function rerollKeepingUse(stored, ids, rand, tuning = DEFAULT_AFFINITY_TUNING) {
  const data = normalizeAffinity(stored);
  const out = {};
  for (const id of ids ?? []) out[id] = { rolled: rollOneAffinity(rand, tuning), use: data[id]?.use ?? 0 };
  return out;
}

/* ------------------------------------------------------------------ o desconto */

/** A fração (0 a 1) de um total em %. */
export const affinityFraction = totalPct => Math.min(1, Math.max(0, num(totalPct) / 100));

/** A média das afinidades (fração) dos elementos de uma Skill. Sem elemento, 0. Elemento sem valor conta 0. */
export function averageAffinity(ids, totalsById) {
  const list = [...new Set(ids ?? [])].filter(Boolean);
  if (!list.length) return 0;
  const sum = list.reduce((acc, id) => acc + affinityFraction(totalsById?.[id]), 0);
  return sum / list.length;
}

/** O fator do custo: 1 − A^expoente (A em fração). Sem afinidade, 1. */
export function discountFactor(fraction, exponent = DEFAULT_AFFINITY_TUNING.exponent) {
  const a = Math.min(1, Math.max(0, num(fraction)));
  if (a <= 0) return 1;
  return Math.min(1, Math.max(0, 1 - Math.pow(a, Math.max(0.1, num(exponent, 2)))));
}

/** O desconto em % inteiro ("−3%" = 3), para a parte do Mestre. */
export const discountPercent = factor => Math.round((1 - Math.min(1, Math.max(0, num(factor, 1)))) * 100);

/**
 * O custo que sai da Mana com o desconto: depois do Desconto de nível e SEM o piso dele; o piso final é 1. Custo 0 fica 0,
 * e fator 1 devolve o custo como veio (nenhum arredondamento novo para quem não tem afinidade).
 */
export function payAfterAffinity(cost, factor) {
  const value = num(cost);
  if (value <= 0) return 0;
  const f = num(factor, 1);
  if (f >= 1) return value;
  return Math.max(1, Math.round(value * f));
}

/**
 * Os elementos de uma Skill (ou Sub-Skill, consumível): dano, e os elementos de tick/escudo de cada Efeito. Sem repetir.
 * `withSubSkills` (a Combinada, que dispara todas as partes) junta também os das Sub-Skills.
 */
export function skillElementIds(mech, { withSubSkills = false } = {}) {
  const out = [];
  const add = list => {
    for (const id of Array.isArray(list) ? list : []) if (typeof id === "string" && id && !out.includes(id)) out.push(id);
  };
  add(mech?.damageElements);
  for (const effect of Array.isArray(mech?.effects) ? mech.effects : []) add(effect?.damageElements);
  if (withSubSkills) for (const sub of Array.isArray(mech?.subSkills) ? mech.subSkills : []) for (const id of skillElementIds(sub)) add([id]);
  return out;
}

/** A parte do Mestre do card: "afinidade Fogo 18% → −3%" (vários elementos mostram a média). */
export function gmAffinityText({ rows = [], average = 0, factor = 1 } = {}) {
  if (!rows.length) return "";
  const names = rows.map(r => `${r.label} ${formatPercent(r.total)}`).join(", ");
  const avg = rows.length > 1 ? ` (média ${formatPercent(average * 100)})` : "";
  const cut = discountPercent(factor);
  return `afinidade ${names}${avg} → ${cut > 0 ? `−${cut}%` : "0%"}`;
}

/* ------------------------------------------------------------------ o crescimento e a Predação */

/** Pontos percentuais ganhos por uso, de um elemento com este total: crescimento × (1 − A)². */
export function useGain(totalPct, tuning = DEFAULT_AFFINITY_TUNING) {
  const t = affinityTuning(tuning);
  const a = affinityFraction(totalPct);
  return Math.max(0, t.growth * Math.pow(1 - a, 2));
}

/**
 * O `use` novo de cada elemento depois de um uso (quem paga com o elemento). Devolve só o que mudou:
 * `{id: {rolled, use}}`. Nunca passa do teto (o total não vai além de `cap`).
 */
export function growthAfterUse(ids, stored, originMap = {}, tuning = DEFAULT_AFFINITY_TUNING) {
  const t = affinityTuning(tuning);
  const data = normalizeAffinity(stored);
  const out = {};
  for (const id of [...new Set(ids ?? [])]) {
    const entry = data[id];
    if (!entry) continue;
    const origin = Math.max(0, num(originMap[id]));
    const total = affinityTotal(entry, origin, t);
    const room = Math.max(0, t.cap - total);
    const gain = Math.min(useGain(total, t), room);
    if (gain <= 0) continue;
    out[id] = { rolled: entry.rolled, use: Math.round((entry.use + gain) * 1000) / 1000 };
  }
  return out;
}

/** O que o predador rouba: só se a afinidade da presa passa a dele por `predationGap` pontos ou mais, `predationPercent`% da diferença. */
export function predationGain(preyTotal, predatorTotal, tuning = DEFAULT_AFFINITY_TUNING) {
  const t = affinityTuning(tuning);
  const gap = num(preyTotal) - num(predatorTotal);
  if (gap < t.predationGap || gap <= 0) return 0;
  return (gap * t.predationPercent) / 100;
}

/** O `use` novo do predador por elemento (só o que subiu), respeitando o teto. */
export function predationUpdates(ids, predatorStored, predatorOrigin, preyTotals, tuning = DEFAULT_AFFINITY_TUNING) {
  const t = affinityTuning(tuning);
  const data = normalizeAffinity(predatorStored);
  const out = {};
  for (const id of ids ?? []) {
    const entry = data[id];
    if (!entry) continue;
    const mine = affinityTotal(entry, num(predatorOrigin?.[id]), t);
    const gain = Math.min(predationGain(preyTotals?.[id], mine, t), Math.max(0, t.cap - mine));
    if (gain <= 0) continue;
    out[id] = { rolled: entry.rolled, use: Math.round((entry.use + gain) * 1000) / 1000 };
  }
  return out;
}

/* ------------------------------------------------------------------ a medida (o que o personagem sabe) */

/** Os valores medidos: total arredondado em % inteiro, só `topN` maiores quando `topN > 0`. */
export function measureValues(totalsById, { topN = 0 } = {}) {
  const rows = Object.entries(totalsById ?? {}).map(([id, total]) => [id, Math.round(num(total))]);
  rows.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const kept = topN > 0 ? rows.slice(0, topN) : rows;
  return Object.fromEntries(kept);
}

/** A medida guardada, limpa. Sem medida, `null`. */
export function normalizeMeasure(raw) {
  if (!raw || typeof raw !== "object") return null;
  const values = {};
  for (const [id, value] of Object.entries(raw.values ?? {})) if (id && Number.isFinite(Number(value))) values[id] = Math.round(Number(value));
  if (!Object.keys(values).length) return null;
  return { date: num(raw.date), source: String(raw.source ?? ""), values };
}

/** "14/11" a partir de um instante (ms). Sem data, vazio. */
export function measureDateText(ms) {
  const n = num(ms);
  if (n <= 0) return "";
  const d = new Date(n);
  const two = x => String(x).padStart(2, "0");
  return `${two(d.getDate())}/${two(d.getMonth() + 1)}`;
}

/** Um número em % com vírgula (18,3% / 9%): uma casa só quando precisa. */
export function formatPercent(value) {
  const rounded = Math.round(num(value) * 10) / 10;
  return `${String(rounded).replace(".", ",")}%`;
}

/** Os "chips" do jogador: cada elemento do catálogo com o valor medido, ou "?". Ordena os medidos primeiro (maior antes). */
export function playerChips(measure, elements) {
  const m = normalizeMeasure(measure);
  const date = m ? measureDateText(m.date) : "";
  const chips = (elements ?? []).map(el => {
    const has = m && Object.hasOwn(m.values, el.id);
    return { id: el.id, label: el.label, color: el.color ?? "", known: Boolean(has), value: has ? m.values[el.id] : null, date: has ? date : "" };
  });
  return chips.sort((a, b) => Number(b.known) - Number(a.known) || (b.value ?? 0) - (a.value ?? 0));
}

/** As linhas do card do cristal (rótulo + %), com os valores medidos e os nomes atuais. */
export function measureCardRows(values, labelOf) {
  return Object.entries(values ?? {})
    .sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])))
    .map(([id, value]) => ({ id, label: labelOf ? labelOf(id) : id, value }));
}
