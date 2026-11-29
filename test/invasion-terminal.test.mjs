/**
 * Invasão, lote 3: a Região Terminal/Selo (alcance, escolha do alvo, o que o sucesso faz como dados, visibilidade do
 * escondido, Validar Mundo) e o Hackear de nave. Critério e como rodar: test/setup.mjs.
 */
import "./setup.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import {
  TERMINAL_BEHAVIOR, SELO_BEHAVIOR, DOORS_IN_REGION, DEFAULT_TERMINAL_REACH, behaviorVersion, kindLabel, normalizeTerminal, terminalMinigame,
  pointSegmentDistance, distanceToArea, terminalReachFor, terminalInReach, revealingDetectionRange, terminalVisibleTo, terminalTargetFit,
  terminalChoiceList, successPlan, doorStateFor, lightsPlan, terminalFloatText, alarmPlan, terminalIssues, boundsCenter
} from "../module/invasion/terminal-rules.js";
import { failurePenalties, invasionCardView, invasionDifficulty, targetQualifies } from "../module/invasion/invasion-rules.js";

test("Versão do comportamento: Terminal é tecnológico, Selo é mágico", () => {
  assert.equal(behaviorVersion(TERMINAL_BEHAVIOR), "tech");
  assert.equal(behaviorVersion(SELO_BEHAVIOR), "magic");
  assert.equal(behaviorVersion("nihilityTrap"), null);
  assert.equal(kindLabel("magic"), "Selo");
  assert.equal(kindLabel("tech"), "Terminal");
});

test("normalizeTerminal: padrões e valores fora da lista", () => {
  const n = normalizeTerminal({});
  assert.equal(n.level, 1);
  assert.equal(n.minigame, "program");
  assert.equal(n.doorAction, "open");
  assert.equal(n.lights, "");
  assert.equal(n.hidden, false);
  const bad = normalizeTerminal({ level: -3, minigame: "xadrez", doorAction: "explodir", lights: "tudo", note: "  oi  " });
  assert.equal(bad.level, 0);
  assert.equal(bad.minigame, "program");
  assert.equal(bad.doorAction, "open");
  assert.equal(bad.lights, "");
  assert.equal(bad.note, "oi");
  assert.equal(normalizeTerminal({ level: "4.9" }).level, 4);
});

test("Minigame do Terminal: o do programa ou um fixo", () => {
  assert.equal(terminalMinigame({ minigame: "program" }, "trace"), "trace");
  assert.equal(terminalMinigame({ minigame: "circuit" }, "trace"), "circuit");
  assert.equal(terminalMinigame({ minigame: "random" }, "trace"), "random");
  assert.equal(terminalMinigame({}, "password"), "password");
});

