/**
 * Magia, Lote 0 (fundação pura dos circuitos): semente e glifos, catálogo de runas, grafo, compilador, complexidade,
 * validador e o teste de cobertura dos campos de Skill. Critério e como rodar: ver o cabeçalho de test/setup.mjs.
 */
import "./setup.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

import { NIHILITY } from "../module/core/config.js";
import { GRANTED_MECHANIC_FIELDS } from "../module/skills/skill-snapshot.js";
import { suggestSkillCost } from "../module/skills/skill-cost-rules.js";
import { ONLY_IF_KINDS } from "../module/skills/only-if-rules.js";
import { assignGlyphs, glyphByChar, glyphGroupOf, GLYPH_POOL, GLYPH_POOL_GROUPS, generateSeed, resolveWorldSeed, normalizeSeed, hashString } from "../module/magic/circuit-seed.js";
import { buildRuneCatalog, sanitizeGmRunes, RUNE_GROUPS, SUPPORTED_EFFECT_TARGETS, searchRunes, runeName } from "../module/magic/rune-rules.js";
import * as graph from "../module/magic/circuit-rules.js";
import { compileCircuit, effectIdOf } from "../module/magic/circuit-compiler.js";
import { circuitComplexity, skillComplexity } from "../module/magic/circuit-complexity.js";
import { validateCircuit, verdictText } from "../module/magic/circuit-validator.js";
import { circleSpec } from "../module/magic/circle-spec.js";
import { MECHANIC_FIELD_RUNES, MECHANIC_FIELDS_WITHOUT_RUNE, EFFECT_FIELD_RUNES, EFFECT_FIELDS_WITHOUT_RUNE } from "../module/magic/rune-coverage.js";

const SEED = "7F3A92";
const effectLabels = { strength: "Força", heal: "Cura" };

function catalogOf(extra = {}) {
  return buildRuneCatalog({
    seed: SEED,
    elements: NIHILITY.DEFAULT_DAMAGE_ELEMENTS,
    conditions: NIHILITY.DEFAULT_STATUS_CONDITIONS,
    effectTargets: NIHILITY.EFFECT_TARGETS,
    effectLabels,
    structures: NIHILITY.DEFAULT_STRUCTURES,
    ...extra
  });
}
const catalog = catalogOf();

/** Monta um circuito a partir de [runa, params, números], ligando em cadeia a partir da Ignição; os Números vão ligados à runa. */
let uidCounter = 0;
const makeUid = () => `u${++uidCounter}`;
function chain(runes, { nature = "magic", name = "Teste" } = {}) {
  let c = graph.newCircuit({ name, nature, makeUid });
  let last = c.nodes[0].uid;
  for (const [rune, params = {}, numbers = []] of runes) {
    const r = graph.addNode(c, rune, { params, uid: makeUid() });
    c = r.circuit;
    c = graph.connect(c, last, r.uid).circuit;
    for (const value of numbers) {
      const n = graph.addNode(c, "control:number", { params: { value }, uid: makeUid() });
      c = graph.connect(n.circuit, n.uid, r.uid).circuit;
    }
    last = r.uid;
  }
  return c;
}

/* --------------------------------------------------------------------------------------------- semente e glifos */

const CATALOG_INPUT = { elements: NIHILITY.DEFAULT_DAMAGE_ELEMENTS, conditions: NIHILITY.DEFAULT_STATUS_CONDITIONS, effectTargets: NIHILITY.EFFECT_TARGETS, structures: NIHILITY.DEFAULT_STRUCTURES };
const charsOf = cat => Object.fromEntries(cat.runes.map(r => [r.id, r.glyph.char]));

test("conjunto de glifos: cada entrada tem caractere único, grupo válido e contorno não vazio dentro da caixa 24 x 32", () => {
  assert.ok(GLYPH_POOL.length >= 300, "bem acima das runas do catálogo");
  assert.equal(new Set(GLYPH_POOL.map(g => g.char)).size, GLYPH_POOL.length, "caracteres únicos");
  assert.equal(new Set(GLYPH_POOL.map(g => g.path)).size, GLYPH_POOL.length, "contornos únicos");
  for (const g of GLYPH_POOL) {
    assert.ok(GLYPH_POOL_GROUPS.includes(g.group), g.char);
    assert.match(g.path, /^[MLQZ0-9 .\-]+$/, g.char);
    const nums = g.path.replace(/[MLQZ]/g, " ").trim().split(/\s+/).map(Number);
    assert.ok(nums.length >= 6 && nums.length % 2 === 0 && nums.every(Number.isFinite), g.char);
    for (let i = 0; i < nums.length; i += 2) {
      assert.ok(nums[i] >= 0 && nums[i] <= 24, `x de ${g.char}: ${nums[i]}`);
      assert.ok(nums[i + 1] >= 0 && nums[i + 1] <= 32, `y de ${g.char}: ${nums[i + 1]}`);
    }
  }
  for (const group of GLYPH_POOL_GROUPS) assert.ok(GLYPH_POOL.filter(g => g.group === group).length >= 60, group);
  for (const c of "∞∑∏∫∂∇√∴∵⊕⊗⊙∅≡≈∝∀∃⊥∠△◇") assert.ok(glyphByChar(c), `símbolo matemático ${c}`);
  for (const c of "🜂🜄🜁🜃ᚠᚢᚦ") assert.ok(glyphByChar(c), `elemento ou runa ${c}`);
  assert.equal(glyphByChar("x"), null);
});

test("glifo: a runa de cada categoria sorteia do seu grupo", () => {
  assert.equal(glyphGroupOf("element:fire"), "element");
  assert.equal(glyphGroupOf("control:number"), "math");
  assert.equal(glyphGroupOf("form:circle"), "math");
  for (const id of ["condition:poison", "effect:heal", "structure:wall", "gm:juramento"]) assert.equal(glyphGroupOf(id), "rune", id);
  for (const r of catalog.runes) assert.equal(r.glyph.group, glyphGroupOf(r.id), r.id);
});

test("glifo: o mesmo mundo dá sempre o mesmo alfabeto; outra semente, outro alfabeto", () => {
  const again = buildRuneCatalog({ seed: ` ${SEED.toLowerCase()} `, ...CATALOG_INPUT });
  assert.deepEqual(charsOf(again), charsOf(buildRuneCatalog({ seed: SEED, ...CATALOG_INPUT })), "a semente é normalizada");
  const other = charsOf(buildRuneCatalog({ seed: "AAAAAA", ...CATALOG_INPUT }));
  const base = charsOf(catalog);
  const same = Object.keys(base).filter(id => base[id] === other[id]).length;
  assert.ok(same < Object.keys(base).length / 3, `outra semente muda a maioria dos glifos (${same} iguais)`);
});

