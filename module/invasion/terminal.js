/**
 * Invasão, lote 3 (1.129.0) — a Região Terminal (tecnológica) e a Região Selo (mágica), o lado Foundry. As contas são puras
 * (`terminal-rules.js`). Um Terminal/Selo é um COMPORTAMENTO de Região (como a Âncora e o Domínio), sem Ator novo:
 * porta = a Parede-porta do Foundry; câmera, painel, glifo = esta Região.
 *
 * Fluxo: um programa de Invasão com alvo "Terminal" ou "Os dois" escolhe um Terminal/Selo ao alcance
 * (`pickInvasionTarget`, no `useTargeted` do fluxo de uso) → `planTerminalInvasion` (antes de pagar, como no Ator) → o
 * minigame (`playInvasion`) → o relay `invasionTerminal`: o Mestre reconstrói TUDO pela cena (Região, comportamento, quem
 * invadiu, distância, dificuldade), posta o card e, no sucesso, executa o que o Terminal faz (`applyTerminalSuccess`).
 */
import { SYSTEM_ID, actorDisplayName } from "../core/config.js";
import { escapeHtml } from "../helpers/html.js";
import { reportError } from "../helpers/report.js";
import { broadcast, registerBroadcast, ownedDoc } from "../helpers/gm-relay.js";
import { RELAY_REASONS, refuse } from "../helpers/gm-relay-rules.js";
import { regionContainsPoint, tokenElevation } from "../helpers/foundry-compat.js";
import { enabledForMe } from "../combat/floating-numbers.js";
import { announceVoiceOfTheWorld } from "../core/voice-of-the-world.js";
import { casterTokenOf, pxPerUnit } from "../combat/range.js";
import { regionSegments, TRAP_BEHAVIOR } from "../environment/traps.js";
import { currentSkillUseId } from "../skills/skill-use-context.js";
import { resolveMinigame, invasionDifficulty, normalizeInvasionResult, MINIGAME_LABELS } from "./invasion-rules.js";
import { invasionProgramOf, invasionVersionOn, invaderManipulationLevel, invasionTimePercent } from "./invasion-state.js";
import {
  TERMINAL_BEHAVIOR, SELO_BEHAVIOR, TERMINAL_BEHAVIORS, DOORS_IN_REGION, DOOR_ACTIONS, LIGHT_ACTIONS, TERMINAL_MINIGAMES,
  behaviorVersion, kindLabel, normalizeTerminal, terminalMinigame, distanceToArea, terminalReachFor, terminalInReach,
  revealingDetectionRange, terminalTargetFit, terminalChoiceList, terminalVisibleTo, successPlan, doorStateFor, lightsPlan, terminalFloatText,
  alarmPlan, terminalIssues, boundsCenter, DEFAULT_TERMINAL_REACH
} from "./terminal-rules.js";

const FX_KIND = "terminalFx";
const FX_STYLE = {
  ok: { fill: "#6ee7a0", fontSize: 34 },
  fail: { fill: "#ff5c5c", fontSize: 32 },
  alarm: { fill: "#ff5c5c", fontSize: 38 }
};

/* ------------------------------------------------------------------ leitura da cena */

/** Os comportamentos Terminal/Selo ligados de uma cena: `[{key, region, behavior, type, version, cfg}]`. */
export function terminalEntries(scene) {
  const out = [];
  for (const region of scene?.regions ?? []) {
    for (const behavior of region.behaviors ?? []) {
      if (!TERMINAL_BEHAVIORS.includes(behavior.type) || behavior.disabled) continue;
      out.push({ key: `${region.id}.${behavior.id}`, region, behavior, type: behavior.type, version: behaviorVersion(behavior.type), cfg: normalizeTerminal(behavior.system) });
    }
  }
  return out;
}

/** O ponto central de uma Região (centro da caixa dos polígonos), em pixels da cena. */
export function regionCenter(region) {
  try {
    return boundsCenter((region?.polygons ?? []).map(p => p.points ?? []));
  } catch (err) {
    return null;
  }
}

/** O centro de um Token (documento ou placeable), em pixels da cena. */
function tokenCenterOf(token) {
  if (token?.center) return { x: token.center.x, y: token.center.y };
  const doc = token?.document ?? token;
  const size = Number(doc?.parent?.grid?.size) || 100;
  return { x: (Number(doc?.x) || 0) + ((Number(doc?.width) || 1) * size) / 2, y: (Number(doc?.y) || 0) + ((Number(doc?.height) || 1) * size) / 2 };
}

