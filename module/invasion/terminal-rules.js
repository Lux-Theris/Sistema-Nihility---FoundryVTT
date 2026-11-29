/**
 * Invasão, lote 3 (1.129.0) — a Região Terminal (tecnológica) e a Região Selo (mágica): a parte pura e testada.
 * Quem lê a cena, move as portas, apaga as luzes e posta os cards é `invasion/terminal.js`.
 *
 * Um Terminal/Selo NÃO é um Ator: é um comportamento de Região. A defesa dele é o `level` (o que a Firewall / a Proteção
 * arcana é para um Ator), o minigame é o dele (ou o do programa) e o que o sucesso faz é uma lista de passos.
 */

export const TERMINAL_BEHAVIOR = "nihilityTerminal";
export const SELO_BEHAVIOR = "nihilitySelo";
export const TERMINAL_BEHAVIORS = [TERMINAL_BEHAVIOR, SELO_BEHAVIOR];

/** Valor do campo "Porta ligada" que quer dizer "todas as portas dentro da Região". */
export const DOORS_IN_REGION = "__region";
/** Alcance padrão (m) de quem não tem Habilidade com alcance: "qualquer um perto". */
export const DEFAULT_TERMINAL_REACH = 2;

/** O estado de porta do Foundry (`CONST.WALL_DOOR_STATES`): fechada 0, aberta 1, trancada 2. */
export const DOOR_STATE = Object.freeze({ close: 0, open: 1, lock: 2 });
export const DOOR_ACTIONS = Object.freeze({ open: "abrir", close: "fechar", lock: "trancar" });
export const LIGHT_ACTIONS = Object.freeze({
  "": "não mexer",
  "off-scene": "apagar as luzes da cena",
  "on-scene": "acender as luzes da cena",
  "off-region": "apagar as luzes dentro da Região",
  "on-region": "acender as luzes dentro da Região"
});
/** "program" = o minigame do programa de quem invade decide. */
export const TERMINAL_MINIGAMES = Object.freeze(["program", "sequence", "circuit", "password", "trace", "random"]);

const int = (value, fallback = 0) => {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) ? n : fallback;
};
const text = value => (typeof value === "string" ? value.trim() : "");

/** A versão da Invasão que um comportamento de Região é: Terminal = tecnológica, Selo = mágica; outro tipo = null. */
export function behaviorVersion(type) {
  if (type === TERMINAL_BEHAVIOR) return "tech";
  if (type === SELO_BEHAVIOR) return "magic";
  return null;
}

/** O nome do tipo na tela ("Terminal" / "Selo"). */
export function kindLabel(version) {
  return version === "magic" ? "Selo" : "Terminal";
}

/** A configuração de um Terminal/Selo normalizada (campos faltando, valor fora da lista). */
export function normalizeTerminal(raw = {}) {
  const r = raw ?? {};
  return {
    level: Math.max(0, int(r.level, 1)),
    minigame: TERMINAL_MINIGAMES.includes(r.minigame) ? r.minigame : "program",
    hidden: Boolean(r.hidden),
    reach: Math.max(0, Number(r.reach) || 0),
    doorWall: text(r.doorWall),
    doorAction: Object.prototype.hasOwnProperty.call(DOOR_ACTIONS, r.doorAction) ? r.doorAction : "open",
    trapRegion: text(r.trapRegion),
    lights: Object.prototype.hasOwnProperty.call(LIGHT_ACTIONS, r.lights) ? r.lights : "",
    journal: text(r.journal),
    cameraToken: text(r.cameraToken),
    note: text(r.note),
    alarmText: text(r.alarmText),
    alarmTrapRegion: text(r.alarmTrapRegion)
  };
}

/** O minigame que roda: o do Terminal, ou (campo "program") o do programa de quem invade. */
export function terminalMinigame(cfg, programMinigame = "sequence") {
  const own = normalizeTerminal(cfg).minigame;
  return own === "program" ? programMinigame : own;
}

