/**
 * Invasão (lote 1, 1.127.0) — o lado Foundry. As contas são puras (`invasion-rules.js`, `sequence-rules.js`) e a leitura
 * do estado está em `invasion-state.js`. Aqui: planejar a invasão de um uso de Skill (alvo serve? qual a dificuldade?),
 * jogar o minigame no cliente de quem invade, mandar o resultado ao Mestre pelo relay `invasionResult`, o card do Mestre
 * com as penalidades de um clique (e "Virar resultado"), e o texto sobre os Tokens para a mesa.
 *
 * Fluxo (ver `skills/skill-effects.js`): `checkInvasionTarget` (antes de pagar: recusa sem gastar) → o pagamento de
 * sempre → `invasionGate` (abre o minigame; falhou = o custo já foi gasto e o uso acaba; deu certo = os efeitos caem
 * pelo caminho normal). O relógio é REAL (`performance.now` na janela) e o resultado nunca é prova de nada: o Mestre
 * recalcula a dificuldade pelas fichas e sempre pode virar o resultado.
 */
import { SYSTEM_ID, actorTraits, actorDisplayName } from "../core/config.js";
import { escapeHtml } from "../helpers/html.js";
import { reportError } from "../helpers/report.js";
import { broadcast, registerBroadcast, runAsGm, ownedDoc } from "../helpers/gm-relay.js";
import { RELAY_REASONS, refuse } from "../helpers/gm-relay-rules.js";
import { floatTextOnActor } from "../combat/floating-numbers.js";
import { announceVoiceOfTheWorld } from "../core/voice-of-the-world.js";
import { deviceCardHtml, dealElectricDamage, lockDevice, shortCircuit } from "../economy/devices.js";
import { currentSkillUseId } from "../skills/skill-use-context.js";
import { InvasionMinigameApp } from "../apps/invasion-minigame.js";
import {
  resolveMinigame, targetQualifies, invasionDifficulty, normalizeInvasionResult, invasionCardView, failurePenalties, clockText,
  SHOCK_FORMULA
} from "./invasion-rules.js";
import { createGame } from "./minigames.js";
import { registerTerminals, resolveTerminal, terminalAlarm, flipSpecialCard } from "./terminal.js";
import {
  invasionProgramOf, invasionVersionOn, invasionFactsOf, invasionDefenseOf, invaderManipulationLevel, invasionTimePercent, invasionLockRounds
} from "./invasion-state.js";

const CARD_FLAG = "invasionCard";
const FLOAT_KIND = "invasionFloat";

/* ------------------------------------------------------------------ planejar */

/** A mecânica (Skill ou Sub-Skill) de um uso, para o nível. */
function mechOf(skill, subSkillIndex) {
  return subSkillIndex != null ? (skill.system.subSkills ?? [])[subSkillIndex] ?? skill.system : skill.system;
}

/** A dificuldade de uma invasão, lida das fichas (usada no cliente de quem invade e, de novo, pelo Mestre). */
export function difficultyFor({ invader, target, skill, subSkillIndex = null, version }) {
  return invasionDifficulty({
    defense: invasionDefenseOf(target, version),
    level: Number(mechOf(skill, subSkillIndex)?.level) || 1,
    version,
    manipulationLevel: version === "magic" ? invaderManipulationLevel(invader) : 0,
    timePercent: invasionTimePercent()
  });
}

/**
 * Prepara a invasão de um uso de Skill, ANTES de pagar. `null` = a Skill não é de Invasão (o uso segue normal).
 * `{ok: false}` = recusada com aviso na tela, nada se gasta. `{ok: true, plan}` = pode seguir.
 * @param {{sourceActor:Actor, skill:Item, mech:object, label:string, targetActor:Actor|null, subSkillIndex?:number|null}} input
 */