/** Distância (m) de um Token à área da Região (0 = dentro). */
export function tokenToRegionMeters(token, region) {
  const center = tokenCenterOf(token);
  const inside = regionContainsPoint(region, center, tokenElevation(token));
  const px = distanceToArea({ point: center, inside, segments: regionSegments(region) });
  return Number.isFinite(px) ? px / pxPerUnit(region.parent) : Infinity;
}

/** O maior alcance de detecção (Visão verdadeira / Sentir tudo) do Token. */
function detectionRangeOf(token) {
  try {
    return revealingDetectionRange(token?.document?.detectionModes ?? token?.detectionModes);
  } catch (err) {
    return 0;
  }
}

/** Os Terminais/Selos que um programa pode escolher AGORA, vistos do Token de quem invade (a cena aberta). */
export function terminalCandidatesFor(invader, { version, programTarget, skillRange = 0 }) {
  const scene = canvas?.scene;
  if (!scene || !canvas?.ready) return [];
  const token = casterTokenOf(invader);
  const entries = terminalEntries(scene).map(e => ({
    key: e.key,
    name: e.region.name || e.behavior.name,
    type: e.type,
    level: e.cfg.level,
    hidden: e.cfg.hidden,
    discovered: false,
    reach: e.cfg.reach,
    distance: token ? tokenToRegionMeters(token, e.region) : null
  }));
  // O alcance muda por Terminal (o campo dele só vale sem Habilidade com alcance); filtra um a um.
  const out = [];
  for (const e of entries) {
    const reach = terminalReachFor({ skillRange, terminalReach: e.reach });
    out.push(...terminalChoiceList({ entries: [e], version, programTarget, reach, isGM: game.user.isGM, detectionRange: token ? detectionRangeOf(token) : 0 }));
  }
  return out.sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0));
}

/* ------------------------------------------------------------------ escolher o alvo (fluxo de uso) */

/**
 * Antes de pedir um Ator: um programa de Invasão cujo alvo inclui Terminal pode escolher um Terminal/Selo ao alcance.
 * Devolve `undefined` (não se aplica: segue o fluxo de Ator), `null` (cancelou/nada ao alcance, não usa) ou
 * `{terminal: {regionUuid, behaviorId}}`.
 */
export async function pickInvasionTarget(actor, skill, mech) {
  const info = invasionProgramOf(actor, skill);
  if (!info || (info.invasion.target !== "terminal" && info.invasion.target !== "both")) return undefined;
  if (!invasionVersionOn(info.version)) return undefined; // o planInvasion recusa com o aviso de sempre
  const list = terminalCandidatesFor(actor, { version: info.version, programTarget: info.invasion.target, skillRange: Number(mech?.range) || 0 });
  const label = skill.name;
  if (!list.length) {
    if (info.invasion.target === "both") return undefined;
    ui.notifications?.warn(`${escapeHtml(label)}: nenhum ${kindLabel(info.version)} ao alcance (chegue perto de um, ou peça ao Mestre para mostrar um escondido). Nada foi gasto.`);
    return null;
  }
  const options = list.map(c => `<option value="${escapeHtml(c.key)}">${escapeHtml(c.label)}</option>`).join("");
  const actorOption = info.invasion.target === "both" ? `<option value="__actor">Um Ator (escolher a seguir)</option>` : "";
  const chosen = await foundry.applications.api.DialogV2.wait({
    window: { title: `${label} — o que invadir?` },
    content: `<div class="nihility-target-picker"><div class="form-group"><label>Alvo</label><select name="terminalKey">${options}${actorOption}</select></div></div>`,
    buttons: [
      { action: "ok", label: "Invadir", default: true, callback: (event, button, dialog) => dialog.element.querySelector("[name=terminalKey]")?.value ?? null },
      { action: "cancel", label: "Cancelar", callback: () => null }
    ],
    rejectClose: false
  });
  if (!chosen) return null;
  if (chosen === "__actor") return undefined;
  const [regionId, behaviorId] = chosen.split(".");
  const region = canvas.scene?.regions.get(regionId);
  if (!region) return null;
  return { terminal: { regionUuid: region.uuid, behaviorId } };
}

