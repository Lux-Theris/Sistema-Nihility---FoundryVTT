/**
 * Invasão (lote 1): o alvo serve, a dificuldade, o resultado, as penalidades, o minigame Sequência (geração solúvel,
 * jogada, tentativas) e o Foco arcano (placa sem Reserva, que paga em Mana). Critério e como rodar: test/setup.mjs.
 */
import "./setup.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {
  normalizeInvasion, resolveMinigame, invasionVersion, invasionFacts, targetQualifies, versionEnabled, invasionDifficulty,
  manipulationBonusSeconds, clockText, normalizeInvasionResult, halfTimeLeft, resultSummary, failurePenalties, softwareTags,
  hostCostLine, DIFFICULTY_TABLE, INVASION_MINIGAMES, MINIGAME_LABELS
} from "../module/invasion/invasion-rules.js";
import {
  makeRng, generatePuzzle, solvePuzzle, newGame, applyPick, applyRestart, legalCells, activeLine, hasContinuation, attemptsUsed, attemptsLeft
} from "../module/invasion/sequence-rules.js";
import {
  defaultDevice, normalizeDevice, payProgramCost, skillDeviceStatus, upkeepDeviceStep, restRecharge, cellRecharge, actionRecharge,
  rechargeOptions, deviceBlockReason, deviceProgramIssues, DEVICE_NATURES
} from "../module/economy/device-rules.js";
import { itemIsTech, itemIsMagic, itemNature } from "../module/core/magic-rules.js";
import { NIHILITY } from "../module/core/config.js";

/* ------------------------------------------------------------------ programa e minigame */

test("Invasão: normalizeInvasion corrige o que está fora da lista", () => {
  assert.deepEqual(normalizeInvasion({ enabled: true, minigame: "xx", target: "yy", prepRounds: -2 }), { enabled: true, minigame: "sequence", target: "tech", prepRounds: 0 });
  assert.deepEqual(normalizeInvasion({ minigame: "circuit", target: "both", prepRounds: 2.9 }), { enabled: false, minigame: "circuit", target: "both", prepRounds: 2 });
  assert.equal(normalizeInvasion(null).minigame, "sequence");
});

test("Invasão: os quatro minigames jogam; o Sorteado escolhe um deles pela semente", () => {
  for (const id of ["sequence", "circuit", "password", "trace"]) {
    assert.deepEqual(resolveMinigame(id, 5), { requested: id, played: id, drawn: false, hint: "" });
  }
  const drawn = resolveMinigame("random", 5);
  assert.equal(drawn.requested, "random");
  assert.equal(drawn.drawn, true);
  assert.ok(["sequence", "circuit", "password", "trace"].includes(drawn.played));
  assert.deepEqual(resolveMinigame("random", 5), drawn); // a mesma semente sorteia o mesmo
  assert.equal(resolveMinigame("random").played, "sequence"); // sem semente (resultado antigo)
  assert.equal(resolveMinigame("???").played, "sequence");
  assert.deepEqual(INVASION_MINIGAMES, ["sequence", "circuit", "password", "trace", "random"]);
});

/* ------------------------------------------------------------------ versão e alvo */

test("Versão: placa tecnológica = tecnológica, foco arcano = mágica, tecnomágica vai pelo alvo do programa", () => {
  assert.equal(invasionVersion({ hostNature: "tech", target: "magic" }), "tech");
  assert.equal(invasionVersion({ hostNature: "magic", target: "tech" }), "magic");
  assert.equal(invasionVersion({ hostNature: "technomagic", target: "magic" }), "magic");
  assert.equal(invasionVersion({ hostNature: "technomagic", target: "tech" }), "tech");
  assert.equal(invasionVersion({ hostNature: "technomagic", target: "both" }), "tech");
});

