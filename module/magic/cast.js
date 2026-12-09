/**
 * Magia, Lote 4b: lançar um circuito. Ver `docs/claude/magia.md`, "Lote 4b".
 *
 * COMO PLUGA NO FLUXO ÚNICO. Um circuito não tem fluxo de uso próprio: `castCircuit` compila o grafo (`circuit-compiler.js`)
 * e grava a mecânica numa Skill ESCONDIDA do Ator (Item `skill` com `isItemGranted` e a marca `flags.<sistema>.circuit`; a
 * ficha não a lista), uma por circuito do grimório, refeita só quando a mecânica muda. Depois chama `useSkillFlow`: alvo,
 * área, Estrutura, Zona, Mana variável (Infundir), Antimagia, Supressão, Recarga, Ativa ("Enquanto"), Desfazer uso e a
 * Mente saem de graça, do mesmo código das Skills. Um Item avulso na memória não serve: o fluxo grava na Skill (Ativa,
 * Recarga), o Mestre re-lê a Skill por uuid nos relays de efeito e o Desfazer fotografa pelo uuid.
 *
 * O que é só do circuito entra por DOIS pontos de `skill-effects.js`: `skillStrainWeight` (a Mente pesa a complexidade
 * inteira) e `circuitLaunchStep`, que chama `afterCircuitPaid` DEPOIS de pagar: o card do lançamento (o círculo para todos,
 * a tradução num sussurro só ao Mestre), o círculo no mapa e, com erro em execução, a retenção dos efeitos num card do
 * Mestre (Falha, Sai torto, Explode).
 */
import { isWeaponEnchantment } from "./weapon-enchantment-rules.js";
import { promptWeaponEnchantment } from "./weapon-enchantment.js";
import { SYSTEM_ID, NIHILITY, isMagicCircuitsEnabled, getManaInvestConfig, getEnergyLabelForActor, actorDisplayName, actorToken } from "../core/config.js";
import { escapeHtml } from "../helpers/html.js";
import { reportError } from "../helpers/report.js";
import { broadcast, registerBroadcast, runAsGm, ownedDoc } from "../helpers/gm-relay.js";
import { RELAY_REASONS, refuse } from "../helpers/gm-relay-rules.js";
import { publicRollModeOption } from "../helpers/foundry-compat.js";
import { pickTargetActor } from "../helpers/target-picker.js";
import { showVoiceBanner } from "../core/voice-banner.js";
import { useSkillFlow } from "../skills/skill-use-flow.js";
import { landHeldCast } from "../skills/skill-effects.js";
import { damageApplyFlags } from "../combat/damage-apply.js";
import { validateCircuit } from "./circuit-validator.js";
import { circleSpec } from "./circle-spec.js";
import { circleSvg } from "./magic-svg.js";
import { circuitFingerprint, sanitizeCircuit } from "./grimoire-rules.js";
import { affinityGmText, affinityLineCardData } from "./element-affinity.js";
import { getRuneCatalog, approvalOf, translateCircuit, circuitContext } from "./magic-world.js";
import {
  CIRCUIT_FLAG,
  CIRCLE_MAP_MS,
  SEVERITY_BANDS,
  HOLD_OUTCOMES,
  castDecision,
  circuitKey,
  circuitSkillData,
  executionError,
  explosionDamage,
  gmLaunchLines,
  infuseLimits,
  isCircuitSkill,
  packHeldOptions,
  severityBand,
  unpackHeldOptions
} from "./cast-rules.js";

const LAUNCH_FLAG = "circuitLaunch";
const HOLD_FLAG = "circuitHold";
const MAP_KIND = "circuitCircle";

const gmIds = () => game.users.filter(u => u.isGM).map(u => u.id);

/* --------------------------------------------------------------------------------------- a Skill escondida */

/** A Skill escondida de uma chave, se o Ator já a tem. */
function hiddenSkillOf(actor, key) {
  return actor.items.find(i => i.type === "skill" && i.flags?.[SYSTEM_ID]?.[CIRCUIT_FLAG]?.key === key) ?? null;
}

/**
 * Garante a Skill escondida deste circuito, com a mecânica de agora. Mesma assinatura: reaproveita. Mudou: apaga e cria de
 * novo (Recarga e estado voltam ao zero; um circuito mudado é um circuito novo). Devolve a Skill, ou null se a Skill antiga
 * ainda está ligada (uma "Enquanto" não se troca ligada).
 */