/* ------------------------------------------------------------------ planejar (antes de pagar) */

/** A dificuldade contra um Terminal/Selo: a defesa é o nível dele. */
export function terminalDifficulty({ invader, cfg, skill, subSkillIndex = null, version }) {
  const mech = subSkillIndex != null ? (skill.system.subSkills ?? [])[subSkillIndex] ?? skill.system : skill.system;
  return invasionDifficulty({
    defense: cfg.level,
    level: Number(mech?.level) || 1,
    version,
    manipulationLevel: version === "magic" ? invaderManipulationLevel(invader) : 0,
    timePercent: invasionTimePercent()
  });
}

/**
 * O plano de uma Invasão contra um Terminal/Selo (mesma forma do plano de Ator, com `terminal` no lugar do alvo).
 * @returns {{ok:false}|{ok:true, plan:object}}
 */
export function planTerminalInvasion({ sourceActor, skill, mech, label, terminal, subSkillIndex = null }) {
  const refused = text => {
    ui.notifications?.warn(`${escapeHtml(label)}: ${text}. Nada foi gasto.`);
    return { ok: false };
  };
  const info = invasionProgramOf(sourceActor, skill);
  if (!info) return refused("esta Habilidade não é de Invasão");
  if (!invasionVersionOn(info.version)) return refused(`a Invasão ${info.version === "magic" ? "mágica" : "tecnológica"} está desligada nesta mesa`);
  const region = typeof terminal?.regionUuid === "string" ? fromUuidSync(terminal.regionUuid) : null;
  const behavior = region?.behaviors?.get(terminal.behaviorId);
  if (!region || !behavior || behavior.disabled) return refused("o Terminal/Selo não está mais na cena");
  const fit = terminalTargetFit({ version: info.version, programTarget: info.invasion.target, behaviorType: behavior.type });
  if (!fit.ok) return refused(fit.reason);
  const cfg = normalizeTerminal(behavior.system);
  const token = casterTokenOf(sourceActor);
  const distance = token ? tokenToRegionMeters(token, region) : null;
  const reach = terminalReachFor({ skillRange: Number(mech?.range) || 0, terminalReach: cfg.reach });
  if (!terminalInReach(distance, reach)) return refused(`${escapeHtml(region.name)} está a ${Math.round(distance * 10) / 10} m (alcance ${Math.round(reach * 10) / 10} m)`);
  const difficulty = terminalDifficulty({ invader: sourceActor, cfg, skill, subSkillIndex, version: info.version });
  difficulty.level = Math.max(1, Number(mech?.level) || difficulty.level);
  const seed = Math.floor(Math.random() * 2147483647) + 1;
  const name = region.name || kindLabel(info.version);
  return {
    ok: true,
    plan: {
      kind: "terminal",
      version: info.version,
      difficulty,
      seed,
      minigame: resolveMinigame(terminalMinigame(cfg, info.invasion.minigame), seed),
      hostRef: info.host.id,
      hostName: info.host.name,
      label,
      skillId: skill.id,
      subSkillIndex,
      invaderUuid: sourceActor.uuid,
      invaderName: actorDisplayName(sourceActor),
      targetUuid: "",
      targetName: name,
      regionUuid: region.uuid,
      behaviorId: behavior.id,
      useId: currentSkillUseId()
    }
  };
}

/* ------------------------------------------------------------------ o que a mesa vê */

/** Sobe um texto sobre o centro da Região, neste cliente (se a cena aberta é a dela). */
function floatOnRegion(region, text, style) {
  if (!canvas?.ready || !region || !text || !enabledForMe()) return;
  if (canvas.scene?.id !== region.parent?.id) return;
  const point = regionCenter(region);
  if (!point) return;
  canvas.interface.createScrollingText(point, text, {
    anchor: CONST.TEXT_ANCHOR_POINTS.TOP,
    direction: CONST.TEXT_ANCHOR_POINTS.TOP,
    distance: 140,
    fontSize: style.fontSize,
    fill: style.fill,
    stroke: 0x000000,
    strokeThickness: 5,
    jitter: 0.2
  });
}

