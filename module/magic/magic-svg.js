/**
 * Desenhos em SVG da Magia (Lote 4a): o glifo de uma runa e o círculo mágico de um circuito. PURO: devolve texto, sem
 * DOM. Só números e constantes entram no texto (nenhuma string de documento), então não há o que escapar.
 *
 * O círculo sai igual toda vez e em todo lugar: é função da forma lógica (`circleSpec`), nunca da posição das runas.
 */
import { GLYPH_GRID, hashString } from "./circuit-seed.js";

const GOLD = "#e8c170";
const CYAN = "#6ee7ff";
const ORANGE = "#ff9b5c";

const round = n => Math.round(n * 100) / 100;

/** Coordenada de um ponto da grade do glifo (viewBox 24 × 32). */
function pointXY(index) {
  const col = index % GLYPH_GRID.cols;
  const row = Math.floor(index / GLYPH_GRID.cols);
  return { x: 4 + col * 8, y: 4 + row * 8 };
}

/**
 * O glifo de uma runa. `currentColor` no traço: quem usa escolhe a cor pelo CSS.
 * @param {{strokes: Array<[number, number]>, dot: number|null, arc: number|null}} glyph
 */
export function glyphSvg(glyph, { size = 32, strokeWidth = 1.8, className = "nihility-glyph" } = {}) {
  if (!glyph?.strokes) return "";
  const lines = glyph.strokes
    .map(([a, b]) => {
      const p = pointXY(a);
      const q = pointXY(b);
      return `<path d="M${p.x} ${p.y}L${q.x} ${q.y}"/>`;
    })
    .join("");
  const dot = glyph.dot === null || glyph.dot === undefined ? "" : (() => { const p = pointXY(glyph.dot); return `<circle cx="${p.x}" cy="${p.y}" r="1.4" fill="currentColor" stroke="none"/>`; })();
  const arc = glyph.arc === null || glyph.arc === undefined ? "" : (() => { const p = pointXY(glyph.arc); return `<path d="M${p.x - 3.5} ${p.y}a3.5 3.5 0 0 1 7 0"/>`; })();
  const height = round((size * 32) / 24);
  return `<svg class="${className}" width="${size}" height="${height}" viewBox="0 0 24 32" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${lines}${arc}${dot}</svg>`;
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
    const glyph = catalog?.byId?.[id]?.glyph;
    if (!glyph) return;
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / Math.max(outer.length, 1);
    const x = round(C + Math.cos(a) * 184);
    const y = round(C + Math.sin(a) * 184);
    const body = glyphSvg(glyph, { size: 20, strokeWidth: 2.2, className: "" }).replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "").replace(/currentColor/g, GOLD);
    parts.push(`<g transform="translate(${round(x - 10)} ${round(y - 13)}) scale(0.83)" stroke="${GOLD}" stroke-width="2.4"><rect x="-2" y="-2" width="28" height="36" rx="6" fill="#10121a" stroke="none"/>${body}</g>`);
  });

  return `<svg class="${className}" width="${size}" height="${size}" viewBox="0 0 400 400" fill="none" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${parts.join("")}</svg>`;
}