export function planInvasion({ sourceActor, skill, mech, label, targetActor, subSkillIndex = null }) {
  const info = invasionProgramOf(sourceActor, skill);
  if (!info) return null;
  const refused = text => {
    ui.notifications?.warn(`${escapeHtml(label)}: ${text}. Nada foi gasto.`);
    return { ok: false };
  };
  if (!invasionVersionOn(info.version)) return refused(`a Invasão ${info.version === "magic" ? "mágica" : "tecnológica"} está desligada nesta mesa`);
  if (!targetActor) return refused("escolha um alvo para invadir");
  if (targetActor.uuid === sourceActor.uuid) return refused("não dá para invadir a si mesmo");
  const facts = invasionFactsOf(targetActor, actorTraits(targetActor));
  const fit = targetQualifies({ version: info.version, programTarget: info.invasion.target, facts });
  if (!fit.ok) return refused(`${escapeHtml(targetActor.name)}: ${fit.reason}`);
  const difficulty = difficultyFor({ invader: sourceActor, target: targetActor, skill, subSkillIndex, version: info.version });
  difficulty.level = Math.max(1, Number(mech?.level) || difficulty.level);
  const seed = Math.floor(Math.random() * 2147483647) + 1; // o Sorteado e o quebra-cabeça saem desta semente
  return {
    ok: true,
    plan: {
      version: info.version,
      difficulty,
      seed,
      minigame: resolveMinigame(info.invasion.minigame, seed),
      hostRef: info.host.id,
      hostName: info.host.name,
      label,
      skillId: skill.id,
      subSkillIndex,
      invaderUuid: sourceActor.uuid,
      invaderName: actorDisplayName(sourceActor),
      targetUuid: targetActor.uuid,
      targetName: actorDisplayName(targetActor),
      useId: currentSkillUseId()
    }
  };
}

/* ------------------------------------------------------------------ jogar */

/**
 * Abre o minigame NESTE cliente e espera o fim. Manda o texto sobre os Tokens a cada segundo e o resultado ao Mestre.
 * Devolve `{success, reason, timeLeft, attemptsUsed, minigame}`.
 */
export async function playInvasion(plan) {
  const seed = plan.seed ?? Math.floor(Math.random() * 2147483647) + 1;
  const game = createGame(plan.minigame.played, { difficulty: plan.difficulty, seed, skin: plan.version === "magic" ? "magic" : "tech" });
  const result = await new Promise(resolve => {
    const app = new InvasionMinigameApp({ plan, game, onTick: seconds => sendFloat(plan, "clock", seconds), onFinish: resolve });
    app.render({ force: true });
  });
  sendFloat(plan, result.success ? "success" : "fail", 0);
  ui.notifications?.[result.success ? "info" : "warn"]?.(`${escapeHtml(plan.label)}: Invasão ${result.success ? "deu certo" : "falhou"}.`);
  try {
    // Terminal/Selo (lote 3): o Mestre reconstrói a Região pela cena; Ator: pelo uuid.
    await runAsGm(plan.kind === "terminal" ? "invasionTerminal" : "invasionResult", {
      invaderUuid: plan.invaderUuid,
      ...(plan.kind === "terminal" ? { regionUuid: plan.regionUuid, behaviorId: plan.behaviorId } : { targetUuid: plan.targetUuid }),
      skillId: plan.skillId,
      subSkillIndex: plan.subSkillIndex,
      useId: plan.useId,
      result
    });
  } catch (err) {
    reportError("Não consegui mandar o resultado da Invasão ao Mestre.", err);
  }
  return result;
}

/* ------------------------------------------------------------------ o que a mesa vê */

const FLOAT_STYLE = {
  clock: { fill: "#ffcf5c", fontSize: 26 },
  success: { fill: "#6ee7a0", fontSize: 30 },
  fail: { fill: "#ff5c5c", fontSize: 30 }
};

