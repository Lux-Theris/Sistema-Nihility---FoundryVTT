/**
 * Grimório e aprovação de circuitos (Magia, Lote 4a). PURO: nada de Foundry.
 *
 * O grimório é uma lista de circuitos guardada num Item (o dono escreve). A APROVAÇÃO não mora nele: mora num registro
 * do mundo, escrito só pelo Mestre, indexado pela impressão (fingerprint) da forma lógica do circuito (decisão do dono
 * nº 17: um jogador poderia forjar uma marca no próprio Item). Mexer numa ligação, num número ou numa runa muda a
 * impressão e o circuito volta a ser "Novo"; mover uma runa na tela ou renomear o circuito não muda nada.
 */
import { circuitSignature, ignitionNodes } from "./circuit-rules.js";
import { hashString } from "./circuit-seed.js";

/** Os estados de um circuito, na ordem em que o jogador os vê. */
export const APPROVAL_STATES = Object.freeze({
  new: { label: "Novo", tone: "muted", hint: "Ainda não foi mostrado ao Mestre." },
  pending: { label: "Com o Mestre", tone: "warn", hint: "O Mestre está olhando." },
  approved: { label: "Aprovado", tone: "ok", hint: "O Mestre aprovou." },
  changes: { label: "Pediu mudança", tone: "warn", hint: "O Mestre pediu uma mudança." },
  refused: { label: "Recusado", tone: "bad", hint: "O Mestre recusou." }
});

/** Quantos nós/ligações um circuito enviado pode ter (corta lixo vindo de um cliente adulterado). */
export const MAX_CIRCUIT_NODES = 80;

/** A impressão do circuito: a forma lógica (sem posição, sem uid, sem nome) em dois hashes de 32 bits. */
import { isWeaponEnchantment } from "./weapon-enchantment-rules.js";

export function circuitFingerprint(circuit) {
  const signature = circuitSignature(circuit);
  if (!signature) return "";
  const a = hashString(signature).toString(16).padStart(8, "0");
  const b = hashString(`${signature.length}|${signature}`).toString(16).padStart(8, "0");
  return `${a}${b}`;
}

/**
 * Limpa um circuito que veio de fora (um jogador, um arquivo). Mantém só a forma conhecida, corta o excesso e devolve
 * `null` se não sobrou nada que pareça um circuito (sem Ignição).
 */
export function sanitizeCircuit(raw) {
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.nodes)) return null;
  const num = v => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Number(v) : null);
  const nodes = [];
  const uids = new Set();
  for (const n of raw.nodes.slice(0, MAX_CIRCUIT_NODES)) {
    const uid = String(n?.uid ?? "").slice(0, 40);
    const rune = String(n?.rune ?? "").slice(0, 80);
    if (!uid || !rune || uids.has(uid)) continue;
    uids.add(uid);
    const params = {};
    for (const [key, value] of Object.entries(n?.params && typeof n.params === "object" ? n.params : {})) {
      if (typeof value === "string") params[String(key).slice(0, 30)] = value.slice(0, 500);
      else if (typeof value === "number" || typeof value === "boolean") params[String(key).slice(0, 30)] = value;
    }
    nodes.push({ uid, rune, params, x: num(n?.x), y: num(n?.y) });
  }
  const edges = [];
  const seen = new Set();
  for (const e of (Array.isArray(raw.edges) ? raw.edges : []).slice(0, MAX_CIRCUIT_NODES * 3)) {
    const from = String(e?.from ?? "");
    const to = String(e?.to ?? "");
    const key = `${from}>${to}`;
    if (!uids.has(from) || !uids.has(to) || from === to || seen.has(key)) continue;
    seen.add(key);
    edges.push({ from, to });
  }
  const circuit = {
    v: 1,
    name: String(raw.name ?? "").slice(0, 80),
    nature: raw.nature === "tech" ? "tech" : "magic",
    combined: Boolean(raw.combined),
    nodes,
    edges,
    subCircuits: []
  };
  return ignitionNodes(circuit).length === 1 ? circuit : null;
}

/* ------------------------------------------------------------------------------------------------ registro */

/** O registro de aprovações do mundo (texto JSON guardado -> mapa impressão -> registro). */
export function parseRegistry(text) {
  let raw = text;
  if (typeof text === "string") {
    try {
      raw = JSON.parse(text || "{}");
    } catch (err) {
      raw = {};
    }
  }
  return sanitizeRegistry(raw);
}

