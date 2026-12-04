/**
 * Afinidade elemental (1.137.0), lado Foundry. As regras puras estão em `element-affinity-rules.js`; aqui se lê o mundo
 * (catálogo de elementos, origem, ficha) e se grava. Ver `docs/claude/magia.md`, "Afinidade (1.137.0)".
 *
 * Onde mexe:
 *  - o DESCONTO: `skillAffinity` + `payWith` (um ponto só, `resolveCostAndInvestment` em skills/skill-effects.js; as
 *    manutenções das Ativas em skills/upkeep.js e a regeneração de Estrutura em structures/structures.js usam `affinityPaid`);
 *  - o CRESCIMENTO: `growAffinityAfterUse`, chamado uma vez por uso pago (no pagamento do custo);
 *  - a ROLAGEM: ao criar o Personagem (`preCreateActor`) e, só no Mestre designado, no `ready` e quando o catálogo de
 *    elementos (ou o bloco) muda, para quem ainda não tem valor;
 *  - a MEDIDA: o que o Personagem sabe da própria afinidade (cristal, Habilidade "Analisar afinidade"): `measureActor`.
 *
 * O jogador nunca vê o valor real nem o desconto: só o Mestre (aba Magia, parte da afinidade no card do Mestre).
 * Desligar o bloco só esconde e para de contar; nada salvo é apagado.
 */
import {
  SYSTEM_ID,
  isAffinityEnabled,
  getAffinityTuning,
  getActiveDamageElements,
  actorDisplayName
} from "../core/config.js";
import { layerPassives, layerLabel } from "../species/species-rules.js";
import { escapeHtml } from "../helpers/html.js";
import { isDesignatedGm, runAsGm } from "../helpers/gm-relay.js";
import { deleteKeyUpdate } from "../helpers/foundry-compat.js";
import { reportError } from "../helpers/report.js";
import {
  affinityTable,
  averageAffinity,
  discountFactor,
  discountPercent,
  payAfterAffinity,
  skillElementIds,
  gmAffinityText,
  growthAfterUse,
  missingAffinityIds,
  normalizeAffinity,
  normalizeMeasure,
  rerollKeepingUse,
  rollAffinityFor,
  measureValues,
  measureDateText,
  measureCardRows,
  playerChips,
  predationUpdates,
  sumOriginBonuses,
  formatPercent
} from "./element-affinity-rules.js";

/* ------------------------------------------------------------------ o catálogo e a origem */

/** Os elementos do catálogo (todos: o Físico e os subtipos também), com o pai quando é filho. */
export function affinityElements() {
  const all = getActiveDamageElements();
  const byId = new Map(all.map(e => [e.id, e]));
  return all.map(e => ({ id: e.id, label: e.label, color: e.color ?? "", parentId: e.parent ?? "", parentLabel: e.parent ? byId.get(e.parent)?.label ?? "" : "" }));
}

const catalogIds = () => affinityElements().map(e => e.id);

export function elementLabelOf(id) {
  return getActiveDamageElements().find(e => e.id === id)?.label ?? id;
}

/** O bloco está ligado e este Ator tem afinidade (só Personagem)? */
export function affinityApplies(actor) {
  return isAffinityEnabled() && actor?.type === "character" && Boolean(actor.system?.attributes?.combat);
}

/** As linhas de origem de um Personagem: `[{element, amount, source}]` (Espécie, Linhagem, Herança, Título). Ao vivo. */
export function originRowsOf(actor) {
  const rows = [];
  for (const layer of actor?.system?.originLayers ?? []) {
    for (const row of layerPassives(layer).elementAffinity ?? []) {
      rows.push({ element: row.element, amount: Number(row.amount) || 0, source: `${layer.kindLabel ?? "Origem"}: ${layerLabel(layer)}` });
    }
  }
  for (const item of actor?.items ?? []) {
    if (item.type !== "title") continue;
    for (const row of item.system?.elementAffinity ?? []) rows.push({ element: row.element, amount: Number(row.amount) || 0, source: `Título: ${item.name}` });
  }
  return rows;
}

/** A origem somada por elemento. */
export const originMapOf = actor => sumOriginBonuses(originRowsOf(actor));

