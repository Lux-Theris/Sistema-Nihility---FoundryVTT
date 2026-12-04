/**
 * Aprovação de circuitos (Magia, Lote 4a): "Enviar ao Mestre" e o card do Mestre. Ver `docs/claude/magia.md`.
 *
 * Fluxo: o jogador manda o circuito (relay `circuitSubmit`; o Mestre confere de quem é pelo `user` que o servidor
 * informa, limpa o circuito e marca a impressão como "Com o Mestre" no registro do mundo). O Mestre recebe um card
 * sussurrado: o círculo, o que o jogador quer, a TRADUÇÃO (a frase da Skill que o circuito vira), o veredito do
 * validador em uma linha e os detalhes, com Aprovar, Pedir mudança e Recusar. A decisão grava no registro (só o Mestre
 * escreve) e avisa quem enviou na tela dele.
 */
import { SYSTEM_ID, actorDisplayName } from "../core/config.js";
import { escapeHtml } from "../helpers/html.js";
import { reportError } from "../helpers/report.js";
import { broadcast, registerBroadcast, runAsGm, ownedDoc } from "../helpers/gm-relay.js";
import { RELAY_REASONS, refuse, relayFailureMessage } from "../helpers/gm-relay-rules.js";
import { verdictText } from "./circuit-validator.js";
import { circleSvg } from "./magic-svg.js";
import { circleSpec } from "./circle-spec.js";
import { circuitFingerprint, sanitizeCircuit, registrySubmitted, registryDecided } from "./grimoire-rules.js";
import { getApprovals, setApprovals, getRuneCatalog, translateCircuit } from "./magic-world.js";

const CARD_FLAG = "circuitCard";
const NOTICE_KIND = "circuitDecision";

const DECISIONS = Object.freeze({
  approved: { label: "Aprovar", done: "Aprovado", tone: "ok" },
  changes: { label: "Pedir mudança", done: "Pediu mudança", tone: "warn" },
  refused: { label: "Recusar", done: "Recusado", tone: "bad" }
});

/* ----------------------------------------------------------------------------------- quem envia (cliente) */

/** O jogador (ou o Mestre) manda o circuito ao Mestre. Avisa o resultado na tela. */
export async function sendCircuitToGm(actor, { name, description, circuit }) {
  const clean = sanitizeCircuit(circuit);
  if (!clean) {
    ui.notifications.warn("Este circuito não está completo (falta a Ignição).");
    return null;
  }
  const outcome = await runAsGm("circuitSubmit", { actorUuid: actor.uuid, name: String(name ?? ""), description: String(description ?? ""), circuit: clean }, { reply: true });
  const failure = relayFailureMessage(outcome, "enviar o circuito ao Mestre");
  if (failure) {
    ui.notifications.warn(failure);
    return null;
  }
  const status = outcome?.value?.status;
  if (status === "approved") ui.notifications.info("O Mestre já aprovou este circuito do jeito que está.");
  else ui.notifications.info("Circuito enviado ao Mestre.");
  return outcome;
}

/* ------------------------------------------------------------------------------------- o Mestre recebe */

async function submitAsGm(payload, user) {
  const actor = await ownedDoc(payload?.actorUuid, user);
  if (!actor || actor.documentName !== "Actor") return refuse(RELAY_REASONS.invalid);
  const circuit = sanitizeCircuit(payload?.circuit);
  if (!circuit) return refuse("o circuito enviado está incompleto");
  const fingerprint = circuitFingerprint(circuit);
  const name = String(payload?.name ?? circuit.name ?? "").trim().slice(0, 80) || "Sem nome";
  const description = String(payload?.description ?? "").trim().slice(0, 400);
  const registry = getApprovals();
  if (registry[fingerprint]?.status === "approved") return { ok: true, value: { status: "approved" } };
  await setApprovals(registrySubmitted(registry, fingerprint, { name, actorName: actorDisplayName(actor), actorUuid: actor.uuid, at: Date.now() }));
  await postCircuitCard({ actor, circuit, fingerprint, name, description });
  return { ok: true, value: { status: "pending" } };
}

/** O card sussurrado aos Mestres (os botões e o desenho entram no hook `renderChatMessageHTML`). */
async function postCircuitCard({ actor, circuit, fingerprint, name, description }) {
  const catalog = getRuneCatalog();
  const view = translateCircuit(circuit, actor, catalog);
  const verdict = view.validation;
  const tone = verdict.verdict === "ok" ? "ok" : verdict.verdict === "check" ? "warn" : "bad";
  const items = [
    ...verdict.errors.map(e => `<li class="bad">${escapeHtml(e.message)}</li>`),
    ...verdict.warnings.map(w => `<li class="warn">${escapeHtml(w.message)}</li>`)
  ].join("");
  const content = `
<div class="nihility-circuit-card">
  <div class="ccc-head"><b>Circuito para aprovar</b> · ${escapeHtml(actorDisplayName(actor))}</div>
  <div class="ccc-circle" data-circle></div>
  <div class="ccc-name">${escapeHtml(name)}</div>
  ${description ? `<div class="ccc-desc">“${escapeHtml(description)}”</div>` : ""}
  <div class="ccc-tr"><span class="ccc-k">Tradução</span> ${view.sentence ? escapeHtml(view.sentence) : "<i>(nada que o sistema calcule)</i>"}</div>
  <div class="ccc-verdict ${tone}"><b>${escapeHtml(verdictText(verdict))}</b> · complexidade ${view.complexity.total}</div>
  ${items ? `<details class="ccc-details"><summary>ver detalhes</summary><ul>${items}</ul></details>` : ""}
  <div class="ccc-actions" data-actions></div>
</div>`;
  const gmIds = game.users.filter(u => u.isGM).map(u => u.id);
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    whisper: gmIds,
    content,
    flags: { [SYSTEM_ID]: { [CARD_FLAG]: { circuit, fingerprint, actorUuid: actor.uuid, name, decision: null, note: "" } } }
  });
}