test("glifo: o catálogo padrão não repete glifo, em várias sementes", () => {
  for (const seed of ["7F3A92", "000000", "ZZZ", "C0FFEE", "123456"]) {
    const { runes } = buildRuneCatalog({ seed, ...CATALOG_INPUT });
    assert.equal(new Set(runes.map(r => r.glyph.char)).size, runes.length, seed);
  }
});

test("glifo: muitas runas do Mestre esgotam o grupo, mas ninguém repete glifo", () => {
  const gm = Array.from({ length: 160 }, (_, i) => ({ name: `Runa ${i}`, text: "texto" }));
  const { runes } = buildRuneCatalog({ seed: SEED, ...CATALOG_INPUT, gmRunes: gm });
  assert.equal(new Set(runes.map(r => r.glyph.char)).size, runes.length);
});

test("glifo: a ordem das chaves não muda nada; acrescentar uma chave quase não mexe nas outras; o travado entra como está", () => {
  const keys = ["a", "b", "c", "d", "e", "f"];
  const one = assignGlyphs(SEED, keys);
  const two = assignGlyphs(SEED, [...keys].reverse());
  for (const k of keys) assert.deepEqual(one.get(k), two.get(k));
  const more = assignGlyphs(SEED, [...keys, "g", "h"]);
  assert.ok(keys.filter(k => more.get(k).char === one.get(k).char).length >= keys.length - 1);
  const locked = glyphByChar("∞");
  const fixed = assignGlyphs(SEED, keys, { fixed: { a: "∞" }, groupOf: () => "math" });
  assert.equal(fixed.get("a").char, "∞");
  for (const k of keys.slice(1)) assert.notEqual(fixed.get(k).char, locked.char, "ninguém mais usa o travado");
});

test("glifo: o Mestre trava um glifo (caractere) e a runa mantém; trava inválida é ignorada", () => {
  const custom = catalogOf({ overrides: { "element:fire": { glyph: "🜃" } } });
  assert.equal(custom.byId["element:fire"].glyph.char, "🜃");
  assert.equal(custom.byId["element:fire"].locked, true);
  assert.ok(!custom.runes.some(r => r.id !== "element:fire" && r.glyph.char === "🜃"), "o travado não se repete");
  const bad = catalogOf({ overrides: { "element:fire": { glyph: "x" }, "element:ice": { glyph: { strokes: [] } } } });
  assert.equal(bad.byId["element:fire"].locked, false);
  assert.equal(bad.byId["element:ice"].locked, false);
  assert.equal(bad.byId["element:fire"].glyph.char, catalog.byId["element:fire"].glyph.char);
});

test("glifo: Redesenhar (glyphAttempt) dá outro glifo do mesmo grupo, sem repetir", () => {
  const redo = catalogOf({ overrides: { "element:fire": { glyphAttempt: 1 } } });
  assert.notEqual(redo.byId["element:fire"].glyph.char, catalog.byId["element:fire"].glyph.char);
  assert.equal(redo.byId["element:fire"].glyph.group, "element");
  assert.equal(new Set(redo.runes.map(r => r.glyph.char)).size, redo.runes.length);
});

test("glifo: re-sortear a semente muda o alfabeto do catálogo inteiro", () => {
  const rerolled = buildRuneCatalog({ seed: generateSeed(() => 0.123), ...CATALOG_INPUT });
  assert.notDeepEqual(charsOf(rerolled), charsOf(catalog));
});

test("semente: sorteio, normalização e primeiro uso", () => {
  assert.match(generateSeed(() => 0.5), /^[0-9A-F]{6}$/);
  assert.equal(normalizeSeed("  7f3a "), "7F3A");
  assert.deepEqual(resolveWorldSeed(" 7f3a "), { seed: "7F3A", isNew: false });
  const fresh = resolveWorldSeed("", () => 0);
  assert.equal(fresh.isNew, true);
  assert.equal(fresh.seed, "000000");
  assert.equal(hashString("abc"), hashString("abc"));
  assert.notEqual(hashString("abc"), hashString("abd"));
});

/* ----------------------------------------------------------------------------------------------- catálogo de runas */

test("catálogo: cada Tipo de Dano, Condição, alvo de Efeito e Estrutura vira uma runa de id estável", () => {
  const ids = new Set(catalog.runes.map(r => r.id));
  assert.equal(ids.size, catalog.runes.length, "ids únicos");
  for (const el of NIHILITY.DEFAULT_DAMAGE_ELEMENTS) assert.ok(ids.has(`element:${el.id}`), el.id);
  for (const c of NIHILITY.DEFAULT_STATUS_CONDITIONS) assert.ok(ids.has(`condition:${c.id}`), c.id);
  for (const t of NIHILITY.EFFECT_TARGETS) assert.ok(ids.has(`effect:${t}`), t);
  for (const s of NIHILITY.DEFAULT_STRUCTURES) assert.ok(ids.has(`structure:${s.id}`), s.id);
  for (const id of ["control:ignition", "control:number", "control:repeat", "control:if", "control:free", "control:sub", "form:targeted", "form:circle", "effect:damage"]) assert.ok(ids.has(id), id);
  assert.equal(catalog.counts.element, NIHILITY.DEFAULT_DAMAGE_ELEMENTS.length);
  assert.equal(catalog.counts.condition, NIHILITY.DEFAULT_STATUS_CONDITIONS.length);
  assert.equal(Object.keys(catalog.counts).length, RUNE_GROUPS.length);
  for (const r of catalog.runes) {
    assert.ok(r.name && r.techName && r.meaning, r.id);
    assert.ok(r.glyph.char && r.glyph.path, r.id);
  }
});

test("catálogo: ids e glifos não dependem da ordem dos catálogos nem de renomear", () => {
  const reversed = buildRuneCatalog({
    seed: SEED,
    elements: [...NIHILITY.DEFAULT_DAMAGE_ELEMENTS].reverse(),
    conditions: [...NIHILITY.DEFAULT_STATUS_CONDITIONS].reverse(),
    effectTargets: [...NIHILITY.EFFECT_TARGETS].reverse(),
    effectLabels,
    structures: [...NIHILITY.DEFAULT_STRUCTURES].reverse()
  });
  for (const r of catalog.runes) {
    assert.deepEqual(reversed.byId[r.id].glyph, r.glyph, r.id);
    assert.equal(reversed.byId[r.id].name, r.name, r.id);
  }
  const renamed = catalogOf({ elements: NIHILITY.DEFAULT_DAMAGE_ELEMENTS.map(e => (e.id === "fire" ? { ...e, label: "Chama Nova" } : e)) });
  assert.equal(renamed.byId["element:fire"].name, "Chama Nova");
  assert.deepEqual(renamed.byId["element:fire"].glyph, catalog.byId["element:fire"].glyph);
  assert.equal(renamed.byId["element:fire"].id, "element:fire");
});

