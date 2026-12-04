/**
 * Magia, Lote 4b (lançar): as regras puras do lançamento (quem pode, a Skill escondida, o erro em execução, as faixas de
 * gravidade, o uso retido, o campo Infundir), o peso do circuito na Mente e os circuitos-modelo do NPC mago.
 */
import "./setup.mjs";
import test from "node:test";
import assert from "node:assert/strict";

import { NIHILITY } from "../module/core/config.js";
import { buildRuneCatalog } from "../module/magic/rune-rules.js";
import { validateCircuit } from "../module/magic/circuit-validator.js";
import { circuitFingerprint, approvalFor } from "../module/magic/grimoire-rules.js";
import { useWeight, headacheLoad } from "../module/magic/mind-rules.js";
import { normalizeArchetype } from "../module/npc/npc-generator-rules.js";
import {
  CIRCUIT_TEMPLATES, templateCircuit, keepTemplateIds, pickTemplateIds, runesToTeach, npcGrimoireEntries, registryWithTemplates
} from "../module/magic/circuit-templates.js";
import {
  castDecision, circuitKey, circuitSkillSig, circuitSkillData, isCircuitSkill, executionError, loadText, severityBand,
  explosionDamage, packHeldOptions, unpackHeldOptions, infuseLimits, infuseValue, gmLaunchLines
} from "../module/magic/cast-rules.js";

const catalog = buildRuneCatalog({
  seed: "7F3A92",
  elements: NIHILITY.DEFAULT_DAMAGE_ELEMENTS,
  conditions: NIHILITY.DEFAULT_STATUS_CONDITIONS,
  effectTargets: NIHILITY.EFFECT_TARGETS,
  effectLabels: { heal: "Cura" },
  structures: NIHILITY.DEFAULT_STRUCTURES
});

/* ----------------------------------------------------------------------------------------- quem pode lançar */

test("lançar: só a impressão aprovada lança; o Mestre lança sempre; sem custo é só dele", () => {
  assert.equal(castDecision({ status: "approved" }).ok, true);
  for (const status of ["new", "pending", "changes", "refused"]) {
    const d = castDecision({ status });
    assert.equal(d.ok, false, status);
    assert.ok(d.reason.length > 10);
  }
  assert.equal(castDecision({ status: "new", isGm: true }).ok, true, "o Mestre testa qualquer circuito");
  assert.equal(castDecision({ status: "approved", isGm: false, free: true }).free, false, "sem custo é só do Mestre");
  assert.equal(castDecision({ status: "new", isGm: true, free: true }).free, true);
});

test("lançar: mexer no circuito vira circuito novo (a aprovação é por impressão)", () => {
  const circuit = templateCircuit("fire-bolt");
  const registry = registryWithTemplates({}, ["fire-bolt"], { at: 1 });
  assert.equal(approvalFor(registry, circuit).status, "approved");
  const changed = { ...circuit, nodes: circuit.nodes.map(n => (n.rune === "control:number" && n.params.value === 3 ? { ...n, params: { value: 4 } } : n)) };
  assert.equal(approvalFor(registry, changed).status, "new");
  assert.equal(castDecision({ status: approvalFor(registry, changed).status }).ok, false);
});

/* ------------------------------------------------------------------------------- a Skill escondida do circuito */

test("Skill escondida: a chave é do grimório (ou da impressão), a assinatura muda com a mecânica e o modo sem custo", () => {
  assert.equal(circuitKey({ entryUid: "abc", fingerprint: "ff" }), "entry:abc");
  assert.equal(circuitKey({ fingerprint: "ff" }), "fp:ff");
  assert.equal(circuitKey({}), "");
  const mechanic = { name: "x", cost: 20, effectType: "damage", variableMana: true, targetType: "targeted" };
  const a = circuitSkillSig({ mechanic, name: "Rubra" });
  assert.equal(a, circuitSkillSig({ mechanic: { ...mechanic }, name: "Rubra" }), "estável");
  assert.notEqual(a, circuitSkillSig({ mechanic: { ...mechanic, cost: 21 }, name: "Rubra" }));
  assert.notEqual(a, circuitSkillSig({ mechanic, name: "Rubra", free: true }));
});

test("Skill escondida: concedida (sem XP, sem fusão), com a marca do circuito; o teste do Mestre custa 0", () => {
  const circuit = templateCircuit("fire-bolt");
  const v = validateCircuit(circuit, catalog, { suggestCost: () => 20 });
  const data = circuitSkillData({ systemId: "sys", name: "Rubra", mechanic: v.compiled.mechanic, circuit, key: "entry:a", fingerprint: circuitFingerprint(circuit), complexity: v.complexity.total, errors: ["e1"] });
  assert.equal(data.type, "skill");
  assert.equal(data.system.isItemGranted, true);
  assert.equal(data.system.variableMana, true);
  assert.equal(data.system.cost, 20);
  assert.equal(data.system.name, undefined, "o nome fica no Item, não no sistema");
  assert.equal(data.flags.sys.circuit.key, "entry:a");
  assert.deepEqual(data.flags.sys.circuit.errors, ["e1"]);
  assert.equal(isCircuitSkill({ type: "skill", flags: data.flags }, "sys"), true);
  assert.equal(isCircuitSkill({ type: "skill", flags: {} }, "sys"), false);
  const free = circuitSkillData({ systemId: "sys", name: "Rubra", mechanic: v.compiled.mechanic, circuit, key: "entry:a", fingerprint: "ff", free: true });
  assert.equal(free.system.cost, 0);
  assert.equal(free.system.variableMana, false);
  assert.equal(free.flags.sys.circuit.free, true);
  assert.notEqual(free.flags.sys.circuit.sig, data.flags.sys.circuit.sig);
});