test("Alvo: o que conta como ter tecnologia e ter magia", () => {
  assert.deepEqual(invasionFacts({}), { hasTech: false, hasMagic: false, isShip: false });
  assert.equal(invasionFacts({ ship: true }).hasTech, true);
  assert.equal(invasionFacts({ mechanicalTrait: true }).hasTech, true);
  assert.equal(invasionFacts({ techItems: 1 }).hasTech, true);
  assert.equal(invasionFacts({ techMods: 1 }).hasTech, true);
  assert.equal(invasionFacts({ prostheses: 1 }).hasTech, true);
  assert.equal(invasionFacts({ techSkills: 2 }).hasTech, true);
  assert.equal(invasionFacts({ magicSkills: 1 }).hasMagic, true);
  assert.equal(invasionFacts({ magicItems: 1 }).hasMagic, true);
  assert.equal(invasionFacts({ magicMods: 1 }).hasMagic, true);
  assert.equal(invasionFacts({ magicSkills: 3 }).hasTech, false);
  assert.equal(invasionFacts({ techItems: 3 }).hasMagic, false);
});

test("Alvo serve: precisa ter a coisa que a versão ataca, e caber no alvo do programa", () => {
  const tech = invasionFacts({ techItems: 1 });
  const magic = invasionFacts({ magicSkills: 1 });
  const none = invasionFacts({});
  assert.equal(targetQualifies({ version: "tech", programTarget: "tech", facts: tech }).ok, true);
  assert.match(targetQualifies({ version: "tech", programTarget: "tech", facts: magic }).reason, /não tem tecnologia/);
  assert.equal(targetQualifies({ version: "magic", programTarget: "magic", facts: magic }).ok, true);
  assert.match(targetQualifies({ version: "magic", programTarget: "magic", facts: tech }).reason, /não tem magia/);
  assert.equal(targetQualifies({ version: "tech", programTarget: "both", facts: tech }).ok, true);
  assert.equal(targetQualifies({ version: "magic", programTarget: "both", facts: magic }).ok, true);
  assert.equal(targetQualifies({ version: "tech", programTarget: "tech", facts: none }).ok, false);
  // alvo do programa × natureza da placa
  assert.match(targetQualifies({ version: "tech", programTarget: "magic", facts: magic }).reason, /só invade quem tem magia/);
  assert.match(targetQualifies({ version: "magic", programTarget: "tech", facts: tech }).reason, /só invade quem tem tecnologia/);
  // Terminal é do lote 3
  assert.match(targetQualifies({ version: "tech", programTarget: "terminal", facts: tech }).reason, /Terminais/);
  // Nave sempre tem tecnologia
  assert.equal(targetQualifies({ version: "tech", programTarget: "tech", facts: invasionFacts({ ship: true }) }).ok, true);
});

test("Versão ligada: cada uma liga e desliga separada", () => {
  assert.equal(versionEnabled("tech", { tech: true, magic: false }), true);
  assert.equal(versionEnabled("magic", { tech: true, magic: false }), false);
  assert.equal(versionEnabled("magic", { magic: true }), true);
});

/* ------------------------------------------------------------------ dificuldade */

test("Dificuldade: defesa igual ao nível é médio, e cada degrau aperta ou afrouxa", () => {
  const medio = invasionDifficulty({ defense: 4, level: 4 });
  assert.equal(medio.label, "médio");
  assert.deepEqual([medio.size, medio.length, medio.seconds, medio.attempts], [5, 4, 30, 3]);
  const facil = invasionDifficulty({ defense: 3, level: 4 });
  assert.equal(facil.label, "fácil");
  assert.ok(facil.seconds > medio.seconds);
  const dificil = invasionDifficulty({ defense: 4, level: 3 });
  assert.equal(dificil.label, "difícil");
  assert.ok(dificil.size >= medio.size && dificil.seconds < medio.seconds);
  // a diferença é monotônica: mais defesa nunca dá mais tempo nem mais tentativas
  let before = invasionDifficulty({ defense: 0, level: 5 });
  for (let defense = 1; defense <= 12; defense++) {
    const now = invasionDifficulty({ defense, level: 5 });
    assert.ok(now.seconds <= before.seconds, `tempo cai com a defesa (${defense})`);
    assert.ok(now.attempts <= before.attempts, `tentativas não sobem (${defense})`);
    assert.ok(now.size >= before.size, `grade não encolhe (${defense})`);
    before = now;
  }
});

