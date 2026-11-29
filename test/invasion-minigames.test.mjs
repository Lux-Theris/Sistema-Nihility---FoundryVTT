/**
 * Invasão, lote 2: Circuito, Senha e Rastreio (geração solúvel e determinística, jogada certa e errada), o mapeamento da
 * dificuldade compartilhada para cada jogo e o Sorteado. Critério e como rodar: test/setup.mjs.
 */
import "./setup.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import { invasionDifficulty, DIFFICULTY_TABLE } from "../module/invasion/invasion-rules.js";
import {
  generateCircuit, newCircuitGame, applyTurn, solveCircuit, flow, rotateMask, tileMask, circuitLeft, N, E, S, W
} from "../module/invasion/circuit-rules.js";
import {
  generatePassword, newPasswordGame, applyGuess, matches, worstCaseGuesses, passwordFailures, passwordLeft
} from "../module/invasion/password-rules.js";
import {
  generateTrace, newTraceGame, applyLock, signalAt, perfectLockTime, currentZone, worstWait, traceLeft
} from "../module/invasion/trace-rules.js";
import {
  MINIGAME_IDS, drawMinigame, minigameParams, createGame, playMove, gameProgress, resultAttempts, gameCopy
} from "../module/invasion/minigames.js";

const SKINS = ["tech", "magic"];

/* ------------------------------------------------------------------ Circuito */

test("Circuito: girar a máscara dá a volta (N→L→S→O→N)", () => {
  assert.equal(rotateMask(N), E);
  assert.equal(rotateMask(E), S);
  assert.equal(rotateMask(S), W);
  assert.equal(rotateMask(W), N);
  assert.equal(rotateMask(N | S, 1), E | W);
  assert.equal(rotateMask(N | E, 4), N | E);
});

test("Circuito: determinístico pela semente e a pele não muda a forma", () => {
  const a = generateCircuit({ cols: 5, rows: 4, bends: 3, seed: 42 });
  assert.deepEqual(a, generateCircuit({ cols: 5, rows: 4, bends: 3, seed: 42 }));
  assert.notDeepEqual(a.tiles, generateCircuit({ cols: 5, rows: 4, bends: 3, seed: 43 }).tiles);
  assert.deepEqual(a.tiles, generateCircuit({ cols: 5, rows: 4, bends: 3, seed: 42, skin: "magic" }).tiles);
  assert.equal(generateCircuit({ seed: 1, skin: "magic" }).skin, "magic");
});

test("Circuito: solúvel por construção, nunca começa ligado e o orçamento de giros cobre a solução", () => {
  for (const skin of SKINS) {
    for (let cols = 4; cols <= 7; cols++) {
      for (let rows = 3; rows <= 6; rows++) {
        for (let seed = 1; seed <= 12; seed++) {
          const puzzle = generateCircuit({ cols, rows, bends: 1 + (seed % (cols - 1)), slack: 4, seed: seed * 977 + cols, skin });
          const state = newCircuitGame(puzzle);
          assert.equal(flow(puzzle, puzzle.rots).connected, false, "não começa ligado");
          // o caminho plantado vai da coluna 0 à última, sem repetir casa
          assert.equal(puzzle.path[0].c, 0);
          assert.equal(puzzle.path.at(-1).c, cols - 1);
          assert.equal(new Set(puzzle.path.map(p => `${p.r},${p.c}`)).size, puzzle.path.length);
          // a solução existe, cabe no orçamento e de fato liga
          const moves = solveCircuit(puzzle, state);
          assert.ok(moves, `solúvel ${cols}x${rows} seed ${seed}`);
          assert.ok(moves.length <= puzzle.giros, "cabe nos giros");
          assert.equal(moves.length, puzzle.needed);
          let game = state;
          moves.forEach((m, i) => {
            game = applyTurn(puzzle, game, m.r, m.c);
            if (i < moves.length - 1) assert.equal(game.status, "playing");
          });
          assert.equal(game.status, "won");
        }
      }
    }
  }
});

test("Circuito: a solução plantada de verdade liga a entrada à saída (dentro dos giros)", () => {
  const puzzle = generateCircuit({ cols: 5, rows: 4, bends: 3, slack: 6, seed: 7 });
  assert.equal(flow(puzzle, puzzle.solution).connected, true);
  assert.equal(puzzle.giros, puzzle.needed + 6);
});