/* ------------------------------------------------------------------ o desconto */

/**
 * A afinidade de uma Skill (ou Sub-Skill) para quem a usa: `{ids, rows, average, factor}`, ou `null` quando não há o que
 * descontar (bloco desligado, não é Personagem, sem elemento, ou afinidade zero).
 */
export function skillAffinity(actor, mech, { combined = false } = {}) {
  if (!affinityApplies(actor)) return null;
  const ids = skillElementIds(mech, { withSubSkills: combined });
  if (!ids.length) return null;
  const tuning = getAffinityTuning();
  const table = affinityTable(ids, actor.system.elementAffinity, originMapOf(actor), tuning);
  const totals = Object.fromEntries(ids.map(id => [id, table[id].total]));
  const average = averageAffinity(ids, totals);
  const factor = discountFactor(average, tuning.exponent);
  if (factor >= 1) return null;
  return { ids, rows: ids.map(id => ({ id, label: elementLabelOf(id), total: totals[id] })), average, factor };
}

/** O custo que sai da Mana com o desconto de `skillAffinity` (sem ele, o custo como veio). */
export const payWith = (affinity, amount) => (affinity ? payAfterAffinity(amount, affinity.factor) : amount);

/** Atalho: o desconto de uma Skill aplicado a um valor, para quem só tem o Ator e a mecânica (manutenção, regeneração, aviso). */
export const affinityPaid = (actor, mech, amount, options = {}) => payWith(skillAffinity(actor, mech, options), amount);

/** A frase da parte do Mestre ("afinidade Fogo 18% → −3%"), ou vazio sem desconto. */
export function affinityGmText(affinity) {
  return affinity ? gmAffinityText({ rows: affinity.rows, average: affinity.average, factor: affinity.factor }) : "";
}

/* ------------------------------------------------------------------ cartões só do Mestre */

const gmIds = () => game.users.filter(u => u.isGM).map(u => u.id);
const ownerIds = actor => game.users.filter(u => !u.isGM && actor.testUserPermission(u, "OWNER")).map(u => u.id);

/** Os dados do card sussurrado ao Mestre com a linha de afinidade de um uso. */
export function affinityLineCardData(actor, label, lines) {
  const rows = (Array.isArray(lines) ? lines : []).map(l => `<div class="lc-row"><span class="lc-k">${escapeHtml(l.key)}</span><span class="lc-v">${escapeHtml(l.text)}</span></div>`).join("");
  return {
    speaker: ChatMessage.getSpeaker({ actor }),
    whisper: gmIds(),
    content: `<div class="nihility-launch-gm"><div class="lc-gm-title">Só o Mestre · Afinidade</div><div class="lc-gm-name">${escapeHtml(label)}</div>${rows}</div>`
  };
}

/**
 * Posta ao Mestre a linha "afinidade Fogo 18% → −3%" de um uso. Quem não é Mestre pede ao Mestre designado (relay
 * `circuitGmCard`, sessão 20): um sussurro criado no cliente do jogador apareceria para ele.
 */
export async function postAffinityLine(actor, label, affinity) {
  const text = affinityGmText(affinity);
  if (!text) return;
  const lines = [{ key: "Neste uso", text }];
  try {
    if (!game.user.isGM) return await runAsGm("circuitGmCard", { kind: "affinity", actorUuid: actor.uuid, label, lines });
    await ChatMessage.create(affinityLineCardData(actor, label, lines));
  } catch (err) {
    reportError("O aviso de afinidade ao Mestre não saiu.", err, { notify: false });
  }
}

/* ------------------------------------------------------------------ a rolagem */

const rand = () => Math.random();

/** Os caminhos de atualização de um mapa `{id: {rolled, use}}` (mescla por elemento, nunca troca o objeto inteiro). */
function updateFor(map) {
  return { system: { elementAffinity: map } };
}

/**
 * Rola o que falta para este Ator (todo o catálogo, ou só os elementos novos). Devolve os ids rolados.
 * `all: true` rola tudo de novo e mantém o `use`.
 */
