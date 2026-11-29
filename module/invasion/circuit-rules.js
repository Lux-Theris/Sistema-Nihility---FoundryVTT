/**
 * Minigame "Circuito" (Invasão, lote 2; prancha 4) — a geração e a conferência, PURAS e testadas.
 *
 * Regras: uma grade de peças com fios. A ENTRADA fica à esquerda da linha `source` e a SAÍDA à direita da linha `sink`.
 * Cada clique GIRA uma peça 90° para a direita e gasta um GIRO (também numa peça que não é do caminho). Ligou a
 * entrada à saída antes do tempo ou dos giros acabarem: deu certo. Acabaram os giros sem ligar: falha (a janela cuida do
 * tempo). A pele só muda o desenho (tecnológica: trilhas de circuito; mágica: canais de runa).
 *
 * Solúvel por construção: o gerador PLANTA um caminho da entrada à saída (sem repetir casa), põe nele peças retas ou
 * curvas e depois gira cada uma de um jeito qualquer; o orçamento de giros é o que esse caminho pede (soma dos giros que
 * faltam) mais uma folga que cresce com as tentativas da dificuldade.
 */
import { makeRng } from "./sequence-rules.js";

/** Aberturas de uma peça (bits): N=1, L=2, S=4, O=8. */
export const N = 1;
export const E = 2;
export const S = 4;
export const W = 8;
/** Peça-base (rotação 0): reta (N–S), curva (N–L) e T (N–L–S; só de enfeite fora do caminho). */
export const BASE_MASKS = Object.freeze({ straight: N | S, corner: N | E, tee: N | E | S });