async function syncCircuitSkill(actor, data) {
  const key = data.flags[SYSTEM_ID][CIRCUIT_FLAG].key;
  const existing = hiddenSkillOf(actor, key);
  if (existing && existing.flags?.[SYSTEM_ID]?.[CIRCUIT_FLAG]?.sig === data.flags[SYSTEM_ID][CIRCUIT_FLAG].sig) return existing;
  if (existing?.system?.active) {
    ui.notifications.warn(`${existing.name} está ligada. Desligue a magia (lance-a de novo) antes de lançar a versão nova.`);
    return null;
  }
  if (existing) await actor.deleteEmbeddedDocuments("Item", [existing.id]);
  const [created] = await actor.createEmbeddedDocuments("Item", [data]);
  return created ?? null;
}

/* ------------------------------------------------------------------------------------------------ lançar */

/**
 * O que o campo "Infundir" do editor precisa saber deste circuito: o custo compilado e os limites.
 * `null` quando o circuito não compila ou não tem custo.
 */
export function circuitInfuseInfo(actor, circuit) {
  try {
    const clean = sanitizeCircuit(circuit);
    if (!clean) return null;
    const validation = validateCircuit(clean, getRuneCatalog(), circuitContext(actor, { forGm: true }));
    const cost = Number(validation.compiled.mechanic.cost) || 0;
    const energy = actor.system?.attributes?.energy ?? {};
    const limits = infuseLimits({ cost, minPercent: getManaInvestConfig().minPercent, current: Number(energy.value) || 0, max: Number(energy.max) || 0 });
    return limits.ok ? { ...limits, energyLabel: getEnergyLabelForActor(actor) } : null;
  } catch (err) {
    return null;
  }
}

/**
 * Lança um circuito de `actor`. Só se a impressão está APROVADA (execução otimista: lança na hora, o Mestre recebe a
 * tradução); o Mestre lança sempre (modo de teste, e `free` lança sem custo). `infuse` é a Mana a infundir já escolhida
 * (vazio: o diálogo de sempre pergunta). Devolve se o fluxo chegou a rodar.
 */
export async function castCircuit(actor, { circuit, name = "", description = "", entryUid = "", infuse = null, free = false } = {}) {
  try {
    if (!isMagicCircuitsEnabled()) {
      ui.notifications.warn("Os circuitos mágicos estão desligados neste mundo.");
      return false;
    }
    if (!actor || actor.type !== "character" || !actor.isOwner) {
      ui.notifications.warn("Só quem é dono de um Personagem lança um circuito.");
      return false;
    }
    const clean = sanitizeCircuit(circuit);
    if (!clean) {
      ui.notifications.warn("Este circuito não está completo (falta a Ignição).");
      return false;
    }
    const isGm = Boolean(game.user?.isGM);
    const decision = castDecision({ status: approvalOf(clean).status, isGm, free });
    if (!decision.ok) {
      ui.notifications.warn(decision.reason);
      return false;
    }

    if (isWeaponEnchantment(clean)) return await promptWeaponEnchantment(actor, clean, name, infuse);
    const catalog = getRuneCatalog();
    const validation = validateCircuit(clean, catalog, circuitContext(actor, { forGm: true }));
    const fingerprint = circuitFingerprint(clean);
    const title = String(name || clean.name || "Circuito").trim() || "Circuito";
    const data = circuitSkillData({
      systemId: SYSTEM_ID,
      name: title,
      description,
      mechanic: validation.compiled.mechanic,
      circuit: clean,
      key: circuitKey({ entryUid, fingerprint }),
      fingerprint,
      complexity: validation.complexity.total,
      errors: validation.errors.map(e => e.message),
      free: decision.free
    });
    const skill = await syncCircuitSkill(actor, data);
    if (!skill) return false;
    await useSkillFlow(actor, skill.id, {
      event: null,
      pickTarget: () => pickTargetActor({ self: actor, title: "Escolher Alvo", confirmLabel: "Lançar", preferMap: true }),
      manaInvested: decision.free ? null : infuse
    });
    return true;
  } catch (err) {
    reportError("Não deu para lançar o circuito.", err);
    return false;
  }
}

/** Lança um circuito guardado no grimório (Magia, Grimório). */
export async function castGrimoireEntry(actor, entry, options = {}) {
  if (!entry) return false;
  return castCircuit(actor, { circuit: entry.circuit, name: entry.name, description: entry.description, entryUid: entry.uid, ...options });
}

