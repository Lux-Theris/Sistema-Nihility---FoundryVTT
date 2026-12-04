/**
 * Magia, Lote 4a (editor do círculo, grimório, aprovação, runas conhecidas): as contas puras. Critério e como rodar: ver o
 * cabeçalho de test/setup.mjs.
 */
import "./setup.mjs";
import test from "node:test";
import assert from "node:assert/strict";

import { NIHILITY } from "../module/core/config.js";
import { buildRuneCatalog } from "../module/magic/rune-rules.js";
import * as graph from "../module/magic/circuit-rules.js";
import { compileCircuit } from "../module/magic/circuit-compiler.js";
import { validateCircuit } from "../module/magic/circuit-validator.js";
import { circleSpec } from "../module/magic/circle-spec.js";
import { skillSummary } from "../module/skills/skill-summary.js";
import { buildOutline, addBelow, setNodeNumber, removeKeepChildren, moveUnder, autoLayout, paramFieldsFor, ownerOfNumber } from "../module/magic/circuit-outline.js";
import { circuitFingerprint, sanitizeCircuit, parseRegistry, approvalFor, registrySubmitted, registryDecided, sanitizeGrimoire, grimoireSaved, grimoireRemoved, grimoireEntryView, unknownRunesIn } from "../module/magic/grimoire-rules.js";
import { sanitizeKnown, knownAdded, knownRemoved, runeIsKnown, paletteRunes, givableRunes, knownRuneRows, runeCategoryOf } from "../module/magic/known-runes.js";
import { glyphSvg, circleSvg } from "../module/magic/magic-svg.js";

const catalog = buildRuneCatalog({
  seed: "7F3A92",
  elements: NIHILITY.DEFAULT_DAMAGE_ELEMENTS,
  conditions: NIHILITY.DEFAULT_STATUS_CONDITIONS,
  effectTargets: NIHILITY.EFFECT_TARGETS,
  effectLabels: { strength: "Força", heal: "Cura" },
  structures: NIHILITY.DEFAULT_STRUCTURES
});

let n = 0;
const makeUid = () => `t${++n}`;

/** Ignição -> Projétil -> Ferir (3 d6) -> Fogo, como a prancha da lista. */
function lance() {
  let c = graph.newCircuit({ name: "Lança", makeUid });
  const ign = c.nodes[0].uid;
  let r = addBelow(c, ign, "form:targeted", { makeUid });
  c = r.circuit;
  const proj = r.uid;
  r = addBelow(c, proj, "effect:damage", { makeUid });
  c = r.circuit;
  const hit = r.uid;
  c = setNodeNumber(c, hit, 3, { makeUid }).circuit;
  r = addBelow(c, hit, "element:fire", { makeUid });
  c = r.circuit;
  return { c, ign, proj, hit, fire: r.uid };
}

test("Lista: a prancha vira linhas, o Número vira campo e o elemento vira tag", () => {
  const { c, ign, proj, hit, fire } = lance();
  const { rows, loose } = buildOutline(c, catalog);
  assert.deepEqual(rows.map(r => r.uid), [ign, proj, hit]);
  assert.deepEqual(rows.map(r => r.depth), [0, 1, 2]);
  const damage = rows.find(r => r.uid === hit);
  assert.equal(damage.number.value, 3);
  assert.equal(damage.numberLabel, "dados");
  assert.deepEqual(damage.tags.map(t => t.uid), [fire]);
  assert.equal(loose.length, 0);
});

test("Lista: uma runa ligada a duas aparece uma vez, com 'também ligada a'", () => {
  let { c, proj, hit } = lance();
  const sec = addBelow(c, proj, "condition:poison", { makeUid });
  c = sec.circuit;
  c = graph.connect(c, hit, sec.uid).circuit;
  const { rows } = buildOutline(c, catalog);
  assert.equal(rows.filter(r => r.uid === sec.uid).length, 1);
  const shown = rows.find(r => r.uid === sec.uid);
  assert.equal(shown.also.length, 1);
});