export function sanitizeRegistry(raw) {
  const out = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [fingerprint, entry] of Object.entries(raw)) {
    if (!/^[0-9a-f]{16}$/.test(fingerprint) || !entry || typeof entry !== "object") continue;
    const status = Object.keys(APPROVAL_STATES).includes(entry.status) && entry.status !== "new" ? entry.status : null;
    if (!status) continue;
    out[fingerprint] = {
      status,
      name: String(entry.name ?? "").slice(0, 80),
      note: String(entry.note ?? "").slice(0, 400),
      actorName: String(entry.actorName ?? "").slice(0, 80),
      actorUuid: String(entry.actorUuid ?? "").slice(0, 120),
      at: Number(entry.at) || 0
    };
  }
  return out;
}

/** O estado de um circuito no registro: `{fingerprint, status, label, tone, hint, note}`. Sem registro, "Novo". */
export function approvalFor(registry, circuit) {
  const fingerprint = circuitFingerprint(circuit);
  const entry = fingerprint ? registry?.[fingerprint] : null;
  const status = entry?.status ?? "new";
  return { fingerprint, status, ...APPROVAL_STATES[status], note: entry?.note ?? "", approved: status === "approved" };
}

/** O registro depois de uma entrega ao Mestre (Com o Mestre). Um circuito já decidido igual continua como está. */
export function registrySubmitted(registry, fingerprint, { name, actorName, actorUuid, at }) {
  if (!fingerprint) return registry;
  const prev = registry?.[fingerprint];
  if (prev && prev.status === "approved") return registry;
  return { ...registry, [fingerprint]: { status: "pending", name: String(name ?? ""), note: "", actorName: String(actorName ?? ""), actorUuid: String(actorUuid ?? ""), at: Number(at) || 0 } };
}

/** O registro depois da decisão do Mestre (`decision`: approved, changes ou refused). */
export function registryDecided(registry, fingerprint, decision, { note = "", at = 0 } = {}) {
  if (!fingerprint || !["approved", "changes", "refused"].includes(decision)) return registry;
  const prev = registry?.[fingerprint] ?? {};
  return { ...registry, [fingerprint]: { name: "", actorName: "", actorUuid: "", ...prev, status: decision, note: String(note ?? "").slice(0, 400), at: Number(at) || 0 } };
}

/* ------------------------------------------------------------------------------------------------ grimório */

/** A lista guardada no Item, limpa: `[{uid, name, description, circuit, savedAt}]`. Circuito inválido sai. */
export function sanitizeGrimoire(list) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(list) ? list : []) {
    const circuit = sanitizeCircuit(raw?.circuit);
    const uid = String(raw?.uid ?? "");
    if (!circuit || !uid || seen.has(uid)) continue;
    seen.add(uid);
    out.push({
      uid,
      name: String(raw?.name ?? circuit.name ?? "").slice(0, 80),
      description: String(raw?.description ?? "").slice(0, 400),
      circuit,
      savedAt: Number(raw?.savedAt) || 0
    });
  }
  return out;
}

/** Grava (ou troca, se o uid já existe) um circuito na lista. Devolve a lista nova. */
export function grimoireSaved(list, { uid, name, description, circuit, savedAt = 0 }) {
  const clean = sanitizeCircuit(circuit);
  if (!clean || !uid) return sanitizeGrimoire(list);
  const entry = { uid, name: String(name ?? clean.name ?? "").slice(0, 80), description: String(description ?? "").slice(0, 400), circuit: clean, savedAt };
  const current = sanitizeGrimoire(list);
  return current.some(e => e.uid === uid) ? current.map(e => (e.uid === uid ? entry : e)) : [...current, entry];
}

export function grimoireRemoved(list, uid) {
  return sanitizeGrimoire(list).filter(e => e.uid !== uid);
}

/** A linha de um circuito do grimório com o estado dele no registro. */
export function grimoireEntryView(entry, registry) {
  const state = approvalFor(registry, entry.circuit);
  return { uid: entry.uid, castLabel: isWeaponEnchantment(entry.circuit) ? "Encantar" : "Lançar", name: entry.name || entry.circuit.name || "Sem nome", description: entry.description, status: state.status, label: state.label, tone: state.tone, hint: state.hint, note: state.note };
}

/** Runas usadas por circuitos que não existem mais no catálogo (para o Validar Mundo). */
export function unknownRunesIn(circuit, catalog) {
  const out = new Set();
  for (const node of circuit?.nodes ?? []) if (!catalog?.byId?.[node.rune]) out.add(node.rune);
  return [...out];
}