test("Dificuldade: trava nos extremos, nunca zera o tempo e a grade cabe no gerador", () => {
  assert.equal(invasionDifficulty({ defense: 0, level: 50 }).label, "muito fácil");
  assert.equal(invasionDifficulty({ defense: 0, level: 50 }).seconds, DIFFICULTY_TABLE["-3"].seconds);
  const worst = invasionDifficulty({ defense: 99, level: 1 });
  assert.ok(worst.seconds >= 5);
  assert.ok(worst.size <= 8 && worst.length <= 7);
  assert.equal(invasionDifficulty({ defense: "x", level: "y" }).level, 1);
});

test("Dificuldade: a Manipulação de Mana soma tempo só na versão mágica (Nv 3 = +10 s) e a escala da mesa multiplica", () => {
  assert.equal(manipulationBonusSeconds(3), 10);
  assert.equal(manipulationBonusSeconds(0), 0);
  assert.equal(manipulationBonusSeconds(99), 30);
  const base = invasionDifficulty({ defense: 4, level: 4, version: "magic" });
  const ajudada = invasionDifficulty({ defense: 4, level: 4, version: "magic", manipulationLevel: 3 });
  assert.equal(ajudada.seconds, base.seconds + 10);
  assert.equal(ajudada.bonusSeconds, 10);
  const tech = invasionDifficulty({ defense: 4, level: 4, version: "tech", manipulationLevel: 3 });
  assert.equal(tech.seconds, base.seconds);
  assert.equal(tech.bonusSeconds, 0);
  assert.equal(invasionDifficulty({ defense: 4, level: 4, timePercent: 200 }).seconds, 60);
  assert.equal(invasionDifficulty({ defense: 4, level: 4, timePercent: 50 }).seconds, 15);
});

test("Relógio: 0:23, 1:05 e nunca negativo", () => {
  assert.equal(clockText(23), "0:23");
  assert.equal(clockText(65), "1:05");
  assert.equal(clockText(-4), "0:00");
  assert.equal(clockText(22.2), "0:23");
});

/* ------------------------------------------------------------------ resultado e penalidades */

test("Resultado: limpa o que o cliente mandou (faixas da dificuldade que o Mestre recalculou)", () => {
  const diff = invasionDifficulty({ defense: 4, level: 4 });
  const ok = normalizeInvasionResult({ success: true, timeLeft: 999, attemptsUsed: 99, minigame: "sequence" }, diff);
  assert.equal(ok.success, true);
  assert.equal(ok.timeLeft, diff.seconds);
  assert.equal(ok.attemptsUsed, diff.attempts);
  const bad = normalizeInvasionResult({ success: "true", reason: "xx", timeLeft: 20 }, diff);
  assert.equal(bad.success, false);
  assert.equal(bad.reason, "gaveUp");
  assert.equal(bad.timeLeft, 0);
  assert.equal(normalizeInvasionResult({ success: false, reason: "time" }, diff).reason, "time");
  assert.equal(normalizeInvasionResult(null, diff).success, false);
});

test("Resultado: metade do tempo e o texto do card", () => {
  const diff = invasionDifficulty({ defense: 4, level: 4 });
  const fast = { success: true, timeLeft: 15, attemptsUsed: 1 };
  assert.equal(halfTimeLeft(fast, diff), true);
  assert.equal(halfTimeLeft({ ...fast, timeLeft: 14 }, diff), false);
  assert.equal(halfTimeLeft({ success: false, timeLeft: 20 }, diff), false);
  assert.equal(resultSummary(fast, diff), "sobrou 0:15 de 0:30, usou 1 de 3 tentativa(s)");
  assert.equal(resultSummary({ success: false, reason: "time" }, diff), "o tempo acabou");
  assert.equal(resultSummary({ success: false, reason: "attempts" }, diff), "as tentativas acabaram");
});