test("catálogo: elemento novo do Mestre ganha runa; nomes mágico e técnico; todos conhecem; overrides", () => {
  const withNew = catalogOf({ elements: [...NIHILITY.DEFAULT_DAMAGE_ELEMENTS, { id: "void", label: "Vazio" }] });
  assert.ok(withNew.byId["element:void"]);
  assert.equal(withNew.byId["element:void"].everyoneKnows, false);
  assert.equal(catalog.byId["element:fire"].techName, "Bobina térmica");
  assert.equal(runeName(catalog.byId["control:ignition"], "tech"), "Fonte");
  assert.equal(runeName(catalog.byId["control:ignition"], "magic"), "Ignição");
  assert.equal(catalog.byId["control:ignition"].everyoneKnows, true);
  assert.equal(catalog.byId["element:physical"].everyoneKnows, true);
  const custom = catalogOf({ overrides: { "element:fire": { name: "Brasa", everyoneKnows: true, glyph: "🜃" } } });
  assert.equal(custom.byId["element:fire"].name, "Brasa");
  assert.equal(custom.byId["element:fire"].everyoneKnows, true);
  assert.equal(custom.byId["element:fire"].locked, true);
  assert.equal(searchRunes(catalog, "bobina térmica").some(r => r.id === "element:fire"), true);
});

test("catálogo: runas do Mestre (formato guardado) e como compilam", () => {
  const gm = sanitizeGmRunes([
    { name: "Juramento", text: "O efeito só atinge quem quebrou uma promessa.", everyoneKnows: false },
    { name: "Juramento", text: "repetida" },
    { name: "", text: "sem nome" },
    { name: "Vazia", text: "" }
  ]);
  assert.equal(gm.length, 1);
  assert.equal(gm[0].key, "juramento");
  const cat = catalogOf({ gmRunes: gm });
  assert.ok(cat.byId["gm:juramento"]);
  const c = chain([["form:targeted"], ["effect:damage", {}, [2]], ["gm:juramento"]]);
  const out = compileCircuit(c, cat, {});
  assert.ok(out.freeParts.some(p => /Juramento/.test(p.text) && /promessa/.test(p.text)));
});

/* ----------------------------------------------------------------------------------------------------- o grafo */

test("grafo: adicionar, ligar, recusar ciclo, Ignição única e remover", () => {
  let c = graph.newCircuit({ makeUid });
  const ign = c.nodes[0].uid;
  assert.ok(graph.addNode(c, "control:ignition").error, "segunda Ignição recusada");
  c = graph.addNode(c, "form:targeted", { uid: "A" }).circuit;
  c = graph.addNode(c, "effect:damage", { uid: "B" }).circuit;
  c = graph.connect(c, ign, "A").circuit;
  c = graph.connect(c, "A", "B").circuit;
  assert.equal(c.edges.length, 2);
  assert.ok(graph.connect(c, "B", "A").error, "ciclo recusado");
  assert.ok(graph.connect(c, "B", ign).error, "nada entra na Ignição");
  assert.ok(graph.connect(c, "A", "B").error, "ligação repetida");
  assert.ok(graph.connect(c, "A", "A").error, "em si mesma");
  assert.ok(graph.removeNode(c, ign).error, "a Ignição não sai");
  assert.equal(graph.removeNode(c, "A").circuit.edges.length, 0);
  assert.equal(c.nodes.length, 3, "não muta o original");
  assert.equal(graph.disconnect(c, "A", "B").edges.length, 1);
  assert.equal(graph.setParam(c, "B", "formula", "2d6").nodes.find(n => n.uid === "B").params.formula, "2d6");
});

test("grafo: a forma lógica ignora posição e uid; muda com ligação ou parâmetro", () => {
  const one = chain([["form:targeted"], ["element:fire"], ["effect:damage", {}, [3]]]);
  const two = chain([["form:targeted"], ["element:fire"], ["effect:damage", {}, [3]]]);
  const moved = graph.moveNode(two, two.nodes[1].uid, 99, 99);
  assert.equal(graph.circuitSignature(one), graph.circuitSignature(moved));
  assert.notEqual(graph.circuitSignature(one), graph.circuitSignature(chain([["form:targeted"], ["element:fire"], ["effect:damage", {}, [4]]])));
  assert.notEqual(graph.circuitSignature(one), graph.circuitSignature(chain([["form:circle"], ["element:fire"], ["effect:damage", {}, [3]]])));
});

test("grafo: sub-circuitos (Sub-Skill) com uid estável", () => {
  let c = graph.newCircuit({ makeUid });
  const r = graph.addSubCircuit(c, "Golpe", { makeUid });
  c = graph.connect(r.circuit, c.nodes[0].uid, r.nodeUid).circuit;
  assert.equal(c.subCircuits.length, 1);
  assert.equal(c.subCircuits[0].uid, r.subUid);
  assert.equal(graph.ignitionNodes(graph.subAsCircuit(c, c.subCircuits[0])).length, 1);
  const gone = graph.removeSubCircuit(c, r.subUid);
  assert.equal(gone.subCircuits.length, 0);
  assert.equal(gone.nodes.some(n => n.rune === "control:sub"), false);
});

/* ------------------------------------------------------------------------------------------------- compilador */

/** Confere a mecânica compilada contra o schema da Skill (lido do código-fonte do DataModel). */
const SOURCE = fs.readFileSync(new URL("../module/data/item-models.js", import.meta.url), "utf8").replaceAll("\r\n", "\n");

