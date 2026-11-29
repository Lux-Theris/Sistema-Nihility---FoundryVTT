/**
 * Invasão (lote 1, 1.127.0) — a parte pura e testada. Quem lê fichas, abre o minigame e posta cards é
 * `invasion/invasion.js`. Tudo aqui recebe os números como parâmetro e não toca em Foundry.
 *
 * A Invasão tem duas versões que ligam e desligam separadas: a TECNOLÓGICA (software num cyberdeck, a Firewall
 * defende) e a MÁGICA (feitiço de quebra num foco arcano, a Proteção arcana defende). Um software de Invasão é um
 * Programa (Lote 9) com `program.invasion.enabled`; este arquivo só decide o que é Invasão e o quanto ela custa de fazer.
 */

import { drawMinigame } from "./minigames.js";

/** Os minigames do campo `program.invasion.minigame`: os quatro jogos e o Sorteado (um dos quatro a cada uso). */
export const INVASION_MINIGAMES = ["sequence", "circuit", "password", "trace", "random"];
export const MINIGAME_LABELS = { sequence: "Sequência", circuit: "Circuito", password: "Senha", trace: "Rastreio", random: "Sorteado" };
export const PLAYABLE_MINIGAMES = ["sequence", "circuit", "password", "trace"];

/** O que o programa invade: Ator com tecnologia, Ator com magia, Terminal/Selo (lote 3) ou os dois (Ator de qualquer tipo e Terminal). */
export const INVASION_TARGETS = ["tech", "magic", "terminal", "both"];
export const TARGET_LABELS = { tech: "Ator com tecnologia", magic: "Ator com magia", terminal: "Terminal / Selo", both: "Os dois" };

const int = (value, fallback = 0) => {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) ? n : fallback;
};
const natural = (value, fallback = 0) => Math.max(0, int(value, fallback));

/** O `program.invasion` normalizado (campos faltando, texto fora da lista). */
export function normalizeInvasion(raw = {}) {
  const r = raw ?? {};
  return {
    enabled: Boolean(r.enabled),
    minigame: INVASION_MINIGAMES.includes(r.minigame) ? r.minigame : "sequence",
    target: INVASION_TARGETS.includes(r.target) ? r.target : "tech",
    prepRounds: natural(r.prepRounds)
  };
}

/**
 * Qual minigame roda de fato: o pedido, ou (Sorteado) um dos quatro sorteado pela semente do uso. Sem semente, o
 * Sorteado cai na Sequência (só acontece ao ler um resultado antigo).
 * @returns {{requested:string, played:string, drawn:boolean, hint:string}}
 */
export function resolveMinigame(minigame, seed = null) {
  const requested = INVASION_MINIGAMES.includes(minigame) ? minigame : "sequence";
  return {
    requested,
    played: drawMinigame(requested, seed),
    drawn: requested === "random",
    hint: requested === "random" ? "Sorteado: a cada uso joga um dos quatro (Sequência, Circuito, Senha ou Rastreio)." : ""
  };
}

/* ------------------------------------------------------------------ versão e alvo */

/**
 * A versão da Invasão de um programa: a natureza da placa manda (tecnológica → tecnológica; foco arcano → mágica);
 * a placa tecnomágica vai pelo alvo do programa ("magic" → mágica, o resto → tecnológica).
 * @returns {"tech"|"magic"}
 */
export function invasionVersion({ hostNature = "tech", target = "tech" } = {}) {
  if (hostNature === "magic") return "magic";
  if (hostNature === "technomagic") return target === "magic" ? "magic" : "tech";
  return "tech";
}

/**
 * O que o alvo "tem", a partir de contagens que quem chama lê da ficha.
 * Tecnologia: Nave/Veículo, Item de tecnologia equipado (implante, placa, aparelho), implante/prótese de tecnologia
 * instalado, parte-prótese, Skill tecnológica, Traço mecânico. Magia: Skill mágica, Item mágico equipado, implante mágico.
 * @param {{ship?:boolean, techItems?:number, techMods?:number, prostheses?:number, techSkills?:number, mechanicalTrait?:boolean, magicSkills?:number, magicItems?:number, magicMods?:number}} counts
 */
