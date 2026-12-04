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
  generatePassword, newPasswordGame, applyGuess, applyBracket, likeness, skinWord, removableWords, passwordFailures, passwordLeft,
  WORDS, GLYPH_ALPHABET, JUNK_TECH, JUNK_MAGIC, BRACKET_PAIRS, LINE_WIDTH
} from "../module/invasion/password-rules.js";
import {
  generateTrace, newTraceGame, applyLock, signalAt, perfectLockTime, currentZone, worstWait, traceLeft
} from "../module/invasion/trace-rules.js";
import {
  MINIGAME_IDS, PASSWORD_ROWS, drawMinigame, minigameParams, createGame, playMove, gameProgress, resultAttempts, gameCopy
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

/* ------------------------------------------------------------------ Senha (terminal, 1.130.0) */

const lineText = (puzzle, parts) => parts.map(p => (p.k === "word" ? puzzle.shown[p.w] : p.k === "pair" ? `${p.open}${p.text}${p.close}` : p.text)).join("");

test("Senha: as listas de palavras (5 a 8 letras, sem acento, maiúsculas, distintas, com folga sobre 16)", () => {
  for (const len of [5, 6, 7, 8]) {
    const list = WORDS[len];
    assert.ok(list.length >= 30, `tamanho ${len}: ${list.length}`);
    assert.equal(new Set(list).size, list.length);
    for (const w of list) assert.ok(w.length === len && /^[A-Z]+$/.test(w), w);
  }
  assert.equal(GLYPH_ALPHABET.length, 26);
  assert.equal(new Set(GLYPH_ALPHABET).size, 26);
  const brackets = BRACKET_PAIRS.flat().join("");
  assert.ok(![...JUNK_TECH, ...JUNK_MAGIC].some(ch => brackets.includes(ch) || /[A-Z]/.test(ch)));
});

test("Senha: determinística; a senha está entre palavras distintas; a semelhança é letra igual na mesma posição", () => {
  const a = generatePassword({ words: 12, length: 6, chutes: 3, seed: 9 });
  assert.deepEqual(a, generatePassword({ words: 12, length: 6, chutes: 3, seed: 9 }));
  assert.notDeepEqual(a.words, generatePassword({ words: 12, length: 6, chutes: 3, seed: 10 }).words);
  assert.equal(likeness("FALCAO", "FOLCAO"), 5);
  assert.equal(likeness("ABC", "CBA"), 1);
  for (const skin of SKINS) {
    for (let count = 10; count <= 16; count++) {
      for (let length = 5; length <= 8; length++) {
        for (let seed = 1; seed <= 12; seed++) {
          const p = generatePassword({ words: count, length, chutes: 3, seed, skin });
          assert.equal(p.words.length, count);
          assert.equal(new Set(p.words).size, count, "palavras distintas");
          assert.ok(p.words.every(w => WORDS[length].includes(w)));
          assert.ok(p.secret >= 0 && p.secret < count);
          assert.equal(p.shown.length, count);
          assert.equal(new Set(p.shown).size, count, "distintas também na pele");
          // só a senha tem semelhança igual ao tamanho com ela mesma; as outras sempre ficam abaixo (a pista distingue)
          p.words.forEach((w, i) => assert.equal(likeness(w, p.words[p.secret]) === length, i === p.secret));
        }
      }
    }
  }
});

test("Senha: pele mágica mostra glifos (uma letra, um glifo) e a semelhança é a mesma", () => {
  const tech = generatePassword({ words: 12, length: 6, seed: 4 });
  const magic = generatePassword({ words: 12, length: 6, seed: 4, skin: "magic" });
  assert.deepEqual(tech.words, magic.words, "a regra é a mesma; só a forma muda");
  assert.ok(magic.shown.every(w => [...w].length === 6 && [...w].every(ch => GLYPH_ALPHABET.includes(ch))));
  assert.ok(tech.shown.every(w => /^[A-Z]{6}$/.test(w)));
  assert.equal(skinWord("ABZ", "magic"), GLYPH_ALPHABET[0] + GLYPH_ALPHABET[1] + GLYPH_ALPHABET[25]);
  assert.equal(likeness(magic.shown[0], magic.shown[1]), likeness(magic.words[0], magic.words[1]));
});

test("Senha: as linhas têm a largura certa, cada palavra aparece uma vez e o lixo nunca tem letras", () => {
  for (const skin of SKINS) {
    for (let seed = 1; seed <= 40; seed++) {
      const p = generatePassword({ words: 10 + (seed % 7), length: 5 + (seed % 4), seed, skin });
      const seen = [];
      for (const parts of p.lines) {
        assert.equal([...lineText(p, parts)].length, LINE_WIDTH, `largura (seed ${seed})`);
        for (const part of parts) {
          if (part.k === "word") seen.push(part.w);
          if (part.k === "junk") assert.ok([...part.text].every(ch => (skin === "magic" ? JUNK_MAGIC : JUNK_TECH).includes(ch)));
        }
      }
      assert.deepEqual([...seen].sort((x, y) => x - y), p.words.map((_, i) => i), "toda palavra uma vez");
    }
  }
});

test("Senha: os pares de colchetes ficam na mesma linha, em volta de lixo puro, nunca atravessam uma palavra", () => {
  let total = 0;
  for (const skin of SKINS) {
    for (let seed = 1; seed <= 60; seed++) {
      const p = generatePassword({ words: 10 + (seed % 7), length: 5 + (seed % 4), seed, skin });
      assert.ok(p.pairs.length >= 1 && p.pairs.length <= 5);
      assert.deepEqual(p.pairs.map(x => x.id), p.pairs.map((_, i) => i));
      const found = new Set();
      for (const parts of p.lines) {
        for (const part of parts) {
          if (part.k !== "pair") continue;
          found.add(part.id);
          const pair = p.pairs[part.id];
          assert.ok(BRACKET_PAIRS.some(([o, c]) => o === pair.open && c === pair.close), "abre e fecha combinam");
          assert.equal(part.open, pair.open);
          assert.ok(part.text.length >= 2, "pelo menos 2 de lixo entre as pontas");
          assert.ok([...part.text].every(ch => (skin === "magic" ? JUNK_MAGIC : JUNK_TECH).includes(ch)), "só lixo entre as pontas, sem palavra nem colchete");
          total++;
        }
      }
      assert.deepEqual([...found].sort(), p.pairs.map(x => x.id), "cada par aparece uma vez");
      assert.ok(p.pairs.every(x => x.effect === "remove" || x.effect === "restore"));
    }
  }
  assert.ok(total > 100);
});

test("Senha: chutar uma palavra errada gasta um chute, mostra a semelhança e NÃO risca nada; a certa vence sem gastar", () => {
  const puzzle = generatePassword({ words: 12, length: 6, chutes: 3, seed: 5 });
  const start = newPasswordGame(puzzle);
  const wrong = puzzle.words.findIndex((_, i) => i !== puzzle.secret);
  const next = applyGuess(puzzle, start, wrong);
  assert.equal(start.guesses.length, 0, "o estado de entrada não muda");
  assert.equal(next.status, "playing");
  assert.equal(next.last, "wrong");
  assert.deepEqual(next.removed, [], "nada é riscado sozinho");
  assert.equal(next.guesses[0].hits, likeness(puzzle.words[wrong], puzzle.words[puzzle.secret]));
  assert.equal(passwordFailures(next), 1);
  assert.equal(passwordLeft(next), 2);
  assert.equal(applyGuess(puzzle, next, wrong).last, "ignored", "não chuta de novo a mesma");
  assert.equal(applyGuess(puzzle, start, 99).last, "ignored");
  assert.equal(applyGuess(puzzle, start, -1).last, "ignored");
  const won = applyGuess(puzzle, next, puzzle.secret);
  assert.equal(won.status, "won");
  assert.equal(won.last, "won");
  assert.equal(passwordFailures(won), 1, "só o erro conta; o acerto não");
});

test("Senha: acabaram os chutes é derrota e depois disso nada mais joga", () => {
  const puzzle = generatePassword({ words: 12, length: 6, chutes: 2, seed: 21 });
  let state = newPasswordGame(puzzle);
  const wrongs = puzzle.words.map((_, i) => i).filter(i => i !== puzzle.secret);
  state = applyGuess(puzzle, state, wrongs[0]);
  assert.equal(state.status, "playing");
  state = applyGuess(puzzle, state, wrongs[1]);
  assert.equal(state.status, "lost");
  assert.equal(state.last, "out");
  assert.equal(applyGuess(puzzle, state, puzzle.secret).last, "ignored");
  assert.equal(applyBracket(puzzle, state, 0).last, "ignored");
});

test("Senha: o par tira uma palavra errada (nunca a senha, nem uma chutada), uma vez só", () => {
  for (let seed = 1; seed <= 30; seed++) {
    const base = generatePassword({ words: 14, length: 7, chutes: 3, seed });
    const puzzle = { ...base, pairs: base.pairs.map(p => ({ ...p, effect: "remove" })) };
    let state = newPasswordGame(puzzle);
    state = applyGuess(puzzle, state, puzzle.words.findIndex((_, i) => i !== puzzle.secret));
    for (const pair of puzzle.pairs) {
      const before = state;
      state = applyBracket(puzzle, state, pair.id);
      assert.equal(state.last, "removed");
      assert.equal(state.removed.length, before.removed.length + 1);
      assert.notEqual(state.word, puzzle.secret, "a senha nunca sai");
      assert.ok(!state.guesses.some(g => g.index === state.word), "uma palavra já chutada não sai");
      assert.ok(!before.removed.includes(state.word));
      assert.equal(state.status, "playing");
      assert.equal(applyBracket(puzzle, state, pair.id).last, "ignored", "cada par uma vez");
      assert.equal(passwordLeft(state), passwordLeft(before), "o par não gasta chute");
    }
    assert.equal(applyBracket(puzzle, state, 999).last, "ignored");
    assert.deepEqual(applyBracket(puzzle, newPasswordGame(puzzle), puzzle.pairs[0].id), applyBracket(puzzle, newPasswordGame(puzzle), puzzle.pairs[0].id), "determinístico");
    // palavra tirada não pode ser chutada
    assert.equal(applyGuess(puzzle, state, state.removed[0]).last, "ignored");
  }
});

test("Senha: o par raro devolve um chute gasto; sem chute para devolver, tira uma palavra no lugar", () => {
  const base = generatePassword({ words: 12, length: 6, chutes: 3, seed: 8 });
  const puzzle = { ...base, pairs: base.pairs.map(p => ({ ...p, effect: "restore" })) };
  let state = newPasswordGame(puzzle);
  const noRefund = applyBracket(puzzle, state, 0);
  assert.equal(noRefund.last, "removed");
  assert.equal(noRefund.refunds, 0);
  const wrongs = puzzle.words.map((_, i) => i).filter(i => i !== puzzle.secret);
  state = applyGuess(puzzle, newPasswordGame(puzzle), wrongs[0]);
  assert.equal(passwordLeft(state), 2);
  const restored = applyBracket(puzzle, state, 1);
  assert.equal(restored.last, "restored");
  assert.equal(passwordLeft(restored), 3);
  assert.equal(passwordFailures(restored), 0);
  assert.equal(restored.guesses.length, 1, "o histórico continua à vista");
  assert.deepEqual(restored.removed, []);
  // devolver não deixa o chute passar do máximo
  assert.equal(passwordLeft(restored) <= restored.max, true);
  // o que acertou: o par devolvido não vira vitória de graça
  assert.equal(restored.status, "playing");
  // sem nada errado para tirar
  const everyoneGone = { ...newPasswordGame(puzzle), removed: removableWords(puzzle, newPasswordGame(puzzle)) };
  assert.equal(applyBracket(puzzle, everyoneGone, 0).last, "empty");
});

test("Senha: as pistas existem (palavras parecidas com a senha) e 'solitária' deixa só pistas fracas", () => {
  let withClues = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const p = generatePassword({ words: 12, length: 6, seed });
    if (p.words.some((w, i) => i !== p.secret && likeness(w, p.words[p.secret]) >= 1)) withClues++;
  }
  assert.ok(withClues >= 50, `pistas em ${withClues}/60`);
  const total = (words, i) => words.reduce((sum, w, k) => (k === i ? sum : sum + likeness(w, words[i])), 0);
  for (let seed = 1; seed <= 30; seed++) {
    const p = generatePassword({ words: 16, length: 8, seed, loner: true, spread: 1, similarShare: 0 });
    p.words.forEach((_, i) => assert.ok(total(p.words, p.secret) <= total(p.words, i), "a senha é a mais solitária"));
  }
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
    assert.ok(w.length >= 5 && w.length <= 8 && w.words >= 10 && w.words <= 16 && w.chutes >= 2 && w.chutes <= 4);
    assert.ok(WORDS[w.length].length >= w.words);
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
  assert.deepEqual(minigameParams("password", medium), { words: 12, length: 6, chutes: 2, spread: 0, similarShare: 0.4, loner: 0 });
  assert.deepEqual(minigameParams("trace", medium), { hits: 3, zoneWidth: 0.15, speed: 0.6, attempts: 3 });
  let prev = null;
  for (const delta of [-3, -2, -1, 0, 1, 2, 3]) {
    const d = invasionDifficulty({ defense: delta + 3, level: 3 });
    const now = { c: minigameParams("circuit", d), p: minigameParams("password", d), t: minigameParams("trace", d) };
    if (prev) {
      assert.ok(now.c.cols >= prev.c.cols && now.c.bends >= prev.c.bends);
      assert.ok(now.p.length >= prev.p.length && now.p.words >= prev.p.words && now.p.chutes <= prev.p.chutes);
      assert.ok(now.p.spread >= prev.p.spread && now.p.loner >= prev.p.loner);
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
        assert.equal(password.puzzle.words.length, minigameParams("password", d).words);
        assert.ok(password.puzzle.words.includes(password.puzzle.words[password.puzzle.secret]));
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
  game = playMove(game, { type: "bracket", id: 0 });
  assert.equal(game.state.used.length, 1);
  game = playMove(game, { type: "guess", index: game.puzzle.secret });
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
  game = playMove(game, { type: "guess", index: game.puzzle.words.findIndex((_, i) => i !== game.puzzle.secret) });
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