function schemaFields(fn) {
  const start = SOURCE.indexOf(`function ${fn}(`);
  assert.ok(start >= 0, `função ${fn}`);
  const end = SOURCE.indexOf("\n}\n", start);
  const out = {};
  for (const line of SOURCE.slice(start, end).split("\n")) {
    const m = line.match(/^ {4}(\w+): new fields\.(\w+)\((.*)$/);
    if (!m) continue;
    const [, name, type, rest] = m;
    const choices = rest.match(/choices: \[([^\]]*)\]/)?.[1];
    out[name] = {
      type,
      integer: /integer: true/.test(rest),
      min: rest.match(/min: (-?[\d.]+)/)?.[1],
      max: rest.match(/max: (-?[\d.]+)/)?.[1],
      choices: choices ? [...choices.matchAll(/"([^"]*)"/g)].map(x => x[1]) : null
    };
  }
  return out;
}
const MECH_SCHEMA = { ...schemaFields("usageFields"), ...schemaFields("skillMechanicsFields"), subSkills: { type: "ArrayField" }, combined: { type: "BooleanField" } };
const EFFECT_SCHEMA = schemaFields("effectEntrySchema");
const NAMED_CHOICES = { effectType: NIHILITY.SKILL_EFFECT_TYPES, tier: NIHILITY.SKILL_TIERS, target: NIHILITY.EFFECT_TARGETS, modifierType: NIHILITY.EFFECT_MODIFIER_TYPES, tickUnit: NIHILITY.PERIODIC_TICK_UNITS };

function checkValue(spec, name, value, where) {
  if (spec.type === "NumberField") {
    assert.equal(typeof value, "number", `${where}.${name} número`);
    if (spec.integer) assert.ok(Number.isInteger(value), `${where}.${name} inteiro`);
    if (spec.min !== undefined) assert.ok(value >= Number(spec.min), `${where}.${name} >= min`);
    if (spec.max !== undefined) assert.ok(value <= Number(spec.max), `${where}.${name} <= max`);
  } else if (spec.type === "BooleanField") assert.equal(typeof value, "boolean", `${where}.${name}`);
  else if (spec.type === "StringField") {
    assert.equal(typeof value, "string", `${where}.${name}`);
    const choices = spec.choices ?? NAMED_CHOICES[name];
    if (choices) assert.ok(choices.includes(value), `${where}.${name}=${value} fora das opções`);
  } else if (spec.type === "ArrayField") assert.ok(Array.isArray(value), `${where}.${name}`);
}

function assertMatchesSchema(mech, where = "mecânica") {
  for (const [key, value] of Object.entries(mech)) {
    if (key === "name") continue;
    assert.ok(MECH_SCHEMA[key], `${where}: campo ${key} não existe no schema da Skill`);
    checkValue(MECH_SCHEMA[key], key, value, where);
  }
  for (const [i, e] of (mech.effects ?? []).entries()) {
    for (const [key, value] of Object.entries(e)) {
      assert.ok(EFFECT_SCHEMA[key], `${where}.effects[${i}]: campo ${key} não existe no schema do Efeito`);
      if (key === "onlyIf") assert.deepEqual(Object.keys(value).sort(), ["kind", "threshold", "value"]);
      else checkValue(EFFECT_SCHEMA[key], key, value, `${where}.effects[${i}]`);
    }
    assert.ok(e.target && Number.isInteger(e.amount) && e.durationRounds >= 0, "campos obrigatórios do Efeito");
  }
  if (mech.onlyIf) assert.deepEqual(Object.keys(mech.onlyIf).sort(), ["kind", "threshold", "value"]);
  for (const sub of mech.subSkills ?? []) assertMatchesSchema(sub, `${where}.sub`);
}

test("compilador: dano de um elemento com dados, escala, alcance e custo (o Projétil de fogo)", () => {
  const c = chain([["control:range", {}, [20]], ["control:cost", {}, [10]], ["form:targeted"], ["element:fire"], ["effect:damage", {}, [3]]]);
  const out = compileCircuit(c, catalog, {});
  assert.equal(out.ok, true, JSON.stringify(out.errors));
  const m = out.mechanic;
  assert.equal(m.effectType, "damage");
  assert.equal(m.targetType, "targeted");
  assert.deepEqual(m.damageElements, ["fire"]);
  assert.equal(m.damageFormula, "3d6");
  assert.equal(m.scalingAttribute, "magic");
  assert.equal(m.isMagicDamage, true);
  assert.equal(m.range, 20);
  assert.equal(m.cost, 10);
  assert.equal(m.isMagic, true);
  assert.equal(m.isTech, false);
  assertMatchesSchema(m);
});

test("compilador: a pele técnica compila na mesma mecânica, tecnológica", () => {
  const out = compileCircuit(chain([["form:targeted"], ["element:lightning"], ["effect:damage", { formula: "2d8" }]], { nature: "tech" }), catalog, {});
  assert.equal(out.ok, true, JSON.stringify(out.errors));
  assert.equal(out.mechanic.isTech, true);
  assert.equal(out.mechanic.isMagic, false);
  assert.equal(out.mechanic.damageFormula, "2d8");
  assert.equal(out.mechanic.isMagicDamage, undefined);
  assertMatchesSchema(out.mechanic);
});

test("compilador: Condição com duração e chance; o id do efeito vem do uid do nó (estável)", () => {
  const c = chain([["form:targeted"], ["condition:poison", { rounds: 4, chance: 60 }]]);
  const out = compileCircuit(c, catalog, {});
  assert.equal(out.ok, true, JSON.stringify(out.errors));
  const [e] = out.mechanic.effects;
  assert.equal(e.conditionId, "poison");
  assert.equal(e.durationRounds, 4);
  assert.equal(e.chance, 60);
  assert.equal(e.id, effectIdOf(c.nodes[2].uid));
  assert.equal(out.mechanic.effectType, "temporary");
  assertMatchesSchema(out.mechanic);
  assert.equal(compileCircuit(graph.moveNode(c, c.nodes[2].uid, 5, 5), catalog, {}).mechanic.effects[0].id, e.id, "recompilar não troca o id");
  assert.ok(compileCircuit(chain([["form:targeted"], ["condition:poison", { chance: 150 }]]), catalog, {}).errors.some(x => x.code === "badChance"));
});