/* ----------------------------------------------------------------------- depois de pagar (chamado pelo fluxo) */

/**
 * Chamado por `skill-effects.js` (`circuitLaunchStep`) DEPOIS de pagar o custo. Posta o card do lançamento e mostra o círculo
 * no mapa. Devolve `true` quando o uso fica RETIDO (erro em execução): os efeitos não caem até o Mestre decidir.
 */
export async function afterCircuitPaid({ ctx, mech, meta }) {
  const actor = ctx.sourceActor;
  const graph = sanitizeCircuit(meta.graph);
  const load = ctx.mindResult ? ctx.mindResult.load : undefined;
  const exec = executionError({ errors: meta.errors ?? [], load });
  const label = ctx.label;
  try {
    if (graph) {
      await postLaunchCard(actor, graph, label, ctx.options);
      showCircleOnMap(actor, graph, { announce: true });
    }
    const view = graph ? translateCircuit(graph, actor, getRuneCatalog(), { forGm: true }) : null;
    const lines = gmLaunchLines({
      sentence: view?.sentence,
      complexity: meta.complexity,
      infused: ctx.paidFull ?? ctx.paid,
      affinity: affinityGmText(ctx.affinity),
      load,
      strain: ctx.mindResult?.gain,
      approval: meta.free ? "Teste do Mestre" : approvalOf(graph ?? {}).label,
      cost: Number(mech.cost) || 0,
      free: meta.free,
      errors: exec.reasons,
      energy: getEnergyLabelForActor(actor)
    });
    if (!exec.error) {
      await postTranslation(actor, label, lines);
      return false;
    }
    await postHoldCard(actor, ctx, mech, label, lines, exec);
    if (actor.isOwner && !game.user.isGM) showVoiceBanner({ label: "Magia", body: `${actor.name}: algo na magia escapou do seu controle.`, key: `circuit-${actor.uuid}` });
    return true;
  } catch (err) {
    // Um erro nos cards nunca derruba o uso: o custo já foi pago e os efeitos caem como numa Skill comum.
    reportError("O card do lançamento não saiu.", err, { notify: false });
    return false;
  }
}

/* ------------------------------------------------------------------------------------------- os cards */

function targetText(options = {}) {
  if (options.targetActor) return ` · em ${escapeHtml(options.targetActor.name)}`;
  const n = options.targetActors?.length ?? 0;
  return n ? ` · em ${n} alvo${n === 1 ? "" : "s"}` : "";
}