/** Sobe o texto sobre o Token de quem invade (e, no fim, do alvo) neste cliente. `payload` não é confiável: só desenha. */
function showFloat(payload) {
  const kind = String(payload?.k ?? "");
  const style = FLOAT_STYLE[kind];
  if (!style) return;
  const resolve = uuid => {
    try {
      return typeof uuid === "string" && uuid ? fromUuidSync(uuid) : null;
    } catch (err) {
      return null;
    }
  };
  const invader = resolve(payload.a);
  const target = resolve(payload.t);
  if (kind === "clock") {
    if (invader) floatTextOnActor(invader, `Invasão ${clockText(Math.min(3600, Number(payload.s) || 0))}`, style);
    return;
  }
  const text = kind === "success" ? "Invasão: sucesso" : "Invasão: falhou";
  if (invader) floatTextOnActor(invader, text, style);
  if (target) floatTextOnActor(target, text, style);
}

/** Mostra aqui e avisa os outros clientes (um aviso leve, sem passar pelo Mestre). */
export function sendFloat(plan, kind, seconds) {
  const payload = { a: plan.invaderUuid, t: plan.targetUuid, k: kind, s: Math.round(Number(seconds) || 0) };
  showFloat(payload);
  broadcast(FLOAT_KIND, payload);
}

/* ------------------------------------------------------------------ lado do Mestre: resultado e card */

/** Dados do card (tudo serializável): o que o Mestre precisa para as penalidades e para virar o resultado. */
export function cardData({ invader, target = null, skill = null, subSkillIndex = null, version, hostRef = "", hostName = "", difficulty, result, useId, minigame, flippedFrom = false, label = "", extra = {} }) {
  return {
    success: Boolean(result.success),
    version,
    invaderUuid: invader.uuid,
    invaderName: actorDisplayName(invader),
    targetUuid: target?.uuid ?? "",
    targetName: target ? actorDisplayName(target) : "",
    skillId: skill?.id ?? "",
    subSkillIndex,
    label: !skill ? label : subSkillIndex != null ? `${skill.name} — ${mechOf(skill, subSkillIndex)?.name ?? ""}` : skill.name,
    hostRef,
    hostName,
    useId: useId || "",
    minigame,
    difficulty,
    result,
    lockRounds: invasionLockRounds(),
    flippedFrom,
    flipped: false,
    done: [],
    ...extra
  };
}

/** Posta o card do Mestre (sussurro só para os Mestres) com os botões que `renderInvasionCard` desenha. */
export async function postInvasionCard(card) {
  const view = invasionCardView(card);
  const gmIds = game.users.filter(u => u.isGM).map(u => u.id);
  const invader = await fromUuid(card.invaderUuid);
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor: invader ?? undefined }),
    whisper: gmIds,
    content: deviceCardHtml({ icon: "fa-user-secret", title: view.title, tone: view.tone, lines: view.lines }),
    flags: { [SYSTEM_ID]: { [CARD_FLAG]: card } }
  });
}

/** O relay `invasionResult`: quem invadiu manda o resultado; o Mestre recalcula a dificuldade pelas fichas e posta o card. */
async function invasionResultAsGm(payload, user) {
  const invader = await ownedDoc(payload?.invaderUuid, user);
  const target = typeof payload?.targetUuid === "string" ? await fromUuid(payload.targetUuid) : null;
  if (!invader || !target || target.documentName !== "Actor") return refuse(RELAY_REASONS.invalid);
  const skill = invader.items.get(String(payload.skillId ?? ""));
  const subSkillIndex = Number.isInteger(payload.subSkillIndex) ? payload.subSkillIndex : null;
  const info = skill ? invasionProgramOf(invader, skill) : null;
  if (!info) return refuse(RELAY_REASONS.invalid);
  const difficulty = difficultyFor({ invader, target, skill, subSkillIndex, version: info.version });
  const result = normalizeInvasionResult(payload.result, difficulty);
  await postInvasionCard(
    cardData({ invader, target, skill, subSkillIndex, version: info.version, hostRef: info.host.id, hostName: info.host.name, difficulty, result, useId: String(payload.useId ?? ""), minigame: result.minigame })
  );
}

/* ------------------------------------------------------------------ card: botões do Mestre */

/** Resolve os atores e a Skill do card (null se algo saiu da mesa). */
async function resolveCard(card) {
  const invader = await fromUuid(card.invaderUuid);
  const target = card.targetUuid ? await fromUuid(card.targetUuid) : null;
  const skill = invader?.items?.get(card.skillId) ?? null;
  return { invader, target, skill };
}

