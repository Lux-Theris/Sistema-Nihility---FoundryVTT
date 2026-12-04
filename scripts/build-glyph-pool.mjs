#!/usr/bin/env node
/**
 * Gera `module/magic/glyph-pool.js` (as runas e os símbolos da Magia) a partir de fontes TrueType livres.
 * Ferramenta de desenvolvimento: NÃO roda no `check.mjs`; o arquivo gerado é dado versionado.
 *
 *   node scripts/build-glyph-pool.mjs <pasta-das-fontes>
 *
 * A pasta precisa ter: NotoSansRunic-Regular.ttf, NotoSansOgham-Regular.ttf, NotoSansSymbols-Regular.ttf,
 * NotoSansSymbols2-Regular.ttf, NotoSansMath-Regular.ttf e OFL.txt (as fontes Noto são SIL OFL 1.1, de
 * https://github.com/notofonts). Zero dependências: o leitor de TrueType (cmap 4/12, loca, glyf simples e
 * compostos, curvas quadráticas) é deste arquivo.
 *
 * Cada glifo vira o contorno (preenchido, sem traço) como dado de caminho SVG numa caixa de 24 × 32, centrado,
 * com a proporção da fonte, eixo y para baixo.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const fontDir = process.argv[2];
if (!fontDir) {
  console.error("Uso: node scripts/build-glyph-pool.mjs <pasta-das-fontes>");
  process.exit(1);
}

/* ------------------------------------------------------------------------------------------ TrueType */

function readFont(file) {
  const buf = fs.readFileSync(file);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const tables = {};
  const numTables = dv.getUint16(4);
  for (let i = 0; i < numTables; i++) {
    const o = 12 + i * 16;
    const tag = String.fromCharCode(buf[o], buf[o + 1], buf[o + 2], buf[o + 3]);
    tables[tag] = { offset: dv.getUint32(o + 8), length: dv.getUint32(o + 12) };
  }
  for (const need of ["head", "maxp", "cmap", "loca", "glyf"]) if (!tables[need]) throw new Error(`${file}: sem a tabela ${need}`);
  const head = tables.head.offset;
  const unitsPerEm = dv.getUint16(head + 18);
  const longLoca = dv.getInt16(head + 50) === 1;
  const numGlyphs = dv.getUint16(tables.maxp.offset + 4);
  const font = { dv, tables, unitsPerEm, longLoca, numGlyphs, cmap: readCmap(dv, tables.cmap.offset), cache: new Map() };
  return font;
}

/** O mapa caractere → índice de glifo (formatos 12 e 4; o 12 vale mais). */
function readCmap(dv, base) {
  const n = dv.getUint16(base + 2);
  const map = new Map();
  const subs = [];
  for (let i = 0; i < n; i++) {
    const platform = dv.getUint16(base + 4 + i * 8);
    const encoding = dv.getUint16(base + 6 + i * 8);
    const offset = base + dv.getUint32(base + 8 + i * 8);
    const format = dv.getUint16(offset);
    if ((format === 4 || format === 12) && (platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10)))) subs.push({ format, offset });
  }
  subs.sort((a, b) => a.format - b.format); // 4 primeiro, 12 por cima
  for (const { format, offset } of subs) {
    if (format === 12) {
      const groups = dv.getUint32(offset + 12);
      for (let g = 0; g < groups; g++) {
        const o = offset + 16 + g * 12;
        const start = dv.getUint32(o);
        const end = dv.getUint32(o + 4);
        const glyph = dv.getUint32(o + 8);
        for (let c = start; c <= end; c++) map.set(c, glyph + (c - start));
      }
    } else {
      const segX2 = dv.getUint16(offset + 6);
      const seg = segX2 / 2;
      const endBase = offset + 14;
      const startBase = endBase + segX2 + 2;
      const deltaBase = startBase + segX2;
      const rangeBase = deltaBase + segX2;
      for (let s = 0; s < seg; s++) {
        const end = dv.getUint16(endBase + s * 2);
        const start = dv.getUint16(startBase + s * 2);
        const delta = dv.getInt16(deltaBase + s * 2);
        const rangeOffset = dv.getUint16(rangeBase + s * 2);
        for (let c = start; c <= end && c !== 0xffff; c++) {
          let g;
          if (rangeOffset === 0) g = (c + delta) & 0xffff;
          else {
            const at = rangeBase + s * 2 + rangeOffset + (c - start) * 2;
            g = dv.getUint16(at);
            if (g !== 0) g = (g + delta) & 0xffff;
          }
          if (g) map.set(c, g);
        }
      }
    }
  }
  return map;
}