export async function rollAffinity(actor, { ids = null, all = false } = {}) {
  if (!actor || actor.type !== "character") return [];
  const tuning = getAffinityTuning();
  const target = ids ?? (all ? catalogIds() : missingAffinityIds(actor.system.elementAffinity, catalogIds()));
  if (!target.length) return [];
  const rolled = all || ids ? rerollKeepingUse(actor.system.elementAffinity, target, rand, tuning) : rollAffinityFor(target, rand, tuning);
  await actor.update(updateFor(rolled));
  return target;
}

let reconciling = false;

/**
 * Só o Mestre designado: todo Personagem do mundo recebe o que lhe falta (o `ready`, o catálogo de elementos que mudou, o
 * bloco que foi ligado). Quem não tem nada ainda rola tudo; quem já tem rola só o elemento novo, e o Mestre é avisado.
 * Nunca apaga o valor de um elemento que saiu do catálogo.
 */
export async function reconcileAffinity({ announce = true } = {}) {
  if (reconciling || !isAffinityEnabled() || !isDesignatedGm()) return 0;
  reconciling = true;
  try {
    const ids = catalogIds();
    let touched = 0;
    let fresh = 0;
    const added = new Set();
    for (const actor of game.actors ?? []) {
      if (actor.type !== "character" || !actor.system?.attributes?.combat) continue;
      const missing = missingAffinityIds(actor.system.elementAffinity, ids);
      if (!missing.length) continue;
      const had = Object.keys(normalizeAffinity(actor.system.elementAffinity)).length > 0;
      await actor.update(updateFor(rollAffinityFor(missing, rand, getAffinityTuning())));
      touched++;
      if (had) missing.forEach(id => added.add(id));
      else fresh++;
    }
    if (announce && touched) {
      const parts = [];
      if (added.size) parts.push(`elemento novo (${[...added].map(elementLabelOf).join(", ")}): todos rolaram a afinidade dele`);
      if (fresh) parts.push(`${fresh} ficha${fresh === 1 ? "" : "s"} sem afinidade ${fresh === 1 ? "rolou" : "rolaram"} a primeira vez`);
      ui.notifications?.info(`Afinidade: ${parts.join("; ")}.`);
    }
    return touched;
  } catch (err) {
    reportError("Não deu para rolar a afinidade de todas as fichas.", err);
    return 0;
  } finally {
    reconciling = false;
  }
}

/* ------------------------------------------------------------------ a tabela do Mestre */

/** As linhas da tabela "Afinidades de {nome}" (só do Mestre): um elemento por linha. */
export function affinityRowsFor(actor) {
  const tuning = getAffinityTuning();
  const elements = affinityElements();
  const originRows = originRowsOf(actor);
  const origin = sumOriginBonuses(originRows);
  const table = affinityTable(elements.map(e => e.id), actor.system.elementAffinity, origin, tuning);
  const stored = normalizeAffinity(actor.system.elementAffinity);
  return elements.map(el => {
    const row = table[el.id];
    const sources = originRows.filter(r => r.element === el.id && r.amount > 0);
    const factor = discountFactor(row.total / 100, tuning.exponent);
    return {
      id: el.id,
      label: el.label,
      color: el.color,
      parentLabel: el.parentLabel,
      has: Object.hasOwn(stored, el.id),
      rolled: Math.round(row.rolled * 10) / 10,
      originText: sources.length ? sources.map(r => `+${formatPercent(r.amount).replace("%", "")} ${r.source.split(":")[0]}`).join(", ") : "—",
      originTitle: sources.map(r => `${r.source}: +${formatPercent(r.amount)}`).join("\n"),
      totalText: formatPercent(row.total),
      discountText: `${discountPercent(factor) > 0 ? "−" : ""}${discountPercent(factor)}%`,
      useText: row.use > 0 ? `+${formatPercent(row.use).replace("%", "")}` : "0"
    };
  });
}

/** O Mestre edita o "Rolado" de um elemento. */
export async function setRolled(actor, id, value) {
  const rolled = Math.min(100, Math.max(0, Number(value) || 0));
  const current = normalizeAffinity(actor.system.elementAffinity)[id];
  await actor.update(updateFor({ [id]: { rolled, use: current?.use ?? 0 } }));
}

