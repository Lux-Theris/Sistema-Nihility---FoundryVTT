import { FIXATION_RUNE, ignitionNodes } from "./circuit-rules.js";

const RUNES = new Set([FIXATION_RUNE, "effect:damage", "control:number", "control:cost"]);

export function isWeaponEnchantment(circuit) {
  return ignitionNodes(circuit)[0]?.rune === FIXATION_RUNE;
}

export function weaponEnchantmentMechanic(circuit, validation) {
  if (!isWeaponEnchantment(circuit) || circuit.nature !== "magic" || validation.errors.length) return null;
  if (circuit.nodes.some(({ rune }) => !RUNES.has(rune) && !rune.startsWith("element:"))) return null;
  const { mechanic } = validation.compiled;
  const [elementId] = mechanic.damageElements ?? [];
  const cost = Math.ceil(Number(mechanic.cost));
  if (mechanic.effectType !== "damage" || mechanic.isAbsoluteDamage || mechanic.damageElements?.length !== 1 || !mechanic.damageFormula || !(cost > 0)) return null;
  return { elementId, formula: mechanic.damageFormula, cost };
}

export function enchantableWeapon(item) {
  const weapon = item?.system?.weapon;
  return item?.type === "item" && weapon?.enabled && weapon.mode !== "gravity" &&
    !weapon.augmentsUnarmed && !weapon.isAbsoluteDamage && Boolean(weapon.damageFormula?.trim()) &&
    Number(item.system.quantity ?? 1) === 1;
}
