/**
 * Os quatro minigames da Invasão sob uma interface só (lote 2) — PURO e testado. A janela (`apps/invasion-minigame.js`)
 * é uma casca que hospeda qualquer um: ela só chama `createGame`, `playMove`, `gameProgress` e desenha.
 *
 * Os botões compartilhados da dificuldade (`invasionDifficulty`: grade `size`, sequência `length`, `seconds`,
 * `attempts`) viram os parâmetros de cada jogo por `minigameParams`, para o "médio" pesar parecido nos quatro.
 */
import { makeRng, generatePuzzle, newGame, applyPick, applyRestart, attemptsLeft } from "./sequence-rules.js";
import { generateCircuit, newCircuitGame, applyTurn, circuitLeft } from "./circuit-rules.js";
import { generatePassword, newPasswordGame, applyGuess, applyBracket, passwordFailures, passwordLeft } from "./password-rules.js";
import { generateTrace, newTraceGame, applyLock, traceLeft, worstWait } from "./trace-rules.js";

export const MINIGAME_IDS = Object.freeze(["sequence", "circuit", "password", "trace"]);

const clampInt = (value, min, max) => Math.min(max, Math.max(min, Math.round(Number(value) || 0)));

/**
 * O jogo que roda: o pedido, ou (Sorteado) um dos quatro sorteado pela semente do uso. Texto fora da lista cai na Sequência.
 * @param {string} requested
 * @param {number|null} seed
 * @returns {"sequence"|"circuit"|"password"|"trace"}
 */
export function drawMinigame(requested, seed = null) {
  if (MINIGAME_IDS.includes(requested)) return requested;
  if (requested === "random" && seed !== null && seed !== undefined) return MINIGAME_IDS[Math.floor(makeRng(seed)() * MINIGAME_IDS.length) % MINIGAME_IDS.length];
  return "sequence";
}

/**
 * A Senha por degrau da tabela de dificuldade (delta -3 a 3, índice = delta + 3): palavras na tela, letras por palavra e
 * chutes ERRADOS permitidos (o que acerta não gasta). `spread`, `similarShare` e `loner` (0 ou 1) afinam quão fracas são as
 * pistas (ver `generatePassword`): sem eles o jogo de 3 erros perde ~30% contra quem joga bem, com eles chega a ~50%.
 * Fácil 10x5, médio 12x6, muito difícil 16x8, como o dono pediu; os erros permitidos são um a menos que os "chutes" dele
 * (o dele conta o chute que acerta), e o muito difícil fica com 3 erros (4 chutes) porque com 2 perde ~70%.
 */
export const PASSWORD_ROWS = Object.freeze([
  // Dono (03/12): mais difícil — a simulação escolhe ao acaso, uma pessoa pensa. Um erro a menos a partir de "fácil".
  { words: 10, length: 5, chutes: 4, spread: 0, similarShare: 0.4, loner: 0 },
  { words: 10, length: 5, chutes: 3, spread: 0, similarShare: 0.4, loner: 0 },
  { words: 11, length: 5, chutes: 3, spread: 0, similarShare: 0.4, loner: 0 },
  { words: 12, length: 6, chutes: 2, spread: 0, similarShare: 0.4, loner: 0 },
  { words: 13, length: 6, chutes: 2, spread: 0.3, similarShare: 0.4, loner: 0 },
  { words: 14, length: 7, chutes: 2, spread: 0.7, similarShare: 0.2, loner: 1 },
  { words: 16, length: 8, chutes: 2, spread: 1, similarShare: 0, loner: 1 }
].map(r => Object.freeze(r)));

/**
 * Os parâmetros de cada jogo a partir da dificuldade compartilhada.
 *  - Sequência: grade = size, sequência = length, tentativas = attempts (como no lote 1).
 *  - Circuito: colunas = size (4 a 7), linhas = size-1 (3 a 6), curvas do caminho = length-1, folga de giros = 2 × attempts.
 *  - Senha: palavras, letras e chutes pela linha da tabela `PASSWORD_ROWS` (índice = delta da defesa contra o nível, -3 a 3).
 *  - Rastreio: acertos seguidos = length-1 (2 a 5, e nunca mais do que cabe no tempo), faixa = 0,30 − 0,03 × size, sinal = 0,35 + 0,05 × size trilhas/s, tentativas = attempts.
 * @param {string} id
 * @param {{size:number, length:number, seconds:number, attempts:number}} d
 */
