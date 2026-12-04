/**
 * Minigame "Senha" (Invasão, 1.130.0; refeito) — terminal estilo Fallout, PURO e testado.
 *
 * A tela é um bloco de "lixo" (caracteres soltos) em linhas, com 10 a 16 palavras-código escondidas no meio. Uma delas é
 * a senha. Clicar numa palavra é um CHUTE; o único retorno é a SEMELHANÇA ("3 de 6 letras certas": a mesma letra na
 * mesma posição). NADA é riscado sozinho e o histórico de chutes fica à vista. Chute errado gasta um chute; acabaram os
 * chutes (ou o tempo): falha. Não há garantia de vitória por construção: só que a senha está na lista, que as palavras
 * são todas diferentes e que há pistas (algumas palavras parecidas com a senha).
 *
 * BÔNUS DOS COLCHETES: pares "[ ]", "( )", "{ }" e "< >" na MESMA linha, em volta de lixo puro (o par nunca atravessa
 * uma palavra). Clicar num par (cada um uma vez): na maioria das vezes tira uma palavra errada da tela (vira pontos);
 * mais raro, devolve um chute gasto. Se não há chute para devolver, tira uma palavra no lugar. O efeito de cada par é
 * sorteado já na geração (determinístico pela semente).
 *
 * Pele mágica: as palavras são "nomes verdadeiros" em glifos (cada letra vira um glifo, 1 para 1: a regra é a mesma) e o
 * lixo são sinais soltos. Todo texto aqui é sem acento e em maiúsculas; o glifo é só a forma de mostrar.
 */
import { makeRng } from "./sequence-rules.js";

const split = text => text.trim().split(/\s+/);

/** Palavras por tamanho (5 a 8), todas distintas, sem acento, em maiúsculas. Cada tamanho tem folga sobre as 16 do maior jogo. */
export const WORDS = Object.freeze({
  5: Object.freeze(split("PORTA MUNDO TERRA FERRO NAVIO LIVRO PEDRA CAMPO VENTO NUVEM PRAIA SINAL TEMPO CARTA MORTE PONTE RAIVA SONHO FORCA LUGAR BARCO CHAVE DENTE FESTA GENTE HONRA LINHA NORTE PLANO QUEDA REINO SALTO TORRE VIDRO BANCO CINZA FAROL GRAMA LAGOA METAL NOITE PRATA SELVA TINTA ASTRO BRASA CORPO DEUSA RUINA SABIO LANCA")),
  6: Object.freeze(split("FALCAO DRAGAO CAVALO ESPADA FLORES GUERRA ESCUDO MESTRE MAGICO TEMPLO PLANTA RAINHA TROVAO FLECHA CIDADE VIAGEM ALDEIA CORUJA FLAUTA JARDIM TECIDO SEGUIR SOMBRA BRUXAS CAMELO PIRATA FUMACA LENDAS ONDINA ESPIAO LADRAO ARMADA CORDAO MONTES MISSAO LEGIAO PRISAO VULCAO PRISMA ILUSAO PORTAL")),
  7: Object.freeze(split("CAVERNA CASTELO ESTRELA TESOURO NEBLINA VITORIA CAMINHO FEITICO CORAGEM DESTINO ORACULO PANTANO REBELDE SEGREDO FRAGATA CRISTAL ESPELHO MURALHA DESERTO PLANETA GIGANTE CAPITAO VIGILIA TAVERNA PALACIO CAMPEAO DESAFIO SOLDADO TEMPLOS ESCUDOS ESPADAS CAVALOS DRAGOES MESTRES")),
  8: Object.freeze(split("NAUFRAGO CORSARIO TROVADOR LANTERNA ARQUEIRO GUARDIAO MENSAGEM CORRENTE MONTANHA ARMADURA FLORESTA MISTERIO ESCRITOR VIAJANTE ALQUIMIA MEDALHAO BATALHAO CORREDOR CENTAURO BRUXARIA MARTELOS ESTRADAS FERREIRO TAVERNAS ESQUADRA CATEDRAL MONSTROS LUMINOSO SOMBRIOS ELEMENTO PRINCESA EXPLORAR FANTASMA"))
});