/** Texto sobre a Região a partir do aviso (`payload.r` = uuid da Região, `payload.k` = ok|fail|alarm, `payload.v` = tech|magic). */
export function showRegionFloat(payload) {
  const style = FX_STYLE[payload?.k];
  if (!style || typeof payload?.r !== "string") return;
  let region = null;
  try {
    region = fromUuidSync(payload.r);
  } catch (err) {
    return;
  }
  if (region?.documentName !== "Region") return;
  floatOnRegion(region, terminalFloatText(payload.v === "magic" ? "magic" : "tech", payload.k), style);
}

/** Câmera e Diário: só valem para os usuários que o aviso nomeia (`payload.u`); o resto do aviso é conferido. */
async function showFx(payload) {
  const kind = String(payload?.k ?? "");
  if (kind === "ok" || kind === "fail" || kind === "alarm") return showRegionFloat(payload);
  const users = Array.isArray(payload?.u) ? payload.u : [];
  if (!users.includes(game.user.id)) return;
  if (kind === "journal" && typeof payload.j === "string") {
    const entry = await fromUuid(payload.j).catch(() => null);
    if (entry?.documentName === "JournalEntry" && entry.testUserPermission(game.user, "OBSERVER")) entry.sheet?.render(true);
  } else if (kind === "camera" && canvas?.ready && canvas.scene?.id === payload.s) {
    const x = Number(payload.x);
    const y = Number(payload.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    await canvas.animatePan({ x, y, scale: Math.max(1, Number(canvas.stage?.scale?.x) || 1), duration: 800 });
    canvas.ping?.({ x, y });
  }
}

/** Mostra aqui e avisa os outros clientes. */
function sendFx(payload) {
  showFx(payload).catch(err => console.warn(`${SYSTEM_ID} | Terminal: aviso na tela falhou.`, err));
  broadcast(FX_KIND, payload);
}

/* ------------------------------------------------------------------ lado do Mestre: executar o sucesso */

/** Os usuários que não são Mestre e são donos do Ator (quem recebe o Diário e a câmera). */
function ownerUserIds(actor) {
  return game.users.filter(u => !u.isGM && actor?.testUserPermission(u, "OWNER")).map(u => u.id);
}

/** O nome de cada coisa ligada, para as linhas do card. */
function namesFor(scene, cfg) {
  const door = cfg.doorWall && cfg.doorWall !== DOORS_IN_REGION ? scene.walls.get(cfg.doorWall) : null;
  return {
    door: door ? "a porta ligada" : "",
    trap: scene.regions.get(cfg.trapRegion)?.name ?? "",
    journal: cfg.journal ? fromUuidSync(cfg.journal)?.name ?? "" : "",
    camera: scene.tokens.get(cfg.cameraToken)?.name ?? ""
  };
}

/** Quais portas a configuração mexe (uma Parede, ou todas as da Região). */
function doorsOf(scene, region, cfg) {
  if (!cfg.doorWall) return [];
  if (cfg.doorWall === DOORS_IN_REGION) {
    return scene.walls.filter(w => w.door > 0 && regionContainsPoint(region, { x: (w.c[0] + w.c[2]) / 2, y: (w.c[1] + w.c[3]) / 2 }, 0));
  }
  const wall = scene.walls.get(cfg.doorWall);
  return wall && wall.door > 0 ? [wall] : [];
}

/** Liga (`disabled: false`) ou desliga os comportamentos de Armadilha de uma Região da cena. Devolve quantos mexeu. */
async function setTraps(scene, regionId, disabled) {
  const region = scene.regions.get(regionId);
  if (!region) return 0;
  const updates = region.behaviors.filter(b => b.type === TRAP_BEHAVIOR && b.disabled !== disabled).map(b => ({ _id: b.id, disabled }));
  if (updates.length) await region.updateEmbeddedDocuments("RegionBehavior", updates);
  return updates.length;
}

/**
 * Executa o que o sucesso faz, lendo TUDO da cena (nunca de um payload). Devolve as linhas "rótulo → resultado" do card.
 * Cada passo falha sozinho: um Diário apagado não impede a porta de abrir.
 */
export async function applyTerminalSuccess({ region, behavior, invader }) {
  const scene = region.parent;
  const cfg = normalizeTerminal(behavior.system);
  const names = namesFor(scene, cfg);
  const lines = [];
  const step = async (id, work) => {
    try {
      const done = await work();
      if (done) lines.push(done);
    } catch (err) {
      reportError(`Terminal: o passo "${id}" falhou.`, err, { gmOnly: true });
      lines.push(["Falhou", id]);
    }
  };
  for (const s of successPlan(cfg, names)) {
    if (s.id === "door") {
      await step("porta", async () => {
        const doors = doorsOf(scene, region, cfg);
        if (!doors.length) return ["Porta", "a porta ligada não existe mais"];
        await scene.updateEmbeddedDocuments("Wall", doors.map(w => ({ _id: w.id, ds: doorStateFor(cfg.doorAction) })));
        return ["Porta", `${DOOR_ACTIONS[cfg.doorAction]}: ${doors.length} porta(s)`];
      });
    } else if (s.id === "trap") {
      await step("armadilha", async () => {
        const n = await setTraps(scene, cfg.trapRegion, true);
        return ["Armadilha", n ? `desligada (${names.trap || "Região ligada"})` : "já estava desligada (ou a Região não tem Armadilha)"];
      });
    } else if (s.id === "lights") {
      await step("luzes", async () => {
        const plan = lightsPlan(cfg.lights);
        const lights = scene.lights.filter(l => plan.scope === "scene" || regionContainsPoint(region, { x: l.x, y: l.y }, 0));
        if (lights.length) await scene.updateEmbeddedDocuments("AmbientLight", lights.map(l => ({ _id: l.id, hidden: plan.hidden })));
        return ["Luzes", `${plan.hidden ? "apagadas" : "acesas"}: ${lights.length}`];
      });
    } else if (s.id === "journal") {
      await step("diário", async () => {
        const entry = await fromUuid(cfg.journal).catch(() => null);
        if (entry?.documentName !== "JournalEntry") return ["Diário", "o Diário ligado não existe mais"];
        const users = ownerUserIds(invader);
        const observer = CONST.DOCUMENT_OWNERSHIP_LEVELS.OBSERVER;
        const update = {};
        for (const id of users) {
          const current = entry.ownership?.[id] ?? entry.ownership?.default ?? 0;
          if (current < observer) update[`ownership.${id}`] = observer;
        }
        if (Object.keys(update).length) await entry.update(update);
        sendFx({ k: "journal", u: users, j: entry.uuid });
        return ["Diário", `${entry.name} mostrado a ${users.length} jogador(es)`];
      });
    } else if (s.id === "camera") {
      await step("câmera", async () => {
        const token = scene.tokens.get(cfg.cameraToken);
        if (!token) return ["Câmera", "o Token da câmera não existe mais"];
        const c = tokenCenterOf(token);
        sendFx({ k: "camera", u: ownerUserIds(invader), s: scene.id, x: Math.round(c.x), y: Math.round(c.y) });
        return ["Câmera", `a tela de quem invade vai para ${token.name}`];
      });
    } else if (s.id === "note") {
      lines.push(["Nota do Mestre", cfg.note]);
    }
  }
  return lines;
}

/** O alarme do Terminal/Selo (falha): aviso na tela para todos, texto flutuante e a Armadilha ligada armada. */
export async function terminalAlarm({ region, behavior, version }) {
  const scene = region.parent;
  const cfg = normalizeTerminal(behavior.system);
  const plan = alarmPlan(cfg, { name: region.name, version });
  const everyone = game.users.filter(u => u.active).map(u => u.id);
  await announceVoiceOfTheWorld(null, { kind: "warning", title: "Alarme", body: plan.text, whisper: everyone, bannerMs: 8000 });
  sendFx({ k: "alarm", r: region.uuid, v: version });
  if (plan.trapRegion) await setTraps(scene, plan.trapRegion, false);
}

/** Resolve `{region, behavior}` de um card/relay (null se saiu da cena). */
export async function resolveTerminal(regionUuid, behaviorId) {
  const region = typeof regionUuid === "string" && regionUuid ? await fromUuid(regionUuid).catch(() => null) : null;
  if (region?.documentName !== "Region") return null;
  const behavior = region.behaviors.get(String(behaviorId ?? ""));
  return behavior && TERMINAL_BEHAVIORS.includes(behavior.type) ? { region, behavior } : null;
}

/** O relay `invasionTerminal`: o Mestre refaz tudo pela cena, posta o card e executa o sucesso. */
async function terminalResultAsGm(payload, user) {
  const invader = await ownedDoc(payload?.invaderUuid, user);
  if (!invader) return refuse(RELAY_REASONS.invalid);
  const found = await resolveTerminal(payload?.regionUuid, payload?.behaviorId);
  if (!found || found.behavior.disabled) return refuse(RELAY_REASONS.invalid);
  const { region, behavior } = found;
  const skill = invader.items.get(String(payload.skillId ?? ""));
  const subSkillIndex = Number.isInteger(payload.subSkillIndex) ? payload.subSkillIndex : null;
  const info = skill ? invasionProgramOf(invader, skill) : null;
  if (!info) return refuse(RELAY_REASONS.invalid);
  const fit = terminalTargetFit({ version: info.version, programTarget: info.invasion.target, behaviorType: behavior.type });
  if (!fit.ok) return refuse(fit.reason);
  const cfg = normalizeTerminal(behavior.system);
  const scene = region.parent;
  // O alcance também é conferido aqui, pelo Token do Ator NA cena da Região (quem invade pode ter mentido sobre a distância).
  const tokenDoc = scene.tokens.find(t => t.actorId === invader.id || t.actor?.uuid === invader.uuid);
  if (tokenDoc) {
    const mech = subSkillIndex != null ? (skill.system.subSkills ?? [])[subSkillIndex] ?? skill.system : skill.system;
    const reach = terminalReachFor({ skillRange: Number(mech?.range) || 0, terminalReach: cfg.reach });
    // Tolerância de 1 m: o Token pode ter andado entre o minigame e o resultado.
    const distance = tokenToRegionMeters(tokenDoc, region);
    if (!terminalInReach(distance, reach + 1)) return refuse("quem invade está longe demais do alvo");
    // Escondido (sessão 18): a lista do cliente já o tira, mas o pedido pode ser forjado; o Mestre confere de novo.
    if (!terminalVisibleTo({ hidden: cfg.hidden, isGM: Boolean(user?.isGM), detectionRange: detectionRangeOf(tokenDoc.object ?? tokenDoc), distance })) return refuse("quem invade não enxerga este Selo/Terminal escondido");
  } else if (cfg.hidden && !user?.isGM) {
    return refuse("quem invade não enxerga este Selo/Terminal escondido");
  }
  const difficulty = terminalDifficulty({ invader, cfg, skill, subSkillIndex, version: info.version });
  const result = normalizeInvasionResult(payload.result, difficulty);
  const { cardData, postInvasionCard } = await import("./invasion.js");
  const name = region.name || kindLabel(info.version);
  const extra = { kind: "terminal", regionUuid: region.uuid, behaviorId: behavior.id, targetUuid: "", targetName: name, extraLines: [] };
  if (result.success) extra.extraLines = await applyTerminalSuccess({ region, behavior, invader });
  sendFx({ k: result.success ? "ok" : "fail", r: region.uuid, v: info.version });
  await postInvasionCard(cardData({ invader, skill, subSkillIndex, version: info.version, hostRef: info.host.id, hostName: info.host.name, difficulty, result, useId: String(payload.useId ?? ""), minigame: result.minigame, extra }));
}

/**
 * "Virar resultado" de um card de Terminal ou de Hackear de nave. Falha → sucesso: o Terminal executa o que faz agora; o
 * Hackear vira o card de pedido de sempre. Sucesso → falha: só marca (o que já aconteceu continua; não há Desfazer).
 * Devolve `{ok, extraLines}` (ok = pode virar).
 */
export async function flipSpecialCard(card) {
  if (card.success) return { ok: true, extraLines: [["Virado para falha", "o que o sucesso já fez continua; desfaça à mão se precisar"]] };
  if (card.kind === "terminal") {
    const found = await resolveTerminal(card.regionUuid, card.behaviorId);
    const invader = await fromUuid(card.invaderUuid);
    if (!found || !invader) {
      ui.notifications.warn("O Terminal/Selo ou quem invadiu saiu da mesa: não dá para virar.");
      return { ok: false, extraLines: [] };
    }
    sendFx({ k: "ok", r: found.region.uuid, v: card.version });
    return { ok: true, extraLines: await applyTerminalSuccess({ region: found.region, behavior: found.behavior, invader }) };
  }
  if (card.kind === "ship") {
    const { postRequestCard } = await import("../starship/boarding.js");
    await postRequestCard({ kind: "hack", hostUuid: card.targetUuid, moduleId: card.moduleId, actorUuid: card.invaderUuid });
    return { ok: true, extraLines: [["Hackear", "o pedido foi ao Mestre (card de aprovação)"]] };
  }
  return { ok: false, extraLines: [] };
}

/* ------------------------------------------------------------------ Comportamento de Região */

const MINIGAME_CHOICES = { program: "O do programa de quem invade", ...Object.fromEntries(TERMINAL_MINIGAMES.filter(m => m !== "program").map(m => [m, MINIGAME_LABELS[m]])) };

function defineBehavior(version) {
  const { fields } = foundry.data;
  const Base = foundry.data.regionBehaviors.RegionBehaviorType;
  const magic = version === "magic";
  const kind = kindLabel(version);
  return class TerminalRegionBehavior extends Base {
    static defineSchema() {
      return {
        level: new fields.NumberField({
          required: true, nullable: false, integer: true, min: 0, initial: 1,
          label: magic ? "Proteção arcana" : "Firewall",
          hint: `A defesa deste ${kind}. Contra o nível da Habilidade de quem invade: igual é o minigame "médio".`
        }),
        minigame: new fields.StringField({
          required: true, initial: "program", choices: MINIGAME_CHOICES,
          label: "Minigame", hint: "O do programa de quem invade, um jogo fixo, ou o Sorteado."
        }),
        hidden: new fields.BooleanField({
          initial: false, label: "Escondido",
          hint: `Não aparece na lista de alvos, a não ser para o Mestre ou para quem tem Visão verdadeira ou Sentir tudo ao alcance. Deixe também a visibilidade da Região só para o Mestre.`
        }),
        reach: new fields.NumberField({
          required: true, nullable: false, min: 0, initial: DEFAULT_TERMINAL_REACH,
          label: "Quem pode tentar (m)", hint: "Até onde alguém tenta, medido da borda da Região. Vale só quando a Habilidade não tem alcance próprio; com alcance, vale o dela."
        }),
        doorWall: new fields.StringField({ blank: true, initial: "", label: "Porta ligada", hint: "A Parede-porta que o sucesso mexe, ou todas as portas dentro da Região." }),
        doorAction: new fields.StringField({ initial: "open", choices: DOOR_ACTIONS, label: "O que fazer com a porta" }),
        trapRegion: new fields.StringField({ blank: true, initial: "", label: "Desligar a Armadilha", hint: "Uma Região da cena com comportamento de Armadilha (Armadilhas de Região)." }),
        lights: new fields.StringField({ blank: true, initial: "", choices: LIGHT_ACTIONS, label: "Luzes" }),
        journal: new fields.StringField({ blank: true, initial: "", label: "Mostrar o Diário", hint: "O Diário passa a ser visível (Observador) para os donos de quem invadiu e abre na tela deles." }),
        cameraToken: new fields.StringField({ blank: true, initial: "", label: "Câmera", hint: "Um Token da cena: a tela de quem invade vai até ele (a câmera) e dá um ping nele." }),
        note: new fields.StringField({ blank: true, initial: "", label: "Nota do Mestre", hint: "Aparece só no card do Mestre. Nada acontece sozinho." }),
        alarmText: new fields.StringField({ blank: true, initial: "", label: "Texto do alarme", hint: "O aviso na tela quando o Mestre dispara o alarme depois de uma falha. Vazio = um texto padrão." }),
        alarmTrapRegion: new fields.StringField({ blank: true, initial: "", label: "Armadilha do alarme", hint: "Opcional: uma Região com Armadilha que o alarme arma (liga)." })
      };
    }

    static events = {};
  };
}

/** Troca um campo de texto por uma lista (as escolhas vêm da cena). Mantém o valor atual, mesmo que tenha sumido. */
function replaceWithSelect(root, field, options, current, emptyLabel) {
  const input = root.querySelector(`[name="system.${field}"]`);
  if (!input || input.tagName === "SELECT") return;
  const select = document.createElement("select");
  select.name = input.name;
  const list = [{ value: "", label: emptyLabel }, ...options];
  if (current && !list.some(o => o.value === current)) list.push({ value: current, label: `(não existe mais) ${current}` });
  for (const o of list) {
    const option = document.createElement("option");
    option.value = o.value;
    option.textContent = o.label;
    option.selected = o.value === current;
    select.appendChild(option);
  }
  input.replaceWith(select);
}

/** Na ficha do comportamento: as escolhas da cena (portas, Regiões com Armadilha, Diários, Tokens). */
function enhanceConfig(app, html) {
  const behavior = app.document ?? app.behavior;
  if (!TERMINAL_BEHAVIORS.includes(behavior?.type)) return;
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!root) return;
  const scene = behavior.parent?.parent ?? canvas?.scene;
  const cfg = normalizeTerminal(behavior.system);
  const doors = (scene?.walls?.filter(w => w.door > 0) ?? []).map(w => ({ value: w.id, label: `Porta ${w.id.slice(0, 4)} (${Math.round(w.c[0])}, ${Math.round(w.c[1])})${w.door === 2 ? " · secreta" : ""}` }));
  const trapRegions = (scene?.regions?.filter(r => r.behaviors.some(b => b.type === TRAP_BEHAVIOR)) ?? []).map(r => ({ value: r.id, label: r.name }));
  replaceWithSelect(root, "doorWall", [{ value: DOORS_IN_REGION, label: "Todas as portas dentro da Região" }, ...doors], cfg.doorWall, "— nenhuma —");
  replaceWithSelect(root, "trapRegion", trapRegions, cfg.trapRegion, "— nenhuma —");
  replaceWithSelect(root, "alarmTrapRegion", trapRegions, cfg.alarmTrapRegion, "— nenhuma —");
  replaceWithSelect(root, "cameraToken", (scene?.tokens?.contents ?? []).map(t => ({ value: t.id, label: t.name })), cfg.cameraToken, "— nenhuma —");
  replaceWithSelect(root, "journal", (game.journal?.contents ?? []).map(j => ({ value: j.uuid, label: j.name })), cfg.journal, "— nenhum —");
}