export function minigameParams(id, d) {
  const size = clampInt(d?.size, 3, 9);
  const length = clampInt(d?.length, 1, 9);
  const attempts = clampInt(d?.attempts, 1, 12);
  const seconds = Math.max(1, Number(d?.seconds) || 30);
  switch (id) {
    case "circuit": {
      const cols = clampInt(size, 4, 7);
      return { cols, rows: clampInt(size - 1, 3, 6), bends: clampInt(length - 1, 1, cols - 1), slack: 2 * attempts };
    }
    case "password": {
      const row = PASSWORD_ROWS[clampInt(Number.isFinite(Number(d?.delta)) ? d.delta : 0, -3, 3) + 3];
      return { ...row };
    }
    case "trace": {
      const speed = Math.round((0.35 + 0.05 * size) * 1000) / 1000;
      const want = clampInt(length - 1, 2, 5);
      // o pior caso de espera por acerto tem de caber em 80% do tempo
      const fits = Math.max(1, Math.floor((seconds * 0.8) / worstWait(speed)));
      return { hits: Math.min(want, fits), zoneWidth: Math.round(Math.min(0.26, Math.max(0.08, 0.3 - 0.03 * size)) * 1000) / 1000, speed, attempts };
    }
    default:
      return { size, length, attempts };
  }
}

/**
 * Cria uma partida: `{id, skin, puzzle, state}`.
 * @param {string} id um de MINIGAME_IDS
 * @param {{difficulty:object, seed:number, skin?:"tech"|"magic"}} input
 */
export function createGame(id, { difficulty, seed = 1, skin = "tech" } = {}) {
  const game = MINIGAME_IDS.includes(id) ? id : "sequence";
  const p = minigameParams(game, difficulty);
  const sk = skin === "magic" ? "magic" : "tech";
  switch (game) {
    case "circuit": {
      const puzzle = generateCircuit({ ...p, seed, skin: sk });
      return { id: game, skin: sk, puzzle, state: newCircuitGame(puzzle) };
    }
    case "password": {
      const puzzle = generatePassword({ ...p, seed, skin: sk });
      return { id: game, skin: sk, puzzle, state: newPasswordGame(puzzle) };
    }
    case "trace": {
      const puzzle = generateTrace({ ...p, seed, skin: sk });
      return { id: game, skin: sk, puzzle, state: newTraceGame(puzzle) };
    }
    default: {
      const puzzle = generatePuzzle({ size: p.size, length: p.length, seed, skin: sk });
      return { id: "sequence", skin: sk, puzzle, state: newGame(puzzle, p.attempts) };
    }
  }
}

/**
 * Aplica uma jogada e devolve a partida NOVA. Jogadas: `{type:"pick", r, c}` e `{type:"restart"}` (Sequência),
 * `{type:"rotate", r, c}` (Circuito), `{type:"guess", index}` e `{type:"bracket", id}` (Senha), `{type:"lock", t}` (Rastreio; `t` em segundos).
 */
export function playMove(game, move = {}) {
  const { puzzle, state } = game;
  let next = state;
  if (game.id === "sequence") {
    if (move.type === "pick") next = applyPick(puzzle, state, move.r, move.c);
    else if (move.type === "restart") next = applyRestart(state);
  } else if (game.id === "circuit" && move.type === "rotate") next = applyTurn(puzzle, state, move.r, move.c);
  else if (game.id === "password" && move.type === "guess") next = applyGuess(puzzle, state, move.index);
  else if (game.id === "password" && move.type === "bracket") next = applyBracket(puzzle, state, move.id);
  else if (game.id === "trace" && move.type === "lock") next = applyLock(puzzle, state, Number(move.t) || 0);
  return { ...game, state: next };
}