test("Circuito: cada giro gasta um giro (mesmo numa peça fora do caminho) e sem giros é derrota", () => {
  const puzzle = generateCircuit({ cols: 5, rows: 4, bends: 3, slack: 0, seed: 3 });
  let state = newCircuitGame(puzzle);
  assert.equal(circuitLeft(state), puzzle.needed);
  const off = [];
  for (let r = 0; r < puzzle.rows; r++) for (let c = 0; c < puzzle.cols; c++) if (!puzzle.path.some(p => p.r === r && p.c === c)) off.push({ r, c });
  const before = state;
  if (off.length) {
    state = applyTurn(puzzle, state, off[0].r, off[0].c);
    assert.equal(state.used, 1);
    assert.equal(state.last === "turn" || state.last === "out", true);
    assert.equal(before.used, 0, "o estado de entrada não muda");
  }
  // gira só uma peça sem parar: acaba os giros sem ligar (nenhuma peça-isca religa o circuito por acaso neste caso)
  const stuck = { ...newCircuitGame(puzzle), max: 3 };
  let s = stuck;
  const spin = puzzle.path.find(p => puzzle.tiles[p.r][p.c].kind === "straight") ?? puzzle.path[0];
  for (let i = 0; i < 3 && s.status === "playing"; i++) s = applyTurn(puzzle, s, spin.r, spin.c);
  if (s.status === "lost") {
    assert.equal(s.last, "out");
    assert.equal(circuitLeft(s), 0);
    assert.equal(applyTurn(puzzle, s, 0, 0).last, "ignored");
  }
  assert.equal(applyTurn(puzzle, newCircuitGame(puzzle), 99, 0).last, "ignored");
});

test("Circuito: ligar na última jogada vale vitória (ganha de acabar os giros)", () => {
  const puzzle = generateCircuit({ cols: 5, rows: 4, bends: 2, slack: 0, seed: 11 });
  const moves = solveCircuit(puzzle);
  let state = newCircuitGame(puzzle);
  assert.equal(state.max, moves.length);
  for (const m of moves) state = applyTurn(puzzle, state, m.r, m.c);
  assert.equal(state.status, "won");
  assert.equal(state.used, state.max);
});

/* ------------------------------------------------------------------ Senha */

test("Senha: determinística, com a pele escolhendo os símbolos (hexadecimais ou glifos)", () => {
  const a = generatePassword({ length: 4, candidates: 6, chutes: 4, seed: 9 });
  assert.deepEqual(a, generatePassword({ length: 4, candidates: 6, chutes: 4, seed: 9 }));
  assert.ok(a.candidates.flat().every(ch => /^[0-9A-F]$/.test(ch)));
  const m = generatePassword({ length: 4, candidates: 6, chutes: 4, seed: 9, skin: "magic" });
  assert.ok(m.candidates.flat().every(ch => /^[ᚠᚢᚦᚨᚱᚲᚷᚹᚺᚾᛁᛃ]$/.test(ch)));
  assert.equal(matches(["A", "B", "C"], ["A", "X", "C"]), 2);
});

test("Senha: solúvel por construção (o pior caso de chutes coerentes cabe nos chutes)", () => {
  for (const skin of SKINS) {
    for (let length = 3; length <= 6; length++) {
      for (let candidates = 4; candidates <= 9; candidates++) {
        for (let chutes = 3; chutes <= 5; chutes++) {
          for (let seed = 1; seed <= 6; seed++) {
            const puzzle = generatePassword({ length, candidates, chutes, seed: seed * 131 + candidates, skin });
            assert.ok(puzzle.candidates.length >= 2);
            assert.ok(puzzle.secret >= 0 && puzzle.secret < puzzle.candidates.length);
            assert.ok(worstCaseGuesses(puzzle.candidates, puzzle.secret) <= chutes, `${length}/${candidates}/${chutes} seed ${seed}`);
            assert.equal(puzzle.worst <= chutes, true);
            const codes = puzzle.candidates.map(c => c.join(""));
            assert.equal(new Set(codes).size, codes.length, "sem candidatas repetidas");
          }
        }
      }
    }
  }
});