test("Lista: runa fora do fluxo e Número sem dono ficam em 'soltas'", () => {
  let { c } = lance();
  c = graph.addNode(c, "effect:heal", { uid: makeUid() }).circuit;
  c = graph.addNode(c, "control:number", { params: { value: 5 }, uid: makeUid() }).circuit;
  const { loose } = buildOutline(c, catalog);
  assert.equal(loose.length, 2);
  assert.equal(loose.filter(l => l.isNumber).length, 1);
});

test("addBelow: Número só um por runa; segunda Ignição recusada; sem pai, erro", () => {
  const { c, hit } = lance();
  assert.match(addBelow(c, hit, "control:number", { makeUid }).error, /já tem um Número/);
  assert.match(addBelow(c, hit, "control:ignition", { makeUid }).error, /Ignição/);
  assert.ok(addBelow(c, "nada", "element:fire", { makeUid }).error);
});

test("setNodeNumber muda o valor existente e cria o Número quando falta", () => {
  const { c, hit, proj } = lance();
  const changed = setNodeNumber(c, hit, 5, { makeUid }).circuit;
  assert.equal(graph.attachedNumbers(changed, hit)[0].params.value, 5);
  assert.equal(changed.nodes.length, c.nodes.length);
  const created = setNodeNumber(c, proj, 20, { makeUid }).circuit;
  assert.equal(created.nodes.length, c.nodes.length + 1);
  assert.equal(ownerOfNumber(created, graph.attachedNumbers(created, proj)[0].uid), proj);
});

test("removeKeepChildren: o que estava abaixo sobe para o pai; a Ignição não sai", () => {
  const { c, ign, proj, hit } = lance();
  const out = removeKeepChildren(c, proj);
  assert.equal(out.error, null);
  assert.equal(out.circuit.nodes.some(x => x.uid === proj), false);
  assert.ok(out.circuit.edges.some(e => e.from === ign && e.to === hit));
  assert.match(removeKeepChildren(c, ign).error, /Ignição/);
});

test("removeKeepChildren: tira o Número que era só da runa", () => {
  const { c, hit } = lance();
  const numberUid = graph.attachedNumbers(c, hit)[0].uid;
  const out = removeKeepChildren(c, hit).circuit;
  assert.equal(out.nodes.some(x => x.uid === numberUid), false);
});

test("moveUnder: troca o pai, recusa volta e a Ignição", () => {
  const { c, ign, proj, hit, fire } = lance();
  const moved = moveUnder(c, fire, proj);
  assert.equal(moved.error, null);
  assert.equal(moved.circuit.edges.filter(e => e.to === fire).length, 1);
  assert.ok(moved.circuit.edges.some(e => e.from === proj && e.to === fire));
  assert.ok(moveUnder(c, proj, hit).error, "proj acima de hit: ligar proj abaixo de hit fecharia uma volta");
  assert.ok(moveUnder(c, ign, hit).error);
});

test("Lista e círculo são o mesmo circuito: o mesmo compilado, o mesmo círculo", () => {
  const { c } = lance();
  const laid = autoLayout(c);
  assert.deepEqual(compileCircuit(laid, catalog).mechanic, compileCircuit(c, catalog).mechanic);
  assert.deepEqual(circleSpec(laid, catalog), circleSpec(c, catalog));
  assert.equal(compileCircuit(c, catalog).mechanic.damageFormula, "3d6");
});

test("autoLayout: só dá lugar a quem não tem; quem tem fica; sem sobreposição", () => {
  const { c, ign } = lance();
  const placed = graph.moveNode(c, c.nodes[1].uid, 123, -45);
  const laid = autoLayout(placed);
  assert.equal(laid.nodes.find(x => x.uid === c.nodes[1].uid).x, 123);
  assert.ok(laid.nodes.every(x => Number.isFinite(x.x) && Number.isFinite(x.y)));
  assert.equal(laid.nodes.find(x => x.uid === ign).x, 0);
  const spots = new Set(laid.nodes.map(x => `${x.x},${x.y}`));
  assert.equal(spots.size, laid.nodes.length);
  // Nada a arrumar: devolve o mesmo objeto.
  assert.equal(autoLayout(laid), laid);
});