function glyphRange(font, index) {
  const { dv, tables, longLoca } = font;
  const loca = tables.loca.offset;
  const a = longLoca ? dv.getUint32(loca + index * 4) : dv.getUint16(loca + index * 2) * 2;
  const b = longLoca ? dv.getUint32(loca + index * 4 + 4) : dv.getUint16(loca + index * 2 + 2) * 2;
  return { start: tables.glyf.offset + a, length: b - a };
}

/** Contornos de um glifo: lista de listas de pontos `{x, y, on}` (unidades da fonte, y para cima). */
function glyphContours(font, index, depth = 0) {
  if (depth > 6 || index >= font.numGlyphs) return [];
  if (font.cache.has(index)) return font.cache.get(index);
  const { dv } = font;
  const { start, length } = glyphRange(font, index);
  let contours = [];
  if (length > 0) {
    const nContours = dv.getInt16(start);
    let p = start + 10;
    if (nContours >= 0) {
      const ends = [];
      for (let i = 0; i < nContours; i++, p += 2) ends.push(dv.getUint16(p));
      const nPoints = nContours ? ends[ends.length - 1] + 1 : 0;
      const insLen = dv.getUint16(p);
      p += 2 + insLen;
      const flags = [];
      while (flags.length < nPoints) {
        const f = dv.getUint8(p++);
        flags.push(f);
        if (f & 8) {
          let rep = dv.getUint8(p++);
          while (rep-- > 0) flags.push(f);
        }
      }
      const xs = [];
      let x = 0;
      for (let i = 0; i < nPoints; i++) {
        const f = flags[i];
        if (f & 2) {
          const d = dv.getUint8(p++);
          x += f & 16 ? d : -d;
        } else if (!(f & 16)) {
          x += dv.getInt16(p);
          p += 2;
        }
        xs.push(x);
      }
      const ys = [];
      let y = 0;
      for (let i = 0; i < nPoints; i++) {
        const f = flags[i];
        if (f & 4) {
          const d = dv.getUint8(p++);
          y += f & 32 ? d : -d;
        } else if (!(f & 32)) {
          y += dv.getInt16(p);
          p += 2;
        }
        ys.push(y);
      }
      let from = 0;
      for (const end of ends) {
        const pts = [];
        for (let i = from; i <= end; i++) pts.push({ x: xs[i], y: ys[i], on: Boolean(flags[i] & 1) });
        if (pts.length) contours.push(pts);
        from = end + 1;
      }
    } else {
      let more = true;
      while (more) {
        const flag = dv.getUint16(p);
        const child = dv.getUint16(p + 2);
        p += 4;
        let dx = 0;
        let dy = 0;
        if (flag & 1) {
          if (flag & 2) { dx = dv.getInt16(p); dy = dv.getInt16(p + 2); }
          p += 4;
        } else {
          if (flag & 2) { dx = dv.getInt8(p); dy = dv.getInt8(p + 1); }
          p += 2;
        }
        let a = 1, b = 0, c = 0, d = 1;
        const f2 = o => dv.getInt16(p + o) / 16384;
        if (flag & 8) { a = d = f2(0); p += 2; }
        else if (flag & 0x40) { a = f2(0); d = f2(2); p += 4; }
        else if (flag & 0x80) { a = f2(0); b = f2(2); c = f2(4); d = f2(6); p += 8; }
        for (const contour of glyphContours(font, child, depth + 1)) {
          contours.push(contour.map(pt => ({ x: a * pt.x + c * pt.y + dx, y: b * pt.x + d * pt.y + dy, on: pt.on })));
        }
        more = Boolean(flag & 0x20);
      }
    }
  }
  font.cache.set(index, contours);
  return contours;
}

/* ---------------------------------------------------------------------------------- contorno → segmentos */

/** Um contorno TrueType como lista de segmentos: `M x y`, `Q cx cy x y`, `L x y`, `Z`. */
function contourSegments(pts) {
  const n = pts.length;
  if (n < 2) return [];
  // Começa num ponto "on"; se não houver, no meio entre os dois primeiros.
  let first = pts.findIndex(p => p.on);
  let ring;
  if (first >= 0) ring = [...pts.slice(first), ...pts.slice(0, first)];
  else {
    const mid = { x: (pts[0].x + pts[1].x) / 2, y: (pts[0].y + pts[1].y) / 2, on: true };
    ring = [mid, ...pts.slice(1), pts[0]];
  }
  const segs = [{ t: "M", x: ring[0].x, y: ring[0].y }];
  let i = 1;
  let cur = ring[0];
  const close = ring[0];
  while (i <= ring.length) {
    const p = i === ring.length ? close : ring[i];
    if (p.on) {
      segs.push({ t: "L", x: p.x, y: p.y });
      cur = p;
      i++;
    } else {
      const next = i + 1 >= ring.length ? close : ring[i + 1];
      if (next.on) {
        segs.push({ t: "Q", cx: p.x, cy: p.y, x: next.x, y: next.y });
        cur = next;
        i += 2;
      } else {
        const m = { x: (p.x + next.x) / 2, y: (p.y + next.y) / 2 };
        segs.push({ t: "Q", cx: p.x, cy: p.y, x: m.x, y: m.y });
        cur = m;
        i++;
      }
    }
    if (i > ring.length) break;
  }
  void cur;
  segs.push({ t: "Z" });
  return segs;
}

