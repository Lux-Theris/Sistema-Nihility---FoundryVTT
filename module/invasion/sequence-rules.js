/**
 * Minigame "Sequência" (Invasão, lote 1) — a geração do quebra-cabeça e a conferência de cada jogada, PURAS e
 * testadas. A janela (`apps/invasion-minigame.js`) só desenha e repassa os cliques.
 *
 * Regras (a prancha 3): uma grade N×N de códigos (pele tecnológica: hexadecimais; pele mágica: runas) e uma
 * SEQUÊNCIA pedida. A primeira escolha é na linha de cima; depois alternam: na coluna do que se escolheu, na linha
 * dele, na coluna… Cada casa se usa uma vez. Escolher uma casa permitida com o código ERRADO, ou chegar a um beco
 * sem saída (nenhuma casa livre da linha/coluna da vez tem o código que falta), ou recomeçar à mão gasta uma
 * tentativa e limpa o que se escolheu. Acabaram as tentativas (ou o tempo, que a janela cuida): falha.
 *
 * Solúvel por construção: o gerador PLANTA um caminho válido (alternando linha/coluna, sem repetir casa) e a
 * sequência é o que esse caminho lê. `solvePuzzle` acha um caminho independente, e os testes conferem.
 */

export const TECH_SYMBOLS = Object.freeze(["1C", "55", "7A", "BD", "E9", "FF"]);
export const RUNE_SYMBOLS = Object.freeze(["ᚠ", "ᚱ", "ᚹ", "ᛉ", "ᛟ", "ᛞ"]);