/** O card público: o círculo, quem lança e o nome. O que a magia faz por dentro não vem aqui. */
async function postLaunchCard(actor, graph, label, options) {
  const who = escapeHtml(actorDisplayName(actor));
  return ChatMessage.create({
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<div class="nihility-launch-card"><div class="lc-head"><b>${who}</b> lança um circuito</div><div class="lc-name">${escapeHtml(label)}${targetText(options)}</div><div class="lc-circle" data-circle></div></div>`,
    flags: { [SYSTEM_ID]: { [LAUNCH_FLAG]: { graph, name: label } } }
  });
}

function linesHtml(lines) {
  return lines.map(l => `<div class="lc-row"><span class="lc-k">${escapeHtml(l.key)}</span><span class="lc-v">${escapeHtml(l.text)}</span></div>`).join("");
}

/** A tradução: um sussurro SÓ ao Mestre (o texto não vai no card público, nem escondido por CSS). */
async function postTranslation(actor, label, lines) {
  // Sessão 20: criado no cliente do jogador, o sussurro aparecia para ele (o autor sempre vê o próprio sussurro).
  // Quem não é Mestre pede ao Mestre designado que crie o card.
  if (!game.user.isGM) return runAsGm("circuitGmCard", { kind: "translation", actorUuid: actor.uuid, label, lines });
  return ChatMessage.create(translationData(actor, label, lines));
}

function translationData(actor, label, lines) {
  return {
    speaker: ChatMessage.getSpeaker({ actor }),
    whisper: gmIds(),
    content: `<div class="nihility-launch-gm"><div class="lc-gm-title">Só o Mestre · o que esta magia é</div><div class="lc-gm-name">${escapeHtml(label)}</div>${linesHtml(lines)}</div>`
  };
}

/** Linhas vindas do relay: só texto, com tamanho limitado (o `linesHtml` escapa). */
function cleanLines(lines) {
  return (Array.isArray(lines) ? lines : []).slice(0, 20).map(l => ({ key: String(l?.key ?? "").slice(0, 40), text: String(l?.text ?? "").slice(0, 600) }));
}

/** O card de erro em execução (prancha 4): o que está errado, o que compilou e as três saídas. Sussurrado ao Mestre. */
async function postHoldCard(actor, ctx, mech, label, lines, exec) {
  const hold = {
    actorUuid: actor.uuid,
    skillId: ctx.skill.id,
    name: label,
    mech: JSON.parse(JSON.stringify(mech)),
    options: packHeldOptions(ctx.options),
    paid: ctx.paid ?? 0,
    reasons: exec.reasons
  };
  if (!game.user.isGM) return runAsGm("circuitGmCard", { kind: "hold", actorUuid: actor.uuid, label, lines, hold });
  return ChatMessage.create(holdData(actor, label, lines, hold));
}

function holdData(actor, label, lines, hold) {
  const who = escapeHtml(actorDisplayName(actor));
  const reasons = hold.reasons.map(r => `<li>${escapeHtml(r)}</li>`).join("");
  const rest = lines.filter(l => l.key === "Faz" || l.key === "Neste uso");
  return {
    speaker: ChatMessage.getSpeaker({ actor }),
    whisper: gmIds(),
    content: `<div class="nihility-launch-gm nihility-hold-card"><div class="lc-gm-title">Erro em execução: ${escapeHtml(label)}</div><div class="lc-gm-name">${who} · só para o Mestre</div><div class="lc-err"><b>O que está errado</b><ul>${reasons}</ul></div>${linesHtml(rest)}<div class="hc-actions" data-actions></div><small class="hc-hint">O jogador não vê este card: ele só sente a dor de cabeça. Os efeitos ficam retidos até você escolher.</small></div>`,
    flags: {
      [SYSTEM_ID]: {
        [HOLD_FLAG]: { ...hold, severity: null, outcome: "" }
      }
    }
  };
}

/** Desenha o círculo nos cards públicos e os botões no card de erro (hook `renderChatMessageHTML`). */
function renderCards(message, html) {
  const launch = message.getFlag(SYSTEM_ID, LAUNCH_FLAG);
  if (launch?.graph) {
    try {
      const slot = html.querySelector("[data-circle]");
      if (slot) {
        const catalog = getRuneCatalog();
        slot.innerHTML = circleSvg(circleSpec(launch.graph, catalog), catalog, { size: 150 });
      }
    } catch (err) {
      console.warn(`${SYSTEM_ID} | O círculo do lançamento não pôde ser desenhado.`, err);
    }
  }
  const hold = message.getFlag(SYSTEM_ID, HOLD_FLAG);
  if (hold) renderHoldActions(message, html, hold);
}

function renderHoldActions(message, html, hold) {
  const box = html.querySelector("[data-actions]");
  if (!box) return;
  if (!game.user.isGM) {
    box.remove();
    return;
  }
  const add = (label, tone, title, onClick, disabled = false) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `hc-btn ${tone}`;
    button.textContent = label;
    button.title = title;
    button.disabled = disabled;
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await onClick();
      } catch (err) {
        reportError("Não deu para resolver o erro de execução.", err);
        button.disabled = false;
      }
    });
    box.append(button);
  };
  if (hold.outcome) {
    const done = document.createElement("span");
    done.className = "hc-done";
    done.textContent = `✓ ${HOLD_OUTCOMES[hold.outcome]?.done ?? "Resolvido"}`;
    box.append(done);
    return;
  }
  if (hold.severity) {
    const info = document.createElement("div");
    info.className = "hc-sev";
    info.textContent = `d100 = ${hold.severity.total} · ${hold.severity.label}: sugerido ${hold.severity.outcome}`;
    box.append(info);
  } else {
    add("Rolar d100 (gravidade)", "sev", "Rola um d100 público e sugere a saída. Você escolhe.", () => rollSeverity(message));
  }
  const suggested = hold.severity?.id;
  for (const band of SEVERITY_BANDS) {
    const outcome = HOLD_OUTCOMES[band.id];
    add(outcome.label, `${band.id}${suggested === band.id ? " suggested" : ""}`, band.hint, () => decideHold(message, band.id));
  }
}

/* ----------------------------------------------------------------------------------- as saídas do Mestre */

async function rollSeverity(message) {
  const hold = message.getFlag(SYSTEM_ID, HOLD_FLAG);
  if (!hold || hold.outcome) return;
  const actor = await fromUuid(hold.actorUuid);
  const roll = await new Roll("1d100").evaluate();
  await roll.toMessage({ speaker: ChatMessage.getSpeaker({ actor }), flavor: `Gravidade do erro de <strong>${escapeHtml(hold.name)}</strong> (só o Mestre decide o que fazer)` }, publicRollModeOption());
  const band = severityBand(roll.total);
  await message.setFlag(SYSTEM_ID, HOLD_FLAG, { ...hold, severity: { total: roll.total, id: band.id, label: band.label, outcome: band.outcome } });
}

/** Falha, Sai torto ou Explode. Grava a saída no card (uma vez só). */
export async function decideHold(message, outcome) {
  if (!game.user.isGM) return;
  const hold = message.getFlag(SYSTEM_ID, HOLD_FLAG);
  if (!hold || hold.outcome || !HOLD_OUTCOMES[outcome]) return;
  const actor = await fromUuid(hold.actorUuid);
  if (!actor) {
    ui.notifications.warn("O Ator que lançou não existe mais.");
    return;
  }
  const name = escapeHtml(hold.name);
  const who = escapeHtml(actorDisplayName(actor));
  if (outcome === "fail") {
    await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: `<p>A magia <strong>${name}</strong> de <strong>${who}</strong> se desfaz antes de sair. A Mana investida se perdeu.</p>` });
  } else if (outcome === "twisted") {
    await ChatMessage.create({ speaker: ChatMessage.getSpeaker({ actor }), content: `<p>A magia <strong>${name}</strong> de <strong>${who}</strong> sai <em>torta</em>: o que compilou acontece; o Mestre descreve o resto.</p>` });
    const options = unpackHeldOptions(hold.options, uuid => {
      try {
        const doc = fromUuidSync(uuid);
        return doc?.documentName === "Actor" ? doc : null;
      } catch (err) {
        return null;
      }
    });
    await landHeldCast({ sourceActor: actor, skillId: hold.skillId, mech: hold.mech, options });
  } else {
    const amount = explosionDamage(hold.paid);
    await ChatMessage.create({
      speaker: ChatMessage.getSpeaker({ actor }),
      content: `<p>A magia <strong>${name}</strong> <strong>explode</strong> em <strong>${who}</strong>: ${amount} de dano (a Mana investida, Dano Absoluto). Use Aplicar e Desfazer do card.</p>`,
      flags: damageApplyFlags(actor, amount, { absolute: true, label: `Explosão de ${hold.name}` })
    });
  }
  await message.setFlag(SYSTEM_ID, HOLD_FLAG, { ...hold, outcome });
}

/* ------------------------------------------------------------------------------------- o círculo no mapa */

/**
 * O círculo sob o Token de quem lança, por alguns segundos, em todo cliente que ENXERGA o Token (a visibilidade é
 * conferida a cada lançamento, não a cada quadro). Nada é salvo. `announce` também avisa os outros clientes.
 */
export function showCircleOnMap(actor, graph, { announce = false } = {}) {
  try {
    if (!canvas?.ready || !canvas.scene) return;
    const token = actorToken(actor, canvas.tokens?.controlled ?? []);
    if (!token) return;
    drawCircle(token, graph);
    if (announce) broadcast(MAP_KIND, { sceneId: canvas.scene.id, tokenId: token.id, circuit: graph });
  } catch (err) {
    console.warn(`${SYSTEM_ID} | O círculo não pôde aparecer no mapa.`, err);
  }
}

function onCircleBroadcast(payload) {
  try {
    if (!canvas?.ready || canvas.scene?.id !== payload?.sceneId) return;
    const token = canvas.tokens?.get(String(payload.tokenId ?? ""));
    const graph = sanitizeCircuit(payload?.circuit);
    if (token && graph) drawCircle(token, graph);
  } catch (err) {
    console.warn(`${SYSTEM_ID} | O círculo de outro lançamento não pôde aparecer.`, err);
  }
}

function circleOnMapEnabled() {
  try {
    return isMagicCircuitsEnabled() && game.settings.get(SYSTEM_ID, NIHILITY.SETTINGS.magicCircleOnMap) !== false;
  } catch (err) {
    return true;
  }
}

/** Desenha e some. Só se este usuário enxerga o Token agora (o Mestre sempre enxerga). */
function drawCircle(token, graph) {
  if (!circleOnMapEnabled() || token.destroyed || (!game.user.isGM && !token.visible)) return;
  const catalog = getRuneCatalog();
  const svg = circleSvg(circleSpec(graph, catalog), catalog, { size: 512 });
  const url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg.includes("xmlns") ? svg : svg.replace("<svg", '<svg xmlns="http://www.w3.org/2000/svg"'))}`;
  const sprite = PIXI.Sprite.from(url);
  const side = Math.max(token.w, token.h) * 2.4;
  sprite.anchor.set(0.5);
  sprite.width = side;
  sprite.height = side;
  sprite.position.set(token.center.x, token.center.y);
  sprite.alpha = 0;
  // Sob os Tokens: o Foundry ordena o grupo primário por elevação. Se a ordenação não aceitar, o círculo fica no topo.
  let parent = canvas.primary;
  try {
    sprite.elevation = (Number(token.document?.elevation) || 0) - 0.01;
    sprite.sortLayer = 0;
    sprite.sort = -1;
    canvas.primary.addChild(sprite);
  } catch (err) {
    parent = canvas.interface;
    parent.addChild(sprite);
  }
  const started = performance.now();
  const total = CIRCLE_MAP_MS;
  const tick = () => {
    if (sprite.destroyed || token.destroyed) return canvas.app.ticker.remove(tick);
    const t = (performance.now() - started) / total;
    if (t >= 1) {
      canvas.app.ticker.remove(tick);
      sprite.destroy();
      return;
    }
    sprite.position.set(token.center.x, token.center.y);
    // Entra em meio segundo, fica, e some no último terço.
    sprite.alpha = 0.85 * Math.min(1, t * 8, (1 - t) * 3);
    sprite.rotation = t * 0.35;
  };
  canvas.app.ticker.add(tick);
}

/* ------------------------------------------------------------------------------------- relay (o Mestre posta) */

/**
 * Relay `circuitGmCard`: o card só do Mestre (tradução ou erro em execução) criado PELO Mestre designado, para não ficar
 * visível ao jogador que lançou. Confere que quem pediu é dono do Ator e que a Skill retida é uma Skill de circuito dele;
 * o resto do payload é só texto (escapado) e a mecânica que o próprio dono já poderia editar na Skill escondida.
 */
async function gmCardAsGm(payload, user) {
  const actor = await ownedDoc(payload?.actorUuid, user);
  if (!actor || actor.documentName !== "Actor") return refuse(RELAY_REASONS.invalid);
  const label = String(payload?.label ?? "").slice(0, 80) || "Circuito";
  const lines = cleanLines(payload?.lines);
  if (payload?.kind === "translation") {
    await ChatMessage.create(translationData(actor, label, lines));
    return;
  }
  if (payload?.kind === "affinity") {
    await ChatMessage.create(affinityLineCardData(actor, label, lines));
    return;
  }
  if (payload?.kind !== "hold") return refuse(RELAY_REASONS.invalid);
  const raw = payload.hold ?? {};
  const skill = actor.items.get(String(raw.skillId ?? ""));
  if (!skill || !isCircuitSkill(skill, SYSTEM_ID)) return refuse(RELAY_REASONS.invalid);
  const hold = {
    actorUuid: actor.uuid,
    skillId: skill.id,
    name: label,
    mech: raw.mech && typeof raw.mech === "object" ? JSON.parse(JSON.stringify(raw.mech)) : {},
    options: raw.options && typeof raw.options === "object" ? JSON.parse(JSON.stringify(raw.options)) : {},
    paid: Math.max(0, Number(raw.paid) || 0),
    reasons: (Array.isArray(raw.reasons) ? raw.reasons : []).slice(0, 10).map(r => String(r).slice(0, 300))
  };
  await ChatMessage.create(holdData(actor, label, lines, hold));
}

export const RELAY_HANDLERS = {
  circuitGmCard: (payload, user) => gmCardAsGm(payload, user)
};

/* --------------------------------------------------------------------------------------------- registro */

/** Liga os cards e o aviso do círculo no mapa. Chamado no `init`. */
export function registerCircuitCast() {
  registerBroadcast(MAP_KIND, payload => onCircleBroadcast(payload));
  Hooks.on("renderChatMessageHTML", (message, html) => renderCards(message, html));
}