test("Penalidades: Curto só na versão tecnológica; a mágica ganha Foco travado e Retorno", () => {
  const tech = failurePenalties({ version: "tech", lockRounds: 2 });
  assert.deepEqual(tech.map(p => p.id), ["alarm", "shock", "lock", "short", "narrate"]);
  assert.equal(tech.find(p => p.id === "lock").label, "Deck travado 2 rd");
  assert.equal(tech.find(p => p.id === "shock").label, "Choque 2d6");
  const magic = failurePenalties({ version: "magic", lockRounds: 3 });
  assert.deepEqual(magic.map(p => p.id), ["alarm", "shock", "lock", "narrate"]);
  assert.equal(magic.find(p => p.id === "lock").label, "Foco travado 3 rd");
  assert.equal(failurePenalties({ lockRounds: 0 }).find(p => p.id === "lock").label, "Deck travado 1 rd");
});

test("Aba Invasão: etiquetas do software e a linha de custo do hospedeiro", () => {
  assert.deepEqual(softwareTags({ costText: "2 de Reserva", invasion: { minigame: "sequence", prepRounds: 0 } }), ["2 de Reserva", "Sequência"]);
  assert.deepEqual(softwareTags({ costText: "8 Mana", invasion: { minigame: "circuit", prepRounds: 2 } }), ["8 Mana", "Circuito", "preparo 2 rd"]);
  assert.equal(hostCostLine({ nature: "magic", energyLabel: "Mana" }), "Mana normal");
  assert.equal(hostCostLine({ nature: "tech", reserveText: "4/6" }), "Reserva 4/6");
  assert.equal(hostCostLine({ nature: "technomagic", reserveText: "4/6", energyLabel: "Mana" }), "Reserva 4/6, depois Mana");
});

/* ------------------------------------------------------------------ Sequência */

test("Sequência: o gerador é determinístico pela semente", () => {
  const a = generatePuzzle({ size: 5, length: 4, seed: 42 });
  const b = generatePuzzle({ size: 5, length: 4, seed: 42 });
  assert.deepEqual(a, b);
  assert.notDeepEqual(a.grid, generatePuzzle({ size: 5, length: 4, seed: 43 }).grid);
  assert.equal(a.grid.length, 5);
  assert.ok(a.grid.every(row => row.length === 5));
  assert.equal(makeRng(7)(), makeRng(7)());
});

test("Sequência: é solúvel por construção (muitas sementes, tamanhos e comprimentos, nas duas peles)", () => {
  for (const skin of ["tech", "magic"]) {
    for (let size = 3; size <= 8; size++) {
      for (let length = 1; length <= Math.min(7, 2 * size - 1); length++) {
        for (let seed = 1; seed <= 25; seed++) {
          const puzzle = generatePuzzle({ size, length, seed: seed * 7919 + size, skin });
          assert.equal(puzzle.sequence.length, length);
          // o caminho plantado obedece à regra e lê a sequência
          assert.deepEqual(puzzle.solution.map(p => puzzle.grid[p.r][p.c]), puzzle.sequence);
          puzzle.solution.forEach((cell, i) => {
            const legal = legalCells(size, puzzle.solution.slice(0, i));
            assert.ok(legal.some(l => l.r === cell.r && l.c === cell.c), `casa ${i} legal (${size}x${size}, seed ${seed})`);
          });
          // um solucionador independente também acha
          assert.ok(solvePuzzle(puzzle), `solúvel ${skin} ${size}x${size} comp ${length} seed ${seed}`);
        }
      }
    }
  }
});

test("Sequência: a dificuldade de cada degrau gera quebra-cabeça solúvel", () => {
  for (let defense = 0; defense <= 14; defense++) {
    for (const level of [1, 3, 6]) {
      const d = invasionDifficulty({ defense, level });
      for (let seed = 1; seed <= 10; seed++) {
        const puzzle = generatePuzzle({ size: d.size, length: d.length, seed });
        assert.ok(solvePuzzle(puzzle), `solúvel (defesa ${defense}, nível ${level})`);
      }
    }
  }
});