const clampInt = (value, min, max, fallback) => {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/** Gira as aberturas `turns` vezes para a direita (N→L→S→O→N). */
export function rotateMask(mask, turns = 1) {
  let m = mask & 15;
  const times = ((turns % 4) + 4) % 4;
  for (let i = 0; i < times; i++) m = ((m << 1) & 15) | (m >> 3);
  return m;
}

/** As aberturas de uma peça com a rotação atual. */
export function tileMask(tile, rot) {
  return rotateMask(BASE_MASKS[tile.kind] ?? 0, rot);
}

const DIRS = [
  { bit: N, dr: -1, dc: 0, opposite: S },
  { bit: E, dr: 0, dc: 1, opposite: W },
  { bit: S, dr: 1, dc: 0, opposite: N },
  { bit: W, dr: 0, dc: -1, opposite: E }
];

/** Quantos giros faltam para uma peça `kind` com rotação `rot` ficar com as aberturas `mask` (a reta tem 2 posições). */
export function turnsNeeded(kind, rot, mask) {
  for (let k = 0; k < 4; k++) if (rotateMask(BASE_MASKS[kind], rot + k) === mask) return k;
  return 0;
}

/** Um caminho plantado: entra na coluna 0, sai na última; `bends` colunas têm uma subida/descida (sem repetir casa). */
function plantPath(cols, rows, bends, rng) {
  let r = Math.floor(rng() * rows) % rows;
  const columns = [];
  for (let c = 0; c < cols - 1; c++) columns.push(c);
  for (let i = columns.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [columns[i], columns[j]] = [columns[j], columns[i]];
  }
  const bendColumns = new Set(columns.slice(0, Math.min(bends, columns.length)));
  const path = [];
  for (let c = 0; c < cols; c++) {
    path.push({ r, c });
    if (c < cols - 1 && bendColumns.has(c)) {
      let target = Math.floor(rng() * (rows - 1)) % (rows - 1);
      if (target >= r) target++;
      const step = target > r ? 1 : -1;
      while (r !== target) {
        r += step;
        path.push({ r, c });
      }
    }
  }
  return path;
}

/** Para cada casa do caminho, as aberturas que ela precisa (entrada pela esquerda na 1ª, saída pela direita na última). */
function requiredMasks(path) {
  return path.map((cell, i) => {
    let mask = 0;
    const from = i === 0 ? { r: cell.r, c: cell.c - 1 } : path[i - 1];
    const to = i === path.length - 1 ? { r: cell.r, c: cell.c + 1 } : path[i + 1];
    for (const other of [from, to]) {
      const dir = DIRS.find(d => cell.r + d.dr === other.r && cell.c + d.dc === other.c);
      mask |= dir.bit;
    }
    return mask;
  });
}

/** Quais casas a corrente alcança a partir da entrada (`"r,c"`), e se chegou à saída. */
export function flow(puzzle, rots) {
  const { cols, rows, tiles, source, sink } = puzzle;
  const powered = new Set();
  let connected = false;
  if (!(tileMask(tiles[source][0], rots[source][0]) & W)) return { powered, connected };
  const queue = [{ r: source, c: 0 }];
  powered.add(`${source},0`);
  while (queue.length) {
    const { r, c } = queue.shift();
    const mask = tileMask(tiles[r][c], rots[r][c]);
    if (r === sink && c === cols - 1 && mask & E) connected = true;
    for (const d of DIRS) {
      if (!(mask & d.bit)) continue;
      const nr = r + d.dr;
      const nc = c + d.dc;
      if (nr < 0 || nc < 0 || nr >= rows || nc >= cols || powered.has(`${nr},${nc}`)) continue;
      if (!(tileMask(tiles[nr][nc], rots[nr][nc]) & d.opposite)) continue;
      powered.add(`${nr},${nc}`);
      queue.push({ r: nr, c: nc });
    }
  }
  return { powered, connected };
}

/**
 * Gera um circuito solúvel.
 * @param {{cols?:number, rows?:number, bends?:number, slack?:number, seed?:number, skin?:"tech"|"magic"}} input
 * @returns {{cols:number, rows:number, skin:string, tiles:{kind:string}[][], rots:number[][], solution:number[][], path:{r:number,c:number}[], source:number, sink:number, giros:number, needed:number}}
 */
export function generateCircuit({ cols = 5, rows = 4, bends = 3, slack = 6, seed = 1, skin = "tech" } = {}) {
  const nCols = clampInt(cols, 3, 8, 5);
  const nRows = clampInt(rows, 2, 7, 4);
  const rng = makeRng(seed);
  const path = plantPath(nCols, nRows, clampInt(bends, 0, nCols - 1, 3), rng);
  const required = requiredMasks(path);
  const kinds = ["straight", "corner", "tee"];
  const tiles = Array.from({ length: nRows }, () => Array.from({ length: nCols }, () => ({ kind: kinds[Math.floor(rng() * kinds.length) % kinds.length] })));
  const rots = Array.from({ length: nRows }, () => Array.from({ length: nCols }, () => Math.floor(rng() * 4) % 4));
  const solution = rots.map(row => [...row]);
  path.forEach((cell, i) => {
    const mask = required[i];
    const kind = mask === (N | S) || mask === (E | W) ? "straight" : "corner";
    tiles[cell.r][cell.c] = { kind };
    for (let k = 0; k < 4; k++) {
      if (rotateMask(BASE_MASKS[kind], k) === mask) {
        solution[cell.r][cell.c] = k;
        break;
      }
    }
  });
  const puzzle = { cols: nCols, rows: nRows, skin: skin === "magic" ? "magic" : "tech", tiles, rots, solution, path, source: path[0].r, sink: path.at(-1).r, giros: 0, needed: 0 };
  // Embaralha o caminho: cada peça dele começa numa rotação qualquer, e o circuito nunca começa ligado.
  path.forEach(cell => {
    rots[cell.r][cell.c] = Math.floor(rng() * 4) % 4;
  });
  for (const cell of path) {
    if (!flow(puzzle, rots).connected) break;
    rots[cell.r][cell.c] = (solution[cell.r][cell.c] + 1) % 4; // uma volta a mais sempre muda as aberturas (reta e curva)
  }
  puzzle.needed = path.reduce((sum, cell, i) => sum + turnsNeeded(tiles[cell.r][cell.c].kind, rots[cell.r][cell.c], required[i]), 0);
  puzzle.giros = puzzle.needed + clampInt(slack, 0, 40, 6);
  return puzzle;
}

/** O estado inicial: as rotações do quebra-cabeça e o orçamento de giros. */
export function newCircuitGame(puzzle) {
  return { rots: puzzle.rots.map(row => [...row]), used: 0, max: puzzle.giros, status: "playing", last: "start" };
}

/**
 * Gira a peça `r,c` (um giro gasto). `last`: "turn" | "won" | "out" (sem giros) | "ignored".
 * @returns {object} o NOVO estado
 */
export function applyTurn(puzzle, state, r, c) {
  if (state.status !== "playing") return { ...state, last: "ignored" };
  if (!(r >= 0 && c >= 0 && r < puzzle.rows && c < puzzle.cols)) return { ...state, last: "ignored" };
  const rots = state.rots.map(row => [...row]);
  rots[r][c] = (rots[r][c] + 1) % 4;
  const used = state.used + 1;
  if (flow(puzzle, rots).connected) return { ...state, rots, used, status: "won", last: "won" };
  if (used >= state.max) return { ...state, rots, used, status: "lost", last: "out" };
  return { ...state, rots, used, last: "turn" };
}

export const circuitLeft = state => Math.max(0, state.max - state.used);

/** A lista de casas a girar (com repetição) que liga o circuito pelo caminho plantado: prova independente de que há solução. */
export function solveCircuit(puzzle, state = newCircuitGame(puzzle)) {
  const moves = [];
  const rots = state.rots.map(row => [...row]);
  for (const cell of puzzle.path) {
    const tile = puzzle.tiles[cell.r][cell.c];
    const want = tileMask(tile, puzzle.solution[cell.r][cell.c]);
    let guard = 0;
    while (tileMask(tile, rots[cell.r][cell.c]) !== want && guard++ < 4) {
      rots[cell.r][cell.c] = (rots[cell.r][cell.c] + 1) % 4;
      moves.push({ r: cell.r, c: cell.c });
    }
  }
  return flow(puzzle, rots).connected ? moves : null;
}