/* ------------------------------------------------------------------ alcance e visibilidade */

/** Distância de um ponto a um segmento (mesma unidade das coordenadas). */
export function pointSegmentDistance(p, a, b) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/**
 * Distância de um ponto à área de uma Região: 0 se está dentro; senão a menor distância aos lados. `segments` = lista de
 * `[x1,y1,x2,y2]` (como `regionSegments`), `{a,b}` ou `{x1,y1,x2,y2}` em pixels; devolve pixels. Sem lados e fora: Infinity.
 */
export function distanceToArea({ point, inside = false, segments = [] } = {}) {
  if (inside) return 0;
  let best = Infinity;
  for (const s of segments ?? []) {
    const a = Array.isArray(s) ? { x: s[0], y: s[1] } : s.a ?? { x: s.x1, y: s.y1 };
    const b = Array.isArray(s) ? { x: s[2], y: s[3] } : s.b ?? { x: s.x2, y: s.y2 };
    if (![a.x, a.y, b.x, b.y].every(Number.isFinite)) continue;
    best = Math.min(best, pointSegmentDistance(point, a, b));
  }
  return best;
}

/** O alcance (m) do uso: o da Habilidade, senão o do Terminal, senão o padrão (2 m). */
export function terminalReachFor({ skillRange = 0, terminalReach = 0, fallback = DEFAULT_TERMINAL_REACH } = {}) {
  const skill = Number(skillRange);
  if (Number.isFinite(skill) && skill > 0) return skill;
  const own = Number(terminalReach);
  if (Number.isFinite(own) && own > 0) return own;
  return fallback;
}

/** A distância (m) cabe no alcance? Sem medida (`null`: sem mapa ou sem Token) não se confere nada. */
export function terminalInReach(distance, reach) {
  if (distance === null || distance === undefined) return true;
  const d = Number(distance);
  return Number.isFinite(d) && d <= Number(reach) + 0.001;
}

/**
 * O maior alcance dos modos de detecção que revelam um Terminal escondido (Visão verdadeira `seeAll` e Sentir tudo
 * `senseAll`). Aceita a forma V14 (objeto por id) e a V13 (lista). 0 = nenhum.
 */
export function revealingDetectionRange(modes) {
  const list = Array.isArray(modes) ? modes : Object.entries(modes ?? {}).map(([id, m]) => ({ id, ...(m ?? {}) }));
  let best = 0;
  for (const m of list) {
    if (m?.id !== "seeAll" && m?.id !== "senseAll") continue;
    if (m.enabled === false) continue;
    const range = Number(m.range);
    const value = Number.isFinite(range) ? range : 0;
    if (value > best) best = value;
  }
  return best;
}

/** Quem enxerga o Terminal/Selo? Um escondido só aparece ao Mestre, a quem o descobriu, ou a quem tem Detecção ao alcance. */
export function terminalVisibleTo({ hidden = false, isGM = false, discovered = false, detectionRange = 0, distance = null } = {}) {
  if (!hidden || isGM || discovered) return true;
  if (!(Number(detectionRange) > 0)) return false;
  if (distance === null || distance === undefined) return false;
  return Number(distance) <= Number(detectionRange) + 0.001;
}

/* ------------------------------------------------------------------ o alvo serve? */

/**
 * O programa pode invadir este comportamento de Região? A versão do programa tem de casar com o tipo (Terminal =
 * tecnológica, Selo = mágica) e o alvo do programa tem de incluir Terminal ("terminal" ou "os dois").
 * @returns {{ok:boolean, reason:string}}
 */
