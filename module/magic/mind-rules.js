/**
 * Mente mínima (1.133.0): o Desgaste mental. Regras PURAS (sem Foundry), todo número entra por parâmetro
 * (`MIND_DEFAULTS` são só os valores de partida; no jogo vêm das opções do bloco `mentalStrain`).
 *
 * Em uma frase: cada uso de Habilidade que conta tem um PESO; o Desgaste que ele deixa cresce com o QUADRADO
 * de quanto o peso é da capacidade (usar 1% cem vezes cansa muito menos do que 70% dez vezes). O Desgaste
 * tira da capacidade que sobra e enfraquece a Magia; cai por rodada e o Descanso zera. Em cima da capacidade,
 * nada que conta pode mais ser usado.
 */

/** Valores de partida (as opções do bloco "Desgaste mental" nascem com estes). */
export const MIND_DEFAULTS = Object.freeze({
  /** Capacidade = Magia base × isto + nível da Manipulação de Mana × o próximo. */
  magicFactor: 2,
  manipulationFactor: 10,
  /** Uma Habilidade pronta pesa este % do tamanho dela (o custo sugerido). */
  weightPercent: 30,
  /** F: Desgaste ganho por uso = F × capacidade × p². */
  strainFactor: 0.5,
  /** Horas de jogo para a mente se recuperar do Desgaste cheio (100% da capacidade) sem Descanso. */
  recoveryHours: 3,
  /** Segundos de uma rodada (`CONFIG.time.roundTime`): o combate recupera no mesmo ritmo do relógio do mundo. */
  roundSeconds: 6,
  /** Quanto conta a tecnologia de implante (% do peso). */
  techPercent: 50,
  /** Capacidade mínima: quem tem Magia 0 não fica travado para sempre (ciborgue sem magia). */
  capacityFloor: 10
});

const num = (value, fallback = 0) => (Number.isFinite(Number(value)) ? Number(value) : fallback);
const round2 = value => Math.round(value * 1000) / 1000;

/** Junta o que veio das opções com os valores de partida (número inválido cai no padrão). */
export function mindTuning(overrides = {}) {
  const out = {};
  for (const [key, fallback] of Object.entries(MIND_DEFAULTS)) {
    const value = Number(overrides?.[key]);
    out[key] = Number.isFinite(value) && value >= 0 ? value : fallback;
  }
  return out;
}

/** Capacidade de processamento: Magia base (sem o Desgaste) × fator + nível da Manipulação × fator, com um piso. */
export function mindCapacity({ magicBase = 0, manipulationLevel = 0 } = {}, tuning = MIND_DEFAULTS) {
  const t = mindTuning(tuning);
  const raw = Math.max(0, num(magicBase)) * t.magicFactor + Math.max(0, num(manipulationLevel)) * t.manipulationFactor;
  return round2(Math.max(t.capacityFloor, raw));
}

/**
 * O peso de um uso. Habilidade pronta: `weightPercent` do tamanho (o custo sugerido). Circuito desenhado na hora
 * (`kind: "circuit"`, ainda não se lança): a complexidade inteira.
 */
export function useWeight({ kind = "skill", size = 0, complexity = 0 } = {}, tuning = MIND_DEFAULTS) {
  if (kind === "circuit") return round2(Math.max(0, num(complexity)));
  return round2((Math.max(0, num(size)) * mindTuning(tuning).weightPercent) / 100);
}

/** p = peso ÷ capacidade (sem teto: um uso maior que a capacidade dá p > 1). Capacidade 0 e peso > 0 conta como 1. */
export function strainRatio(weight, capacity) {
  const w = Math.max(0, num(weight));
  const c = num(capacity);
  if (w <= 0) return 0;
  return c > 0 ? w / c : 1;
}

/** Desgaste ganho por um uso: F × capacidade × p². */
export function strainGain({ weight = 0, capacity = 0 } = {}, tuning = MIND_DEFAULTS) {
  const p = strainRatio(weight, capacity);
  return round2(mindTuning(tuning).strainFactor * Math.max(0, num(capacity)) * p * p);
}

/** O Desgaste nunca passa da capacidade (nem fica abaixo de 0). */
export function clampStrain(strain, capacity) {
  return round2(Math.min(Math.max(0, num(capacity)), Math.max(0, num(strain))));
}

/** Capacidade que sobra: capacidade − Desgaste − o que as Habilidades Ativas seguram. */
export function availableCapacity({ capacity = 0, strain = 0, held = 0 } = {}) {
  return round2(Math.max(0, num(capacity) - Math.max(0, num(strain)) - Math.max(0, num(held))));
}

/**
 * O Desgaste depois de `rounds` rodadas (piso 0). A mente volta da capacidade inteira em `recoveryHours` horas de jogo:
 * por rodada cai capacidade × roundSeconds ÷ (horas × 3600), em combate e fora dele (o relógio conta em rodadas de 6 s).
 * `recoveryHours` 0 = volta na hora.
 */
export function strainDecayPerRound(capacity = 0, tuning = MIND_DEFAULTS) {
  const t = mindTuning(tuning);
  const cap = Math.max(0, num(capacity));
  return t.recoveryHours > 0 ? (cap * Math.max(0, t.roundSeconds)) / (t.recoveryHours * 3600) : cap;
}