/* ------------------------------------------------------------------------------------ Mente: o circuito pesa tudo */

test("Mente: um circuito pesa a complexidade inteira; uma Skill pronta, 30% do tamanho", () => {
  assert.equal(useWeight({ kind: "circuit", complexity: 36 }), 36);
  assert.equal(useWeight({ kind: "skill", size: 100 }), 30);
});

/* ------------------------------------------------------------------------------------------ erro em execução */

test("erro em execução: erro de sintaxe ou carga acima de 100% da capacidade livre", () => {
  assert.equal(executionError({ errors: [], load: 0.62 }).error, false);
  assert.equal(executionError({ errors: [] }).error, false, "sem Desgaste mental não há carga");
  assert.equal(executionError({ errors: [], load: 1 }).error, false, "100% ainda passa");
  const heavy = executionError({ errors: [], load: 1.34 });
  assert.equal(heavy.error, true);
  assert.equal(heavy.percent, 134);
  assert.match(heavy.reasons[0], /134%/);
  const syntax = executionError({ errors: ["Um Número solto"], load: 0.5 });
  assert.equal(syntax.error, true);
  assert.match(syntax.reasons[0], /^Erro de sintaxe: Um Número solto/);
  assert.equal(executionError({ errors: [], load: headacheLoad(10, 0) }).error, true, "peso sem capacidade livre estoura");
  assert.equal(loadText(0.625), "63%");
  assert.equal(loadText(undefined), "—");
});

test("gravidade: até 40 Falha, até 80 Sai torto, acima Explode; a explosão vale a Mana investida", () => {
  assert.equal(severityBand(1).id, "fail");
  assert.equal(severityBand(40).id, "fail");
  assert.equal(severityBand(41).id, "twisted");
  assert.equal(severityBand(80).id, "twisted");
  assert.equal(severityBand(81).id, "explode");
  assert.equal(severityBand(100).id, "explode");
  assert.equal(explosionDamage(52.4), 52);
  assert.equal(explosionDamage(-3), 0);
  assert.equal(explosionDamage(undefined), 0);
});

test("uso retido: guarda uuids e dados simples e volta igual; quem sumiu fica de fora", () => {
  const options = {
    subSkillIndex: null,
    targetActor: { uuid: "Actor.a" },
    targetActors: Object.assign([{ uuid: "Actor.b" }, { uuid: "Actor.c" }], { origin: { x: 1, y: 2 }, effectiveLevel: 3 }),
    rollOptions: { bonus: 2 },
    zonePlacement: { area: { x: 5, y: 6 } }
  };
  const packed = packHeldOptions(options);
  assert.deepEqual(JSON.parse(JSON.stringify(packed)), packed, "só dados simples");
  const world = { "Actor.a": { name: "A" }, "Actor.b": { name: "B" } };
  const back = unpackHeldOptions(packed, uuid => world[uuid] ?? null);
  assert.equal(back.targetActor.name, "A");
  assert.deepEqual(back.targetActors.map(a => a.name), ["B"], "Actor.c sumiu");
  assert.deepEqual(back.targetActors.origin, { x: 1, y: 2 });
  assert.equal(back.targetActors.effectiveLevel, 3);
  assert.deepEqual(back.zonePlacement, { area: { x: 5, y: 6 } });
  assert.deepEqual(unpackHeldOptions(packHeldOptions({}), () => null), { subSkillIndex: null });
});

/* ------------------------------------------------------------------------------------------------- Infundir */

test("Infundir: piso é o mínimo da Mana variável, teto 2× a Mana máxima (ou o que se tem)", () => {
  assert.deepEqual(infuseLimits({ cost: 40, minPercent: 25, current: 30, max: 50 }), { ok: true, min: 10, ceiling: 100, cost: 40, current: 30 });
  assert.equal(infuseLimits({ cost: 40, minPercent: 25, current: 300, max: 50 }).ceiling, 300);
  assert.equal(infuseLimits({ cost: 0 }).ok, false);
  assert.equal(infuseLimits({ cost: 1, minPercent: 0, current: 5, max: 5 }).min, 1);
  assert.equal(infuseValue(""), null);
  assert.equal(infuseValue("12,4"), 12);
  assert.equal(infuseValue("0"), null);
  assert.equal(infuseValue("abc"), null);
});

