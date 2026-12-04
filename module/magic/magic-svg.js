/**
 * Desenhos em SVG da Magia (Lote 4a): o glifo de uma runa e o círculo mágico de um circuito. PURO: devolve texto, sem
 * DOM. Só números e constantes entram no texto (nenhuma string de documento), então não há o que escapar.
 *
 * O círculo sai igual toda vez e em todo lugar: é função da forma lógica (`circleSpec`), nunca da posição das runas.
 */
import { hashString } from "./circuit-seed.js";

const GOLD = "#e8c170";
const CYAN = "#6ee7ff";
const ORANGE = "#ff9b5c";

const round = n => Math.round(n * 100) / 100;

/** Só caracteres que um caminho SVG aceita (o dado vem do conjunto, mas o glifo chega por settings: nada passa sem conferir). */
const SAFE_PATH = /^[MLQZ0-9 .-]*$/;

/** O contorno de um glifo como dado de caminho SVG (caixa 24 × 32), ou "" se o glifo não é do conjunto. */
export function glyphPathData(glyph) {
  const d = glyph?.path;
  return typeof d === "string" && SAFE_PATH.test(d) ? d : "";
}

/** O selo: anel externo, anel interno tracejado e 8 marcas (caixa 40 × 40, centro 20,20). */
function sealMarks() {
  let ticks = "";
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    const c = Math.cos(a);
    const s = Math.sin(a);
    ticks += `M${round(20 + c * 15.4)} ${round(20 + s * 15.4)}L${round(20 + c * 18.6)} ${round(20 + s * 18.6)}`;
  }
  return `<circle cx="20" cy="20" r="18.6" fill="none" stroke="currentColor" stroke-width="1" opacity="0.85"/><circle cx="20" cy="20" r="15.4" fill="none" stroke="currentColor" stroke-width="0.7" stroke-dasharray="1.6 1.9" opacity="0.7"/><path d="${ticks}" fill="none" stroke="currentColor" stroke-width="1" stroke-linecap="round" opacity="0.85"/>`;
}

/**
 * O glifo de uma runa: o símbolo preenchido (`currentColor`: quem usa escolhe a cor pelo CSS). Com `ring: true` vem dentro
 * do selo (anel com marcas), numa caixa quadrada de `size`; sem ele, só o símbolo, numa caixa de 24 × 32 (para dentro de
 * nós já redondos).
 * @param {{char: string, path: string}} glyph - um item de `GLYPH_POOL` (`rune.glyph`)
 */
export function glyphSvg(glyph, { size = 32, ring = false, className = "nihility-glyph" } = {}) {
  const d = glyphPathData(glyph);
  if (!d) return "";
  const label = `class="${className}"`;
  if (ring) return `<svg ${label} width="${size}" height="${size}" viewBox="0 0 40 40" fill="currentColor" aria-hidden="true">${sealMarks()}<path transform="translate(11.6 8.8) scale(0.7)" d="${d}"/></svg>`;
  const height = round((size * 32) / 24);
  return `<svg ${label} width="${size}" height="${height}" viewBox="0 0 24 32" fill="currentColor" aria-hidden="true"><path d="${d}"/></svg>`;
}

/** Uma cor estável por elemento (o catálogo do Mestre pode ter qualquer elemento). */
export function elementColor(runeId) {
  return `hsl(${hashString(runeId) % 360} 78% 66%)`;
}

const polygonPoints = (cx, cy, r, sides, rotation = -Math.PI / 2) =>
  Array.from({ length: sides }, (_, i) => {
    const a = rotation + (i * 2 * Math.PI) / sides;
    return [round(cx + Math.cos(a) * r), round(cy + Math.sin(a) * r)];
  });

/**
 * O círculo mágico do circuito (mesmo desenho no editor, no card do Mestre e, depois, no mapa).
 * @param {object} spec - `circleSpec(circuit, catalog)`
 * @param {{byId: Record<string, object>}} catalog - para os glifos do anel externo
 */