/** O alfabeto A-Z em glifos (pele mágica): uma letra, um glifo. */
export const GLYPH_ALPHABET = Object.freeze(["ᚠ", "ᚢ", "ᚦ", "ᚨ", "ᚱ", "ᚲ", "ᚷ", "ᚹ", "ᚺ", "ᚾ", "ᛁ", "ᛃ", "ᛇ", "ᛈ", "ᛉ", "ᛊ", "ᛏ", "ᛒ", "ᛖ", "ᛗ", "ᛚ", "ᛜ", "ᛞ", "ᛟ", "ᛠ", "ᛡ"]);
/** O "lixo" de cada pele: nunca contém letras, glifos de palavra nem colchetes. */
export const JUNK_TECH = Object.freeze([..."!@#$%^&*_+=;:'\",.?/\\|~-"]);
export const JUNK_MAGIC = Object.freeze([..."·∴∵⁖⁘⁙※†‡§¶•∘⋅◦"]);
/** Os quatro pares de colchetes. */
export const BRACKET_PAIRS = Object.freeze([["[", "]"], ["(", ")"], ["{", "}"], ["<", ">"]]);

export const LINE_WIDTH = 28;
const MIN_LEN = 5;
const MAX_LEN = 8;
const MIN_WORDS = 10;
const MAX_WORDS = 16;
/** Chance de um par devolver um chute em vez de tirar uma palavra. */
export const RESTORE_CHANCE = 0.25;
/** Fração das palavras erradas sorteadas já parecida com a senha (pelo menos 1 letra no lugar): são as pistas. */
export const SIMILAR_SHARE = 0.4;

const clampInt = (value, min, max, fallback) => {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

/** Semelhança: quantas letras (símbolos) estão na mesma posição nas duas palavras. */
export function likeness(a, b) {
  const x = typeof a === "string" ? [...a] : a;
  const y = typeof b === "string" ? [...b] : b;
  let n = 0;
  for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] === y[i]) n++;
  return n;
}

/** A palavra na pele: letras (tech) ou glifos (magic). */
export function skinWord(word, skin) {
  if (skin !== "magic") return word;
  return [...word].map(ch => GLYPH_ALPHABET[ch.charCodeAt(0) - 65] ?? ch).join("");
}

function shuffle(list, rng) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Sorteia `count` palavras de tamanho `len`: a senha, as pistas (parecidas com ela) e as outras. Devolve {words, secret}.
 * `spread` (0 a 1): a fração das palavras que, em vez de sorteadas, são as que MENOS se parecem com as já escolhidas. Palavras
 * que não dividem letras entre si dão pistas fracas (um 0 quase não risca nada): é a alavanca de dificuldade das linhas altas.
 * `loner`: a senha é a palavra que menos se parece com as outras (as pistas dizem pouco sobre ela).
 */
function drawWords(len, count, rng, similarShare, spread, loner) {
  const pool = shuffle(WORDS[len], rng);
  const secretWord = pool[0];
  const rest = pool.slice(1);
  const similar = rest.filter(w => likeness(w, secretWord) >= 1);
  const other = rest.filter(w => likeness(w, secretWord) < 1);
  const wantSimilar = Math.min(similar.length, Math.round((count - 1) * similarShare));
  const picked = [...similar.slice(0, wantSimilar)];
  const left = shuffle([...other, ...similar.slice(wantSimilar)], rng);
  const sparse = Math.round((count - 1 - picked.length) * Math.min(1, Math.max(0, spread)));
  const overlap = (w, set) => set.reduce((sum, x) => sum + likeness(w, x), 0);
  for (let i = 0; i < sparse && left.length; i++) {
    const chosen = [secretWord, ...picked];
    let best = 0;
    left.forEach((w, k) => { if (overlap(w, chosen) < overlap(left[best], chosen)) best = k; });
    picked.push(left.splice(best, 1)[0]);
  }
  for (const w of left) {
    if (picked.length >= count - 1) break;
    picked.push(w);
  }
  const words = shuffle([secretWord, ...picked.slice(0, count - 1)], rng);
  if (!loner) return { words, secret: words.indexOf(secretWord) };
  // a senha é a palavra mais "solitária" do grupo: o que os outros chutes dizem sobre ela é quase sempre 0
  let best = 0;
  const total = i => words.reduce((sum, w, k) => (k === i ? sum : sum + likeness(w, words[i])), 0);
  words.forEach((_, i) => { if (total(i) < total(best)) best = i; });
  return { words, secret: best };
}