/** Marca uma penalidade como usada no card (`done` vai inteiro, lista nova). */
async function markDone(message, id) {
  const card = message.getFlag(SYSTEM_ID, CARD_FLAG);
  await message.setFlag(SYSTEM_ID, CARD_FLAG, { ...card, done: [...(card.done ?? []), id] });
}

/** Roda uma penalidade do card de falha. */
async function runPenalty(message, id) {
  const card = message.getFlag(SYSTEM_ID, CARD_FLAG);
  if (!card || (card.done ?? []).includes(id)) return;
  const { invader, target } = await resolveCard(card);
  if (!invader) {
    ui.notifications.warn("Quem invadiu não está mais na mesa.");
    return;
  }
  if (id === "alarm" && card.kind === "terminal") {
    const found = await resolveTerminal(card.regionUuid, card.behaviorId);
    if (!found) return ui.notifications.warn("O Terminal/Selo não está mais na cena.");
    await terminalAlarm({ ...found, version: card.version });
  } else if (id === "alarm") {
    if (!target) return ui.notifications.warn("O alvo não está mais na mesa.");
    await announceVoiceOfTheWorld(target, {
      kind: "warning",
      title: "Alarme",
      body: `Alguém tentou invadir ${actorDisplayName(target)}: o sistema reagiu e soou o alarme.`,
      bannerMs: 8000
    });
    floatTextOnActor(target, "Alarme!", { fill: "#ff5c5c", fontSize: 32 });
  } else if (id === "shock") {
    await dealElectricDamage(invader, { formula: SHOCK_FORMULA, label: `${card.version === "magic" ? "Retorno" : "Choque"} em ${actorDisplayName(invader)}`, rollLabel: card.version === "magic" ? "Retorno" : "Choque" });
  } else if (id === "lock") {
    const locked = await lockDevice(invader, card.hostRef, card.lockRounds);
    if (!locked) return ui.notifications.warn(`${escapeHtml(card.hostName)} não pode ser travada agora (já está danificada ou saiu da ficha).`);
  } else if (id === "short") {
    const hit = await shortCircuit(invader, card.hostRef);
    if (!hit) return ui.notifications.warn("Não deu para dar curto: a placa saiu da ficha ou \"Placas e programas\" está desligado.");
  }
  await markDone(message, id);
}

/**
 * "Virar resultado". Sucesso → falha: oferece o Desfazer uso (que desfaz o uso INTEIRO, o custo também, a única
 * máquina que existe) ou só marcar como falha; o card de falha novo traz as penalidades. Falha → sucesso: os efeitos
 * da Skill caem agora, sem cobrar de novo o custo (já foi pago), e o XP por uso conta.
 */