test("Sequência: a pele escolhe os símbolos (hexadecimais ou runas)", () => {
  const tech = generatePuzzle({ size: 5, seed: 3, skin: "tech" });
  const magic = generatePuzzle({ size: 5, seed: 3, skin: "magic" });
  assert.ok(tech.grid.flat().every(code => /^[0-9A-F]{2}$/.test(code)));
  assert.ok(magic.grid.flat().every(code => /^[ᚠᚱᚹᛉᛟᛞ]$/.test(code)));
  assert.equal(magic.skin, "magic");
});

test("Sequência: a linha da vez alterna (linha de cima, coluna, linha, coluna…) e casa usada sai", () => {
  assert.deepEqual(activeLine([]), { axis: "row", index: 0 });
  assert.deepEqual(activeLine([{ r: 0, c: 3 }]), { axis: "col", index: 3 });
  assert.deepEqual(activeLine([{ r: 0, c: 3 }, { r: 2, c: 3 }]), { axis: "row", index: 2 });
  assert.deepEqual(legalCells(4, []).map(p => `${p.r},${p.c}`), ["0,0", "0,1", "0,2", "0,3"]);
  assert.deepEqual(legalCells(4, [{ r: 0, c: 1 }]).map(p => `${p.r},${p.c}`), ["1,1", "2,1", "3,1"]);
  assert.deepEqual(legalCells(4, [{ r: 0, c: 1 }, { r: 2, c: 1 }]).map(p => `${p.r},${p.c}`), ["2,0", "2,2", "2,3"]);
});

/** Joga o caminho plantado do começo ao fim. */
function playSolution(puzzle, state) {
  let s = state;
  for (const cell of puzzle.solution) s = applyPick(puzzle, s, cell.r, cell.c);
  return s;
}

test("Sequência: seguir o caminho plantado vence na primeira tentativa", () => {
  const puzzle = generatePuzzle({ size: 5, length: 4, seed: 11 });
  const won = playSolution(puzzle, newGame(puzzle, 3));
  assert.equal(won.status, "won");
  assert.equal(won.last, "won");
  assert.equal(attemptsUsed(won), 1);
  assert.equal(attemptsLeft(won), 3);
  // depois de vencer, nada mais muda
  assert.equal(applyPick(puzzle, won, 0, 0).status, "won");
});

test("Sequência: clique fora da linha da vez ou em casa usada é ignorado, sem custo", () => {
  const puzzle = generatePuzzle({ size: 5, length: 4, seed: 11 });
  const start = newGame(puzzle, 3);
  const off = applyPick(puzzle, start, 3, 3);
  assert.equal(off.last, "ignored");
  assert.deepEqual(off.picks, []);
  assert.equal(off.failures, 0);
  const first = puzzle.solution[0];
  const one = applyPick(puzzle, start, first.r, first.c);
  assert.equal(one.last, "progress");
  assert.equal(applyPick(puzzle, one, first.r, first.c).last, "ignored");
});

test("Sequência: código errado gasta a tentativa e limpa as escolhas; sem tentativas, perde", () => {
  const puzzle = generatePuzzle({ size: 5, length: 4, seed: 5 });
  let state = newGame(puzzle, 2);
  const wrongCell = legalCells(5, []).find(c => puzzle.grid[c.r][c.c] !== puzzle.sequence[0]);
  if (wrongCell) {
    state = applyPick(puzzle, state, wrongCell.r, wrongCell.c);
    assert.equal(state.last, "wrong");
    assert.equal(state.failures, 1);
    assert.deepEqual(state.picks, []);
    assert.equal(state.status, "playing");
    state = applyPick(puzzle, state, wrongCell.r, wrongCell.c);
    assert.equal(state.status, "lost");
    assert.equal(attemptsLeft(state), 0);
    assert.equal(attemptsUsed(state), 2);
    // perdida: nada mais muda
    assert.equal(applyPick(puzzle, state, 0, 0).status, "lost");
  }
});