/* ------------------------------------------------------------------ Validar Mundo */

/** Problemas dos Terminais/Selos de uma cena, para o Validar Mundo: `[{uuid, name, kind, where, message}]` (um por problema). */
export function sceneTerminalIssues(scene) {
  const out = [];
  const facts = {
    walls: new Set(scene.walls.map(w => w.id)),
    doors: new Set(scene.walls.filter(w => w.door > 0).map(w => w.id)),
    regions: new Set(scene.regions.map(r => r.id)),
    trapRegions: new Set(scene.regions.filter(r => r.behaviors.some(b => b.type === TRAP_BEHAVIOR)).map(r => r.id)),
    tokens: new Set(scene.tokens.map(t => t.id))
  };
  for (const region of scene.regions) {
    for (const behavior of region.behaviors) {
      if (!TERMINAL_BEHAVIORS.includes(behavior.type)) continue;
      const cfg = normalizeTerminal(behavior.system);
      let journalOk = null;
      if (cfg.journal) {
        try {
          journalOk = Boolean(fromUuidSync(cfg.journal));
        } catch (err) {
          journalOk = null;
        }
      }
      for (const message of terminalIssues(cfg, { ...facts, journalOk })) out.push({ uuid: region.uuid, name: `${scene.name} › ${region.name}`, kind: kindLabel(behaviorVersion(behavior.type)), where: kindLabel(behaviorVersion(behavior.type)), message });
    }
  }
  return out;
}

/* ------------------------------------------------------------------ registro */

/** Ações do relay deste subsistema (registradas em core/relay-actions.js). */
export const RELAY_HANDLERS = {
  invasionTerminal: (payload, user) => terminalResultAsGm(payload, user)
};

/** Registra os dois comportamentos de Região e a escuta dos avisos (no `init`). */
export function registerTerminals() {
  if (foundry.data?.regionBehaviors?.RegionBehaviorType && CONFIG.RegionBehavior) {
    CONFIG.RegionBehavior.dataModels[TERMINAL_BEHAVIOR] = defineBehavior("tech");
    CONFIG.RegionBehavior.dataModels[SELO_BEHAVIOR] = defineBehavior("magic");
    CONFIG.RegionBehavior.typeIcons ??= {};
    CONFIG.RegionBehavior.typeIcons[TERMINAL_BEHAVIOR] = "fa-solid fa-terminal";
    CONFIG.RegionBehavior.typeIcons[SELO_BEHAVIOR] = "fa-solid fa-wand-sparkles";
  }
  registerBroadcast(FX_KIND, payload => showFx(payload));
  Hooks.on("renderRegionBehaviorConfig", enhanceConfig);
}