/**
 * O andamento num formato só: `{status, failures, max, left}` (falhas gastas, o orçamento do jogo e o que resta).
 * Sequência: tentativas; Circuito: giros; Senha: chutes; Rastreio: tentativas.
 */
export function gameProgress(game) {
  const s = game.state;
  switch (game.id) {
    case "circuit":
      return { status: s.status, failures: s.used, max: s.max, left: circuitLeft(s) };
    case "password":
      return { status: s.status, failures: passwordFailures(s), max: s.max, left: passwordLeft(s) };
    case "trace":
      return { status: s.status, failures: s.failures, max: s.max, left: traceLeft(s) };
    default:
      return { status: s.status, failures: s.failures, max: s.attemptsMax, left: attemptsLeft(s) };
  }
}

/**
 * As "tentativas usadas" na escala da dificuldade (a que o card mostra: "usou N de M"): as falhas na proporção do
 * orçamento do jogo, mais a que venceu. Na Sequência é exatamente falhas (+1 se venceu).
 */
export function resultAttempts(game, difficultyAttempts) {
  let { status, failures, max } = gameProgress(game);
  // Circuito: só o giro além dos que o caminho precisa conta como erro, e o orçamento é a folga (uma vitória perfeita
  // mostrava "usou 3 de 3", sessão 17).
  if (game.id === "circuit") {
    const needed = Math.max(0, Number(game.puzzle?.needed) || 0);
    failures = Math.max(0, failures - needed);
    max = Math.max(1, max - needed);
  }
  const cap = Math.max(1, Math.floor(Number(difficultyAttempts)) || 1);
  const scaled = game.id === "sequence" ? failures : Math.round((failures / Math.max(1, max)) * cap);
  return Math.min(cap, Math.max(0, scaled + (status === "won" ? 1 : 0)));
}

/** Os textos de cada jogo e pele: título da janela, nome do jogo, ajuda e o rótulo do contador. */
export function gameCopy(id, skin = "tech") {
  const magic = skin === "magic";
  switch (id) {
    case "circuit":
      return magic
        ? { name: "Canais de mana", help: "Clique numa peça para girá-la (cada giro gasta um giro). Faça o fio de mana ir da entrada (esquerda) ao selo (direita) antes do tempo ou dos giros acabarem.", counter: "giros" }
        : { name: "Circuito", help: "Clique numa peça para girá-la (cada giro gasta um giro). Ligue a entrada (esquerda) à saída (direita) antes do tempo ou dos giros acabarem.", counter: "giros" };
    case "password":
      return magic
        ? { name: "O nome verdadeiro", help: "Um dos nomes entre os sinais é o verdadeiro. Clique num nome para tentar: ele diz quantos glifos estão no lugar certo, e nada some sozinho. Um par de colchetes (cada um uma vez) apaga um nome errado ou devolve um chute. Chute errado gasta um chute.", counter: "chutes" }
        : { name: "Palavra de comando", help: "Uma das palavras no meio do lixo é a senha. Clique numa palavra para tentar: ela diz quantas letras estão no lugar certo, e nada some sozinho. Um par de colchetes (cada um uma vez) apaga uma palavra errada ou devolve um chute. Chute errado gasta um chute.", counter: "chutes" };
    case "trace":
      return magic
        ? { name: "Fio de mana", help: "O sinal corre pelo fio; trave (Espaço) dentro da faixa dourada, vezes seguidas. Errar zera a sequência e gasta uma tentativa.", counter: "tentativas" }
        : { name: "Sintonia", help: "O sinal corre; trave (Espaço) dentro da faixa verde, vezes seguidas. Errar zera a sequência e gasta uma tentativa.", counter: "tentativas" };
    default:
      return magic
        ? { name: "Sequência de runas", help: "Escolha na linha marcada, depois na coluna do que escolheu, alternando; cada casa uma vez.", counter: "tentativas" }
        : { name: "Sequência", help: "Escolha na linha marcada, depois na coluna do que escolheu, alternando; cada casa uma vez.", counter: "tentativas" };
  }
}