test("Senha: qualquer ordem de chutes coerentes vence dentro dos chutes", () => {
  for (let seed = 1; seed <= 40; seed++) {
    const puzzle = generatePassword({ length: 4, candidates: 6, chutes: 4, seed });
    let state = newPasswordGame(puzzle);
    // chuta sempre o ÚLTIMO da lista restante (uma ordem qualquer), até acabar
    while (state.status === "playing") state = applyGuess(puzzle, state, state.remaining.at(-1));
    assert.equal(state.status, "won", `seed ${seed}`);
    assert.ok(state.guesses.length <= 4);
    state = newPasswordGame(puzzle);
    while (state.status === "playing") state = applyGuess(puzzle, state, state.remaining[0]);
    assert.equal(state.status, "won");
  }
});

test("Senha: chute errado gasta um chute, diz quantos estão certos e tira as que não combinam; o certo vence", () => {
  const puzzle = generatePassword({ length: 4, candidates: 6, chutes: 4, seed: 5 });
  const start = newPasswordGame(puzzle);
  const wrong = puzzle.candidates.findIndex((_, i) => i !== puzzle.secret);
  const next = applyGuess(puzzle, start, wrong);
  assert.equal(start.guesses.length, 0, "o estado de entrada não muda");
  if (next.status === "playing") {
    assert.equal(next.last, "wrong");
    assert.equal(next.guesses[0].hits, matches(puzzle.candidates[wrong], puzzle.candidates[puzzle.secret]));
    assert.ok(!next.remaining.includes(wrong));
    assert.ok(next.remaining.includes(puzzle.secret));
    assert.ok(next.remaining.every(i => matches(puzzle.candidates[i], puzzle.candidates[wrong]) === next.guesses[0].hits));
    assert.equal(passwordFailures(next), 1);
    assert.equal(passwordLeft(next), 3);
    assert.equal(applyGuess(puzzle, next, wrong).last, "ignored", "não chuta de novo o que já saiu");
  }
  const won = applyGuess(puzzle, start, puzzle.secret);
  assert.equal(won.status, "won");
  assert.equal(won.last, "won");
  assert.equal(passwordFailures(won), 0);
});

test("Senha: acabaram os chutes é derrota (com chutes curtos de propósito)", () => {
  const puzzle = generatePassword({ length: 4, candidates: 9, chutes: 9, seed: 21 });
  let state = { ...newPasswordGame(puzzle), max: 1 };
  const wrong = puzzle.candidates.findIndex((_, i) => i !== puzzle.secret);
  state = applyGuess(puzzle, state, wrong);
  assert.equal(state.status, "lost");
  assert.equal(state.last, "out");
  assert.equal(applyGuess(puzzle, state, puzzle.secret).last, "ignored");
});

/* ------------------------------------------------------------------ Rastreio */

test("Rastreio: o sinal é uma onda triangular (vai e volta) e o instante perfeito acerta o ponto", () => {
  assert.equal(signalAt(0, 0.5), 0);
  assert.equal(signalAt(2, 0.5), 1);
  assert.equal(signalAt(4, 0.5), 0);
  assert.ok(Math.abs(signalAt(3, 0.5) - 0.5) < 1e-9);
  for (const pos of [0, 0.13, 0.5, 0.87, 1]) {
    for (const speed of [0.4, 0.6, 0.8]) {
      assert.ok(Math.abs(signalAt(perfectLockTime(pos, speed), speed) - pos) < 1e-6);
      assert.ok(Math.abs(signalAt(perfectLockTime(pos, speed, 5), speed) - pos) < 1e-6);
      assert.ok(perfectLockTime(pos, speed, 5) >= 5 - 1e-9);
    }
  }
});

test("Rastreio: determinístico e com todas as faixas inteiras dentro da trilha", () => {
  const a = generateTrace({ hits: 3, zoneWidth: 0.15, speed: 0.6, attempts: 3, seed: 8 });
  assert.deepEqual(a, generateTrace({ hits: 3, zoneWidth: 0.15, speed: 0.6, attempts: 3, seed: 8 }));
  assert.notDeepEqual(a.zones, generateTrace({ seed: 9 }).zones);
  for (let seed = 1; seed <= 60; seed++) {
    for (const width of [0.08, 0.15, 0.26]) {
      const p = generateTrace({ zoneWidth: width, seed });
      for (const center of p.zones) {
        assert.ok(center - width / 2 >= 0 && center + width / 2 <= 1, `faixa dentro (${center}, ${width})`);
      }
    }
  }
});