test("autoLayout: irmãos ficam em ângulos diferentes", () => {
  let c = graph.newCircuit({ makeUid });
  const ign = c.nodes[0].uid;
  const a = addBelow(c, ign, "element:fire", { makeUid });
  const b = addBelow(a.circuit, ign, "element:ice", { makeUid });
  const laid = autoLayout(b.circuit);
  const pa = laid.nodes.find(x => x.uid === a.uid);
  const pb = laid.nodes.find(x => x.uid === b.uid);
  assert.notDeepEqual([pa.x, pa.y], [pb.x, pb.y]);
});

test("Impressão: ignora posição, uid e nome; muda com número, ligação e runa", () => {
  const { c, hit, fire } = lance();
  const fp = circuitFingerprint(c);
  assert.match(fp, /^[0-9a-f]{16}$/);
  assert.equal(circuitFingerprint(graph.moveNode(c, hit, 400, 400)), fp);
  assert.equal(circuitFingerprint({ ...c, name: "Outro nome" }), fp);
  assert.notEqual(circuitFingerprint(setNodeNumber(c, hit, 4, { makeUid }).circuit), fp);
  assert.notEqual(circuitFingerprint(removeKeepChildren(c, fire).circuit), fp);
  // Os mesmos passos com uids diferentes dão a mesma impressão.
  assert.equal(circuitFingerprint(lance().c), fp);
});

test("Aprovação: estado vem do registro pela impressão; mudar o circuito volta a Novo", () => {
  const { c, hit } = lance();
  const fp = circuitFingerprint(c);
  assert.equal(approvalFor({}, c).status, "new");
  let reg = registrySubmitted({}, fp, { name: "Lança", actorName: "Kael", actorUuid: "Actor.x", at: 1 });
  assert.equal(approvalFor(reg, c).status, "pending");
  reg = registryDecided(reg, fp, "approved", { at: 2 });
  assert.equal(approvalFor(reg, c).status, "approved");
  assert.equal(approvalFor(reg, c).approved, true);
  assert.equal(approvalFor(reg, graph.moveNode(c, hit, 9, 9)).status, "approved", "mover não perde a aprovação");
  assert.equal(approvalFor(reg, setNodeNumber(c, hit, 9, { makeUid }).circuit).status, "new", "mudar um número exige aprovar de novo");
  // Reenviar um aprovado não volta a "Com o Mestre".
  assert.equal(registrySubmitted(reg, fp, { name: "x" })[fp].status, "approved");
  reg = registryDecided(reg, fp, "changes", { note: "menos dados", at: 3 });
  assert.equal(approvalFor(reg, c).note, "menos dados");
  assert.equal(registryDecided(reg, fp, "inventado")[fp].status, "changes");
});

test("Registro: texto guardado é limpo; chave ou estado inválido sai", () => {
  const fp = "0123456789abcdef";
  const out = parseRegistry(JSON.stringify({ [fp]: { status: "approved", name: "A" }, "zz": { status: "approved" }, [`${fp.replace("0", "1")}`]: { status: "new" } }));
  assert.deepEqual(Object.keys(out), [fp]);
  assert.deepEqual(parseRegistry("lixo"), {});
  assert.deepEqual(parseRegistry(null), {});
});