/** Caixa que contém o desenho de verdade (as curvas amostradas, não os pontos de controle). */
function bounds(contours) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const add = (x, y) => { if (x < minX) minX = x; if (x > maxX) maxX = x; if (y < minY) minY = y; if (y > maxY) maxY = y; };
  for (const pts of contours) {
    let at = null;
    for (const s of contourSegments(pts)) {
      if (s.t === "M" || s.t === "L") { add(s.x, s.y); at = s; }
      else if (s.t === "Q") {
        for (let k = 1; k <= 8; k++) {
          const t = k / 8;
          const u = 1 - t;
          add(u * u * at.x + 2 * u * t * s.cx + t * t * s.x, u * u * at.y + 2 * u * t * s.cy + t * t * s.y);
        }
        at = s;
      }
    }
  }
  return minX === Infinity ? null : { minX, minY, maxX, maxY };
}

const BOX = { w: 24, h: 32, marginX: 2, marginY: 3 };
/** Altura mínima, já na caixa 24 × 32. */
const MIN_HEIGHT = 6;
const r1 = n => {
  const v = Math.round(n * 10) / 10;
  return Object.is(v, -0) ? 0 : v;
};

/** O contorno normalizado para a caixa 24 × 32 (centrado, mesma proporção, y para baixo) como dado de caminho. */
function normalizedPath(contours) {
  const b = bounds(contours);
  if (!b) return null;
  const w = b.maxX - b.minX;
  const h = b.maxY - b.minY;
  if (w <= 0 && h <= 0) return null;
  const scale = Math.min((BOX.w - BOX.marginX * 2) / Math.max(w, 1e-6), (BOX.h - BOX.marginY * 2) / Math.max(h, 1e-6));
  // Achatado demais (um traço horizontal, pontinhos) vira um risco ilegível em 20 px: fica de fora.
  if (h * scale < MIN_HEIGHT) return null;
  const ox = BOX.w / 2 - ((b.minX + b.maxX) / 2) * scale;
  const oy = BOX.h / 2 + ((b.minY + b.maxY) / 2) * scale;
  const X = x => r1(x * scale + ox);
  const Y = y => r1(oy - y * scale);
  let d = "";
  for (const pts of contours) {
    for (const s of contourSegments(pts)) {
      if (s.t === "M") d += `M${X(s.x)} ${Y(s.y)}`;
      else if (s.t === "L") d += `L${X(s.x)} ${Y(s.y)}`;
      else if (s.t === "Q") d += `Q${X(s.cx)} ${Y(s.cy)} ${X(s.x)} ${Y(s.y)}`;
      else d += "Z";
    }
  }
  return d;
}

/* ------------------------------------------------------------------------------------- o que entra */

const FONTS = {
  runic: "NotoSansRunic-Regular.ttf",
  ogham: "NotoSansOgham-Regular.ttf",
  symbols: "NotoSansSymbols-Regular.ttf",
  symbols2: "NotoSansSymbols2-Regular.ttf",
  math: "NotoSansMath-Regular.ttf"
};

const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const list = text => [...text].map(c => c.codePointAt(0));

/**
 * Os candidatos de cada grupo (ordem de preferência das fontes). O que a fonte não tem, ou desenha vazio, é
 * descartado e contado no relatório; o resto entra.
 */
