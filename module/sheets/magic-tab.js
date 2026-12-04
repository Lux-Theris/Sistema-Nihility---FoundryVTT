/**
 * Aba "Magia" da ficha de Personagem (Magia, Lote 4a; prancha "Aba Magia", só o mínimo): a base da magia (Manipulação e
 * Detecção), as runas conhecidas (o Mestre dá e tira; o jogador só vê), o grimório (circuitos com o estado de cada um) e
 * "Novo circuito". Fica fora de actor-sheet.js: a ficha só ganha a parte, a lista de abas e as ações abaixo.
 *
 * Só existe com os blocos Circuitos e Circuitos mágicos ligados. Desligado: a aba some e nada salvo é apagado.
 */
import { isMagicCircuitsEnabled } from "../core/config.js";
import { CORE_SKILLS } from "../core/magic-rules.js";
import { escapeHtml } from "../helpers/html.js";
import { reportError } from "../helpers/report.js";
import { RUNE_GROUPS, runeName } from "../magic/rune-rules.js";
import { glyphSvg } from "../magic/magic-svg.js";
import { knownRuneRows, givableRunes } from "../magic/known-runes.js";
import { grimoireEntryView, sanitizeGrimoire } from "../magic/grimoire-rules.js";
import { getRuneCatalog, knownRunesOf, giveRune, takeRune, grimoireEntriesOf, grimoireItemsOf, getApprovals, removeFromGrimoire } from "../magic/magic-world.js";
import { CircuitEditorApp } from "../apps/circuit-editor.js";
import { castGrimoireEntry } from "../magic/cast.js";
import { castDecision } from "../magic/cast-rules.js";
import { RuneCatalogApp } from "../apps/rune-catalog.js";

/** A aba existe nesta ficha? Personagem, com o bloco ligado. */
export function magicTabAvailable(actor) {
  return actor?.type === "character" && isMagicCircuitsEnabled();
}

const coreLevel = (actor, key) => actor.items.reduce((best, i) => (i.type === "skill" && i.system?.coreSkill === key ? Math.max(best, Number(i.system.level) || 0) : best), 0);

/** Contexto da parte "magic" da ficha. */
export function magicTabContext(sheet, context) {
  const actor = sheet.actor;
  const catalog = getRuneCatalog();
  const isGm = Boolean(game.user?.isGM);
  const registry = getApprovals();
  const everyone = catalog.runes.filter(r => r.everyoneKnows && r.id !== "control:ignition").map(r => ({ name: runeName(r), svg: glyphSvg(r.glyph, { size: 24, ring: true }), title: r.meaning }));
  const mine = knownRuneRows(catalog, knownRunesOf(actor)).map(({ id, rune, missing }) => ({
    id,
    missing,
    name: rune ? runeName(rune) : "Runa que não existe mais",
    svg: rune ? glyphSvg(rune.glyph, { size: 24, ring: true }) : "",
    title: rune?.meaning ?? id
  }));
  const circuits = grimoireEntriesOf(actor).map(({ item, entry }) => ({ ...grimoireEntryView(entry, registry), itemId: item.id, itemName: item.name, canCast: castDecision({ status: grimoireEntryView(entry, registry).status, isGm }).ok }));
  context.magicTab = {
    isGm,
    manipulation: coreLevel(actor, CORE_SKILLS.manipulation),
    detection: coreLevel(actor, CORE_SKILLS.detection),
    everyone,
    mine,
    canGive: isGm && givableRunes(catalog, knownRunesOf(actor)).length > 0,
    circuits,
    hasGrimoire: grimoireItemsOf(actor).length > 0
  };
}