/* ------------------------------------------------------------------ o crescimento */

/**
 * Um uso pago com o elemento soma `+0,2 × (1 − A)²` pontos ao `use` de cada elemento da Skill. Chamado uma vez por uso, no
 * pagamento do custo. Nunca lança (o uso já foi pago).
 */
export async function growAffinityAfterUse(actor, mech, { combined = false } = {}) {
  try {
    if (!affinityApplies(actor) || !actor.isOwner) return;
    const ids = skillElementIds(mech, { withSubSkills: combined });
    if (!ids.length) return;
    const changes = growthAfterUse(ids, actor.system.elementAffinity, originMapOf(actor), getAffinityTuning());
    if (Object.keys(changes).length) await actor.update(updateFor(changes));
  } catch (err) {
    console.warn(`${SYSTEM_ID} | O crescimento da afinidade não foi gravado.`, err);
  }
}

/* ------------------------------------------------------------------ Predação */

/**
 * O predador rouba afinidade só do que a presa tem MUITO mais (diferença ≥ `predationGap`): ganha `predationPercent`% da
 * diferença no `use`. Roda no Mestre, ao confirmar a Predação; avisa só o Mestre. Devolve o texto do aviso, ou "".
 */
export async function stealAffinity(predator, prey) {
  try {
    if (!affinityApplies(predator) || prey?.type !== "character") return "";
    const tuning = getAffinityTuning();
    const ids = catalogIds();
    const preyTable = affinityTable(ids, prey.system.elementAffinity, originMapOf(prey), tuning);
    const preyTotals = Object.fromEntries(ids.map(id => [id, preyTable[id].total]));
    const updates = predationUpdates(ids, predator.system.elementAffinity, originMapOf(predator), preyTotals, tuning);
    const keys = Object.keys(updates);
    if (!keys.length) return "";
    const before = normalizeAffinity(predator.system.elementAffinity);
    await predator.update(updateFor(updates));
    const text = keys.map(id => `${elementLabelOf(id)} +${formatPercent(updates[id].use - (before[id]?.use ?? 0)).replace("%", "")}`).join(", ");
    await ChatMessage.create(affinityLineCardData(predator, `${actorDisplayName(predator)} preda ${actorDisplayName(prey)}`, [{ key: "Afinidade roubada", text }]));
    return text;
  } catch (err) {
    reportError("A afinidade da Predação não foi aplicada.", err, { notify: false });
    return "";
  }
}

/* ------------------------------------------------------------------ a medida */

/** A medida que o Personagem conhece (limpa), ou null. */
export const measureOf = actor => normalizeMeasure(actor?.system?.elementAffinityMeasure);

/** Os "chips" do jogador na aba Magia: medido ("Fogo 18% medido 14/11") ou "?". */
export function chipsFor(actor) {
  return playerChips(actor?.system?.elementAffinityMeasure, affinityElements());
}

/** A linha "Última medida que {nome} conhece" do Mestre: "14/11 pelo Cristal da Guilda · Fogo 18%, ..." */
export function measureSummaryFor(actor) {
  const measure = measureOf(actor);
  if (!measure) return "";
  const date = measureDateText(measure.date);
  const values = measureCardRows(measure.values, elementLabelOf).map(r => `${r.label} ${r.value}%`).join(", ");
  return `${date}${measure.source ? ` pelo ${measure.source}` : ""} · ${values}`.replace(/^ · /, "");
}

/**
 * Mede a afinidade de `actor` agora: grava a medida na ficha dele (o que ele passa a conhecer) e posta o card. Quem mede é o
 * cristal (Item) ou a Habilidade; `visibility` "whisper" = só os donos do Ator, `observerUserIds` (quem usou) e o Mestre;
 * "public" = a mesa. `topN` > 0 mostra só os N maiores. Devolve o resumo curto (para o resultado do efeito).
 */