test("compilador: cura, escudo, buff e debuff de atributo, empurrar, periódico (alvos de Efeito)", () => {
  const heal = compileCircuit(chain([["form:targeted"], ["effect:heal", {}, [30]]]), catalog, {});
  assert.deepEqual(heal.mechanic.effects.map(e => [e.target, e.amount, e.durationRounds]), [["heal", 30, 0]]);
  const pct = compileCircuit(chain([["form:self"], ["effect:heal", { percent: true }, [25]]]), catalog, {});
  assert.equal(pct.mechanic.effects[0].amountMode, "percentMax");
  assert.equal(pct.mechanic.targetType, "self");
  const shield = compileCircuit(chain([["form:targeted"], ["effect:shield", {}, [20]]]), catalog, {});
  assert.equal(shield.mechanic.effects[0].target, "shield");
  const buff = compileCircuit(chain([["form:targeted"], ["effect:strength", {}, [3]]]), catalog, {});
  assert.deepEqual([buff.mechanic.effects[0].amount, buff.mechanic.effects[0].durationRounds], [3, 3]);
  const debuff = compileCircuit(chain([["form:targeted"], ["effect:dexterity", { negative: true, rounds: 2 }, [4]]]), catalog, {});
  assert.equal(debuff.mechanic.effects[0].amount, -4);
  const push = compileCircuit(chain([["form:targeted"], ["effect:push", { direction: "pull" }, [3]]]), catalog, {});
  assert.deepEqual([push.mechanic.effects[0].pushDirection, push.mechanic.effects[0].amount], ["pull", 3]);
  const tick = compileCircuit(chain([["form:targeted"], ["effect:hp", { periodic: true, negative: true, drain: true }, [5]]]), catalog, {});
  assert.deepEqual([tick.mechanic.effects[0].periodic, tick.mechanic.effects[0].drain, tick.mechanic.effects[0].amount], [true, true, -5]);
  for (const out of [heal, pct, shield, buff, debuff, push, tick]) {
    assert.equal(out.ok, true, JSON.stringify(out.errors));
    assertMatchesSchema(out.mechanic);
  }
});

test("compilador: formas e área (Esfera, Cone, Linha, Zona) com tamanho e quem atinge", () => {
  const sphere = compileCircuit(chain([["form:circle"], ["control:area", {}, [4]], ["control:target", { who: "enemies" }], ["element:fire"], ["effect:damage", {}, [4]]]), catalog, {});
  assert.equal(sphere.ok, true, JSON.stringify(sphere.errors));
  assert.deepEqual([sphere.mechanic.targetType, sphere.mechanic.areaShape, sphere.mechanic.areaDistance, sphere.mechanic.areaAffects, sphere.mechanic.areaOrigin], ["emission", "circle", 4, "enemies", "caster"]);
  const cone = compileCircuit(chain([["form:cone", { angle: 90 }], ["control:area", {}, [6]], ["effect:damage", {}, [2]]]), catalog, {});
  assert.deepEqual([cone.mechanic.areaShape, cone.mechanic.areaAngle], ["cone", 90]);
  const ray = compileCircuit(chain([["form:ray"], ["control:area", {}, [10]], ["effect:damage", {}, [2]]]), catalog, {});
  assert.equal(ray.mechanic.areaShape, "ray");
  const zone = compileCircuit(chain([["form:zone", { rounds: 5 }], ["control:area", {}, [3]], ["effect:damage", {}, [2]]]), catalog, {});
  assert.deepEqual([zone.mechanic.targetType, zone.mechanic.zoneRounds], ["zone", 5]);
  assert.ok(compileCircuit(chain([["form:circle"], ["effect:damage", {}, [2]]]), catalog, {}).errors.some(e => e.code === "areaNoSize"));
  for (const out of [sphere, cone, ray, zone]) assertMatchesSchema(out.mechanic);
});

test("compilador: Estrutura, Repetir, Enquanto e Se", () => {
  const wall = compileCircuit(chain([["control:range", {}, [10]], ["structure:stone-wall"]]), catalog, {});
  assert.equal(wall.ok, true, JSON.stringify(wall.errors));
  assert.deepEqual([wall.mechanic.effectType, wall.mechanic.structureId], ["structure", "stone-wall"]);
  const rep = compileCircuit(chain([["form:targeted"], ["control:repeat", {}, [3]], ["effect:damage", {}, [2]]]), catalog, {});
  assert.equal(rep.mechanic.strikes, 3);
  const whileOut = compileCircuit(chain([["form:self"], ["control:while", {}, [3]], ["effect:defense", {}, [3]]]), catalog, {});
  assert.deepEqual([whileOut.mechanic.hasUpkeep, whileOut.mechanic.upkeepCost], [true, 3]);
  const cond = compileCircuit(chain([["form:targeted"], ["control:if", { kind: "otherHpBelow", threshold: 30 }], ["effect:damage", {}, [2]]]), catalog, { onlyIfKinds: ONLY_IF_KINDS });
  assert.equal(cond.ok, true, JSON.stringify(cond.errors));
  assert.deepEqual(cond.mechanic.onlyIf, { kind: "otherHpBelow", value: "", threshold: 30 });
  for (const out of [wall, rep, whileOut, cond]) assertMatchesSchema(out.mechanic);
  assert.ok(compileCircuit(chain([["form:targeted"], ["control:if", { kind: "naoExiste" }], ["effect:damage", {}, [2]]]), catalog, { onlyIfKinds: ONLY_IF_KINDS }).errors.some(e => e.code === "ifBadKind"));
  assert.ok(compileCircuit(chain([["form:targeted"], ["control:if", {}], ["effect:damage", {}, [2]]]), catalog, {}).errors.some(e => e.code === "ifNoKind"));
});

test("compilador: o Se de um efeito só alcança aquele efeito", () => {
  let c = chain([["form:targeted"], ["effect:heal", {}, [10]]]);
  c = graph.addNode(c, "control:if", { params: { kind: "selfInCombat" }, uid: "IF" }).circuit;
  c = graph.connect(c, c.nodes[1].uid, "IF").circuit;
  c = graph.addNode(c, "effect:shield", { uid: "SH" }).circuit;
  c = graph.addNode(c, "control:number", { params: { value: 5 }, uid: "N5" }).circuit;
  c = graph.connect(c, "N5", "SH").circuit;
  c = graph.connect(c, "IF", "SH").circuit;
  const out = compileCircuit(c, catalog, { onlyIfKinds: ONLY_IF_KINDS });
  assert.equal(out.ok, true, JSON.stringify(out.errors));
  assert.equal(out.mechanic.onlyIf, undefined);
  assert.equal(out.mechanic.effects.find(e => e.target === "heal").onlyIf, undefined);
  assert.equal(out.mechanic.effects.find(e => e.target === "shield").onlyIf.kind, "selfInCombat");
  assertMatchesSchema(out.mechanic);
});

/** Enche o sub-círculo `subUid` de `circuit` com a cadeia de runas dada. */
function fillSub(circuit, subUid, runes) {
  let v = graph.subAsCircuit(circuit, circuit.subCircuits.find(s => s.uid === subUid));
  let last = v.nodes[0].uid;
  for (const [rune, params = {}, numbers = []] of runes) {
    const r = graph.addNode(v, rune, { params, uid: makeUid() });
    v = graph.connect(r.circuit, last, r.uid).circuit;
    for (const value of numbers) {
      const n = graph.addNode(v, "control:number", { params: { value }, uid: makeUid() });
      v = graph.connect(n.circuit, n.uid, r.uid).circuit;
    }
    last = r.uid;
  }
  return graph.replaceSubCircuit(circuit, subUid, v);
}