test("Distância à área da Região: dentro = 0, fora = menor distância aos lados", () => {
  assert.equal(pointSegmentDistance({ x: 5, y: 5 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 5);
  assert.equal(pointSegmentDistance({ x: -3, y: 4 }, { x: 0, y: 0 }, { x: 10, y: 0 }), 5);
  const square = [[0, 0, 100, 0], [100, 0, 100, 100], [100, 100, 0, 100], [0, 100, 0, 0]];
  assert.equal(distanceToArea({ point: { x: 50, y: 50 }, inside: true, segments: square }), 0);
  assert.equal(distanceToArea({ point: { x: 150, y: 50 }, inside: false, segments: square }), 50);
  assert.equal(distanceToArea({ point: { x: 150, y: 50 }, segments: [] }), Infinity);
  assert.equal(distanceToArea({ point: { x: 0, y: 3 }, segments: [{ a: { x: 0, y: 0 }, b: { x: 10, y: 0 } }] }), 3);
  assert.equal(distanceToArea({ point: { x: 0, y: 3 }, segments: [{ x1: 0, y1: 0, x2: 10, y2: 0 }] }), 3);
});

test("Alcance: o da Habilidade, senão o do Terminal, senão 2 m", () => {
  assert.equal(terminalReachFor({ skillRange: 10, terminalReach: 3 }), 10);
  assert.equal(terminalReachFor({ skillRange: 0, terminalReach: 3 }), 3);
  assert.equal(terminalReachFor({}), DEFAULT_TERMINAL_REACH);
  assert.equal(DEFAULT_TERMINAL_REACH, 2);
  assert.equal(terminalInReach(2, 2), true);
  assert.equal(terminalInReach(2.5, 2), false);
  assert.equal(terminalInReach(null, 2), true, "sem medida, não se confere nada");
  assert.equal(terminalInReach(Infinity, 2), false);
});

test("Detecção que revela escondidos: Visão verdadeira e Sentir tudo, nas formas V13 e V14", () => {
  assert.equal(revealingDetectionRange({ seeAll: { enabled: true, range: 12 }, feelTremor: { enabled: true, range: 99 } }), 12);
  assert.equal(revealingDetectionRange({ senseAll: { enabled: true, range: 8 }, seeAll: { enabled: true, range: 20 } }), 20);
  assert.equal(revealingDetectionRange([{ id: "senseAll", enabled: true, range: 5 }, { id: "basicSight", range: 50 }]), 5);
  assert.equal(revealingDetectionRange({ seeAll: { enabled: false, range: 12 } }), 0);
  assert.equal(revealingDetectionRange(undefined), 0);
});

test("Terminal escondido: só o Mestre, o descoberto, ou quem detecta ao alcance", () => {
  assert.equal(terminalVisibleTo({ hidden: false }), true);
  assert.equal(terminalVisibleTo({ hidden: true }), false);
  assert.equal(terminalVisibleTo({ hidden: true, isGM: true }), true);
  assert.equal(terminalVisibleTo({ hidden: true, discovered: true }), true);
  assert.equal(terminalVisibleTo({ hidden: true, detectionRange: 10, distance: 8 }), true);
  assert.equal(terminalVisibleTo({ hidden: true, detectionRange: 10, distance: 11 }), false);
  assert.equal(terminalVisibleTo({ hidden: true, detectionRange: 10, distance: null }), false);
  assert.equal(terminalVisibleTo({ hidden: true, detectionRange: 0, distance: 0 }), false);
});

test("O programa serve ao Terminal/Selo? Versão casa com o tipo, alvo inclui Terminal", () => {
  assert.equal(terminalTargetFit({ version: "tech", programTarget: "terminal", behaviorType: TERMINAL_BEHAVIOR }).ok, true);
  assert.equal(terminalTargetFit({ version: "tech", programTarget: "both", behaviorType: TERMINAL_BEHAVIOR }).ok, true);
  assert.equal(terminalTargetFit({ version: "magic", programTarget: "both", behaviorType: SELO_BEHAVIOR }).ok, true);
  assert.match(terminalTargetFit({ version: "tech", programTarget: "tech", behaviorType: TERMINAL_BEHAVIOR }).reason, /alvo dele é um Ator/);
  assert.match(terminalTargetFit({ version: "magic", programTarget: "terminal", behaviorType: TERMINAL_BEHAVIOR }).reason, /só um Selo/);
  assert.match(terminalTargetFit({ version: "tech", programTarget: "terminal", behaviorType: SELO_BEHAVIOR }).reason, /só um Terminal/);
  assert.equal(terminalTargetFit({ version: "tech", programTarget: "terminal", behaviorType: "nihilityTrap" }).ok, false);
  // um programa só de Terminal continua recusando Ator
  assert.match(targetQualifies({ version: "tech", programTarget: "terminal", facts: { hasTech: true } }).reason, /Terminais e Selos/);
});

test("Lista de alvos: filtra versão, alcance e escondidos; ordena pela distância", () => {
  const entries = [
    { key: "a", name: "Cofre", type: TERMINAL_BEHAVIOR, level: 3, distance: 1.5 },
    { key: "b", name: "Painel", type: TERMINAL_BEHAVIOR, level: 1, distance: 0 },
    { key: "c", name: "Longe", type: TERMINAL_BEHAVIOR, level: 1, distance: 30 },
    { key: "d", name: "Selo velho", type: SELO_BEHAVIOR, level: 2, distance: 1 },
    { key: "e", name: "Escondido", type: TERMINAL_BEHAVIOR, level: 5, distance: 1, hidden: true },
    { key: "f", name: "Sem mapa", type: TERMINAL_BEHAVIOR, level: 2, distance: null }
  ];
  const tech = terminalChoiceList({ entries, version: "tech", programTarget: "terminal", reach: 2 });
  assert.deepEqual(tech.map(c => c.key), ["b", "f", "a"]);
  assert.equal(tech[0].label, "Painel · Firewall 1 · aqui dentro");
  assert.equal(tech[2].label, "Cofre · Firewall 3 · a 1.5 m");
  const magic = terminalChoiceList({ entries, version: "magic", programTarget: "both", reach: 2 });
  assert.deepEqual(magic.map(c => c.key), ["d"]);
  assert.match(magic[0].label, /Proteção 2/);
  assert.deepEqual(terminalChoiceList({ entries, version: "tech", programTarget: "terminal", reach: 2, isGM: true }).map(c => c.key), ["b", "f", "e", "a"]);
  assert.deepEqual(terminalChoiceList({ entries, version: "tech", programTarget: "terminal", reach: 2, detectionRange: 5 }).map(c => c.key), ["b", "f", "e", "a"]);
  assert.deepEqual(terminalChoiceList({ entries, version: "tech", programTarget: "tech", reach: 100 }), []);
});

test("A defesa do Terminal entra na tabela de dificuldade como a de um Ator", () => {
  assert.equal(invasionDifficulty({ defense: 3, level: 3, version: "tech" }).label, "médio");
  assert.equal(invasionDifficulty({ defense: 0, level: 3, version: "tech" }).label, "muito fácil");
  assert.equal(invasionDifficulty({ defense: normalizeTerminal({ level: 6 }).level, level: 3, version: "tech" }).label, "muito difícil");
});

test("O que o sucesso faz, como dados e na ordem", () => {
  assert.deepEqual(successPlan({}), []);
  const plan = successPlan(
    { doorWall: "w1", doorAction: "lock", trapRegion: "r1", lights: "off-scene", journal: "JournalEntry.abc", cameraToken: "t1", note: "avise o grupo" },
    { door: "a porta ligada", trap: "Laser do corredor", journal: "Registros do cofre", camera: "Câmera 2" }
  );
  assert.deepEqual(plan.map(s => s.id), ["door", "trap", "lights", "journal", "camera", "note"]);
  assert.equal(plan[0].label, "trancar a porta ligada");
  assert.equal(plan[1].label, "desligar a Armadilha: Laser do corredor");
  assert.equal(plan[2].label, "apagar as luzes da cena");
  assert.equal(plan[3].label, "mostrar o Diário: Registros do cofre");
  assert.equal(plan[4].label, "câmera: mostrar o que Câmera 2 vê");
  assert.equal(plan[5].label, "nota do Mestre: avise o grupo");
  assert.equal(successPlan({ doorWall: DOORS_IN_REGION, doorAction: "close" })[0].label, "fechar as portas dentro da Região");
});

test("Porta e luzes: o estado do Foundry e o escopo", () => {
  assert.equal(doorStateFor("close"), 0);
  assert.equal(doorStateFor("open"), 1);
  assert.equal(doorStateFor("lock"), 2);
  assert.equal(doorStateFor("lixo"), 1);
  assert.deepEqual(lightsPlan("off-scene"), { hidden: true, scope: "scene" });
  assert.deepEqual(lightsPlan("on-region"), { hidden: false, scope: "region" });
  assert.equal(lightsPlan(""), null);
  assert.equal(lightsPlan("tudo"), null);
});

test("Texto na tela da mesa e o alarme configurado", () => {
  assert.equal(terminalFloatText("tech", "ok"), "Terminal: aberto");
  assert.equal(terminalFloatText("magic", "ok"), "Selo quebrado");
  assert.equal(terminalFloatText("tech", "alarm"), "Terminal: alarme!");
  assert.equal(terminalFloatText("magic", "fail"), "Selo resistiu");
  assert.deepEqual(alarmPlan({ alarmText: "Sirene!", alarmTrapRegion: "r9" }, { name: "Cofre" }), { text: "Sirene!", trapRegion: "r9" });
  assert.match(alarmPlan({}, { name: "Cofre" }).text, /^Cofre: o sistema reagiu/);
  assert.equal(alarmPlan({}, { name: "", version: "magic" }).text.startsWith("Selo:"), true);
});

test("Validar Mundo: porta, Armadilha, Diário e câmera que sumiram", () => {
  const facts = { walls: new Set(["w1", "w2"]), doors: new Set(["w1"]), regions: new Set(["r1", "r2"]), trapRegions: new Set(["r1"]), tokens: new Set(["t1"]), journalOk: true };
  assert.deepEqual(terminalIssues({ doorWall: "w1" }, facts), []);
  assert.deepEqual(terminalIssues({ doorWall: DOORS_IN_REGION }, facts), []);
  assert.match(terminalIssues({ doorWall: "w9" }, facts)[0], /Parede apagada/);
  assert.match(terminalIssues({ doorWall: "w2" }, facts)[0], /não é uma porta/);
  assert.match(terminalIssues({ doorWall: "w1", trapRegion: "r9" }, facts)[0], /não existe mais/);
  assert.match(terminalIssues({ doorWall: "w1", trapRegion: "r2" }, facts)[0], /nenhum comportamento de Armadilha/);
  assert.match(terminalIssues({ doorWall: "w1", alarmTrapRegion: "r2" }, facts)[0], /alarme não tem/);
  assert.match(terminalIssues({ doorWall: "w1", cameraToken: "t9" }, facts)[0], /Token da câmera/);
  assert.match(terminalIssues({ journal: "JournalEntry.x" }, { ...facts, journalOk: false })[0], /Diário ligado não existe/);
  assert.match(terminalIssues({}, facts)[0], /não faz nada/);
});

test("Penalidades de um card sem placa (Hackear de nave): sem travar nem Curto", () => {
  assert.deepEqual(failurePenalties({ version: "tech", hasHost: false }).map(p => p.id), ["alarm", "shock", "narrate"]);
  assert.deepEqual(failurePenalties({ version: "tech" }).map(p => p.id), ["alarm", "shock", "lock", "short", "narrate"]);
});

test("Card: linhas extras do Terminal entram no fim", () => {
  const view = invasionCardView({
    success: true, version: "tech", invaderName: "Kaito", targetName: "Cofre", minigame: "circuit",
    difficulty: { defense: 3, level: 3, label: "médio", seconds: 30, attempts: 3 }, result: { success: true, timeLeft: 20, attemptsUsed: 1 },
    extraLines: [["Porta", "abrir: 1 porta(s)"], ["Nota do Mestre", "avise o grupo"]]
  });
  assert.deepEqual(view.lines.slice(-2), [["Porta", "abrir: 1 porta(s)"], ["Nota do Mestre", "avise o grupo"]]);
  assert.equal(view.title, "Invasão deu certo · Kaito → Cofre");
});

test("Centro da Região: a caixa dos polígonos", () => {
  assert.deepEqual(boundsCenter([[0, 0, 100, 0, 100, 50, 0, 50]]), { x: 50, y: 25 });
  assert.deepEqual(boundsCenter([[0, 0, 10, 10], [90, 90, 100, 100]]), { x: 50, y: 50 });
  assert.equal(boundsCenter([]), null);
});

test("Hackear de nave: nível de quem hackeia = a melhor Skill de Invasão tecnológica, ou 1 (dono, 28/11)", async () => {
  const { hackerLevelFrom } = await import("../module/invasion/invasion-rules.js");
  assert.equal(hackerLevelFrom([2, 5, 3]), 5);
  assert.equal(hackerLevelFrom([]), 1);
  assert.equal(hackerLevelFrom([0, null, "x"]), 1);
  assert.equal(hackerLevelFrom([], 2), 2);
});