export function invasionFacts(counts = {}) {
  const c = counts ?? {};
  const hasTech = Boolean(c.ship) || Boolean(c.mechanicalTrait) || natural(c.techItems) + natural(c.techMods) + natural(c.prostheses) + natural(c.techSkills) > 0;
  const hasMagic = natural(c.magicSkills) + natural(c.magicItems) + natural(c.magicMods) > 0;
  return { hasTech, hasMagic, isShip: Boolean(c.ship) };
}

/**
 * O alvo serve a esta Invasão? Confere o alvo do programa (a versão tem de caber nele) e se o Ator tem a coisa
 * (tecnologia ou magia) que a versão ataca. Um programa só de Terminal não invade Ator.
 * @returns {{ok:boolean, reason:string}}
 */
export function targetQualifies({ version = "tech", programTarget = "tech", facts = {} } = {}) {
  if (programTarget === "terminal") return { ok: false, reason: "este programa só invade Terminais e Selos (a Região), não um Ator" };
  if (programTarget !== "both" && programTarget !== version) {
    return { ok: false, reason: programTarget === "tech" ? "este programa só invade quem tem tecnologia, e a placa é mágica" : "este programa só invade quem tem magia, e a placa é tecnológica" };
  }
  if (version === "magic") return facts.hasMagic ? { ok: true, reason: "" } : { ok: false, reason: "o alvo não tem magia para invadir" };
  return facts.hasTech ? { ok: true, reason: "" } : { ok: false, reason: "o alvo não tem tecnologia para invadir" };
}

/** A versão está ligada nas Regras da Mesa? (`enabled` = `{tech, magic}`) */
export function versionEnabled(version, enabled = {}) {
  return version === "magic" ? Boolean(enabled.magic) : Boolean(enabled.tech);
}

/* ------------------------------------------------------------------ dificuldade */

/**
 * Tabela de dificuldade pela diferença `defesa - nível da Skill` (de -3 a +3; fora disso trava no extremo, e o
 * excesso acima de +3 aperta o tempo). Defesa = nível é "médio". Quanto maior a defesa: grade maior, sequência
 * mais comprida, menos tempo e menos tentativas.
 */
export const DIFFICULTY_TABLE = Object.freeze({
  "-3": { size: 4, length: 2, seconds: 45, attempts: 4, label: "muito fácil" },
  "-2": { size: 4, length: 3, seconds: 40, attempts: 4, label: "fácil" },
  "-1": { size: 5, length: 3, seconds: 35, attempts: 3, label: "fácil" },
  "0": { size: 5, length: 4, seconds: 30, attempts: 3, label: "médio" },
  "1": { size: 6, length: 4, seconds: 28, attempts: 3, label: "difícil" },
  "2": { size: 6, length: 5, seconds: 24, attempts: 2, label: "difícil" },
  "3": { size: 7, length: 5, seconds: 20, attempts: 2, label: "muito difícil" }
});

/** Segundos extras que a Manipulação de Mana dá na versão mágica: nível × 10/3, arredondado (Nv 3 = +10 s), no máximo +30. */
export function manipulationBonusSeconds(level) {
  return Math.min(30, Math.round((natural(level) * 10) / 3));
}

/**
 * Dificuldade de uma Invasão.
 * @param {{defense?:number, level?:number, version?:"tech"|"magic", manipulationLevel?:number, timePercent?:number}} input
 * @returns {{delta:number, label:string, size:number, length:number, seconds:number, attempts:number, bonusSeconds:number, defense:number, level:number}}
 */
export function invasionDifficulty({ defense = 0, level = 1, version = "tech", manipulationLevel = 0, timePercent = 100 } = {}) {
  const d = natural(defense);
  const lv = Math.max(1, natural(level, 1));
  const delta = d - lv;
  const row = DIFFICULTY_TABLE[String(Math.max(-3, Math.min(3, delta)))];
  const extra = Math.max(0, delta - 3);
  const bonusSeconds = version === "magic" ? manipulationBonusSeconds(manipulationLevel) : 0;
  const scale = Math.max(10, natural(timePercent, 100)) / 100;
  const base = Math.max(10, row.seconds - 2 * extra);
  return {
    delta,
    label: extra > 0 ? "impossível de tão difícil" : row.label,
    size: Math.min(8, row.size + (extra >= 2 ? 1 : 0)),
    length: Math.min(7, row.length + (extra >= 2 ? 1 : 0)),
    seconds: Math.max(5, Math.round((base + bonusSeconds) * scale)),
    attempts: row.attempts,
    bonusSeconds,
    defense: d,
    level: lv
  };
}