test("compilador: sub-círculos viram Sub-Skills com uid estável; Combinada vem do circuito", () => {
  let c = graph.newCircuit({ name: "Duplo", makeUid });
  const s1 = graph.addSubCircuit(c, "Golpe", { makeUid });
  c = graph.connect(s1.circuit, c.nodes[0].uid, s1.nodeUid).circuit;
  const s2 = graph.addSubCircuit(c, "Cura", { makeUid });
  c = graph.connect(s2.circuit, c.nodes[0].uid, s2.nodeUid).circuit;
  c = fillSub(c, s1.subUid, [["form:targeted"], ["effect:damage", {}, [2]]]);
  c = fillSub(c, s2.subUid, [["form:self"], ["effect:heal", {}, [5]]]);
  c = { ...c, combined: true };
  const out = compileCircuit(c, catalog, {});
  assert.equal(out.ok, true, JSON.stringify(out.errors));
  assert.equal(out.mechanic.combined, true);
  assert.deepEqual(out.mechanic.subSkills.map(s => s.uid), [s1.subUid, s2.subUid]);
  assert.deepEqual(out.mechanic.subSkills.map(s => s.effectType), ["damage", "temporary"]);
  assertMatchesSchema(out.mechanic);
  // Sub dentro de sub é erro.
  let view = graph.subAsCircuit(c, c.subCircuits[0]);
  view = graph.addNode(view, "control:sub", { params: { subUid: s2.subUid }, uid: "NS" }).circuit;
  view = graph.connect(view, view.nodes[0].uid, "NS").circuit;
  assert.ok(compileCircuit(graph.replaceSubCircuit(c, s1.subUid, view), catalog, {}).errors.some(e => e.code === "nestedSub"));
});

test("compilador: o custo sugerido entra quando não há a runa Mana", () => {
  const c = chain([["control:range", {}, [20]], ["form:targeted"], ["element:fire"], ["effect:damage", {}, [4]]]);
  const out = compileCircuit(c, catalog, { suggestCost: mech => suggestSkillCost(mech, {}).cost });
  assert.ok(out.mechanic.cost > 0, "custo sugerido > 0");
  assert.equal(out.warnings.some(w => w.code === "noCost"), false);
  assert.ok(compileCircuit(c, catalog, {}).warnings.some(w => w.code === "noCost"));
});

test("compilador: runa sem tradução e circuito quebrado viram erro claro, sem exceção", () => {
  const unsupported = compileCircuit(chain([["form:targeted"], ["effect:timeRate", {}, [2]]]), catalog, {});
  assert.equal(unsupported.ok, false);
  assert.ok(unsupported.errors.some(e => e.code === "unsupportedRune" && /ainda não compila/.test(e.message)));
  assert.equal(compileCircuit(chain([["form:targeted"], ["effect:space", {}, [2]]]), catalog, {}).ok, false);
  assert.ok(compileCircuit(chain([["form:targeted"], ["nao:existe"]]), catalog, {}).errors.some(e => e.code === "unknownRune"));
  assert.ok(compileCircuit({ nodes: [], edges: [] }, catalog, {}).errors.some(e => e.code === "noIgnition"));
  assert.ok(compileCircuit(null, catalog, {}).errors.length >= 1);
  assert.ok(compileCircuit(chain([["form:targeted"]]), catalog, {}).errors.some(e => e.code === "empty"));
  assert.ok(compileCircuit(chain([["form:targeted"], ["element:fire"]]), catalog, {}).errors.some(e => e.code === "elementNoDamage"));
  assert.ok(compileCircuit(chain([["form:targeted"], ["effect:damage"]]), catalog, {}).errors.some(e => e.code === "damageNoDice"));
  assert.ok(compileCircuit(chain([["form:targeted"], ["effect:damage", { formula: "muito" }]]), catalog, {}).errors.some(e => e.code === "damageBadFormula"));
  assert.ok(compileCircuit(chain([["form:targeted"], ["effect:heal"]]), catalog, {}).errors.some(e => e.code === "needNumber"));
  assert.ok(compileCircuit(chain([["form:targeted"], ["form:circle"], ["effect:damage", {}, [1]]]), catalog, {}).errors.some(e => e.code === "manyForms"));
  const free = compileCircuit(chain([["form:targeted"], ["effect:damage", {}, [1]], ["control:free", { text: "o alvo esquece o próprio nome" }]]), catalog, {});
  assert.equal(free.ok, true);
  assert.equal(free.freeParts[0].text, "o alvo esquece o próprio nome");
});

test("compilador: dano e Efeitos no mesmo círculo viram uma Skill de dano com effects (1.132.0)", () => {
  const out = compileCircuit(chain([["form:targeted"], ["effect:damage", {}, [1]], ["effect:heal", {}, [1]]]), catalog, {});
  assert.equal(out.ok, true, JSON.stringify(out.errors));
  assert.equal(out.errors.some(e => e.code === "damageAndEffects"), false);
  assert.equal(out.mechanic.effectType, "damage");
  assert.equal(out.mechanic.effects.length, 1);
  assert.equal(out.mechanic.effects[0].target, "heal");
  assertMatchesSchema(out.mechanic, "dano + efeito");
  // Empurrar/Espaço não saem junto do dano: avisa, não quebra.
  const pushed = compileCircuit(chain([["form:targeted"], ["effect:damage", {}, [1]], ["effect:push", {}, [2]]]), catalog, {});
  assert.equal(pushed.ok, true, JSON.stringify(pushed.errors));
  assert.ok(pushed.warnings.some(w => w.code === "damageEffectNoMap"));
});

