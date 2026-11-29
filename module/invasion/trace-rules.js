/**
 * Minigame "Rastreio" (Invasão, lote 2; prancha 4) — a regra de tempo real, PURA e testada.
 *
 * Regras: um SINAL corre de um lado a outro da trilha (vai e volta) e há uma FAIXA verde numa posição sorteada.
 * "Travar sinal" (Espaço ou clique) trava o sinal onde ele está: dentro da faixa é um ACERTO, e os acertos precisam ser
 * SEGUIDOS (a quantidade vem da dificuldade). Fora da faixa a sequência de acertos zera e GASTA uma tentativa. Acabaram
 * as tentativas (ou o tempo): falha. A faixa muda de lugar a cada trava. Pele mágica: o fio de mana / a frequência do
 * encantamento (só texto e cor).
 *
 * Solúvel por construção: o sinal é uma onda triangular que passa por todo ponto da trilha a cada meio ciclo, e as
 * faixas ficam inteiras dentro da trilha; `perfectLockTime` dá o instante exato em que travar acerta o centro.
 */
import { makeRng } from "./sequence-rules.js";

const clampNum = (value, min, max, fallback) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/** Posição do sinal (0 a 1) em `t` segundos: onda triangular que começa em 0 e vai e volta a `speed` trilhas por segundo. */
export function signalAt(t, speed) {
  const phase = (((Math.max(0, t) * speed) % 2) + 2) % 2;
  return phase <= 1 ? phase : 2 - phase;
}

/** O primeiro instante em ou depois de `from` em que o sinal está exatamente em `pos` (0 a 1). */
export function perfectLockTime(pos, speed, from = 0) {
  const p = clampNum(pos, 0, 1, 0);
  const cycle = 2 / speed;
  const times = [];
  for (let k = 0; k < 400; k++) {
    times.push(p / speed + k * cycle, (2 - p) / speed + k * cycle);
  }
  return Math.min(...times.filter(t => t >= from - 1e-9));
}

/** A maior espera por um ponto qualquer (um ciclo inteiro, pior caso). */
export const worstWait = speed => 2 / speed;

/**
 * Gera um Rastreio. `zones` é a lista (determinística) dos CENTROS das faixas, uma por trava.
 * @param {{hits?:number, zoneWidth?:number, speed?:number, attempts?:number, seed?:number, skin?:"tech"|"magic"}} input
 * @returns {{skin:string, hits:number, zoneWidth:number, speed:number, attempts:number, zones:number[]}}
 */
export function generateTrace({ hits = 3, zoneWidth = 0.15, speed = 0.6, attempts = 3, seed = 1, skin = "tech" } = {}) {
  const width = clampNum(zoneWidth, 0.05, 0.4, 0.15);
  const half = width / 2;
  const rng = makeRng(seed);
  const zones = [];
  for (let i = 0; i < 40; i++) {
    const prev = zones[i - 1];
    let center = half + 0.04 + rng() * (1 - width - 0.08);
    // a faixa nova não fica quase no mesmo lugar da anterior
    if (prev !== undefined && Math.abs(center - prev) < width) center = center < 0.5 ? Math.min(1 - half - 0.04, center + width * 1.5) : Math.max(half + 0.04, center - width * 1.5);
    zones.push(Math.round(center * 1000) / 1000);
  }
  return {
    skin: skin === "magic" ? "magic" : "tech",
    hits: Math.max(1, Math.min(8, Math.floor(Number(hits)) || 3)),
    zoneWidth: width,
    speed: clampNum(speed, 0.2, 1.5, 0.6),
    attempts: Math.max(1, Math.min(12, Math.floor(Number(attempts)) || 3)),
    zones
  };
}

/** O estado inicial. */
export function newTraceGame(puzzle) {
  return { locks: 0, streak: 0, failures: 0, max: puzzle.attempts, status: "playing", last: "start" };
}

/** A faixa de agora: `{center, lo, hi}` (0 a 1). */
export function currentZone(puzzle, state) {
  const center = puzzle.zones[state.locks % puzzle.zones.length];
  return { center, lo: center - puzzle.zoneWidth / 2, hi: center + puzzle.zoneWidth / 2 };
}

/**
 * Trava o sinal no instante `t` (segundos desde que a janela abriu). `last`: "hit" | "won" | "miss" | "out" (acabaram as tentativas).
 * @returns {object} o NOVO estado
 */
export function applyLock(puzzle, state, t) {
  if (state.status !== "playing") return { ...state, last: "ignored" };
  const zone = currentZone(puzzle, state);
  const pos = signalAt(t, puzzle.speed);
  const locks = state.locks + 1;
  if (pos >= zone.lo && pos <= zone.hi) {
    const streak = state.streak + 1;
    if (streak >= puzzle.hits) return { ...state, locks, streak, status: "won", last: "won" };
    return { ...state, locks, streak, last: "hit" };
  }
  const failures = state.failures + 1;
  const out = failures >= state.max;
  return { ...state, locks, streak: 0, failures, status: out ? "lost" : "playing", last: out ? "out" : "miss" };
}

export const traceLeft = state => Math.max(0, state.max - state.failures);