/** Gerador pseudoaleatório com semente (mulberry32): a mesma semente dá o mesmo quebra-cabeça. Devolve `() => [0, 1)`. */
export function makeRng(seed = 1) {
  let a = (Number(seed) || 1) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clampInt = (value, min, max, fallback) => {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};
const pickOf = (rng, list) => list[Math.floor(rng() * list.length) % list.length];
const key = (r, c) => `${r},${c}`;

/**
 * As casas onde a escolha de índice `index` pode cair, dado o que já foi escolhido: a 1ª, na linha de cima; depois,
 * alternando, na coluna da anterior (índice ímpar) e na linha da anterior (índice par). Casas já usadas ficam de fora.
 * @param {number} size
 * @param {{r:number,c:number}[]} picks
 * @returns {{r:number,c:number}[]}
 */
export function legalCells(size, picks = []) {
  const used = new Set(picks.map(p => key(p.r, p.c)));
  const cells = [];
  const index = picks.length;
  if (index === 0) {
    for (let c = 0; c < size; c++) cells.push({ r: 0, c });
  } else {
    const last = picks[index - 1];
    if (index % 2 === 1) for (let r = 0; r < size; r++) cells.push({ r, c: last.c });
    else for (let c = 0; c < size; c++) cells.push({ r: last.r, c });
  }
  return cells.filter(cell => !used.has(key(cell.r, cell.c)));
}

/** Qual linha ou coluna está "marcada" para a próxima escolha: `{axis:"row"|"col", index}`. */
export function activeLine(picks = []) {
  const index = picks.length;
  if (index === 0) return { axis: "row", index: 0 };
  const last = picks[index - 1];
  return index % 2 === 1 ? { axis: "col", index: last.c } : { axis: "row", index: last.r };
}

/** Um caminho de `length` casas que obedece à regra de linha/coluna, sorteado; null se travar. */
function plantPath(size, length, rng) {
  const path = [];
  for (let i = 0; i < length; i++) {
    const options = legalCells(size, path);
    if (!options.length) return null;
    path.push(pickOf(rng, options));
  }
  return path;
}

/** Caminho em zigue-zague que sempre existe (usado só se o sorteio travar muitas vezes): (0,0), (1,0), (1,1), (2,1), (2,2)… */
function fallbackPath(size, length) {
  const path = [];
  let r = 0;
  let c = 0;
  for (let i = 0; i < length; i++) {
    path.push({ r, c });
    if (i % 2 === 0) r = Math.min(size - 1, r + 1);
    else c = Math.min(size - 1, c + 1);
  }
  return path;
}

/**
 * Gera um quebra-cabeça solúvel.
 * @param {{size?:number, length?:number, seed?:number, skin?:"tech"|"magic"}} input
 * @returns {{size:number, length:number, skin:string, grid:string[][], sequence:string[], solution:{r:number,c:number}[], symbols:string[]}}
 */
export function generatePuzzle({ size = 5, length = 4, seed = 1, skin = "tech" } = {}) {
  const n = clampInt(size, 3, 9, 5);
  const len = clampInt(length, 1, Math.min(2 * n - 1, 9), 4);
  const rng = makeRng(seed);
  const all = skin === "magic" ? RUNE_SYMBOLS : TECH_SYMBOLS;
  const symbols = all.slice(0, n >= 5 ? 6 : 5);
  const grid = Array.from({ length: n }, () => Array.from({ length: n }, () => pickOf(rng, symbols)));
  let path = null;
  for (let attempt = 0; attempt < 60 && !path; attempt++) path = plantPath(n, len, rng);
  if (!path) path = fallbackPath(n, len);
  const sequence = path.map(() => pickOf(rng, symbols));
  path.forEach((cell, i) => {
    grid[cell.r][cell.c] = sequence[i];
  });
  return { size: n, length: len, skin: skin === "magic" ? "magic" : "tech", grid, sequence, solution: path, symbols };
}

/**
 * Procura um caminho que leia a sequência (busca em profundidade). Independente do gerador: serve de prova de que o
 * quebra-cabeça tem solução.
 * @returns {{r:number,c:number}[]|null}
 */
export function solvePuzzle(puzzle, picks = []) {
  const { grid, sequence, size } = puzzle;
  if (picks.length === sequence.length) return picks;
  for (const cell of legalCells(size, picks)) {
    if (grid[cell.r][cell.c] !== sequence[picks.length]) continue;
    const found = solvePuzzle(puzzle, [...picks, cell]);
    if (found) return found;
  }
  return null;
}

/** O estado inicial de uma partida. */
export function newGame(puzzle, attemptsMax = 3) {
  return { picks: [], failures: 0, attemptsMax: clampInt(attemptsMax, 1, 20, 3), status: "playing", last: "start" };
}

/** Ainda existe casa livre na linha/coluna da vez com o código que falta? (senão é beco sem saída) */
export function hasContinuation(puzzle, picks) {
  if (picks.length >= puzzle.sequence.length) return true;
  const need = puzzle.sequence[picks.length];
  return legalCells(puzzle.size, picks).some(cell => puzzle.grid[cell.r][cell.c] === need);
}

/** Gasta uma tentativa e limpa as escolhas; sem tentativas, a partida está perdida. */
function loseAttempt(state, last) {
  const failures = state.failures + 1;
  return { ...state, picks: [], failures, status: failures >= state.attemptsMax ? "lost" : "playing", last };
}

/**
 * Confere uma jogada (clique na casa `r,c`).
 * `last` do novo estado: "ignored" (casa fora da linha da vez ou já usada, nada muda) | "progress" | "won" | "wrong"
 * (código errado) | "deadend" (beco sem saída depois de um acerto) | "restart" (recomeçou à mão).
 * @returns {object} o NOVO estado (o de entrada nunca é alterado)
 */
export function applyPick(puzzle, state, r, c) {
  if (state.status !== "playing") return { ...state, last: "ignored" };
  const legal = legalCells(puzzle.size, state.picks).some(cell => cell.r === r && cell.c === c);
  if (!legal) return { ...state, last: "ignored" };
  if (puzzle.grid[r][c] !== puzzle.sequence[state.picks.length]) return loseAttempt(state, "wrong");
  const picks = [...state.picks, { r, c }];
  if (picks.length === puzzle.sequence.length) return { ...state, picks, status: "won", last: "won" };
  if (!hasContinuation(puzzle, picks)) return loseAttempt({ ...state, picks }, "deadend");
  return { ...state, picks, last: "progress" };
}

/** "Recomeçar" à mão: gasta uma tentativa (só se já escolheu algo; sem escolhas não há o que recomeçar). */
export function applyRestart(state) {
  if (state.status !== "playing" || !state.picks.length) return { ...state, last: "ignored" };
  return loseAttempt(state, "restart");
}

/** Quantas tentativas foram usadas: as que falharam, mais a que ganhou. */
export function attemptsUsed(state) {
  return Math.min(state.attemptsMax, state.failures + (state.status === "won" ? 1 : 0));
}

/** Tentativas que ainda restam (para o contador "tentativas 2/3"). */
export function attemptsLeft(state) {
  return Math.max(0, state.attemptsMax - state.failures);
}