test("Sequência: beco sem saída gasta a tentativa sozinho; recomeçar à mão também", () => {
  // Grade feita à mão: a 1ª escolha certa tem dois lugares; um deles leva a um beco.
  const puzzle = {
    size: 3,
    sequence: ["A", "B", "C"],
    grid: [
      ["A", "A", "X"],
      ["B", "X", "X"],
      ["X", "B", "X"]
    ],
    symbols: ["A", "B", "C", "X"]
  };
  // (0,0) leva à coluna 0 com B em (1,0) e depois a linha 1 sem C: beco; (0,1) leva a B em (2,1) e depois a linha 2 sem C: beco também.
  // Põe o C onde só o caminho (0,1)->(2,1) chega: (2,2).
  puzzle.grid[2][2] = "C";
  let state = newGame(puzzle, 3);
  state = applyPick(puzzle, state, 0, 0);
  assert.equal(state.last, "progress");
  state = applyPick(puzzle, state, 1, 0);
  assert.equal(state.last, "deadend");
  assert.equal(state.failures, 1);
  assert.deepEqual(state.picks, []);
  assert.ok(solvePuzzle(puzzle), "ainda tem solução pelo outro lado");
  state = applyPick(puzzle, state, 0, 1);
  state = applyPick(puzzle, state, 2, 1);
  assert.equal(hasContinuation(puzzle, state.picks), true);
  state = applyPick(puzzle, state, 2, 2);
  assert.equal(state.status, "won");
  assert.equal(attemptsUsed(state), 2);

  const fresh = newGame(puzzle, 2);
  assert.equal(applyRestart(fresh).last, "ignored");
  const moved = applyPick(puzzle, fresh, 0, 1);
  const restarted = applyRestart(moved);
  assert.equal(restarted.last, "restart");
  assert.equal(restarted.failures, 1);
  assert.deepEqual(restarted.picks, []);
  assert.equal(applyRestart(applyPick(puzzle, restarted, 0, 1)).status, "lost");
});

test("Sequência: o estado de entrada nunca é alterado", () => {
  const puzzle = generatePuzzle({ size: 5, length: 4, seed: 9 });
  const start = newGame(puzzle, 3);
  const snapshot = JSON.stringify(start);
  applyPick(puzzle, start, puzzle.solution[0].r, puzzle.solution[0].c);
  applyRestart(start);
  assert.equal(JSON.stringify(start), snapshot);
});

/* ------------------------------------------------------------------ Foco arcano */

const foco = (patch = {}) => ({ ...defaultDevice({ enabled: true }), nature: "magic", ...patch });

test("Foco arcano: a natureza mágica existe e o normalizador a respeita", () => {
  assert.ok(DEVICE_NATURES.includes("magic"));
  assert.equal(normalizeDevice({ enabled: true, nature: "magic" }).nature, "magic");
  assert.equal(normalizeDevice({ enabled: true, nature: "arcane" }).nature, "tech");
});

test("Foco arcano: paga o Custo inteiro em Mana normal, sem tocar na Reserva (nem na infinita)", () => {
  assert.deepEqual(payProgramCost({ cost: 8, reserve: 50, nature: "magic" }), { ok: true, reserveAfter: 50, manaCost: 8, reason: "mana-only" });
  assert.deepEqual(payProgramCost({ cost: 8, reserve: 0, nature: "magic" }), { ok: true, reserveAfter: 0, manaCost: 8, reason: "mana-only" });
  assert.deepEqual(payProgramCost({ cost: 8, reserve: 0, nature: "magic", infinite: true }), { ok: true, reserveAfter: 0, manaCost: 8, reason: "mana-only" });
  assert.deepEqual(payProgramCost({ cost: 0, reserve: 3, nature: "magic" }), { ok: true, reserveAfter: 3, manaCost: 0, reason: "free" });
  // a tecnomágica continua: Reserva primeiro, depois Mana
  assert.deepEqual(payProgramCost({ cost: 8, reserve: 5, nature: "technomagic" }), { ok: true, reserveAfter: 0, manaCost: 3, reason: "mana" });
});