test("Circuito vindo de fora é limpo: sem Ignição, nó repetido, ligação solta e excesso saem", () => {
  const { c } = lance();
  assert.ok(sanitizeCircuit(c));
  assert.equal(sanitizeCircuit({ nodes: [{ uid: "a", rune: "element:fire" }] }), null);
  assert.equal(sanitizeCircuit(null), null);
  const dirty = { ...c, nodes: [...c.nodes, { uid: c.nodes[0].uid, rune: "element:fire" }], edges: [...c.edges, { from: "x", to: "y" }, { from: c.nodes[0].uid, to: c.nodes[0].uid }] };
  const clean = sanitizeCircuit(dirty);
  assert.equal(clean.nodes.length, c.nodes.length);
  assert.equal(clean.edges.length, c.edges.length);
  const huge = { ...c, nodes: Array.from({ length: 500 }, (_, i) => ({ uid: `n${i}`, rune: "element:fire" })).concat(c.nodes) };
  assert.ok(sanitizeCircuit(huge) === null || sanitizeCircuit(huge).nodes.length <= 80);
  // Parâmetros: só texto, número e verdadeiro/falso.
  const odd = { ...c, nodes: c.nodes.map(x => ({ ...x, params: { ok: 1, obj: { a: 1 }, t: "x".repeat(900) } })) };
  const p = sanitizeCircuit(odd).nodes[0].params;
  assert.equal(p.obj, undefined);
  assert.equal(p.t.length, 500);
});

test("Grimório: grava, troca pelo mesmo uid, apaga; circuito inválido sai", () => {
  const { c } = lance();
  let list = grimoireSaved([], { uid: "g1", name: "Lança", description: "fogo", circuit: c, savedAt: 5 });
  assert.equal(list.length, 1);
  list = grimoireSaved(list, { uid: "g1", name: "Lança 2", circuit: c });
  assert.equal(list.length, 1);
  assert.equal(list[0].name, "Lança 2");
  list = grimoireSaved(list, { uid: "g2", name: "Outra", circuit: c });
  assert.equal(list.length, 2);
  assert.equal(grimoireSaved(list, { uid: "g3", circuit: { nodes: [] } }).length, 2);
  assert.equal(grimoireRemoved(list, "g1").length, 1);
  assert.equal(sanitizeGrimoire([{ uid: "a" }, null, { uid: "b", circuit: c }]).length, 1);
  const view = grimoireEntryView(list[0], {});
  assert.equal(view.status, "new");
  assert.equal(view.label, "Novo");
});

test("Runas conhecidas: ids limpos, dar e tirar, o que todos conhecem vale para todos", () => {
  assert.deepEqual(sanitizeKnown(["a", "a", "", null, " b "]), ["a", "b"]);
  assert.deepEqual(knownAdded(["a"], "b"), ["a", "b"]);
  assert.deepEqual(knownAdded(["a"], "a"), ["a"]);
  assert.deepEqual(knownRemoved(["a", "b"], "a"), ["b"]);
  const fire = catalog.byId["element:fire"];
  const physical = catalog.byId["element:physical"];
  assert.equal(runeIsKnown(physical, []), true);
  assert.equal(runeIsKnown(fire, []), false);
  assert.equal(runeIsKnown(fire, ["element:fire"]), true);
  assert.equal(runeIsKnown(fire, [], true), true, "o Mestre conhece todas");
});

test("Paleta: só o que quem edita conhece; filtros de categoria e busca; Ignição e sub-círculo fora", () => {
  const some = paletteRunes(catalog, { known: [] });
  assert.ok(some.length > 0 && some.length < catalog.runes.length);
  assert.ok(some.every(r => r.everyoneKnows));
  assert.equal(some.some(r => r.id === "control:ignition"), false);
  const withFire = paletteRunes(catalog, { known: ["element:fire"] });
  assert.ok(withFire.some(r => r.id === "element:fire"));
  const gm = paletteRunes(catalog, { all: true });
  assert.ok(gm.length > withFire.length);
  assert.equal(gm.some(r => r.id === "control:sub"), false);
  assert.ok(paletteRunes(catalog, { all: true, category: "element" }).every(r => r.kind === "element"));
  assert.ok(paletteRunes(catalog, { all: true, text: "projétil" }).some(r => r.id === "form:targeted"));
  assert.equal(paletteRunes(catalog, { all: true, text: "zzzzz" }).length, 0);
  assert.equal(runeCategoryOf(catalog.byId["effect:damage"]), "effect");
  assert.equal(runeCategoryOf(catalog.byId["control:number"]), "number");
});