test("Rastreio: um jogador perfeito vence e a sequência de acertos é a pedida", () => {
  for (const skin of SKINS) {
    for (let seed = 1; seed <= 30; seed++) {
      const puzzle = generateTrace({ hits: 3, zoneWidth: 0.12, speed: 0.6, attempts: 3, seed, skin });
      let state = newTraceGame(puzzle);
      let t = 0;
      for (let i = 0; i < 3; i++) {
        t = perfectLockTime(currentZone(puzzle, state).center, puzzle.speed, t + 0.05);
        state = applyLock(puzzle, state, t);
        assert.equal(state.streak, i < 2 ? i + 1 : 3, "acerto seguido");
      }
      assert.equal(state.status, "won");
      assert.equal(state.last, "won");
      assert.equal(state.failures, 0);
    }
  }
});

test("Rastreio: travar fora da faixa zera a sequência e gasta uma tentativa; sem tentativas é derrota", () => {
  const puzzle = generateTrace({ hits: 3, zoneWidth: 0.1, speed: 0.6, attempts: 2, seed: 4 });
  let state = newTraceGame(puzzle);
  const zone = currentZone(puzzle, state);
  // um acerto, depois um erro: a sequência volta a zero
  state = applyLock(puzzle, state, perfectLockTime(zone.center, puzzle.speed));
  assert.equal(state.streak, 1);
  assert.equal(state.last, "hit");
  const z2 = currentZone(puzzle, state);
  const outside = z2.center < 0.5 ? 0.98 : 0.02;
  const miss = applyLock(puzzle, state, perfectLockTime(outside, puzzle.speed, 5));
  assert.equal(miss.streak, 0);
  assert.equal(miss.failures, 1);
  assert.equal(miss.last, "miss");
  assert.equal(miss.status, "playing");
  assert.equal(traceLeft(miss), 1);
  assert.equal(state.failures, 0, "o estado de entrada não muda");
  // a faixa muda a cada trava
  assert.equal(miss.locks, 2);
  const z3 = currentZone(puzzle, miss);
  const lost = applyLock(puzzle, miss, perfectLockTime(z3.center < 0.5 ? 0.98 : 0.02, puzzle.speed, 9));
  assert.equal(lost.status, "lost");
  assert.equal(lost.last, "out");
  assert.equal(applyLock(puzzle, lost, 1).last, "ignored");
});

/* ------------------------------------------------------------------ dificuldade compartilhada */

test("Mapeamento: cada degrau da tabela vira parâmetros válidos nos quatro jogos", () => {
  for (const delta of [-3, -2, -1, 0, 1, 2, 3, 4, 6]) {
    const d = invasionDifficulty({ defense: delta + 3, level: 3 });
    for (const id of MINIGAME_IDS) {
      const p = minigameParams(id, d);
      assert.ok(p && typeof p === "object");
      for (const value of Object.values(p)) assert.ok(Number.isFinite(value) && value >= 0);
    }
    const c = minigameParams("circuit", d);
    assert.ok(c.cols >= 4 && c.cols <= 7 && c.rows >= 3 && c.rows <= 6 && c.bends >= 1 && c.bends <= c.cols - 1);
    const w = minigameParams("password", d);
    assert.ok(w.length >= 3 && w.length <= 6 && w.candidates >= 4 && w.candidates <= 9 && w.chutes === d.attempts + 1);
    const t = minigameParams("trace", d);
    assert.ok(t.hits >= 1 && t.hits <= 5 && t.zoneWidth >= 0.08 && t.zoneWidth <= 0.26);
    // acertos seguidos cabem no tempo, no pior caso de espera
    assert.ok(t.hits * worstWait(t.speed) <= d.seconds * 0.8 + 1e-9, `rastreio cabe no tempo (delta ${delta})`);
  }
});