export async function measureActor(actor, { source = "", visibility = "whisper", topN = 0, observerUserIds = [] } = {}) {
  if (!affinityApplies(actor)) return "";
  const tuning = getAffinityTuning();
  const ids = catalogIds();
  const table = affinityTable(ids, actor.system.elementAffinity, originMapOf(actor), tuning);
  const values = measureValues(Object.fromEntries(ids.map(id => [id, table[id].total])), { topN });
  const rows = measureCardRows(values, elementLabelOf);
  if (!rows.length) return "";

  // O que o Personagem passa a conhecer: a medida troca a anterior inteira (a chave `values` é apagada antes de gravar).
  const oldKeys = Object.keys(actor.system.elementAffinityMeasure?.values ?? {});
  if (oldKeys.some(k => !Object.hasOwn(values, k))) await actor.update(deleteKeyUpdate("system.elementAffinityMeasure.values"));
  await actor.update({ "system.elementAffinityMeasure": { date: Date.now(), source: String(source).slice(0, 80), values } });

  const name = escapeHtml(actorDisplayName(actor));
  const whisper = visibility === "public" ? null : [...new Set([...gmIds(), ...ownerIds(actor), ...observerUserIds])];
  const foot = visibility === "public" ? "Anunciado à mesa. A ficha guarda esta medida até a próxima." : `Sussurro: só ${name} e o Mestre veem. A ficha guarda esta medida até a próxima.`;
  const cells = rows.map(r => `<span>${escapeHtml(r.label)} <b class="num">${r.value}%</b></span>`).join("");
  const data = {
    speaker: ChatMessage.getSpeaker({ actor }),
    content: `<article class="nihility-affinity-card"><div class="af-title">${escapeHtml(source || "Análise")} · ${name}</div><span class="af-lb">Afinidades de ${name} · medido agora</span><div class="af-grid">${cells}</div><span class="af-foot">${foot}</span></article>`
  };
  if (whisper) data.whisper = whisper;
  await ChatMessage.create(data);
  return rows.map(r => `${r.label} ${r.value}%`).join(", ");
}

/**
 * "Usar" um Cristal de análise (Item com `affinityScan.enabled`): mede quem usa. Não gasta o Item. O dono do Ator grava na
 * própria ficha e o sussurro inclui quem tocou (o autor sempre vê o próprio sussurro).
 */
export async function useAffinityCrystal(actor, item) {
  if (!isAffinityEnabled()) {
    ui.notifications?.info("A Afinidade está desligada neste mundo.");
    return null;
  }
  if (actor?.type !== "character") {
    ui.notifications?.warn("Só um Personagem tem afinidade para medir.");
    return null;
  }
  const scan = item.system.affinityScan ?? {};
  try {
    const text = await measureActor(actor, { source: item.name, visibility: scan.visibility === "public" ? "public" : "whisper", topN: scan.topOnly ? 4 : 0, observerUserIds: [game.user.id] });
    return text || null;
  } catch (err) {
    reportError(`Não deu para usar ${item.name}.`, err);
    return null;
  }
}

/* ------------------------------------------------------------------ registro */

/** Liga a rolagem na criação e a conferência quando o catálogo (ou o bloco) muda. Chamado no `init`. */
export function registerElementAffinity() {
  Hooks.on("preCreateActor", (actor, data) => {
    try {
      if (data?.type !== "character" || !isAffinityEnabled()) return;
      const carried = foundry.utils.getProperty(data, "system.elementAffinity");
      if (carried && Object.keys(carried).length) return; // cópia ou importação: preserva o que a ficha tinha
      actor.updateSource({ "system.elementAffinity": rollAffinityFor(catalogIds(), rand, getAffinityTuning()) });
    } catch (err) {
      console.warn(`${SYSTEM_ID} | A afinidade não foi rolada na criação.`, err);
    }
  });
  const watched = new Set([`${SYSTEM_ID}.damageElementsData`, `${SYSTEM_ID}.affinityEnabled`]);
  const onSetting = setting => {
    if (watched.has(setting?.key)) setTimeout(() => reconcileAffinity(), 250);
  };
  Hooks.on("createSetting", onSetting);
  Hooks.on("updateSetting", onSetting);
}

/** No `ready`: o Mestre designado confere quem ainda não tem valor. */
export function affinityOnReady() {
  return reconcileAffinity();
}
