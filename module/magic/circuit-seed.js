/**
 * Semente do mundo e glifos das runas (Magia, Lote 0; glifos reais desde a 1.136.0). PURO: nada de Foundry, nada de settings.
 *
 * O glifo de uma runa é um símbolo de verdade (Futhark, Ogham, alquímico, astrológico, matemático) sorteado do conjunto
 * `glyph-pool.js`: função pura de (semente do mundo, chave fixa da runa). O mesmo mundo dá sempre o mesmo alfabeto; um
 * mundo novo, outro. A chave é a da runa (`element:fire`), nunca a posição na lista nem o nome, então renomear ou
 * reordenar um catálogo não muda nenhum glifo. Duas runas nunca dividem o mesmo glifo.
 *
 * Quem GRAVA a semente (setting de mundo `magicSeed`, "re-sortear o alfabeto") é do lado Foundry; aqui só a conta.
 */
import { GLYPH_POOL, GLYPH_POOL_GROUPS } from "./glyph-pool.js";

export { GLYPH_POOL, GLYPH_POOL_GROUPS };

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

/** O glifo do conjunto que tem este caractere (ou null). É o caractere que o mundo guarda (travas do Mestre). */
export function glyphByChar(char) {
  return GLYPH_BY_CHAR.get(String(char ?? "")) ?? null;
}

const GLYPH_BY_CHAR = new Map(GLYPH_POOL.map(g => [g.char, g]));

/**
 * De qual parte do conjunto uma runa sorteia. Elementos (Tipos de Dano) pegam alquímicos e astrológicos; controle e formas
 * (Número, Alcance, Se, Esfera…) pegam símbolos matemáticos; o resto (Efeitos, Condições, Estruturas, runas do Mestre)
 * pega Futhark, medievais e Ogham.
 * @param {string} runeId - `<grupo>:<chave>`
 */
export function glyphGroupOf(runeId) {
  const group = String(runeId ?? "").split(":")[0];
  if (group === "element") return "element";
  if (group === "control" || group === "form") return "math";
  return "rune";
}

/** Os glifos de um grupo do conjunto embaralhados pela semente: a ordem em que o grupo é distribuído neste mundo. */
function shuffledGroup(seed, group) {
  const list = GLYPH_POOL.filter(g => g.group === group);
  const rand = seededRandom(hashString(`${normalizeSeed(seed)}|pool|${group}`));
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

/**
 * Glifos para um conjunto de chaves, sem dois iguais. Cada chave tem uma posição preferida na lista embaralhada do seu
 * grupo (hash da semente e da chave) e, se ela já está tomada, vai para a próxima livre; as chaves são tratadas em
 * ordem alfabética, e não na do catálogo, então reordenar o catálogo não muda nada, e acrescentar uma runa quase nunca
 * mexe nas outras. `fixed` (chave → caractere) são os glifos que o Mestre travou: entram como estão e ninguém mais os
 * usa. "Redesenhar" (`attempts`, chave → n) escolhe outro ponto de partida na mesma lista.
 * Grupo esgotado (um Mestre com centenas de runas): sobra de qualquer grupo.
 * @param {string} seed
 * @param {string[]} keys
 * @param {{fixed?: Record<string, string>, attempts?: Record<string, number>, groupOf?: (key: string) => string}} [options]
 * @returns {Map<string, {char: string, group: string, path: string}>}
 */
export function assignGlyphs(seed, keys, { fixed = {}, attempts = {}, groupOf = glyphGroupOf } = {}) {
  const out = new Map();
  const used = new Set();
  for (const key of keys) {
    const glyph = glyphByChar(fixed[key]);
    if (glyph && !used.has(glyph.char)) {
      out.set(key, glyph);
      used.add(glyph.char);
    }
  }
  const lists = Object.fromEntries(GLYPH_POOL_GROUPS.map(g => [g, shuffledGroup(seed, g)]));
  const everything = GLYPH_POOL_GROUPS.flatMap(g => lists[g]);
  for (const key of [...new Set(keys)].sort()) {
    if (out.has(key)) continue;
    const attempt = Math.max(0, Math.floor(Number(attempts[key])) || 0);
    const list = lists[groupOf(key)] ?? everything;
    const start = (hashString(`${normalizeSeed(seed)}|${key}`) + attempt * 7) % list.length;
    let pick = null;
    for (let i = 0; i < list.length && !pick; i++) {
      const candidate = list[(start + i) % list.length];
      if (!used.has(candidate.char)) pick = candidate;
    }
    pick ??= everything.find(g => !used.has(g.char)) ?? list[start];
    out.set(key, pick);
    used.add(pick.char);
  }
  return out;
}