test("Mapeamento: o 'médio' pesa parecido (valores fixados) e subir a defesa só endurece", () => {
  const medium = invasionDifficulty({ defense: 3, level: 3 });
  assert.deepEqual(minigameParams("sequence", medium), { size: 5, length: 4, attempts: 3 });
  assert.deepEqual(minigameParams("circuit", medium), { cols: 5, rows: 4, bends: 3, slack: 6 });
  assert.deepEqual(minigameParams("password", medium), { length: 4, candidates: 6, chutes: 4 });
  assert.deepEqual(minigameParams("trace", medium), { hits: 3, zoneWidth: 0.15, speed: 0.6, attempts: 3 });
  let prev = null;
  for (const delta of [-3, -2, -1, 0, 1, 2, 3]) {
    const d = invasionDifficulty({ defense: delta + 3, level: 3 });
    const now = { c: minigameParams("circuit", d), p: minigameParams("password", d), t: minigameParams("trace", d) };
    if (prev) {
      assert.ok(now.c.cols >= prev.c.cols && now.c.bends >= prev.c.bends);
      assert.ok(now.p.length >= prev.p.length && now.p.candidates >= prev.p.candidates);
      assert.ok(now.t.speed >= prev.t.speed && now.t.zoneWidth <= prev.t.zoneWidth);
    }
    prev = now;
  }
});

test("Todos os jogos, todos os degraus da tabela e as duas peles geram partida jogável e solúvel", () => {
  for (const skin of SKINS) {
    for (const key of Object.keys(DIFFICULTY_TABLE)) {
      const d = invasionDifficulty({ defense: Number(key) + 3, level: 3 });
      for (let seed = 1; seed <= 8; seed++) {
        for (const id of MINIGAME_IDS) {
          const game = createGame(id, { difficulty: d, seed, skin });
          assert.equal(game.id, id);
          assert.equal(game.skin, skin);
          assert.equal(gameProgress(game).status, "playing");
          assert.equal(gameProgress(game).left, gameProgress(game).max - gameProgress(game).failures);
        }
        const circuit = createGame("circuit", { difficulty: d, seed, skin });
        assert.ok(solveCircuit(circuit.puzzle));
        const password = createGame("password", { difficulty: d, seed, skin });
        assert.ok(worstCaseGuesses(password.puzzle.candidates, password.puzzle.secret) <= password.puzzle.chutes);
      }
    }
  }
});

/* ------------------------------------------------------------------ a casca (createGame / playMove) */

test("Sorteado: um dos quatro, determinístico pela semente, e todos aparecem", () => {
  assert.equal(drawMinigame("circuit", 3), "circuit");
  assert.equal(drawMinigame("random", 12345), drawMinigame("random", 12345));
  assert.equal(drawMinigame("random"), "sequence");
  assert.equal(drawMinigame("lixo", 4), "sequence");
  const seen = new Set();
  for (let seed = 1; seed <= 200; seed++) {
    const id = drawMinigame("random", seed);
    assert.ok(MINIGAME_IDS.includes(id));
    seen.add(id);
  }
  assert.equal(seen.size, 4);
});

test("Casca: uma partida de cada jogo, jogada até vencer pela interface única (playMove)", () => {
  const d = invasionDifficulty({ defense: 3, level: 3 });
  // Circuito
  let game = createGame("circuit", { difficulty: d, seed: 2 });
  for (const m of solveCircuit(game.puzzle)) game = playMove(game, { type: "rotate", r: m.r, c: m.c });
  assert.equal(gameProgress(game).status, "won");
  // Senha
  game = createGame("password", { difficulty: d, seed: 2, skin: "magic" });
  while (gameProgress(game).status === "playing") game = playMove(game, { type: "guess", index: game.state.remaining[0] });
  assert.equal(gameProgress(game).status, "won");
  // Rastreio
  game = createGame("trace", { difficulty: d, seed: 2 });
  let t = 0;
  while (gameProgress(game).status === "playing") {
    t = perfectLockTime(currentZone(game.puzzle, game.state).center, game.puzzle.speed, t + 0.05);
    game = playMove(game, { type: "lock", t });
  }
  assert.equal(gameProgress(game).status, "won");
  // Sequência
  game = createGame("sequence", { difficulty: d, seed: 2 });
  for (const cell of game.puzzle.solution) game = playMove(game, { type: "pick", r: cell.r, c: cell.c });
  assert.equal(gameProgress(game).status, "won");
  // jogada de outro jogo não faz nada
  assert.equal(playMove(createGame("circuit", { difficulty: d, seed: 2 }), { type: "lock", t: 1 }).state.used, 0);
});