async function flipResult(message) {
  const card = message.getFlag(SYSTEM_ID, CARD_FLAG);
  if (!card || card.flipped) return;
  if (card.kind === "terminal" || card.kind === "ship") {
    // Terminal/Selo e Hackear de nave não têm Skill nem Desfazer uso: ver terminal.js.
    const flip = await flipSpecialCard(card);
    if (!flip.ok) return;
    await message.setFlag(SYSTEM_ID, CARD_FLAG, { ...card, flipped: true });
    const toSuccess = !card.success;
    await postInvasionCard({
      ...card,
      success: toSuccess,
      result: { ...card.result, success: toSuccess, reason: toSuccess ? "ok" : "flipped", timeLeft: toSuccess ? card.result.timeLeft : 0 },
      extraLines: flip.extraLines,
      flippedFrom: true,
      flipped: false,
      done: []
    });
    return;
  }
  const { invader, target, skill } = await resolveCard(card);
  if (!invader || !target || !skill) return ui.notifications.warn("Quem invadiu, o alvo ou a Skill saiu da mesa: não dá para virar.");
  const toSuccess = !card.success;
  if (toSuccess) {
    const { landInvasionSuccess } = await import("../skills/skill-effects.js");
    const landed = await landInvasionSuccess({ sourceActor: invader, skillId: card.skillId, subSkillIndex: card.subSkillIndex, targetActor: target });
    if (!landed) return;
  } else {
    const { undoUseById } = await import("../skills/skill-undo.js");
    const choice = card.useId
      ? await foundry.applications.api.DialogV2.wait({
          window: { title: "Virar para falha" },
          content: `<div class="nihility-device-approve"><p>Para tirar o que a Invasão aplicou em <strong>${escapeHtml(card.targetName)}</strong>, o Desfazer uso reverte o uso <em>inteiro</em>, inclusive o custo gasto. Como seguir?</p></div>`,
          buttons: [
            { action: "undo", label: "Desfazer o uso (devolve o custo)", callback: () => "undo" },
            { action: "mark", label: "Só marcar como falha", callback: () => "mark" },
            { action: "cancel", label: "Cancelar", callback: () => "cancel" }
          ],
          rejectClose: false
        })
      : "mark";
    if (!choice || choice === "cancel") return;
    if (choice === "undo") {
      const undone = await undoUseById(card.useId);
      if (!undone) ui.notifications.warn("O prazo do Desfazer uso passou (ou o uso não tem registro): a falha foi só marcada, o que já caiu continua.");
    }
  }
  await message.setFlag(SYSTEM_ID, CARD_FLAG, { ...card, flipped: true });
  const result = { ...card.result, success: toSuccess, reason: toSuccess ? "ok" : "flipped", timeLeft: toSuccess ? card.result.timeLeft : 0 };
  await postInvasionCard({ ...card, success: toSuccess, result, flippedFrom: true, flipped: false, done: [] });
}

/** Desenha os botões do Mestre num card de Invasão (hook `renderChatMessageHTML`). */
export function renderInvasionCard(message, html) {
  const card = message.getFlag(SYSTEM_ID, CARD_FLAG);
  if (!card || !game.user.isGM) return;
  const box = document.createElement("div");
  box.className = "nihility-invasion-controls";
  const row = document.createElement("div");
  row.className = "inv-row";
  const add = (parent, label, title, disabled, handler) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = label;
    button.title = title;
    button.disabled = disabled;
    button.addEventListener("click", () => handler().catch(err => reportError("A Invasão não pôde fazer isso.", err)));
    parent.appendChild(button);
  };
  if (!card.success) {
    for (const penalty of failurePenalties({ version: card.version, lockRounds: card.lockRounds, hasHost: Boolean(card.hostRef) })) {
      const used = (card.done ?? []).includes(penalty.id);
      add(row, used ? `${penalty.label} ✓` : penalty.label, penalty.title, used || card.flipped, async () => {
        if (penalty.id === "narrate") await markDone(message, "narrate");
        else await runPenalty(message, penalty.id);
      });
    }
    box.appendChild(row);
  }
  if (!card.flipped && !card.flippedFrom) {
    const flipRow = document.createElement("div");
    flipRow.className = "inv-row";
    add(flipRow, card.success ? "Virar para falha" : "Virar para sucesso", "O Mestre pode virar o resultado (o minigame roda no cliente de quem invade e não prova nada)", false, () => flipResult(message));
    box.appendChild(flipRow);
  } else if (card.flipped) {
    const note = document.createElement("small");
    note.className = "inv-note";
    note.textContent = "Resultado virado pelo Mestre.";
    box.appendChild(note);
  }
  html.appendChild(box);
}

/* ------------------------------------------------------------------ registro */

/** Ações do relay deste subsistema (registradas em core/relay-actions.js). */
export const RELAY_HANDLERS = {
  invasionResult: (payload, user) => invasionResultAsGm(payload, user)
};

/** Liga o aviso do relógio para todos e os botões do card. Chamado no `init`. */
export function registerInvasion() {
  registerTerminals();
  registerBroadcast(FLOAT_KIND, payload => showFloat(payload));
  Hooks.on("renderChatMessageHTML", (message, html) => renderInvasionCard(message, html));
}