test("parte do Mestre: tradução, estado, o que o uso custou e os erros", () => {
  const lines = gmLaunchLines({ sentence: "Faz 3d6 de Fogo", complexity: 12, infused: 35, load: 0.62, strain: 8, approval: "Aprovado", cost: 35, errors: [] });
  const by = Object.fromEntries(lines.map(l => [l.key, l.text]));
  assert.equal(by.Faz, "Faz 3d6 de Fogo");
  assert.match(by["Neste uso"], /infundiu 35 Mana · carga 62% · Desgaste \+8/);
  assert.equal(by.Erros, "nenhum");
  assert.match(gmLaunchLines({ free: true, cost: 10 }).find(l => l.key === "Neste uso").text, /sem custo/);
});

/* ------------------------------------------------------------------------------ circuitos-modelo do NPC mago */

test("modelos de NPC: cada um compila sem erro, passa no validador e tem impressão própria", () => {
  const prints = new Set();
  for (const template of CIRCUIT_TEMPLATES) {
    const circuit = templateCircuit(template.id);
    const v = validateCircuit(circuit, catalog, { suggestCost: () => 12 });
    assert.deepEqual(v.errors, [], `${template.id}: ${v.errors.map(e => e.message).join("; ")}`);
    assert.equal(v.verdict, "ok", `${template.id}: ${v.warnings.map(w => w.message).join("; ")}`);
    assert.ok(v.compiled.mechanic.effectType !== "none", template.id);
    assert.ok(v.complexity.total > 0);
    prints.add(circuitFingerprint(circuit));
    assert.equal(circuitFingerprint(templateCircuit(template.id)), circuitFingerprint(circuit), "a impressão é estável");
  }
  assert.equal(prints.size, CIRCUIT_TEMPLATES.length);
});

test("modelos de NPC: o que cada um faz e as runas que o NPC precisa conhecer", () => {
  const bolt = validateCircuit(templateCircuit("fire-bolt"), catalog, { suggestCost: () => 12 }).compiled.mechanic;
  assert.equal(bolt.effectType, "damage");
  assert.equal(bolt.range, 20);
  const heal = validateCircuit(templateCircuit("heal"), catalog, { suggestCost: () => 12 }).compiled.mechanic;
  assert.deepEqual(heal.effects.map(e => e.target), ["heal"]);
  const shield = validateCircuit(templateCircuit("shield"), catalog, { suggestCost: () => 12 }).compiled.mechanic;
  assert.equal(shield.targetType, "self");
  const teach = runesToTeach(templateCircuit("fire-bolt"), catalog);
  assert.ok(teach.includes("control:range") && teach.includes("element:fire") && teach.includes("effect:heal") === false);
  assert.ok(!teach.includes("control:ignition") && !teach.includes("form:targeted"), "o que todos conhecem não se ensina");
  assert.equal(templateCircuit("nao-existe"), null);
});

test("modelos de NPC: sorteio de 0 a 3 sem repetir, só ids que existem; o grimório e a aprovação nascem prontos", () => {
  assert.deepEqual(keepTemplateIds(["heal", "heal", "xx", "shield"]), ["heal", "shield"]);
  assert.deepEqual(pickTemplateIds(["heal", "shield"], 0), []);
  const picked = pickTemplateIds(["fire-bolt", "heal", "shield", "frost-ray"], 9, () => 0);
  assert.equal(picked.length, 3, "no máximo 3");
  assert.equal(new Set(picked).size, 3);
  assert.deepEqual(pickTemplateIds(["heal"], 3, Math.random), ["heal"]);
  const entries = npcGrimoireEntries(["heal", "shield"], { at: 5 });
  assert.deepEqual(entries.map(e => e.uid), ["npc-heal", "npc-shield"]);
  const registry = registryWithTemplates({}, ["heal", "shield"], { actorName: "Mira", actorUuid: "Actor.m", at: 5 });
  for (const e of entries) assert.equal(approvalFor(registry, e.circuit).status, "approved");
  assert.equal(registryWithTemplates(registry, ["heal"], { at: 9 }), registry, "já aprovado fica como está");
});

test("arquétipos: o mago e o clérigo trazem modelos; ids ruins saem e o máximo fica entre 0 e 3", () => {
  const mage = normalizeArchetype(NIHILITY.DEFAULT_NPC_ARCHETYPES.find(a => a.id === "mago"), Object.keys({ magic: 1 }));
  assert.ok(mage.circuitKeys.length >= 2 && mage.circuitsMax >= 1);
  const cleric = normalizeArchetype(NIHILITY.DEFAULT_NPC_ARCHETYPES.find(a => a.id === "clerigo"), []);
  assert.ok(cleric.circuitKeys.includes("heal"));
  const odd = normalizeArchetype({ label: "X", circuitKeys: ["heal", "lixo"], circuitsMax: 9 }, []);
  assert.deepEqual(odd.circuitKeys, ["heal"]);
  assert.equal(odd.circuitsMax, 3);
  assert.deepEqual(normalizeArchetype({ label: "Y" }, []).circuitKeys, []);
  assert.equal(normalizeArchetype({ label: "Y", circuitsMax: -2 }, []).circuitsMax, 0);
});
