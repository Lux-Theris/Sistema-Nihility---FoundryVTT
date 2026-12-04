/**
 * Magia, Lote 4b (lançar): as regras puras do lançamento de um circuito. Nada aqui importa o Foundry nem `config.js`.
 *
 * Um circuito se lança como uma Skill: `cast.js` compila o grafo e grava a mecânica numa Skill ESCONDIDA do Ator
 * (`circuitSkillData`), e o uso passa pelo fluxo único (`useSkillFlow`). Aqui ficam: quem pode lançar, a chave e a
 * assinatura dessa Skill escondida, o erro em execução (sintaxe ou carga acima de 100%), as faixas de gravidade, o dano da
 * explosão, o que se guarda de um uso retido e o campo "Infundir" do editor. Ver `docs/claude/magia.md`, "Lote 4b".
 */
import { hashString } from "./circuit-seed.js";

/** O nome da marca (flag) que identifica a Skill escondida de um circuito. */
export const CIRCUIT_FLAG = "circuit";

/** Quanto o círculo fica no mapa antes de sumir (ms). */
export const CIRCLE_MAP_MS = 4500;

/** Faixas do d100 de gravidade (a mesma tabela de todo "deu errado"; só o nome muda por pele). */
export const SEVERITY_BANDS = Object.freeze([
  { id: "fail", max: 40, label: "leve", outcome: "Falha", hint: "Nada sai. A Mana investida se perde." },
  { id: "twisted", max: 80, label: "grave", outcome: "Sai torto", hint: "O sistema aplica só o que compilou; você descreve o resto." },
  { id: "explode", max: Number.POSITIVE_INFINITY, label: "desastre", outcome: "Explode", hint: "Dano em quem lançou, igual à Mana investida (Dano Absoluto)." }
]);

/** As três saídas que o Mestre escolhe no card (a mesma ordem das faixas). */
export const HOLD_OUTCOMES = Object.freeze({
  fail: { label: "Falha", done: "Falhou: nada aconteceu" },
  twisted: { label: "Sai torto", done: "Saiu torto: os efeitos caíram como compilaram" },
  explode: { label: "Explode", done: "Explodiu em quem lançou" }
});

const num = value => (Number.isFinite(Number(value)) ? Number(value) : 0);

/** A faixa de um d100 de gravidade. */
export function severityBand(roll) {
  const value = num(roll);
  return SEVERITY_BANDS.find(b => value <= b.max) ?? SEVERITY_BANDS[SEVERITY_BANDS.length - 1];
}

/** O dano da explosão: a Mana que se investiu (arredondada, nunca negativa). */
export function explosionDamage(paid) {
  return Math.max(0, Math.round(num(paid)));
}

/* ------------------------------------------------------------------------------------------- quem pode lançar */

const REFUSAL = Object.freeze({
  new: "Este circuito ainda não foi aprovado pelo Mestre. Envie-o ao Mestre antes de lançar.",
  pending: "O Mestre ainda está olhando este circuito. Espere a resposta antes de lançar.",
  changes: "O Mestre pediu uma mudança neste circuito. Ajuste e envie de novo antes de lançar.",
  refused: "O Mestre recusou este circuito."
});

/**
 * Pode lançar? Circuito com a impressão APROVADA lança na hora (execução otimista; o Mestre recebe a tradução de
 * todo lançamento). Novo ou mudado precisa de aprovação antes. O Mestre sempre lança (modo de teste). "Sem custo" é só dele.
 * @returns {{ok: boolean, reason: string, free: boolean}}
 */
export function castDecision({ status = "new", isGm = false, free = false } = {}) {
  const wantsFree = Boolean(free) && Boolean(isGm);
  if (isGm || status === "approved") return { ok: true, reason: "", free: wantsFree };
  return { ok: false, reason: REFUSAL[status] ?? REFUSAL.new, free: false };
}

/* --------------------------------------------------------------------------------- a Skill escondida do circuito */

/** A chave da Skill escondida: uma por circuito do grimório (a edição reaproveita a mesma), senão uma por impressão. */
export function circuitKey({ entryUid = "", fingerprint = "" } = {}) {
  if (entryUid) return `entry:${entryUid}`;
  return fingerprint ? `fp:${fingerprint}` : "";
}

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map(k => [k, stable(value[k])]));
  return value;
}