/** Desenha o círculo e os botões num card de circuito (hook `renderChatMessageHTML`). Só o Mestre vê os botões. */
export function renderCircuitCard(message, html) {
  const card = message.getFlag(SYSTEM_ID, CARD_FLAG);
  if (!card) return;
  try {
    const slot = html.querySelector("[data-circle]");
    if (slot && card.circuit) {
      const catalog = getRuneCatalog();
      slot.innerHTML = circleSvg(circleSpec(card.circuit, catalog), catalog, { size: 150 });
    }
  } catch (err) {
    console.warn(`${SYSTEM_ID} | O círculo do card não pôde ser desenhado.`, err);
  }
  const box = html.querySelector("[data-actions]");
  if (!box) return;
  if (!game.user.isGM) {
    box.remove();
    return;
  }
  if (card.decision) {
    const d = DECISIONS[card.decision];
    box.innerHTML = `<span class="ccc-done ${d.tone}">${escapeHtml(d.done)}</span>${card.note ? ` <i>${escapeHtml(card.note)}</i>` : ""}`;
    return;
  }
  for (const [id, d] of Object.entries(DECISIONS)) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = d.label;
    button.className = `ccc-btn ${d.tone}`;
    button.addEventListener("click", () => decideCircuit(message, id).catch(err => reportError("Não deu para registrar a decisão sobre o circuito.", err)));
    box.appendChild(button);
  }
}

async function askNote() {
  const { DialogV2 } = foundry.applications.api;
  const result = await DialogV2.wait({
    window: { title: "Pedir mudança" },
    content: `<div class="nihility-circuit-note"><label>O que o jogador deve mudar?<input type="text" name="note" maxlength="300" autofocus></label></div>`,
    buttons: [
      { action: "ok", label: "Pedir mudança", default: true, callback: (event, button, dialog) => String(dialog.element.querySelector('[name="note"]')?.value ?? "").trim() },
      { action: "cancel", label: "Cancelar", callback: () => null }
    ],
    rejectClose: false
  });
  return typeof result === "string" ? result : null;
}

/** O Mestre decide. Grava no registro do mundo, marca o card e avisa o jogador. */
export async function decideCircuit(message, decision) {
  if (!game.user.isGM) return;
  const card = message.getFlag(SYSTEM_ID, CARD_FLAG);
  if (!card || card.decision || !DECISIONS[decision]) return;
  let note = "";
  if (decision === "changes") {
    const asked = await askNote();
    if (asked === null) return;
    note = asked;
  }
  await setApprovals(registryDecided(getApprovals(), card.fingerprint, decision, { note, at: Date.now() }));
  await message.setFlag(SYSTEM_ID, CARD_FLAG, { ...card, decision, note });
  const payload = { actorUuid: card.actorUuid, name: card.name, decision, note };
  broadcast(NOTICE_KIND, payload);
  showDecisionNotice(payload);
}

/** O aviso na tela de quem enviou (e só dele): o jogador olha o mapa, não o chat. */
function showDecisionNotice(payload, senderId = null) {
  if (senderId !== null && !game.users.get(senderId)?.isGM) return;
  const decision = DECISIONS[payload?.decision] ? payload.decision : null;
  if (!decision) return;
  let actor = null;
  try {
    actor = fromUuidSync(String(payload.actorUuid ?? ""));
  } catch (err) {
    actor = null;
  }
  if (!actor || actor.documentName !== "Actor" || !actor.testUserPermission(game.user, "OWNER") || game.user.isGM) return;
  const name = escapeHtml(String(payload.name ?? "").slice(0, 80));
  const note = payload.note ? ` “${escapeHtml(String(payload.note).slice(0, 300))}”` : "";
  if (decision === "approved") ui.notifications.info(`O Mestre aprovou o circuito "${name}".`);
  else if (decision === "changes") ui.notifications.warn(`O Mestre pediu uma mudança em "${name}":${note || " veja com ele."}`);
  else ui.notifications.warn(`O Mestre recusou o circuito "${name}".${note}`);
}

/* ------------------------------------------------------------------------------------------- registro */

/** Ações do relay deste subsistema (registradas em core/relay-actions.js). */
export const RELAY_HANDLERS = {
  circuitSubmit: (payload, user) => submitAsGm(payload, user)
};

/** Liga o aviso da decisão e o desenho do card. Chamado no `init`. */
export function registerCircuitApproval() {
  registerBroadcast(NOTICE_KIND, (payload, senderId) => showDecisionNotice(payload, senderId));
  Hooks.on("renderChatMessageHTML", (message, html) => renderCircuitCard(message, html));
}