test("Foco arcano: sem Reserva para recarregar, e o Descanso não o mexe", () => {
  const f = foco({ reserve: 10, reserveMax: 50 });
  assert.equal(restRecharge(f).changed, false);
  assert.equal(cellRecharge(f).ok, false);
  assert.match(cellRecharge(f).reason, /foco arcano/);
  assert.equal(actionRecharge({ ...f, rechargeAction: true }, false).ok, false);
  assert.equal(rechargeOptions(f, { cells: 3 }).options.length, 0);
  assert.match(rechargeOptions(f, { cells: 3 }).reason, /foco arcano/);
});

test("Foco arcano: a Antimagia o suprime (mensagem própria) e a etiqueta da Skill mostra o custo em Mana", () => {
  assert.equal(deviceBlockReason(foco(), { techSuppressed: true }), "o foco está suprimido (Antimagia)");
  assert.equal(deviceBlockReason(foco({ state: "off" })), "o foco está travado");
  assert.equal(deviceBlockReason(foco()), "");
  const ok = skillDeviceStatus({ device: foco({ reserve: 0 }), cost: 8, hostName: "Grimório", energyLabel: "Mana" });
  assert.equal(ok.disabled, false);
  assert.equal(ok.text, "8 de Mana · Grimório");
  const sup = skillDeviceStatus({ device: foco(), cost: 8, hostName: "Grimório", suppressed: true });
  assert.equal(sup.disabled, true);
  assert.match(sup.text, /Antimagia/);
  assert.equal(skillDeviceStatus({ device: foco(), cost: 0, hostName: "G" }).text, "sem custo · G");
});

test("Foco arcano: a manutenção de uma Ativa sai da Mana, e desliga se a Mana não cobre", () => {
  const paid = upkeepDeviceStep({ cost: 3, reserve: 0, nature: "magic", energy: 10 });
  assert.equal(paid.dropped, false);
  assert.equal(paid.energy, 7);
  assert.equal(paid.spentReserve, 0);
  assert.equal(paid.spentEnergy, 3);
  assert.equal(upkeepDeviceStep({ cost: 3, reserve: 50, nature: "magic", energy: 2 }).dropped, true);
});

test("Foco arcano: é mágico e NÃO tecnológico (o PEM não o alcança); a tecnomágica continua as duas", () => {
  assert.equal(itemIsTech({ device: { enabled: true, nature: "magic" } }), false);
  assert.equal(itemIsMagic({ device: { enabled: true, nature: "magic" } }), true);
  assert.deepEqual(itemNature({ device: { enabled: true, nature: "magic" } }), { magic: true, tech: false });
  assert.deepEqual(itemNature({ device: { enabled: true, nature: "technomagic" } }), { magic: true, tech: true });
  assert.deepEqual(itemNature({ device: { enabled: true, nature: "tech" } }), { magic: false, tech: true });
  // desligado, o foco é um Item comum
  assert.equal(itemIsMagic({ device: { enabled: false, nature: "magic" } }), false);
});

test("Validar Mundo: software de invasão tecnológico num foco arcano, e feitiço de quebra numa placa só tecnológica", () => {
  const entry = target => ({ uid: "u", sourceItem: { name: "Quebra", system: { program: { enabled: true, slotsUsed: 1, fits: "any", invasion: { enabled: true, target } } } } });
  assert.equal(deviceProgramIssues(foco({ programs: [entry("tech")] })).length, 1);
  assert.equal(deviceProgramIssues(foco({ programs: [entry("magic")] })).length, 0);
  assert.equal(deviceProgramIssues({ ...defaultDevice({ enabled: true }), programs: [entry("magic")] }).length, 1);
  assert.equal(deviceProgramIssues({ ...defaultDevice({ enabled: true }), programs: [entry("tech")] }).length, 0);
  assert.equal(deviceProgramIssues({ ...defaultDevice({ enabled: true }), nature: "technomagic", programs: [entry("magic"), entry("tech")] }).length, 0);
});