export function strainDecay({ strain = 0, capacity = 0, rounds = 1 } = {}, tuning = MIND_DEFAULTS) {
  const drop = strainDecayPerRound(capacity, tuning) * Math.max(0, num(rounds));
  return round2(Math.max(0, num(strain) - drop));
}

/**
 * Quanto a Magia perde (inteiro >= 0): proporcional ao Desgaste ÷ capacidade; com o Desgaste na capacidade a Magia
 * vai a 0. Mexe só no atributo de rolagem (buffDelta), nunca na Mana ou na Vida máximas.
 */
export function mindDebuff({ magicBase = 0, strain = 0, capacity = 0 } = {}) {
  const base = Math.max(0, num(magicBase));
  const c = num(capacity);
  if (base <= 0 || c <= 0) return 0;
  const ratio = Math.min(1, Math.max(0, num(strain)) / c);
  return Math.min(base, Math.round(base * ratio));
}

/** O Desgaste chegou à capacidade: o que conta não pode mais ser usado. */
export function atMindLimit({ strain = 0, capacity = 0 } = {}) {
  return num(capacity) > 0 && num(strain) >= num(capacity);
}

/** A carga de um uso: peso ÷ capacidade que sobrava ANTES dele (sem nada sobrando e com peso, estoura). */
export function headacheLoad(weight, availableBefore) {
  const w = Math.max(0, num(weight));
  if (w <= 0) return 0;
  const a = num(availableBefore);
  return a > 0 ? w / a : Number.POSITIVE_INFINITY;
}

/** Faixas da dor de cabeça (a mesa vê só a frase, nunca o número). Até 70% nada. */
export const HEADACHE_BANDS = Object.freeze([
  { max: 0.7, phrase: "" },
  { max: 0.9, phrase: "uma pressão nas têmporas" },
  { max: 1, phrase: "uma dor de cabeça forte" },
  { max: Number.POSITIVE_INFINITY, phrase: "a cabeça parece rachar" }
]);

/** A frase da carga (peso ÷ capacidade que sobrava), ou "" quando não dói. */
export function headachePhrase(load) {
  const l = Number(load) || 0;
  for (const band of HEADACHE_BANDS) if (l <= band.max) return band.phrase;
  return HEADACHE_BANDS[HEADACHE_BANDS.length - 1].phrase;
}

/**
 * O quanto um uso conta (0 a 1), pela natureza e pela origem:
 *  - mágico: 100%, de onde vier;
 *  - tecnológico: só o que vem de um IMPLANTE ou prótese (programa numa placa dentro do corpo, ou Habilidade que um
 *    implante concede), a `techPercent` (50%); placa fora do corpo (fuzil, colete, deck de mão) não conta;
 *  - físico não mágico e o corpo nativo de uma espécie: 0.
 */
export function strainSourceFactor({ magic = false, tech = false, fromImplant = false } = {}, tuning = MIND_DEFAULTS) {
  if (magic) return 1;
  if (tech && fromImplant) return Math.min(1, mindTuning(tuning).techPercent / 100);
  return 0;
}

/**
 * A chave `grantedBySource` de uma Habilidade concedida vem de um implante/prótese?
 *  - `device:<ref>:<uid>`: programa numa placa; conta se a placa mora num implante instalado (`<parte>~<uid>`), ou se o
 *    Item da placa é ele mesmo um implante (`itemIsImplant`);
 *  - `<id da parte>:<n>`: modificação instalada numa Parte do Corpo (`isBodyPart`);
 *  - um id de Item: conta se o Item é um implante/prótese (`itemIsImplant`).
 * Tudo o que depende de documentos entra por função, para a regra ficar pura.
 * @param {string} key
 * @param {{isBodyPart?:(id:string)=>boolean, itemIsImplant?:(id:string)=>boolean}} lookup
 */
export function grantSourceIsImplant(key, { isBodyPart = () => false, itemIsImplant = () => false } = {}) {
  const text = String(key ?? "");
  if (!text) return false;
  const device = /^device:([^:]+):(.+)$/.exec(text);
  if (device) return device[1].includes("~") || Boolean(itemIsImplant(device[1]));
  const mod = /^([^:]+):(\d+)$/.exec(text);
  if (mod) return Boolean(isBodyPart(mod[1]));
  return Boolean(itemIsImplant(text));
}

/** Soma dos pesos que as Habilidades Ativas seguram. */
export function heldWeight(weights = []) {
  return round2(weights.reduce((sum, w) => sum + Math.max(0, num(w)), 0));
}

/** O que a janela do Mestre desenha: as larguras (em %) da barra e os números. */
export function mindView({ capacity = 0, strain = 0, held = 0, magicBase = 0 } = {}) {
  const c = Math.max(0, num(capacity));
  const s = Math.min(c, Math.max(0, num(strain)));
  const h = Math.min(Math.max(0, c - s), Math.max(0, num(held)));
  const free = Math.max(0, c - s - h);
  const pct = value => (c > 0 ? Math.round((value / c) * 1000) / 10 : 0);
  const debuff = mindDebuff({ magicBase, strain: s, capacity: c });
  return {
    capacity: round2(c),
    strain: round2(s),
    held: round2(h),
    available: round2(free),
    strainPercent: pct(s),
    heldPercent: pct(h),
    freePercent: pct(free),
    magicBase: Math.max(0, num(magicBase)),
    magicNow: Math.max(0, num(magicBase)) - debuff,
    debuff
  };
}