export function terminalTargetFit({ version = "tech", programTarget = "tech", behaviorType = TERMINAL_BEHAVIOR } = {}) {
  if (programTarget !== "terminal" && programTarget !== "both") return { ok: false, reason: "este programa não invade Terminais nem Selos (o alvo dele é um Ator)" };
  const kind = behaviorVersion(behaviorType);
  if (!kind) return { ok: false, reason: "isso não é um Terminal nem um Selo" };
  if (kind !== version) {
    return { ok: false, reason: version === "magic" ? "um feitiço de quebra não invade um Terminal (só um Selo)" : "um software não invade um Selo (só um Terminal)" };
  }
  return { ok: true, reason: "" };
}

/**
 * A lista de Terminais/Selos que o programa pode escolher, ordenada pela distância. `entries` =
 * `[{key, name, type, level, distance (m ou null), hidden, discovered}]`.
 * @returns {{key:string, label:string, distance:number|null, level:number, version:string}[]}
 */
export function terminalChoiceList({ entries = [], version = "tech", programTarget = "tech", reach = DEFAULT_TERMINAL_REACH, isGM = false, detectionRange = 0 } = {}) {
  const out = [];
  for (const e of entries ?? []) {
    if (!terminalTargetFit({ version, programTarget, behaviorType: e.type }).ok) continue;
    const distance = e.distance === undefined ? null : e.distance;
    if (!terminalInReach(distance, reach)) continue;
    if (!terminalVisibleTo({ hidden: e.hidden, isGM, discovered: e.discovered, detectionRange, distance })) continue;
    const level = Math.max(0, int(e.level, 0));
    const where = distance === null ? "" : distance <= 0 ? " · aqui dentro" : ` · a ${Math.round(distance * 10) / 10} m`;
    out.push({ key: e.key, label: `${e.name || kindLabel(version)} · ${version === "magic" ? "Proteção" : "Firewall"} ${level}${where}`, distance, level, version });
  }
  return out.sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0) || a.label.localeCompare(b.label, "pt-BR"));
}

/* ------------------------------------------------------------------ o que o sucesso faz */

/**
 * O que um sucesso faz, como dados: uma lista de passos `{id, label}` na ordem em que acontecem. `names` traz os nomes
 * já resolvidos da cena (`door`, `trap`, `journal`, `camera`); sem nome, cai num texto genérico.
 */
export function successPlan(raw, names = {}) {
  const cfg = normalizeTerminal(raw);
  const steps = [];
  if (cfg.doorWall) {
    const what = cfg.doorWall === DOORS_IN_REGION ? "as portas dentro da Região" : names.door || "a porta ligada";
    steps.push({ id: "door", label: `${DOOR_ACTIONS[cfg.doorAction]} ${what}` });
  }
  if (cfg.trapRegion) steps.push({ id: "trap", label: `desligar a Armadilha: ${names.trap || "a Região ligada"}` });
  if (cfg.lights) steps.push({ id: "lights", label: LIGHT_ACTIONS[cfg.lights] });
  if (cfg.journal) steps.push({ id: "journal", label: `mostrar o Diário: ${names.journal || "o Diário ligado"}` });
  if (cfg.cameraToken) steps.push({ id: "camera", label: `câmera: mostrar o que ${names.camera || "o Token ligado"} vê` });
  if (cfg.note) steps.push({ id: "note", label: `nota do Mestre: ${cfg.note}` });
  return steps;
}

/** Os dois botões do nome do estado da porta (`ds`) que a ação escolhe. */
export function doorStateFor(action) {
  return Object.prototype.hasOwnProperty.call(DOOR_STATE, action) ? DOOR_STATE[action] : DOOR_STATE.open;
}

/** Luzes: `{hidden, scope}` do campo `lights`, ou null (não mexer). `hidden: true` apaga. */
export function lightsPlan(lights) {
  if (!Object.prototype.hasOwnProperty.call(LIGHT_ACTIONS, lights) || !lights) return null;
  const [mode, scope] = lights.split("-");
  return { hidden: mode === "off", scope };
}