/* ------------------------------------------------------------------ blocos */

test("Blocos: cada Invasão liga e desliga separada; a tecnológica é filha de Placas e programas", () => {
  const tech = NIHILITY.FEATURES.invasionTech;
  const magic = NIHILITY.FEATURES.invasionMagic;
  assert.equal(tech.parent, "devices");
  assert.equal(magic.parent, undefined);
  assert.equal(tech.default, false);
  assert.equal(magic.default, false);
  assert.ok(tech.group && tech.short && magic.group && magic.short);
  assert.equal(tech.options.invasionTimePercent.default, 100);
  assert.equal(tech.options.invasionLockRounds.default, 2);
});

test("Presets: fantasia só a mágica, sci-fi só a tecnológica, misto as duas", () => {
  const p = NIHILITY.CAMPAIGN_PRESETS;
  assert.equal(p.medieval.features.invasionMagic, true);
  assert.equal(p.medieval.features.invasionTech, false);
  assert.equal(p.scifi.features.invasionTech, true);
  assert.equal(p.scifi.features.invasionMagic, false);
  assert.equal(p.misto.features.invasionTech, true);
  assert.equal(p.misto.features.invasionMagic, true);
});

/* ------------------------------------------------------------------ o card */

import { invasionCardView, DEFENSE_NAMES } from "../module/invasion/invasion-rules.js";

test("Card: falha mostra minigame, motivo, defesa × nível e a dificuldade", () => {
  const diff = invasionDifficulty({ defense: 4, level: 3 });
  const view = invasionCardView({ success: false, version: "tech", invaderName: "Kaito", targetName: "Porta do cofre", minigame: "sequence", difficulty: diff, result: { success: false, reason: "time" } });
  assert.equal(view.title, "Invasão falhou · Kaito → Porta do cofre");
  assert.equal(view.tone, "bad");
  assert.deepEqual(view.lines[0], ["Minigame", "Sequência · o tempo acabou"]);
  assert.deepEqual(view.lines[1], ["Firewall 4 × Skill Nv 3", "difícil"]);
});

test("Card: sucesso mostra o tempo que sobrou e o bônus de metade do tempo; a versão mágica cita a Manipulação", () => {
  const diff = invasionDifficulty({ defense: 2, level: 2, version: "magic", manipulationLevel: 3 });
  const result = { success: true, timeLeft: diff.seconds, attemptsUsed: 1 };
  const view = invasionCardView({ success: true, version: "magic", invaderName: "Mira", targetName: "Selo", minigame: "sequence", difficulty: diff, result });
  assert.equal(view.tone, "ok");
  assert.match(view.lines[0][1], /sobrou 0:\d\d de 0:\d\d, usou 1 de \d tentativa/);
  assert.equal(view.lines[1][0], `${DEFENSE_NAMES.magic} 2 × Skill Nv 2`);
  assert.ok(view.lines.some(l => l[0] === "Manipulação de Mana" && l[1] === "+10 s de tempo"));
  assert.ok(view.lines.some(l => l[0] === "Sobrou metade do tempo"));
  const late = invasionCardView({ success: true, version: "tech", difficulty: diff, result: { ...result, timeLeft: 1 } });
  assert.ok(!late.lines.some(l => l[0] === "Sobrou metade do tempo"));
});

test("Card: o resultado virado é marcado e o minigame jogado aparece pelo nome", () => {
  const diff = invasionDifficulty({ defense: 1, level: 1 });
  const view = invasionCardView({ success: true, version: "tech", minigame: "circuit", difficulty: diff, result: { success: true, timeLeft: 5, attemptsUsed: 1 }, flippedFrom: true });
  assert.ok(view.lines.some(l => l[0] === "Minigame" && l[1].startsWith("Circuito")));
  assert.ok(!view.lines.some(l => l[0] === "Minigame sorteado"));
  assert.ok(view.lines.some(l => l[0] === "Resultado virado"));
});