test("Casca: perder por tentativas em cada jogo e o que o card mostra (tentativas na escala da dificuldade)", () => {
  const d = invasionDifficulty({ defense: 3, level: 3 }); // 3 tentativas
  // Sequência: três códigos errados
  let game = createGame("sequence", { difficulty: d, seed: 6 });
  for (let i = 0; i < 20 && gameProgress(game).status === "playing"; i++) {
    const wrong = [];
    for (let r = 0; r < game.puzzle.size; r++) for (let c = 0; c < game.puzzle.size; c++) if (game.puzzle.grid[r][c] !== game.puzzle.sequence[game.state.picks.length] && !game.state.picks.some(p => p.r === r && p.c === c)) wrong.push({ r, c });
    const first = game.state.picks.length === 0 ? wrong.find(w => w.r === 0) : wrong.find(w => (game.state.picks.length % 2 === 1 ? w.c === game.state.picks.at(-1).c : w.r === game.state.picks.at(-1).r));
    if (!first) break;
    game = playMove(game, { type: "pick", r: first.r, c: first.c });
  }
  assert.equal(gameProgress(game).status, "lost");
  assert.equal(resultAttempts(game, d.attempts), d.attempts);
  // Circuito: sem giros
  game = createGame("circuit", { difficulty: d, seed: 6 });
  game = { ...game, state: { ...game.state, max: 1 } };
  const off = { r: 0, c: game.puzzle.path[0].r === 0 ? 1 : 0 };
  game = playMove(game, { type: "rotate", r: off.r, c: off.c });
  assert.ok(["lost", "won"].includes(gameProgress(game).status));
  // Rastreio: três travas fora da faixa
  game = createGame("trace", { difficulty: d, seed: 6 });
  let t = 0;
  while (gameProgress(game).status === "playing") {
    const z = currentZone(game.puzzle, game.state);
    t = perfectLockTime(z.center < 0.5 ? 0.99 : 0.01, game.puzzle.speed, t + 0.05);
    game = playMove(game, { type: "lock", t });
  }
  assert.equal(gameProgress(game).status, "lost");
  assert.equal(game.state.failures, d.attempts);
  assert.equal(resultAttempts(game, d.attempts), d.attempts);
  // Senha: chutes zerados à mão
  game = createGame("password", { difficulty: d, seed: 6 });
  game = { ...game, state: { ...game.state, max: 1 } };
  game = playMove(game, { type: "guess", index: game.puzzle.candidates.findIndex((_, i) => i !== game.puzzle.secret) });
  assert.equal(gameProgress(game).status, "lost");
  assert.equal(resultAttempts(game, d.attempts), d.attempts);
  // vencer sem errar usa 1 tentativa
  game = createGame("password", { difficulty: d, seed: 6 });
  game = playMove(game, { type: "guess", index: game.puzzle.secret });
  assert.equal(resultAttempts(game, d.attempts), 1);
});

test("Casca: os textos de cada jogo e pele existem em pt-BR", () => {
  for (const id of MINIGAME_IDS) {
    for (const skin of SKINS) {
      const copy = gameCopy(id, skin);
      assert.ok(copy.name.length > 2 && copy.help.length > 20 && copy.counter.length > 2);
    }
  }
  assert.notEqual(gameCopy("trace", "tech").name, gameCopy("trace", "magic").name);
  assert.ok(tileMask({ kind: "corner" }, 1) === (E | S));
});

test("Circuito: vitória perfeita conta 1 tentativa, não o orçamento inteiro (sessão 17)", () => {
  const d = invasionDifficulty({ defense: 3, level: 3 });
  const game = createGame("circuit", { difficulty: d, seed: 4 });
  const won = { ...game, state: { ...game.state, used: game.puzzle.needed, status: "won" } };
  assert.equal(resultAttempts(won, d.attempts), 1);
  const sloppy = { ...game, state: { ...game.state, used: game.state.max, status: "won" } };
  assert.equal(resultAttempts(sloppy, d.attempts), d.attempts);
});