/** Reparte as palavras pelas linhas (no máximo 2 por linha) e devolve, por linha, a lista de índices de palavra. */
function assignLines(count, rng) {
  const lines = Math.ceil(count / 2) + 1;
  const slots = shuffle(Array.from({ length: lines * 2 }, (_, i) => Math.floor(i / 2)), rng).slice(0, count);
  const out = Array.from({ length: lines }, () => []);
  slots.forEach((line, word) => out[line].push(word));
  return out;
}

/** Quebra `total` em `parts` pedaços de pelo menos `min` cada (sorteado). */
function splitGaps(total, parts, min, rng) {
  const gaps = Array(parts).fill(min);
  let left = total - min * parts;
  while (left > 0) {
    gaps[Math.floor(rng() * parts) % parts]++;
    left--;
  }
  return gaps;
}

/**
 * Gera uma Senha.
 * @param {{words?:number, length?:number, chutes?:number, seed?:number, skin?:"tech"|"magic", similarShare?:number, spread?:number, loner?:boolean}} input
 * @returns {{skin:string, length:number, words:string[], shown:string[], secret:number, chutes:number, seed:number,
 *   lines:object[][], pairs:{id:number,open:string,close:string,effect:"remove"|"restore"}[]}}
 *   `lines`: por linha, trechos `{k:"junk", text}`, `{k:"word", w}` ou `{k:"pair", id, open, close, text}`.
 */
export function generatePassword({ words = 12, length = 6, chutes = 4, seed = 1, skin = "tech", similarShare = SIMILAR_SHARE, spread = 0, loner = false } = {}) {
  const len = clampInt(length, MIN_LEN, MAX_LEN, 6);
  const count = clampInt(words, MIN_WORDS, MAX_WORDS, 12);
  const sk = skin === "magic" ? "magic" : "tech";
  const rng = makeRng(seed);
  const junk = sk === "magic" ? JUNK_MAGIC : JUNK_TECH;
  const junkText = n => Array.from({ length: n }, () => junk[Math.floor(rng() * junk.length) % junk.length]).join("");
  const { words: list, secret } = drawWords(len, count, rng, similarShare, spread, loner);
  const perLine = assignLines(count, rng);

  // 1) as linhas: lixo, palavra, lixo, palavra, lixo; os trechos de lixo são onde cabem os pares
  const lines = perLine.map(ids => {
    const gaps = splitGaps(LINE_WIDTH - ids.length * len, ids.length + 1, 2, rng);
    const parts = [];
    gaps.forEach((gap, i) => {
      parts.push({ k: "junk", text: junkText(gap) });
      if (i < ids.length) parts.push({ k: "word", w: ids[i] });
    });
    return parts;
  });

  // 2) os pares: dentro de um trecho de lixo (de >= 4 símbolos), com 2 ou mais de lixo entre as pontas
  const runs = [];
  lines.forEach((parts, li) => parts.forEach((p, pi) => { if (p.k === "junk" && p.text.length >= 4) runs.push({ li, pi }); }));
  const wantPairs = clampInt(Math.round(count / 3), 2, 5, 3);
  const chosen = shuffle(runs, rng).slice(0, Math.min(wantPairs, runs.length));
  const kinds = shuffle(BRACKET_PAIRS, rng);
  const pairs = [];
  const done = new Map(); // li -> [{pi, parts}] substituições, aplicadas de trás para frente
  chosen.forEach((run, id) => {
    const [open, close] = kinds[id % kinds.length];
    const part = lines[run.li][run.pi];
    const chars = [...part.text];
    const start = Math.floor(rng() * (chars.length - 3)); // 0..len-4
    const inner = 2 + Math.floor(rng() * (chars.length - start - 3)); // 2..len-start-2
    const before = chars.slice(0, start).join("");
    const middle = chars.slice(start + 1, start + 1 + inner).join("");
    const after = chars.slice(start + inner + 2).join("");
    pairs.push({ id, open, close, effect: rng() < RESTORE_CHANCE ? "restore" : "remove" });
    if (!done.has(run.li)) done.set(run.li, []);
    done.get(run.li).push({ pi: run.pi, parts: [{ k: "junk", text: before }, { k: "pair", id, open, close, text: middle }, { k: "junk", text: after }].filter(x => x.k === "pair" || x.text.length) });
  });
  for (const [li, subs] of done) {
    for (const sub of subs.sort((a, b) => b.pi - a.pi)) lines[li].splice(sub.pi, 1, ...sub.parts);
  }
  return { skin: sk, length: len, words: list, shown: list.map(w => skinWord(w, sk)), secret, chutes: clampInt(chutes, 1, 12, 4), seed: Number(seed) || 1, lines, pairs };
}

