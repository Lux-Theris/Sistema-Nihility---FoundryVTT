import { combatantIsActor, getDamageElement, getEnergyLabelForActor, isMagicCircuitsEnabled } from "../core/config.js";
import { isIncapacitated } from "../combat/incapacitation.js";
import { antimagicLevelAt, antimagicLevelBetween } from "../structures/structures.js";
import { escapeHtml } from "../helpers/html.js";
import { mayActFor, runAsGm } from "../helpers/gm-relay.js";
import { reportError } from "../helpers/report.js";
import { suppressionLevel } from "../skills/dispel.js";
import { sanitizeCircuit } from "./grimoire-rules.js";
import { approvalOf, circuitContext, getRuneCatalog } from "./magic-world.js";
import { validateCircuit } from "./circuit-validator.js";
import { enchantableWeapon, weaponEnchantmentMechanic } from "./weapon-enchantment-rules.js";

const ENERGY_PATH = "system.attributes.energy.value";
let pending = Promise.resolve();

function plan(actor, circuit) {
  if (!isMagicCircuitsEnabled() || actor?.type !== "character") return { reason: "Os circuitos mágicos precisam estar ligados." };
  if (!actor.items.some(item => item.type === "skill" && item.system.coreSkill === "enchantment")) return { reason: "É preciso ter a Skill Encantamento." };
  if (isIncapacitated(actor) || antimagicLevelAt(actor) > 0 || suppressionLevel(actor) !== null) return { reason: "O personagem não pode encantar agora." };
  if (game.combats.some(combat => combat.started && combat.combatants.some(c => combatantIsActor(c, actor)))) return { reason: "Grave o encantamento permanente fora de combate." };
  if (!circuit || approvalOf(circuit).status !== "approved") return { reason: "O Mestre precisa aprovar este circuito de Fixação." };
  const validation = validateCircuit(circuit, getRuneCatalog(), circuitContext(actor, { forGm: true }));
  const enchantment = weaponEnchantmentMechanic(circuit, validation);
  return enchantment ?? { reason: "Use Fixação, Ferir e um único elemento. Número e Mana são opcionais." };
}

function emptyWeapon(item) {
  return enchantableWeapon(item) && !item.system.weaponEnchantment?.elementId;
}

export async function promptWeaponEnchantment(actor, circuit, title, infuse) {
  const result = plan(actor, circuit);
  const weapons = actor.items.filter(emptyWeapon);
  const reason = result.reason ?? (!weapons.length ? "Nenhuma arma individual pode receber um encantamento." : "");
  if (reason) {
    ui.notifications.warn(reason);
    return false;
  }
  const energy = escapeHtml(getEnergyLabelForActor(actor));
  const options = weapons.map(item => `<option value="${escapeHtml(item.id)}">${escapeHtml(item.name)}</option>`).join("");
  const payment = Math.max(result.cost, Math.floor(Number(infuse) || 0));
  const choice = await foundry.applications.api.DialogV2.wait({
    window: { title: "Gravar encantamento" },
    content: `<div class="nihility-circuit-note"><label>Arma<select name="weapon">${options}</select></label>
      <label>Infundir ${energy}<input name="investment" type="number" min="${result.cost}" value="${payment}" step="1"></label>
      <label>Tempo de trabalho<input name="work" type="text" maxlength="100" placeholder="Tempo combinado com o Mestre"></label></div>`,
    buttons: [
      { action: "engrave", label: "Gravar", default: true, callback: (_event, _button, dialog) => ({
        weaponId: dialog.element.querySelector('[name="weapon"]').value,
        investment: dialog.element.querySelector('[name="investment"]').valueAsNumber,
        work: dialog.element.querySelector('[name="work"]').value
      }) },
      { action: "cancel", label: "Cancelar", callback: () => null }
    ],
    rejectClose: false
  });
  if (!choice) return false;
  const response = await runAsGm("weaponEnchantment", { actorUuid: actor.uuid, circuit, title, ...choice }, { reply: true });
  if (!response.ok) ui.notifications.warn(response.reason || "Não deu para gravar o encantamento.");
  return response.ok;
}

async function engrave(payload, user) {
  const { actorUuid, weaponId, investment } = payload;
  if (!(await mayActFor(user, actorUuid))) return { ok: false, reason: "Você precisa ser dono do personagem." };
  const actor = await fromUuid(actorUuid);
  const circuit = sanitizeCircuit(payload.circuit);
  const result = plan(actor, circuit);
  if (result.reason) return { ok: false, reason: result.reason };
  const weapon = actor.items.get(weaponId);
  if (!emptyWeapon(weapon)) return { ok: false, reason: "Esta arma não pode receber o encantamento." };
  const work = String(payload.work ?? "").trim().slice(0, 100);
  if (!work) return { ok: false, reason: "Registre o tempo de trabalho combinado com o Mestre." };
  const current = Number(actor.system.attributes.energy.value);
  if (!Number.isSafeInteger(investment) || investment < result.cost || investment > current) {
    return { ok: false, reason: "A energia investida precisa cobrir o custo e caber na reserva atual." };
  }
  const { formula, elementId, cost } = result;
  if (!Roll.validate(formula)) return { ok: false, reason: "A fórmula do encantamento é inválida." };
  const name = String(payload.title || circuit.name || "Encantamento").trim().slice(0, 80) || "Encantamento";
  await actor.update({ [ENERGY_PATH]: current - investment });
  try {
    await weapon.update({ "system.weaponEnchantment": { name, elementId, formula, power: investment / cost } });
  } catch (err) {
    await actor.update({ [ENERGY_PATH]: Number(actor.system.attributes.energy.value) + investment });
    throw err;
  }
  try {
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<p>${escapeHtml(weapon.name)} recebeu ${escapeHtml(name)}. Trabalho: ${escapeHtml(work)}.</p>`
    });
  } catch (err) {
    reportError("O encantamento foi gravado, mas o aviso não saiu no chat.", err, { gmOnly: true });
  }
  return { ok: true };
}

export function activeWeaponEnchantment(actor, item, target) {
  if (!isMagicCircuitsEnabled() || !enchantableWeapon(item)) return null;
  const enchantment = item.system.weaponEnchantment;
  if (!enchantment?.formula || !getDamageElement(enchantment.elementId)) return null;
  if (suppressionLevel(actor) !== null || (target && suppressionLevel(target) !== null)) return null;
  if (antimagicLevelAt(actor) > 0 || (target && antimagicLevelBetween(actor, target) > 0)) return null;
  return enchantment;
}

export const RELAY_HANDLERS = {
  weaponEnchantment(payload, user) {
    const operation = pending.then(() => engrave(payload, user));
    pending = operation.catch(() => {});
    return operation;
  }
};