test("compilador: todo alvo de Efeito, Condição, elemento e Estrutura do catálogo compila ou dá erro claro", () => {
  for (const target of NIHILITY.EFFECT_TARGETS) {
    const out = compileCircuit(chain([["form:targeted"], [`effect:${target}`, {}, [2]]]), catalog, {});
    if (SUPPORTED_EFFECT_TARGETS.includes(target)) {
      assert.equal(out.ok, true, `${target}: ${JSON.stringify(out.errors)}`);
      assertMatchesSchema(out.mechanic, target);
    } else assert.ok(out.errors.some(e => e.code === "unsupportedRune"), target);
  }
  for (const c of NIHILITY.DEFAULT_STATUS_CONDITIONS) {
    const out = compileCircuit(chain([["form:targeted"], [`condition:${c.id}`, {}]]), catalog, {});
    assert.equal(out.ok, true, `${c.id}: ${JSON.stringify(out.errors)}`);
    assertMatchesSchema(out.mechanic, c.id);
  }
  for (const el of NIHILITY.DEFAULT_DAMAGE_ELEMENTS) {
    const out = compileCircuit(chain([["form:targeted"], [`element:${el.id}`], ["effect:damage", {}, [1]]]), catalog, {});
    assert.deepEqual(out.mechanic.damageElements, [el.id]);
    assertMatchesSchema(out.mechanic, el.id);
  }
  for (const s of NIHILITY.DEFAULT_STRUCTURES) {
    const out = compileCircuit(chain([[`structure:${s.id}`]]), catalog, {});
    assert.equal(out.mechanic.structureId, s.id);
    assertMatchesSchema(out.mechanic, s.id);
  }
});

/* ----------------------------------------------------------------------------------------------- complexidade */

test("complexidade: mais runas, ramos e repetições pesam mais (monotônica)", () => {
  const small = chain([["form:targeted"], ["effect:damage", {}, [2]]]);
  const a = circuitComplexity(small, catalog).total;
  const b = circuitComplexity(chain([["form:targeted"], ["element:fire"], ["effect:damage", {}, [2]]]), catalog).total;
  const c = circuitComplexity(chain([["form:targeted"], ["element:fire"], ["element:ice"], ["effect:damage", {}, [2]]]), catalog).total;
  assert.ok(a < b && b < c, `${a} < ${b} < ${c}`);
  const rep = n => circuitComplexity(chain([["form:targeted"], ["control:repeat", {}, [n]], ["effect:damage", {}, [2]]]), catalog).total;
  assert.ok(rep(1) < rep(2) && rep(2) < rep(6));
  let branched = chain([["form:targeted"], ["effect:damage", {}, [2]]]);
  branched = graph.addNode(branched, "element:fire", { uid: "EX" }).circuit;
  branched = graph.connect(branched, branched.nodes[1].uid, "EX").circuit;
  const flat = chain([["form:targeted"], ["effect:damage", {}, [2]], ["element:fire"]]);
  assert.equal(circuitComplexity(branched, catalog).branches, 1);
  assert.ok(circuitComplexity(branched, catalog).total > circuitComplexity(flat, catalog).total);
  assert.equal(circuitComplexity(graph.addNode(small, "element:fire", { uid: "LS" }).circuit, catalog).total, a, "nó solto não pesa");
  assert.ok(circuitComplexity(small, catalog, { groupWeight: { control: 10, form: 10, element: 10, effect: 10 } }).total > a, "o tuning vem de fora");
});

test("complexidade: Tier ×5/×10/×30/×100 e mais um tanto por nível", () => {
  assert.equal(skillComplexity(10, "extra", 1), 50);
  assert.equal(skillComplexity(10, "normal", 1), 100);
  assert.equal(skillComplexity(10, "racial", 1), 100);
  assert.equal(skillComplexity(10, "unique", 1), 300);
  assert.equal(skillComplexity(10, "ultimate", 1), 1000);
  let last = 0;
  for (let level = 1; level <= 20; level++) {
    const v = skillComplexity(10, "normal", level);
    assert.ok(v > last, `nível ${level}`);
    last = v;
  }
  assert.equal(skillComplexity(10, "normal", 5, { tierMultiplier: { normal: 1 }, levelStep: 0 }), 10);
});

/* ------------------------------------------------------------------------------------------------- validador */

test("validador: o circuito bom passa; os problemas viram achados em pt-BR", () => {
  const good = chain([["control:range", {}, [20]], ["control:cost", {}, [8]], ["form:targeted"], ["element:fire"], ["effect:damage", {}, [2]]]);
  const ok = validateCircuit(good, catalog, {});
  assert.equal(ok.verdict, "ok", JSON.stringify([ok.errors, ok.warnings]));
  assert.equal(verdictText(ok), "Pode aprovar");

  const noTarget = validateCircuit(chain([["effect:damage", {}, [2]]]), catalog, {});
  assert.ok(noTarget.errors.some(e => e.code === "noTarget" && /alvo/.test(e.message)));
  assert.equal(noTarget.verdict, "broken");
  assert.equal(verdictText(noTarget), "Não funciona como está");

  assert.ok(validateCircuit(graph.addNode(good, "effect:heal", { uid: "LOOSE" }).circuit, catalog, {}).errors.some(e => e.code === "disconnected" && e.nodeUid === "LOOSE"));
  assert.ok(validateCircuit(graph.addNode(good, "control:number", { params: { value: 3 }, uid: "LN" }).circuit, catalog, {}).errors.some(e => e.code === "looseNumber"));

  assert.ok(validateCircuit(chain([["form:targeted"], ["control:repeat"], ["effect:damage", {}, [1]]]), catalog, {}).errors.some(e => e.code === "repeatUnbounded"));
  assert.ok(validateCircuit(chain([["form:targeted"], ["control:repeat", {}, [99]], ["effect:damage", {}, [1]]]), catalog, {}).errors.some(e => e.code === "repeatRange"));

  const noRange = validateCircuit(chain([["form:targeted"], ["effect:damage", {}, [2]]]), catalog, {});
  assert.equal(noRange.verdict, "check");
  assert.match(verdictText(noRange), /^Confira \d+ ponto/);
});

test("validador: runas que quem lança não conhece, capacidade e partes Livres", () => {
  const c = chain([["control:range", {}, [20]], ["control:cost", {}, [8]], ["form:targeted"], ["element:fire"], ["effect:damage", {}, [2]]]);
  const unknown = validateCircuit(c, catalog, { knownRunes: [] });
  assert.ok(unknown.warnings.some(w => w.code === "unknownToCaster" && /Fogo/.test(w.message)));
  assert.equal(unknown.warnings.some(w => /Ignição/.test(w.message)), false, "as que todos conhecem não avisam");
  assert.equal(validateCircuit(c, catalog, { knownRunes: ["element:fire", "control:range", "control:cost"] }).warnings.some(w => w.code === "unknownToCaster"), false);
  assert.ok(validateCircuit(c, catalog, { capacity: 1 }).warnings.some(w => w.code === "overCapacity"));
  assert.equal(validateCircuit(c, catalog, { capacity: 1000 }).warnings.some(w => w.code === "overCapacity"), false);
  const free = validateCircuit(chain([["form:targeted"], ["effect:damage", {}, [1]], ["control:free", { text: "algo" }]]), catalog, {});
  assert.ok(free.warnings.some(w => w.code === "freeParts"));
});