const SOURCES = [
  // element: alquímicos e astrológicos (os quatro elementos, metais, planetas, signos)
  { group: "element", fonts: ["symbols2", "symbols"], codes: [
    ...range(0x1f700, 0x1f773), // alquímicos (fogo, ar, água, terra, ...)
    ...list("☉☽☿♀♂♃♄♅♆♇♈♉♊♋♌♍♎♏♐♑♒♓☊☋☌☍☿⚳⚴⚵⚶⚷⚸⚹⚺⚻⚼"),
    ...list("⛢⛎♁⚷⯓⯔⯕⯖⯗⯘⯙")
  ] },
  // math: símbolos de hoje (∞ ∑ ∏ ∫ ∂ ∇ √ ...), formas geométricas e de controle
  { group: "math", fonts: ["math", "symbols2", "symbols"], codes: [
    ...list("∞∑∏∫∬∮∂∇√∛∜∴∵∶∷⊕⊖⊗⊘⊙⊚⊛⊜⊝∅∈∉∋∌≡≢≈≉≅≠≤≥≪≫∝∀∃∄⊥⊤⊢⊣⊨⊩∠∡∢∟∥∦△▽◇◊○●◎□■▢▣⊞⊟⊠⊡∧∨∩∪⊂⊃⊆⊇⊏⊐⊑⊒⋂⋃⋀⋁⋄⋆⋈⋉⋊⌀⌘⎔⏣⏢⟂⟡⟐⟁⦶⦷⦸⦹⦺⦻⦼⦽⧖⧗⧫⨀⨁⨂⨄⨅⨆⬡⬢⬟⬠"),
    ...list("ℵℶℷℸℏ℘ℜℑℝℂℕℤℚ℧Ω∆∏∐⊓⊔⋇⋋⋌⋎⋏⋐⋑⋒⋓⋔⋕")
  ] },
  // rune: Futhark antigo e novo, medievais (letras, não a pontuação) e Ogham
  { group: "rune", fonts: ["runic"], codes: [...range(0x16a0, 0x16ea), ...range(0x16ee, 0x16f8)] },
  { group: "rune", fonts: ["ogham"], codes: range(0x1681, 0x169a) }
];

/** Contornos complexos demais (siglas e letras do bloco alquímico, por exemplo) borram em 20 px: ficam de fora. */
const MAX_PATH = { element: 700, math: 900, rune: 520 };

const outDir = path.join(root, "module", "magic");
const fonts = Object.fromEntries(Object.entries(FONTS).map(([k, f]) => [k, readFont(path.join(fontDir, f))]));

const pool = [];
const seenChar = new Set();
const seenPath = new Set();
const report = {};
for (const src of SOURCES) {
  for (const code of src.codes) {
    if (seenChar.has(code)) continue;
    let made = null;
    for (const name of src.fonts) {
      const font = fonts[name];
      const g = font.cmap.get(code);
      if (!g) continue;
      const d = normalizedPath(glyphContours(font, g));
      if (d && d.length > 8 && d.length <= (MAX_PATH[src.group] ?? 700)) { made = d; break; }
    }
    const stat = (report[src.group] ??= { ok: 0, skipped: 0 });
    if (!made || seenPath.has(made)) { stat.skipped++; continue; }
    seenChar.add(code);
    seenPath.add(made);
    stat.ok++;
    pool.push({ char: String.fromCodePoint(code), group: src.group, path: made });
  }
}

const copyright = [
  "Noto Sans Runic, Noto Sans Ogham, Noto Sans Symbols, Noto Sans Symbols 2 e Noto Sans Math:",
  "Copyright 2022 The Noto Project Authors (https://github.com/notofonts/runic, /ogham, /symbols, /math)."
];
const header = `/**
 * AS RUNAS E OS SÍMBOLOS DA MAGIA (dado gerado; NÃO editar à mão). Gerado por \`scripts/build-glyph-pool.mjs\`.
 *
 * Cada entrada é \`{ char, group, path }\`: o caractere (a identidade do glifo, é ele que o mundo guarda), o grupo
 * ("element" = alquímicos e astrológicos, "math" = símbolos matemáticos e formas, "rune" = Futhark, medievais e
 * Ogham) e o contorno preenchido como dado de caminho SVG numa caixa de 24 × 32 (centrado, y para baixo).
 *
 * Os contornos vêm das fontes Noto (SIL Open Font License 1.1, texto em \`module/magic/fonts-OFL.txt\`):
 * ${copyright.join("\n * ")}
 * Os contornos foram convertidos em dados de caminho, sem as fontes. A licença permite isso; este aviso e a OFL
 * ficam junto do dado.
 */
`;
const lines = pool.map(e => `  { char: ${JSON.stringify(e.char)}, group: "${e.group}", path: ${JSON.stringify(e.path)} }`);
const body = `${header}
/** Os três grupos do conjunto. */
export const GLYPH_POOL_GROUPS = Object.freeze(["element", "math", "rune"]);

/** O conjunto inteiro, congelado. */
export const GLYPH_POOL = Object.freeze([
${lines.join(",\n")}
].map(e => Object.freeze(e)));
`;
fs.writeFileSync(path.join(outDir, "glyph-pool.js"), body, "utf8");
fs.copyFileSync(path.join(fontDir, "OFL.txt"), path.join(outDir, "fonts-OFL.txt"));
const perGroup = {};
for (const e of pool) perGroup[e.group] = (perGroup[e.group] ?? 0) + 1;
console.log("Conjunto:", pool.length, perGroup, "descartados:", JSON.stringify(Object.fromEntries(Object.entries(report).map(([k, v]) => [k, v.skipped]))));
console.log(`${(body.length / 1024).toFixed(0)} KB em module/magic/glyph-pool.js`);
