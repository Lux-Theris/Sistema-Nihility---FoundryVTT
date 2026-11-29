/**
 * Minigame "Senha" (Invasão, lote 2; prancha 4) — Mastermind simples, PURO e testado.
 *
 * Regras: há uma lista de CÓDIGOS candidatos (pele tecnológica: dígitos hexadecimais; mágica: glifos) e um deles é o
 * verdadeiro. Cada CHUTE escolhe um candidato e diz quantos símbolos estão no lugar certo. Chute errado gasta um chute
 * e tira da lista os candidatos que não combinam com a resposta (a lista só mostra os que ainda podem ser).
 * Acertou: deu certo. Acabaram os chutes (ou o tempo): falha.
 *
 * Solúvel por construção: a lista mostrada só tem candidatos coerentes com o que já se viu, então QUALQUER ordem de
 * chutes termina; o gerador sorteia até o PIOR caso (`worstCaseGuesses`) caber nos chutes da dificuldade e, se não
 * achar, encolhe a lista (com K <= chutes o pior caso nunca passa de K). Os candidatos errados são variações da
 * resposta (mudam de 1 a todos os símbolos), para o "quantos estão certos" informar de verdade.
 */
import { makeRng } from "./sequence-rules.js";

export const TECH_DIGITS = Object.freeze(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "A", "B", "C", "D", "E", "F"]);
export const MAGIC_GLYPHS = Object.freeze(["ᚠ", "ᚢ", "ᚦ", "ᚨ", "ᚱ", "ᚲ", "ᚷ", "ᚹ", "ᚺ", "ᚾ", "ᛁ", "ᛃ"]);

const clampInt = (value, min, max, fallback) => {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/** Quantos símbolos estão na mesma posição nos dois códigos (listas de símbolos). */
export function matches(a, b) {
  let n = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] === b[i]) n++;
  return n;
}

/** O pior caso (número de chutes, contando o que acerta) se só se chutar candidato coerente, em qualquer ordem. */
export function worstCaseGuesses(candidates, secretIndex) {
  const memo = new Map();
  const solve = remaining => {
    if (remaining.length <= 1) return 1;
    const key = remaining.join(",");
    if (memo.has(key)) return memo.get(key);
    let worst = 0;
    for (const guess of remaining) {
      if (guess === secretIndex) {
        worst = Math.max(worst, 1);
        continue;
      }
      const hits = matches(candidates[guess], candidates[secretIndex]);
      const next = remaining.filter(i => i !== guess && matches(candidates[i], candidates[guess]) === hits);
      worst = Math.max(worst, 1 + solve(next));
    }
    memo.set(key, worst);
    return worst;
  };
  return solve(candidates.map((_, i) => i));
}

/** Sorteia uma lista de `want` candidatos (a resposta e variações dela) e o índice da resposta. */
function drawCandidates(len, want, symbols, rng) {
  const pick = () => symbols[Math.floor(rng() * symbols.length) % symbols.length];
  const secret = Array.from({ length: len }, pick);
  const list = [secret];
  let guard = 0;
  while (list.length < want && guard++ < 400) {
    const changes = 1 + ((list.length - 1) % len); // de 1 a todos os símbolos trocados, em ciclo
    const code = [...secret];
    const spots = Array.from({ length: len }, (_, i) => i);
    for (let i = spots.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [spots[i], spots[j]] = [spots[j], spots[i]];
    }
    for (const spot of spots.slice(0, changes)) {
      let next = pick();
      let tries = 0;
      while (next === secret[spot] && tries++ < 20) next = pick();
      if (next === secret[spot]) next = symbols[(symbols.indexOf(secret[spot]) + 1) % symbols.length];
      code[spot] = next;
    }
    if (!list.some(other => other.join("") === code.join(""))) list.push(code);
  }
  // embaralha a lista e acha onde a resposta foi parar
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return { list, secret: list.findIndex(code => code === secret) };
}

/**
 * Gera uma Senha solúvel.
 * @param {{length?:number, candidates?:number, chutes?:number, seed?:number, skin?:"tech"|"magic"}} input
 * @returns {{skin:string, length:number, symbols:string[], candidates:string[][], secret:number, chutes:number, worst:number}}
 */
export function generatePassword({ length = 4, candidates = 6, chutes = 4, seed = 1, skin = "tech" } = {}) {
  const len = clampInt(length, 3, 8, 4);
  const max = clampInt(chutes, 2, 12, 4);
  const rng = makeRng(seed);
  const symbols = skin === "magic" ? MAGIC_GLYPHS : TECH_DIGITS;
  const make = (list, secret, worst) => ({ skin: skin === "magic" ? "magic" : "tech", length: len, symbols: [...symbols], candidates: list, secret, chutes: max, worst });
  let want = clampInt(candidates, 3, 9, 6);
  for (;;) {
    for (let attempt = 0; attempt < 50; attempt++) {
      const { list, secret } = drawCandidates(len, want, symbols, rng);
      if (list.length < want) continue;
      const worst = worstCaseGuesses(list, secret);
      if (worst <= max) return make(list, secret, worst);
    }
    want = Math.max(2, want - 1);
    if (want <= max) {
      // com K <= chutes o pior caso é no máximo K: aceita o primeiro sorteio
      const { list, secret } = drawCandidates(len, want, symbols, rng);
      return make(list, secret, worstCaseGuesses(list, secret));
    }
  }
}

/** O estado inicial: nenhum chute, todos os candidatos de pé. */
export function newPasswordGame(puzzle) {
  return { guesses: [], remaining: puzzle.candidates.map((_, i) => i), max: puzzle.chutes, status: "playing", last: "start" };
}

/**
 * Chuta o candidato `index`. `last`: "wrong" | "won" | "out" (acabaram os chutes) | "ignored".
 * @returns {object} o NOVO estado
 */
export function applyGuess(puzzle, state, index) {
  if (state.status !== "playing" || !state.remaining.includes(index)) return { ...state, last: "ignored" };
  if (index === puzzle.secret) return { ...state, guesses: [...state.guesses, { index, hits: puzzle.length }], remaining: [index], status: "won", last: "won" };
  const hits = matches(puzzle.candidates[index], puzzle.candidates[puzzle.secret]);
  const remaining = state.remaining.filter(i => i !== index && matches(puzzle.candidates[i], puzzle.candidates[index]) === hits);
  const guesses = [...state.guesses, { index, hits }];
  const out = guesses.length >= state.max;
  return { ...state, guesses, remaining, status: out ? "lost" : "playing", last: out ? "out" : "wrong" };
}

/** Chutes errados feitos (o que acertou não conta como erro). */
export const passwordFailures = state => state.guesses.length - (state.status === "won" ? 1 : 0);
export const passwordLeft = state => Math.max(0, state.max - passwordFailures(state));