test("Dar runa: só o que ainda não é de todos nem da pessoa", () => {
  const list = givableRunes(catalog, ["element:fire"]);
  assert.equal(list.some(r => r.id === "element:fire"), false);
  assert.equal(list.some(r => r.everyoneKnows), false);
  assert.ok(list.some(r => r.id === "element:ice"));
  const rows = knownRuneRows(catalog, ["element:fire", "element:sumiu"]);
  assert.equal(rows[0].missing, false);
  assert.equal(rows[1].missing, true);
});

test("Validar Mundo: runas de um circuito que o catálogo não tem mais", () => {
  const { c } = lance();
  assert.deepEqual(unknownRunesIn(c, catalog), []);
  const broken = graph.addNode(c, "element:sumiu", { uid: makeUid() }).circuit;
  assert.deepEqual(unknownRunesIn(broken, catalog), ["element:sumiu"]);
});

test("Campos de uma runa: o Se escolhe a condição; Livre tem texto; Ferir não tem campo extra", () => {
  assert.deepEqual(paramFieldsFor(catalog.byId["control:if"]).map(f => f.name), ["kind", "value", "value", "threshold"]);
  assert.deepEqual(paramFieldsFor(catalog.byId["control:free"]).map(f => f.name), ["text"]);
  assert.deepEqual(paramFieldsFor(catalog.byId["effect:damage"]), []);
  assert.deepEqual(paramFieldsFor(catalog.byId["effect:hp"]).map(f => f.name), ["negative", "rounds"]);
});

test("Tradução para o Mestre: o circuito vira a frase da Skill", () => {
  const { c } = lance();
  const compiled = compileCircuit(c, catalog);
  const sentence = skillSummary(compiled.mechanic, { elements: { fire: "Fogo" }, cost: compiled.mechanic.cost });
  assert.match(sentence, /3d6/);
  assert.match(sentence, /Fogo/);
  const verdict = validateCircuit(c, catalog, { knownRunes: ["element:fire"] });
  assert.ok(verdict.complexity.total > 0);
});

test("Validador avisa a runa que quem lança não conhece", () => {
  const { c } = lance();
  const unknown = validateCircuit(c, catalog, { knownRunes: [] });
  assert.ok(unknown.warnings.some(w => w.code === "unknownToCaster"));
  assert.equal(validateCircuit(c, catalog, {}).warnings.some(w => w.code === "unknownToCaster"), false);
});

test("SVG: o glifo e o círculo saem iguais para o mesmo circuito, sem depender de posição", () => {
  const rune = catalog.byId["element:fire"];
  assert.equal(glyphSvg(rune.glyph), glyphSvg(rune.glyph));
  assert.match(glyphSvg(rune.glyph, { size: 40 }), /^<svg[^>]+width="40"/);
  assert.equal(glyphSvg(null), "");
  assert.equal(glyphSvg({ char: "x", path: "M0 0<script>" }), "", "caminho com texto que não é de caminho não passa");
  const plain = glyphSvg(rune.glyph);
  assert.match(plain, /viewBox="0 0 24 32"[^>]*fill="currentColor"/);
  assert.equal((plain.match(/<path/g) ?? []).length, 1, "sem anel: só o símbolo");
  const sealed = glyphSvg(rune.glyph, { size: 38, ring: true });
  assert.match(sealed, /^<svg[^>]+width="38" height="38" viewBox="0 0 40 40"/);
  assert.match(sealed, /stroke-dasharray/, "anel interno tracejado");
  assert.ok(sealed.includes(rune.glyph.path), "o símbolo dentro do selo");
  assert.ok(!/NaN|undefined/.test(sealed));
  const { c, hit } = lance();
  const a = circleSvg(circleSpec(c, catalog), catalog);
  const b = circleSvg(circleSpec(graph.moveNode(c, hit, 300, 300), catalog), catalog);
  assert.equal(a, b);
  assert.match(a, /^<svg/);
  assert.ok(!/NaN|undefined/.test(a));
  const other = circleSvg(circleSpec(setNodeNumber(c, hit, 4, { makeUid }).circuit, catalog), catalog);
  assert.ok(typeof other === "string");
});
