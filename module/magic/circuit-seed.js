/**
 * Semente do mundo e glifos das runas (Magia, Lote 0). PURO: nada de Foundry, nada de settings.
 *
 * O glifo de uma runa é função pura de (semente do mundo, chave fixa da runa): o mesmo mundo dá sempre o
 * mesmo desenho; um mundo novo, outro alfabeto. A chave é a da runa (`element:fire`), nunca a posição na
 * lista nem o nome, então renomear ou reordenar um catálogo não muda nenhum glifo.
 *
 * Quem GRAVA a semente (setting de mundo `magicSeed`, "re-sortear o alfabeto") é do Lote 4; aqui só a conta.
 */

/** A grade de pontos de um glifo: 3 colunas × 4 linhas, pontos numerados 0..11 (índice = linha * 3 + coluna). */
export const GLYPH_GRID = Object.freeze({ cols: 3, rows: 4, points: 12 });

/** Quantos traços ligados um glifo tem (3 a 5). */
export const GLYPH_STROKES = Object.freeze({ min: 3, max: 5 });

/** Hash de texto, 32 bits (FNV-1a). */
export function hashString(text) {
  let h = 0x811c9dc5;
  const s = String(text ?? "");
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** Gerador de números em [0, 1) a partir de um inteiro de 32 bits (mulberry32). Determinístico. */
export function seededRandom(seedInt) {
  let a = seedInt >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A semente como texto limpo (maiúsculas, sem espaços); "" se não há semente. */
export function normalizeSeed(seed) {
  return String(seed ?? "").trim().toUpperCase();
}

/**
 * Sorteia uma semente nova (6 dígitos hexadecimais, como o "7F3A" do mockup, só que mais longa).
 * @param {() => number} [random] - [0, 1); injetável nos testes
 */
export function generateSeed(random = Math.random) {
  let out = "";
  for (let i = 0; i < 6; i++) out += Math.floor(random() * 16).toString(16).toUpperCase();
  return out;
}

/**
 * Lê a semente guardada no mundo. Sem semente (primeiro uso) devolve uma nova com `isNew: true`: quem chama a
 * grava. Pura: não escreve em lugar nenhum.
 */
export function resolveWorldSeed(stored, random = Math.random) {
  const seed = normalizeSeed(stored);
  return seed ? { seed, isNew: false } : { seed: generateSeed(random), isNew: true };
}

const coordsOf = index => ({ col: index % GLYPH_GRID.cols, row: Math.floor(index / GLYPH_GRID.cols) });

/** O traço entre dois pontos como texto canônico (sem direção: "2-7" e "7-2" são o mesmo traço). */
function strokeKey(a, b) {
  return a < b ? `${a}-${b}` : `${b}-${a}`;
}

/**
 * O glifo de uma runa. `attempt` > 0 é o "Redesenhar" do Mestre (sorteia outro desenho para a mesma runa).
 * @returns {{strokes: Array<[number, number]>, dot: number|null, arc: number|null, attempt: number, signature: string}}
 *   `strokes`: traços ligados em cadeia (cada um começa onde o anterior terminou); `dot`: ponto solto opcional;
 *   `arc`: ponto onde um arco curva o desenho (opcional); `signature`: texto canônico para comparar glifos
 */
export function glyphFor(seed, key, attempt = 0) {
  const rand = seededRandom(hashString(`${normalizeSeed(seed)}|${key}|${Math.max(0, Math.floor(attempt) || 0)}`));
  const count = GLYPH_STROKES.min + Math.floor(rand() * (GLYPH_STROKES.max - GLYPH_STROKES.min + 1));
  const strokes = [];
  const used = new Set();
  let at = Math.floor(rand() * GLYPH_GRID.points);
  let guard = 0;
  while (strokes.length < count && guard++ < 200) {
    const next = Math.floor(rand() * GLYPH_GRID.points);
    if (next === at || used.has(strokeKey(at, next))) continue;
    used.add(strokeKey(at, next));
    strokes.push([at, next]);
    at = next;
  }
  const touched = new Set(strokes.flat());
  const free = Array.from({ length: GLYPH_GRID.points }, (_, i) => i).filter(i => !touched.has(i));
  const dot = rand() < 0.5 && free.length ? free[Math.floor(rand() * free.length)] : null;
  const arc = rand() < 0.3 ? strokes[Math.floor(rand() * strokes.length)][0] : null;
  const signature = `${[...used].sort().join(",")}|${dot ?? "-"}|${arc ?? "-"}`;
  return { strokes, dot, arc, attempt: Math.max(0, Math.floor(attempt) || 0), signature };
}

/** O quanto dois glifos se parecem: 0 = idênticos, 1 = nada em comum (Jaccard sobre os traços sem direção). */
export function glyphDistance(a, b) {
  const sa = new Set((a?.strokes ?? []).map(([x, y]) => strokeKey(x, y)));
  const sb = new Set((b?.strokes ?? []).map(([x, y]) => strokeKey(x, y)));
  if (!sa.size && !sb.size) return 0;
  let both = 0;
  for (const k of sa) if (sb.has(k)) both++;
  return 1 - both / (sa.size + sb.size - both);
}

/** As coordenadas (coluna, linha) de um ponto da grade, para o desenho em SVG. */
export function glyphPoint(index) {
  return coordsOf(index);
}

/**
 * Glifos para um conjunto de chaves, sem dois "parecidos demais": em ordem alfabética das chaves, quem fica perto
 * demais de um glifo já dado (distância abaixo de `minDistance`) ganha o próximo `attempt`. Como a ordem é a das
 * chaves, e não a do catálogo, reordenar o catálogo não muda nada. `fixed` (chave → glifo) são os glifos que o
 * Mestre travou: entram como estão e contam para a comparação.
 * @param {string} seed
 * @param {string[]} keys
 * @param {{minDistance?: number, fixed?: Record<string, object>, attempts?: Record<string, number>}} [options]
 * @returns {Map<string, object>}
 */
export function assignGlyphs(seed, keys, { minDistance = 0.4, fixed = {}, attempts = {} } = {}) {
  const out = new Map();
  const given = [];
  for (const key of keys) {
    if (fixed[key]) {
      out.set(key, fixed[key]);
      given.push(fixed[key]);
    }
  }
  for (const key of [...new Set(keys)].sort()) {
    if (out.has(key)) continue;
    let attempt = Number(attempts[key]) || 0;
    let glyph = glyphFor(seed, key, attempt);
    // O "Redesenhar" manual (attempts) é respeitado; a conferência só avança além dele.
    for (let i = 0; i < 40 && given.some(g => glyphDistance(g, glyph) < minDistance); i++) glyph = glyphFor(seed, key, ++attempt);
    out.set(key, glyph);
    given.push(glyph);
  }
  return out;
}