/** O estado inicial: nenhum chute, nenhuma palavra tirada, nenhum par usado. */
export function newPasswordGame(puzzle) {
  return { guesses: [], removed: [], used: [], refunds: 0, max: puzzle.chutes, status: "playing", last: "start" };
}

/**
 * Chuta a palavra `index`. `last`: "wrong" | "won" | "out" (acabaram os chutes) | "ignored".
 * @returns {object} o NOVO estado
 */
export function applyGuess(puzzle, state, index) {
  if (state.status !== "playing" || !Number.isInteger(index) || index < 0 || index >= puzzle.words.length) return { ...state, last: "ignored" };
  if (state.removed.includes(index) || state.guesses.some(g => g.index === index)) return { ...state, last: "ignored" };
  const hits = likeness(puzzle.words[index], puzzle.words[puzzle.secret]);
  const guesses = [...state.guesses, { index, hits }];
  if (index === puzzle.secret) return { ...state, guesses, status: "won", last: "won" };
  const next = { ...state, guesses };
  const out = passwordFailures(next) >= state.max;
  return { ...next, status: out ? "lost" : "playing", last: out ? "out" : "wrong" };
}

/** Palavras erradas ainda na tela (não tiradas e não chutadas), na ordem da lista. */
export function removableWords(puzzle, state) {
  return puzzle.words.map((_, i) => i).filter(i => i !== puzzle.secret && !state.removed.includes(i) && !state.guesses.some(g => g.index === i));
}

/**
 * Clica no par `id`. `last`: "removed" (tirou uma palavra errada, `word` = o índice) | "restored" (devolveu um chute) |
 * "empty" (o par valia uma palavra mas já não há nenhuma errada para tirar) | "ignored" (par inexistente ou já usado).
 * @returns {object} o NOVO estado (`word` só no caso "removed")
 */
export function applyBracket(puzzle, state, id) {
  const pair = puzzle.pairs.find(p => p.id === id);
  if (state.status !== "playing" || !pair || state.used.includes(id)) return { ...state, last: "ignored" };
  const used = [...state.used, id];
  const failures = passwordFailures(state);
  if (pair.effect === "restore" && failures > 0) return { ...state, used, refunds: state.refunds + 1, last: "restored" };
  const pool = removableWords(puzzle, state);
  if (!pool.length) return { ...state, used, last: "empty" };
  const rng = makeRng((Number(puzzle.seed) || 1) * 7919 + id * 104729 + state.guesses.length * 31 + state.removed.length);
  const word = pool[Math.floor(rng() * pool.length) % pool.length];
  return { ...state, used, removed: [...state.removed, word], last: "removed", word };
}

/** Chutes errados feitos, menos os devolvidos (o que acertou não conta como erro). */
export const passwordFailures = state => Math.max(0, state.guesses.length - (state.status === "won" ? 1 : 0) - state.refunds);
export const passwordLeft = state => Math.max(0, state.max - passwordFailures(state));
