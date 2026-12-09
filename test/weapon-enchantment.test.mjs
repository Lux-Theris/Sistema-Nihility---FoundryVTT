import "./setup.mjs";
import assert from "node:assert/strict";
import test from "node:test";
import { addBelow } from "../module/magic/circuit-outline.js";
import { FIXATION_RUNE, newCircuit } from "../module/magic/circuit-rules.js";
import { validateCircuit } from "../module/magic/circuit-validator.js";
import { circuitFingerprint, sanitizeCircuit } from "../module/magic/grimoire-rules.js";
import { buildRuneCatalog } from "../module/magic/rune-rules.js";
import { weaponEnchantmentMechanic } from "../module/magic/weapon-enchantment-rules.js";
import { resolveDamageParts, splitDamageParts } from "../module/combat/damage-rules.js";

test("Fixação substitui a Ignição no editor e recebe aprovação própria", () => {
  const original = newCircuit({ makeUid: () => "root" });
  const damage = addBelow(original, "root", "effect:damage", { makeUid: () => "damage", params: { formula: "1d6" } }).circuit;
  const withFire = addBelow(damage, "damage", "element:fire", { makeUid: () => "fire" }).circuit;
  const fixed = addBelow(withFire, "root", FIXATION_RUNE, { makeUid: () => "unused" });
  assert.equal(fixed.uid, "root");
  assert.deepEqual(fixed.circuit.edges, withFire.edges);
  assert.notEqual(circuitFingerprint(fixed.circuit), circuitFingerprint(withFire));
  const saved = sanitizeCircuit(fixed.circuit);
  const catalog = buildRuneCatalog({ elements: [{ id: "fire", label: "Fogo" }] });
  const validation = validateCircuit(saved, catalog, { suggestCost: () => 10 });
  assert.deepEqual(validation.errors, []);
  assert.deepEqual(weaponEnchantmentMechanic(saved, validation), { formula: "1d6", elementId: "fire", cost: 10 });
  assert.equal(weaponEnchantmentMechanic({ ...saved, nature: "tech" }, validation), null);
});

test("A parte de Fogo se soma ao dano físico e tem suas próprias defesas", () => {
  const parts = [
    ...splitDamageParts(12, ["physical"]),
    { raw: 8, elementId: "fire", magicDefense: 0.25 }
  ];
  const result = resolveDamageParts({ parts, resistanceFor: id => id === "fire" ? 0.5 : 0 });
  assert.deepEqual(result.parts.map(part => part.final), [12, 3]);
  assert.equal(result.final, 15);
});