/** A assinatura da mecânica gravada: muda quando a mecânica, o nome ou o modo "sem custo" mudam (então a Skill é refeita). */
export function circuitSkillSig({ mechanic, name = "", free = false } = {}) {
  const text = JSON.stringify(stable({ mechanic: mechanic ?? {}, name, free: Boolean(free) }));
  return `${hashString(text).toString(16).padStart(8, "0")}${text.length.toString(16)}`;
}

/**
 * Os dados do Item de Skill escondido. `isItemGranted` já tira a Skill das listas de fusão, XP e Predação; a marca
 * `flags.<sistema>.circuit` é o que a ficha usa para escondê-la e o que a Mente usa para pesar o circuito inteiro.
 * `free` (teste do Mestre): custo 0 e sem Mana variável, para ver a tradução e os erros sem gastar nada.
 */
export function circuitSkillData({ systemId, name, description = "", mechanic, circuit = null, key, fingerprint, complexity = 0, errors = [], free = false, img = "icons/svg/aura.svg" } = {}) {
  const { name: _ignoredName, _costSet, ...rest } = mechanic ?? {};
  const system = { ...rest, tier: "normal", level: 1, xp: 0, active: false, isItemGranted: true, description: String(description ?? "") };
  if (free) {
    system.cost = 0;
    system.variableMana = false;
    system.upkeepCost = 0;
  }
  const sig = circuitSkillSig({ mechanic: system, name, free });
  return {
    name: String(name || "Circuito").slice(0, 80),
    type: "skill",
    img,
    system,
    flags: { [systemId]: { [CIRCUIT_FLAG]: { key, fingerprint, sig, graph: circuit, complexity: Math.round(num(complexity) * 100) / 100, errors: errors.map(e => String(e)).slice(0, 12), free: Boolean(free) } } }
  };
}

/** O Item é a Skill escondida de um circuito (a ficha não a mostra)? */
export function isCircuitSkill(item, systemId) {
  return item?.type === "skill" && Boolean(item.flags?.[systemId]?.[CIRCUIT_FLAG]);
}

/* ------------------------------------------------------------------------------------------- erro em execução */

/**
 * O lançamento deu erro em execução? Duas causas: o circuito tem erro de sintaxe (o validador) ou a carga passou de 100%
 * da capacidade que sobrava (só com o Desgaste mental ligado: `load` é `undefined` sem ele). Devolve as razões em texto
 * (para o card do Mestre) e a carga em %.
 * @param {{errors?: string[], load?: number}} input `load` = peso ÷ capacidade disponível (1 = 100%)
 */
export function executionError({ errors = [], load } = {}) {
  const reasons = errors.map(e => `Erro de sintaxe: ${e}`);
  const percent = Number.isFinite(load) ? Math.round(load * 100) : null;
  const overloaded = load === Number.POSITIVE_INFINITY || (Number.isFinite(load) && load > 1);
  if (overloaded) reasons.push(percent === null || load === Number.POSITIVE_INFINITY ? "Carga acima de 100% (sem capacidade livre)" : `Carga ${percent}% da capacidade livre`);
  return { error: reasons.length > 0, reasons, percent: load === Number.POSITIVE_INFINITY ? null : percent, overloaded };
}

/** "62%" para o Mestre; sem Desgaste mental ligado, "—". */
export function loadText(load) {
  if (load === Number.POSITIVE_INFINITY) return "acima de 100%";
  return Number.isFinite(load) ? `${Math.round(load * 100)}%` : "—";
}

/* --------------------------------------------------------------------------------------- o uso retido (card 4) */

const clone = value => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

/**
 * O que se guarda de um uso retido para o Mestre decidir depois: só dados simples (uuids no lugar dos Atores). A mesma forma
 * volta em `unpackHeldOptions` (que só precisa de uma função que ache o Ator pelo uuid).
 */
export function packHeldOptions(options = {}) {
  const out = { subSkillIndex: options.subSkillIndex ?? null };
  if (options.targetActor?.uuid) out.targetActor = options.targetActor.uuid;
  if (Array.isArray(options.targetActors) && options.targetActors.length) {
    out.targetActors = options.targetActors.map(a => a.uuid).filter(Boolean);
    if (options.targetActors.origin) out.origin = clone(options.targetActors.origin);
    if (options.targetActors.effectiveLevel != null) out.effectiveLevel = Number(options.targetActors.effectiveLevel) || null;
    if (options.targetActors.viaMark) out.areaViaMark = clone(options.targetActors.viaMark);
  }
  if (options.rollOptions) out.rollOptions = clone(options.rollOptions);
  if (options.structurePlacement) out.structurePlacement = clone(options.structurePlacement);
  if (options.zonePlacement) out.zonePlacement = clone(options.zonePlacement);
  if (options.viaMark) out.viaMark = clone(options.viaMark);
  return out;
}