test("circleSpec: mesmo circuito, mesmo círculo, sem sorteio e sem posição", () => {
  const make = () => chain([["form:targeted"], ["element:fire"], ["control:repeat", {}, [3]], ["effect:damage", {}, [2]]]);
  const a = make();
  const b = make();
  const spec = circleSpec(a, catalog);
  assert.deepEqual(circleSpec(graph.moveNode(b, b.nodes[1].uid, 50, 50), catalog), spec);
  assert.equal(spec.center, "control:ignition");
  assert.equal(spec.polygon, 3);
  assert.deepEqual(spec.vertices, ["element:fire"]);
  assert.equal(spec.rings, 3);
  assert.equal(spec.doubleRing, false);
});

/* ----------------------------------------------------------------------- cobertura dos campos de Skill por runas */

test("cobertura: todo campo da mecânica de Skill tem runa ou está na lista \"sem runa\", com motivo", () => {
  const mech = Object.keys({ ...schemaFields("usageFields"), ...schemaFields("skillMechanicsFields") });
  assert.ok(mech.length > 60, "o parser leu os campos");
  const covered = new Set(Object.keys(MECHANIC_FIELD_RUNES));
  const without = new Set(Object.keys(MECHANIC_FIELDS_WITHOUT_RUNE));
  for (const f of mech) {
    assert.ok(covered.has(f) || without.has(f), `Campo novo da Skill sem runa e fora da lista "sem runa": ${f} (decida em module/magic/rune-coverage.js)`);
    assert.ok(!(covered.has(f) && without.has(f)), `${f} está nas duas listas`);
  }
  for (const f of [...covered, ...without]) assert.ok(mech.includes(f) || f === "subSkills" || f === "combined", `${f} não existe mais no schema`);
  for (const [f, reason] of Object.entries(MECHANIC_FIELDS_WITHOUT_RUNE)) assert.match(reason, /^(estado|identidade|decisão|pendente):/, f);
  for (const f of GRANTED_MECHANIC_FIELDS) assert.ok(covered.has(f) || without.has(f), `${f} (copiado em GRANTED_MECHANIC_FIELDS) sem decisão de runa`);
});

test("cobertura: o mesmo vale para os campos de um Efeito", () => {
  const fields = Object.keys(EFFECT_SCHEMA);
  assert.ok(fields.length > 30);
  const covered = new Set(Object.keys(EFFECT_FIELD_RUNES));
  const without = new Set(Object.keys(EFFECT_FIELDS_WITHOUT_RUNE));
  for (const f of fields) {
    assert.ok(covered.has(f) || without.has(f), `Campo novo do Efeito sem runa e fora da lista "sem runa": ${f} (decida em module/magic/rune-coverage.js)`);
    assert.ok(!(covered.has(f) && without.has(f)), `${f} está nas duas listas`);
  }
  for (const f of [...covered, ...without]) assert.ok(fields.includes(f), `${f} não existe mais no schema do Efeito`);
});

test("cobertura: as runas citadas existem e o compilador de fato escreve cada campo coberto", () => {
  const kinds = new Set(catalog.runes.map(r => r.kind));
  for (const ids of [...Object.values(MECHANIC_FIELD_RUNES), ...Object.values(EFFECT_FIELD_RUNES)]) {
    for (const id of ids) {
      if (id.startsWith("kind:")) assert.ok(kinds.has(id.slice(5)), id);
      else assert.ok(catalog.byId[id], `runa ${id} não existe`);
    }
  }
  const written = new Set();
  const collect = out => {
    for (const k of Object.keys(out.mechanic)) written.add(k);
    for (const e of out.mechanic.effects ?? []) for (const k of Object.keys(e)) written.add(`effect.${k}`);
  };
  collect(compileCircuit(chain([["control:range", {}, [20]], ["control:cost", {}, [10]], ["form:cone", { angle: 60 }], ["control:area", {}, [5]], ["control:target", { who: "enemies" }], ["control:repeat", {}, [2]], ["control:while", {}, [1]], ["control:if", { kind: "selfInCombat" }], ["element:fire"], ["effect:damage", { absolute: true }, [2]]]), catalog, {}));
  collect(compileCircuit(chain([["form:zone", { rounds: 4 }], ["control:area", {}, [3]], ["condition:poison", { chance: 50, pierces: true }], ["effect:hp", { periodic: true, negative: true, drain: true, percent: true }, [5]]]), catalog, {}));
  collect(compileCircuit(chain([["form:targeted"], ["effect:push", { direction: "pull" }, [2]]]), catalog, {}));
  collect(compileCircuit(chain([["structure:stone-wall", { place: "caster" }]]), catalog, {}));
  let sub = graph.newCircuit({ makeUid });
  sub = { ...graph.addSubCircuit(sub, "S", { makeUid }).circuit, combined: true };
  sub = graph.connect(sub, sub.nodes[0].uid, sub.nodes[1].uid).circuit;
  collect(compileCircuit(sub, catalog, {}));
  let gated = chain([["form:targeted"], ["effect:heal", {}, [10]]]);
  gated = graph.addNode(gated, "control:if", { params: { kind: "selfInCombat" }, uid: "IFX" }).circuit;
  gated = graph.connect(gated, gated.nodes[1].uid, "IFX").circuit;
  gated = graph.addNode(gated, "effect:shield", { uid: "SHX" }).circuit;
  gated = graph.addNode(gated, "control:number", { params: { value: 4 }, uid: "NX" }).circuit;
  gated = graph.connect(gated, "NX", "SHX").circuit;
  collect(compileCircuit(graph.connect(gated, "IFX", "SHX").circuit, catalog, {}));

  const planned = k => k in MECHANIC_FIELD_RUNES || k in MECHANIC_FIELDS_WITHOUT_RUNE;
  assert.deepEqual([...written].filter(k => !k.startsWith("effect.") && k !== "name" && !planned(k)), [], "o compilador escreveu um campo sem decisão de runa");
  for (const f of Object.keys(MECHANIC_FIELD_RUNES)) assert.ok(written.has(f), `o compilador não escreveu ${f}, mas a lista diz que há runa`);
  for (const f of Object.keys(EFFECT_FIELD_RUNES)) assert.ok(written.has(`effect.${f}`), `o compilador não escreveu effect.${f}, mas a lista diz que há runa`);
});