/** "0:23" a partir de segundos (nunca negativo). */
export function clockText(seconds) {
  const s = Math.max(0, Math.ceil(Number(seconds) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/* ------------------------------------------------------------------ resultado */

export const FAIL_REASONS = { time: "o tempo acabou", attempts: "as tentativas acabaram", gaveUp: "desistiu", flipped: "virado pelo Mestre" };

/**
 * Lê o resultado que o cliente de quem invade mandou (não confiável): números dentro das faixas da dificuldade que o
 * MESTRE recalculou. O Mestre sempre pode virar o resultado, então isto só limpa o formato.
 * @returns {{success:boolean, reason:"ok"|"time"|"attempts"|"gaveUp", timeLeft:number, attemptsUsed:number, minigame:string}}
 */
export function normalizeInvasionResult(raw = {}, difficulty = {}) {
  const r = raw ?? {};
  const success = r.success === true;
  const reasonRaw = String(r.reason ?? "");
  const reason = success ? "ok" : ["time", "attempts", "gaveUp"].includes(reasonRaw) ? reasonRaw : "gaveUp";
  const limit = Math.max(0, Number(difficulty.seconds) || 0);
  const attemptsMax = Math.max(1, natural(difficulty.attempts, 1));
  return {
    success,
    reason,
    timeLeft: success ? Math.min(limit, Math.max(0, Math.round(Number(r.timeLeft) || 0))) : 0,
    attemptsUsed: Math.min(attemptsMax, Math.max(0, natural(r.attemptsUsed))),
    minigame: INVASION_MINIGAMES.includes(r.minigame) ? r.minigame : "sequence"
  };
}

/** Sobrar metade do tempo (ou mais) numa Invasão que deu certo é o "bônus de tempo" que o card do Mestre destaca. */
export function halfTimeLeft(result, difficulty) {
  return Boolean(result?.success) && Number(difficulty?.seconds) > 0 && Number(result.timeLeft) * 2 >= Number(difficulty.seconds);
}

/** Texto curto do resultado para o card: "sobrou 0:12 de 0:30, 1 de 3 tentativas" ou "o tempo acabou". */
export function resultSummary(result, difficulty) {
  if (!result?.success) return FAIL_REASONS[result?.reason] ?? "falhou";
  return `sobrou ${clockText(result.timeLeft)} de ${clockText(difficulty.seconds)}, usou ${result.attemptsUsed} de ${difficulty.attempts} tentativa(s)`;
}

/* ------------------------------------------------------------------ penalidades de falha (card do Mestre) */

/** A fórmula do Choque: 2d6 Elétrico sobre quem invadiu. */
export const SHOCK_FORMULA = "2d6";

/**
 * Os botões do card de falha, na ordem da prancha. "Deck travado" liga o `off` da placa por N rodadas; "Curto" só na
 * versão tecnológica (a placa dá curto-circuito); "Eu narro" não faz nada no sistema.
 * @returns {{id:string, label:string, title:string}[]}
 */
export function failurePenalties({ version = "tech", lockRounds = 2, hasHost = true } = {}) {
  const rounds = Math.max(1, natural(lockRounds, 2));
  const magic = version === "magic";
  const list = [
    { id: "alarm", label: "Alarme", title: "Avisa quem é dono do alvo, com um aviso na tela" },
    { id: "shock", label: magic ? `Retorno ${SHOCK_FORMULA}` : `Choque ${SHOCK_FORMULA}`, title: `${SHOCK_FORMULA} de dano Elétrico em quem invadiu (card de dano normal)` },
    ...(hasHost ? [{ id: "lock", label: magic ? `Foco travado ${rounds} rd` : `Deck travado ${rounds} rd`, title: `${magic ? "O foco" : "A placa"} fica desligado por ${rounds} rodada(s)` }] : [])
  ];
  if (!magic && hasHost) list.push({ id: "short", label: "Curto", title: "A placa dá curto-circuito (d100)" });
  list.push({ id: "narrate", label: "Eu narro", title: "Nada acontece no sistema; o Mestre narra" });
  return list;
}

/* ------------------------------------------------------------------ o que a ficha mostra (aba Invasão) */

/** Etiquetas de um software na aba: custo e minigame ("2 de Reserva", "Sequência"). */
export function softwareTags({ costText = "", invasion = {} } = {}) {
  const inv = normalizeInvasion(invasion);
  const tags = [];
  if (costText) tags.push(costText);
  tags.push(MINIGAME_LABELS[inv.minigame]);
  if (inv.prepRounds > 0) tags.push(`preparo ${inv.prepRounds} rd`);
  return tags;
}

/** O que a versão do hospedeiro mostra no lugar da Reserva: o foco arcano gasta "Mana normal". */
export function hostCostLine({ nature = "tech", energyLabel = "Mana", reserveText = "" } = {}) {
  if (nature === "magic") return `${energyLabel} normal`;
  if (nature === "technomagic") return reserveText ? `Reserva ${reserveText}, depois ${energyLabel}` : `Reserva, depois ${energyLabel}`;
  return reserveText ? `Reserva ${reserveText}` : "Reserva";
}

/* ------------------------------------------------------------------ o card do Mestre (prancha 6) */

/** O nome da defesa de cada versão. */
export const DEFENSE_NAMES = { tech: "Firewall", magic: "Proteção arcana" };

/**
 * O que o card de resultado mostra, a partir do que ele guarda (`card`): título, tom e linhas "rótulo → valor". Pura.
 * @param {{success:boolean, version:string, invaderName:string, targetName:string, minigame:string, difficulty:object, result:object, flippedFrom?:boolean}} card
 * @returns {{title:string, tone:"ok"|"bad", lines:[string,string][]}}
 */
export function invasionCardView(card = {}) {
  const diff = card.difficulty ?? {};
  const result = card.result ?? {};
  const played = resolveMinigame(card.minigame);
  const version = card.version === "magic" ? "magic" : "tech";
  const lines = [
    ["Minigame", `${MINIGAME_LABELS[played.played]} · ${resultSummary({ ...result, success: Boolean(card.success) }, diff)}`],
    [`${DEFENSE_NAMES[version]} ${diff.defense ?? 0} × Skill Nv ${diff.level ?? 1}`, diff.label ?? ""]
  ];
  if (version === "magic" && Number(diff.bonusSeconds) > 0) lines.push(["Manipulação de Mana", `+${diff.bonusSeconds} s de tempo`]);
  if (card.success && halfTimeLeft({ ...result, success: true }, diff)) lines.push(["Sobrou metade do tempo", "bônus de tempo: +1 rodada de efeito (o Mestre decide)"]);
  if (card.flippedFrom) lines.push(["Resultado virado", "o Mestre virou este resultado"]);
  for (const extra of Array.isArray(card.extraLines) ? card.extraLines : []) if (Array.isArray(extra) && extra.length === 2) lines.push([String(extra[0]), String(extra[1])]);
  return {
    title: `${card.success ? "Invasão deu certo" : "Invasão falhou"} · ${card.invaderName ?? "?"} → ${card.targetName ?? "?"}`,
    tone: card.success ? "ok" : "bad",
    lines
  };
}

/**
 * O nível de quem hackeia uma nave (Abordagem): o da melhor Habilidade de Invasão TECNOLÓGICA que a pessoa tem instalada;
 * sem nenhuma, `fallback` (1). Dono, 28/11: "sim" a trocar o nível fixo 1 pelo da melhor Skill.
 */
export function hackerLevelFrom(levels = [], fallback = 1) {
  const best = Math.max(0, ...(levels ?? []).map(n => Math.floor(Number(n) || 0)));
  return best >= 1 ? best : Math.max(1, Math.floor(Number(fallback) || 1));
}