/** Desfaz `packHeldOptions`. `resolve(uuid)` devolve o Ator (ou null: quem sumiu fica de fora). */
export function unpackHeldOptions(packed = {}, resolve = () => null) {
  const options = { subSkillIndex: packed.subSkillIndex ?? null };
  const target = packed.targetActor ? resolve(packed.targetActor) : null;
  if (target) options.targetActor = target;
  if (Array.isArray(packed.targetActors)) {
    const list = packed.targetActors.map(resolve).filter(Boolean);
    if (packed.origin) list.origin = packed.origin;
    if (packed.effectiveLevel != null) list.effectiveLevel = packed.effectiveLevel;
    if (packed.areaViaMark) list.viaMark = packed.areaViaMark;
    options.targetActors = list;
  }
  if (packed.rollOptions) options.rollOptions = packed.rollOptions;
  if (packed.structurePlacement) options.structurePlacement = packed.structurePlacement;
  if (packed.zonePlacement) options.zonePlacement = packed.zonePlacement;
  if (packed.viaMark) options.viaMark = packed.viaMark;
  return options;
}

/* ------------------------------------------------------------------------------------------- o campo Infundir */

/**
 * Os limites do campo "Infundir" do editor: o piso é o mínimo da Mana variável (% do custo do circuito, pelo menos 1) e o
 * teto o mesmo do diálogo de sempre (2× a Mana máxima, ou o que se tem se for mais). `ok` falso = o circuito não tem custo.
 */
export function infuseLimits({ cost = 0, minPercent = 25, current = 0, max = 0 } = {}) {
  const c = Math.max(0, Math.round(num(cost)));
  if (!(c > 0)) return { ok: false, min: 0, ceiling: 0, current: Math.floor(num(current)) };
  const min = Math.max(1, Math.ceil((c * Math.max(0, num(minPercent))) / 100));
  const ceiling = Math.max(Math.floor(Math.max(0, num(max)) * 2), Math.floor(Math.max(0, num(current))));
  return { ok: true, min, ceiling, cost: c, current: Math.floor(num(current)) };
}

/** O que o jogador digitou no campo (vazio = perguntar no diálogo): um inteiro ≥ 1, ou null. */
export function infuseValue(raw) {
  if (raw === "" || raw == null) return null;
  const n = Math.round(Number(String(raw).replace(",", ".")));
  return Number.isFinite(n) && n >= 1 ? n : null;
}

/* -------------------------------------------------------------------------------- a parte do Mestre do lançamento */

/**
 * As linhas da parte só do Mestre (a tradução e o que o uso custou). Cada linha é `{key, text}`; o card as escapa.
 * @param {{sentence?: string, complexity?: number, infused?: number, load?: number, strain?: number, approval?: string, cost?: number, free?: boolean, errors?: string[], energy?: string}} d
 */
export function gmLaunchLines(d = {}) {
  const energy = d.energy || "Mana";
  const lines = [{ key: "Faz", text: d.sentence || "(nada que o sistema calcule)" }];
  lines.push({ key: "Estado", text: `${d.approval || "Aprovado"} · custo ${Math.round(num(d.cost))} · complexidade ${Math.round(num(d.complexity) * 10) / 10}` });
  const use = [];
  if (d.free) use.push("lançado sem custo (teste do Mestre)");
  else use.push(`infundiu ${Math.round(num(d.infused))} ${energy}`);
  if (Number.isFinite(d.load) || d.load === Number.POSITIVE_INFINITY) use.push(`carga ${loadText(d.load)}`);
  if (Number.isFinite(d.strain) && d.strain > 0) use.push(`Desgaste +${Math.round(d.strain * 10) / 10}`);
  lines.push({ key: "Neste uso", text: use.join(" · ") });
  // Afinidade (1.137.0): só a parte do Mestre sabe do desconto ("afinidade Fogo 18% → −3%").
  if (d.affinity) lines.push({ key: "Afinidade", text: String(d.affinity) });
  lines.push({ key: "Erros", text: d.errors?.length ? d.errors.join("; ") : "nenhum" });
  return lines;
}