export function circleSvg(spec, catalog, { size = 170, className = "nihility-circle" } = {}) {
  const C = 200;
  const parts = [];
  parts.push(`<circle cx="${C}" cy="${C}" r="192" stroke="${GOLD}" stroke-width="5"/>`);
  parts.push(`<circle cx="${C}" cy="${C}" r="${spec.doubleRing ? 178 : 172}" stroke="${GOLD}" stroke-width="2"/>`);
  if (spec.doubleRing) parts.push(`<circle cx="${C}" cy="${C}" r="166" stroke="${GOLD}" stroke-width="2"/>`);
  for (let i = 0; i < Math.min(spec.rings - 1, 9); i++) parts.push(`<circle cx="${C}" cy="${C}" r="${round(150 - i * 7)}" stroke="${ORANGE}" stroke-width="1.6" opacity="0.7"/>`);

  const main = spec.vertices?.length ? elementColor(spec.vertices[0]) : ORANGE;
  const R = 130;
  if (spec.polygon === "sector") {
    parts.push(`<path d="M${C} ${C}L${round(C + Math.cos(-2.2) * R)} ${round(C + Math.sin(-2.2) * R)}A${R} ${R} 0 0 1 ${round(C + Math.cos(-0.94) * R)} ${round(C + Math.sin(-0.94) * R)}Z" stroke="${main}" stroke-width="4"/>`);
  } else if (spec.polygon === "lines") {
    for (const dx of [-30, 0, 30]) parts.push(`<path d="M${C + dx} ${C - R}V${C + R}" stroke="${main}" stroke-width="3"/>`);
  } else if (spec.polygon >= 3) {
    parts.push(`<polygon points="${polygonPoints(C, C, R, spec.polygon).map(p => p.join(",")).join(" ")}" stroke="${main}" stroke-width="4"/>`);
  } else {
    parts.push(`<circle cx="${C}" cy="${C}" r="${R}" stroke="${main}" stroke-width="3"/>`);
  }

  // Um elemento por vértice (cor própria); sem polígono, os elementos se distribuem num anel.
  const corners = spec.polygon >= 3 ? polygonPoints(C, C, R, spec.polygon) : polygonPoints(C, C, R, Math.max(spec.vertices?.length || 1, 3));
  (spec.vertices ?? []).forEach((id, i) => {
    const [x, y] = corners[i % corners.length];
    parts.push(`<circle cx="${x}" cy="${y}" r="9" fill="${elementColor(id)}" stroke="none"/>`);
  });

  if (spec.dashed) parts.push(`<polygon points="${polygonPoints(C, C, 82, 3, Math.PI / 2).map(p => p.join(",")).join(" ")}" stroke="${CYAN}" stroke-width="2.5" stroke-dasharray="10 8"/>`);
  for (let i = 0; i < Math.min(spec.seals ?? 0, 4); i++) parts.push(`<rect x="${C - 70 + i * 36}" y="${C + 52}" width="26" height="26" stroke="${GOLD}" stroke-width="2.5"/>`);

  parts.push(`<circle cx="${C}" cy="${C}" r="46" stroke="${GOLD}" stroke-width="3"/>`);
  parts.push(`<path d="M${C} ${C - 34}V${C + 34}M${C - 18} ${C - 14}L${C} ${C - 26}L${C + 18} ${C - 14}M${C - 18} ${C + 14}L${C} ${C + 26}L${C + 18} ${C + 14}" stroke="${GOLD}" stroke-width="5"/>`);

  // Anel externo: o glifo de cada runa na ordem do fluxo (sem a Ignição, que é o centro).
  const outer = (spec.outer ?? []).filter(id => id !== spec.center);
  outer.forEach((id, i) => {
    const d = glyphPathData(catalog?.byId?.[id]?.glyph);
    if (!d) return;
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / Math.max(outer.length, 1);
    const x = round(C + Math.cos(a) * 184);
    const y = round(C + Math.sin(a) * 184);
    parts.push(`<g transform="translate(${round(x - 10)} ${round(y - 13)}) scale(0.83)"><rect x="-2" y="-2" width="28" height="36" rx="6" fill="#10121a" stroke="none"/><path d="${d}" fill="${GOLD}" stroke="none"/></g>`);
  });

  return `<svg class="${className}" width="${size}" height="${size}" viewBox="0 0 400 400" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${parts.join("")}</svg>`;
}