/** Escolha de uma runa para dar (agrupada por origem). Devolve o id, ou null. */
async function pickRune(actor) {
  const catalog = getRuneCatalog();
  const list = givableRunes(catalog, knownRunesOf(actor));
  const options = RUNE_GROUPS.map(group => {
    const runes = list.filter(r => r.group === group.id);
    return runes.length ? `<optgroup label="${escapeHtml(group.label)}">${runes.map(r => `<option value="${escapeHtml(r.id)}">${escapeHtml(r.name)}</option>`).join("")}</optgroup>` : "";
  }).join("");
  const id = await foundry.applications.api.DialogV2.wait({
    window: { title: `Dar runa a ${actor.name}` },
    content: `<div class="nihility-circuit-note"><label>Runa<select name="rune">${options}</select></label></div>`,
    buttons: [
      { action: "ok", label: "Dar", default: true, callback: (event, button, dialog) => dialog.element.querySelector('[name="rune"]')?.value },
      { action: "cancel", label: "Cancelar", callback: () => null }
    ],
    rejectClose: false
  });
  return typeof id === "string" && id ? id : null;
}

/** As ações da aba (entram em `actions` da ficha; `this` é a ficha). */
export const MAGIC_TAB_ACTIONS = {
  magicNewCircuit() {
    return CircuitEditorApp.open(this.actor);
  },

  magicOpenCircuit(event, target) {
    return CircuitEditorApp.openEntry(this.actor, target.dataset.item, target.dataset.uid);
  },

  /** Lança um circuito aprovado do grimório (o Mestre lança qualquer um: modo de teste). */
  async magicCastCircuit(event, target) {
    const item = this.actor.items.get(target.dataset.item);
    const entry = sanitizeGrimoire(item?.system?.grimoire?.circuits).find(e => e.uid === target.dataset.uid);
    if (!entry) return ui.notifications.warn("Esse circuito não está mais no grimório.");
    await castGrimoireEntry(this.actor, entry);
  },

  async magicDeleteCircuit(event, target) {
    const item = this.actor.items.get(target.dataset.item);
    const entry = sanitizeGrimoire(item?.system?.grimoire?.circuits).find(e => e.uid === target.dataset.uid);
    if (!item || !entry) return;
    const go = await foundry.applications.api.DialogV2.confirm({ window: { title: "Apagar circuito" }, content: `<p>Apagar o circuito <b>${escapeHtml(entry.name || "sem nome")}</b> do grimório? A aprovação do Mestre continua guardada: se você desenhar igual de novo, já vale.</p>`, rejectClose: false });
    if (!go) return;
    try {
      await removeFromGrimoire(item, entry.uid);
    } catch (err) {
      reportError("Não deu para apagar o circuito.", err);
    }
  },

  async magicGiveRune() {
    try {
      const id = await pickRune(this.actor);
      if (id) await giveRune(this.actor, id);
    } catch (err) {
      reportError("Não deu para dar a runa.", err);
    }
  },

  async magicTakeRune(event, target) {
    try {
      await takeRune(this.actor, target.dataset.rune);
    } catch (err) {
      reportError("Não deu para tirar a runa.", err);
    }
  },

  magicOpenCatalog() {
    return RuneCatalogApp.open();
  }
};

/** Quando o registro de aprovações (ou o alfabeto) muda, as fichas abertas redesenham a aba. Chamado no `init`. */
export function registerMagicSheetHooks() {
  Hooks.on("nihilityMagicChanged", () => {
    for (const app of foundry.applications.instances?.values?.() ?? []) {
      if (app.document?.documentName === "Actor" && app.rendered && app.element?.querySelector('[data-tab="magic"]')) app.render({ parts: ["magic"] });
    }
    refreshMagicChatCards();
  });
}

/**
 * Os cards de chat com um círculo desenham-no ao renderizar, a partir do catálogo de agora. Quando o alfabeto muda, os que
 * já estão na tela são redesenhados (bug B2, sessão 21): o card antigo não fica com os símbolos do alfabeto velho.
 */
function refreshMagicChatCards() {
  try {
    const ids = new Set();
    for (const slot of document.querySelectorAll("[data-circle]")) {
      const id = slot.closest("[data-message-id]")?.dataset.messageId;
      if (id) ids.add(id);
    }
    for (const id of ids) {
      const message = game.messages?.get(id);
      if (message) ui.chat?.updateMessage?.(message, false);
    }
  } catch (err) {
    console.warn("nihility-rpg-system | Os cards de círculo não foram redesenhados.", err);
  }
}