/** O texto flutuante do fim (tela da mesa): "Terminal: aberto", "Selo quebrado", "Terminal: alarme"... */
export function terminalFloatText(version, outcome) {
  if (version === "magic") return outcome === "ok" ? "Selo quebrado" : outcome === "alarm" ? "Selo: alarme!" : "Selo resistiu";
  return outcome === "ok" ? "Terminal: aberto" : outcome === "alarm" ? "Terminal: alarme!" : "Terminal: acesso negado";
}

/** O alarme de uma falha: o texto (o do Terminal, ou um padrão) e a Região de Armadilha a armar, se houver. */
export function alarmPlan(raw, { name = "", version = "tech" } = {}) {
  const cfg = normalizeTerminal(raw);
  const who = name || kindLabel(version);
  return {
    text: cfg.alarmText || `${who}: o sistema reagiu à invasão e soou o alarme.`,
    trapRegion: cfg.alarmTrapRegion
  };
}

/* ------------------------------------------------------------------ Validar Mundo */

/**
 * O que está torto num Terminal/Selo. `facts` (lidos da cena por quem chama): `walls` (Set de ids), `doors` (Set de ids que
 * são porta), `trapRegions` (Set de ids de Região com Armadilha), `regions` (Set de ids de Região), `tokens` (Set de ids de
 * Token), `journalOk` (true/false/null = não dá para saber).
 * @returns {string[]}
 */
export function terminalIssues(raw, facts = {}) {
  const cfg = normalizeTerminal(raw);
  const out = [];
  const has = (set, id) => !(set instanceof Set) || set.has(id);
  if (cfg.doorWall && cfg.doorWall !== DOORS_IN_REGION) {
    if (!has(facts.walls, cfg.doorWall)) out.push("a porta ligada não existe mais na cena (Parede apagada)");
    else if (facts.doors instanceof Set && !facts.doors.has(cfg.doorWall)) out.push("a Parede ligada não é uma porta (marque o tipo da Parede como Porta)");
  }
  if (cfg.trapRegion && !has(facts.regions, cfg.trapRegion)) out.push("a Armadilha a desligar aponta para uma Região que não existe mais");
  else if (cfg.trapRegion && facts.trapRegions instanceof Set && !facts.trapRegions.has(cfg.trapRegion)) out.push("a Região a desligar não tem nenhum comportamento de Armadilha");
  if (cfg.alarmTrapRegion && !has(facts.regions, cfg.alarmTrapRegion)) out.push("a Armadilha do alarme aponta para uma Região que não existe mais");
  else if (cfg.alarmTrapRegion && facts.trapRegions instanceof Set && !facts.trapRegions.has(cfg.alarmTrapRegion)) out.push("a Região do alarme não tem nenhum comportamento de Armadilha");
  if (cfg.cameraToken && !has(facts.tokens, cfg.cameraToken)) out.push("o Token da câmera não existe mais na cena");
  if (cfg.journal && facts.journalOk === false) out.push("o Diário ligado não existe mais");
  if (!successPlan(cfg).length) out.push("não faz nada ao ser invadido (ligue uma porta, uma Armadilha, as luzes, um Diário, uma câmera ou escreva uma nota)");
  return out;
}

/** O centro da caixa que contém as listas planas de pontos `[x,y,x,y…]` (polígonos de uma Região); null se não há ponto. */
export function boundsCenter(pointLists = []) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const list of pointLists ?? []) {
    const p = Array.from(list ?? [], Number);
    for (let i = 0; i + 1 < p.length; i += 2) {
      if (!Number.isFinite(p[i]) || !Number.isFinite(p[i + 1])) continue;
      minX = Math.min(minX, p[i]); maxX = Math.max(maxX, p[i]);
      minY = Math.min(minY, p[i + 1]); maxY = Math.max(maxY, p[i + 1]);
    }
  }
  return Number.isFinite(minX) ? { x: (minX + maxX) / 2, y: (minY + maxY) / 2 } : null;
}
