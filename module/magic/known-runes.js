/**
 * Runas conhecidas e a paleta do editor (Magia, Lote 4a). PURO.
 *
 * Cada personagem conhece um conjunto de runas (`system.magic.knownRunes`, ids do catálogo); o que "todos conhecem"
 * (Ignição, Número, o alvo, Ferir, o Físico) vale para qualquer um. Só o Mestre dá ou tira runas; o Mestre, ao editar,
 * conhece todas. A paleta do editor mostra só o que quem edita conhece.
 */

/** As categorias da paleta (os chips do editor) e os tipos de runa que cada uma reúne. */
export const PALETTE_CATEGORIES = Object.freeze([
  { id: "all", label: "Todas", kinds: null },
  { id: "element", label: "Elemento", kinds: ["element"] },
  { id: "form", label: "Forma", kinds: ["form", "area", "range", "target"] },
  { id: "effect", label: "Efeito", kinds: ["damage", "effect", "condition", "structure"] },
  { id: "number", label: "Número", kinds: ["number"] },
  { id: "control", label: "Controle", kinds: ["ignition", "cost", "repeat", "while", "if", "sub"] },
  { id: "free", label: "Livre", kinds: ["free", "gm"] }
]);

/** A categoria de uma runa na paleta. */
export function runeCategoryOf(rune) {
  return PALETTE_CATEGORIES.find(c => c.kinds?.includes(rune?.kind))?.id ?? "control";
}

export function runeCategoryLabel(rune) {
  return PALETTE_CATEGORIES.find(c => c.id === runeCategoryOf(rune))?.label ?? "Controle";
}

/** Runas que a paleta do editor ainda não sabe montar (sub-círculo vem depois; a Ignição já está no centro). */
export const NOT_IN_PALETTE = Object.freeze(["control:ignition", "control:sub"]);

/** A lista guardada, limpa (ids únicos, sem vazios). */
export function sanitizeKnown(list) {
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const id = String(raw ?? "").trim();
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

export function knownAdded(list, id) {
  return sanitizeKnown([...sanitizeKnown(list), id]);
}

export function knownRemoved(list, id) {
  return sanitizeKnown(list).filter(k => k !== id);
}

/** Quem editando conhece a runa? `all` (o Mestre) conhece todas; senão vale o "todos conhecem" do catálogo e a lista. */
export function runeIsKnown(rune, known, all = false) {
  if (!rune) return false;
  return all || Boolean(rune.everyoneKnows) || sanitizeKnown(known).includes(rune.id);
}

/**
 * As runas da paleta: as que quem edita conhece, filtradas por categoria e busca.
 * @param {{runes: object[]}} catalog
 * @param {{known?: string[], all?: boolean, text?: string, category?: string}} [options]
 */
export function paletteRunes(catalog, { known = [], all = false, text = "", category = "all" } = {}) {
  const q = String(text ?? "").trim().toLowerCase();
  const cat = PALETTE_CATEGORIES.find(c => c.id === category) ?? PALETTE_CATEGORIES[0];
  return (catalog?.runes ?? []).filter(rune => {
    if (NOT_IN_PALETTE.includes(rune.id)) return false;
    if (!runeIsKnown(rune, known, all)) return false;
    if (cat.kinds && !cat.kinds.includes(rune.kind)) return false;
    if (q && !`${rune.name} ${rune.techName} ${rune.meaning}`.toLowerCase().includes(q)) return false;
    return true;
  });
}

/** As runas que o Mestre ainda pode dar a alguém (não são de todos e a pessoa ainda não tem). */
export function givableRunes(catalog, known) {
  const have = new Set(sanitizeKnown(known));
  return (catalog?.runes ?? []).filter(r => !r.everyoneKnows && !have.has(r.id) && !NOT_IN_PALETTE.includes(r.id));
}

/** As runas que a pessoa tem além das de todos, ordenadas pelo catálogo; id que sumiu do catálogo vem como "desconhecida". */
export function knownRuneRows(catalog, known) {
  return sanitizeKnown(known).map(id => {
    const rune = catalog?.byId?.[id];
    return rune ? { id, rune, missing: false } : { id, rune: null, missing: true };
  });
}
