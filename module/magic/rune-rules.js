/**
 * Catálogo de runas (Magia, Lote 0; docs/claude/magia.md). PURO: recebe os catálogos do sistema por parâmetro.
 *
 * Um catálogo só, com nome mágico e nome técnico por runa. A maioria nasce dos catálogos que já existem
 * (cada Tipo de Dano, cada Condição, cada alvo de Efeito, cada Estrutura), então um elemento novo do Mestre
 * já ganha a runa dele. O id da runa é `<grupo>:<chave do catálogo>`: renomear não quebra nada, reordenar
 * também não, e nunca é um índice de lista.
 *
 * Runa e Skill são coisas diferentes (decisão do dono, 26/11): nenhuma Skill concede runa sozinha.
 */
import { assignGlyphs, glyphByChar } from "./circuit-seed.js";

/** Os grupos por origem, na ordem em que aparecem no catálogo. */
export const RUNE_GROUPS = Object.freeze([
  { id: "control", label: "Controle e operação" },
  { id: "form", label: "Formas" },
  { id: "element", label: "Elementos (Tipos de Dano)" },
  { id: "effect", label: "Efeitos" },
  { id: "condition", label: "Condições" },
  { id: "structure", label: "Estruturas" },
  { id: "gm", label: "Do Mestre" }
]);

/** Os atributos de combate que um Efeito pode mudar (os 8 primeiros de NIHILITY.EFFECT_TARGETS). */
export const ATTRIBUTE_EFFECT_TARGETS = Object.freeze(["strength", "defense", "magic", "magicalDefense", "dexterity", "stealth", "perception", "precision"]);

/** Alvos de Efeito que o compilador do Lote 0 sabe escrever. Os outros viram runa, mas compilam num erro claro. */
export const SUPPORTED_EFFECT_TARGETS = Object.freeze([...ATTRIBUTE_EFFECT_TARGETS, "hp", "energy", "heal", "restoreEnergy", "shield", "movement", "push"]);

/**
 * Runas fixas (não vêm de catálogo). `kind` é o que o compilador faz com ela; `known` é "todos conhecem" (o tutorial:
 * Ignição, Número, o alvo, Ferir e o Físico bastam para o primeiro circuito).
 */
const FIXED = [
  { key: "fixation", group: "control", kind: "ignition", name: "Fixação", techName: "Fixação", meaning: "Começa um encantamento de arma no lugar da Ignição. Ligue Ferir e um elemento.", known: true },
  { key: "ignition", group: "control", kind: "ignition", name: "Ignição", techName: "Fonte", meaning: "Onde o circuito começa. Só uma por circuito; o compilador segue as linhas a partir dela.", known: true },
  { key: "number", group: "control", kind: "number", name: "Número", techName: "Constante", meaning: "Dá o valor da runa a que está ligada: dados, metros, rodadas, Mana.", known: true },
  { key: "cost", group: "control", kind: "cost", name: "Mana", techName: "Carga", meaning: "O custo da magia, em energia (o Número ligado).", known: false },
  { key: "range", group: "control", kind: "range", name: "Alcance", techName: "Antena", meaning: "Até onde chega, em metros (o Número ligado).", known: false },
  { key: "area", group: "control", kind: "area", name: "Área", techName: "Difusor", meaning: "O tamanho da forma de área, em metros (o Número ligado).", known: false },
  { key: "target", group: "control", kind: "target", name: "Quem atinge", techName: "Filtro", meaning: "Quem a área atinge: todos, todos menos quem lança, aliados ou inimigos.", known: false },
  { key: "repeat", group: "control", kind: "repeat", name: "Repetir", techName: "Laço", meaning: "Repete o golpe N vezes no mesmo uso (1 a 10), sem pagar de novo. Precisa de um Número.", known: false },
  { key: "while", group: "control", kind: "while", name: "Enquanto", techName: "Contínuo", meaning: "A magia fica ligada e gasta o Número ligado por rodada (Habilidade Ativa).", known: false },
  { key: "if", group: "control", kind: "if", name: "Se", techName: "Relé", meaning: "Só vale quando a condição escolhida é verdadeira (a mesma do \"Só se…\" das Skills).", known: false },
  { key: "sub", group: "control", kind: "sub", name: "Sub-círculo", techName: "Sub-rotina", meaning: "Um círculo menor dentro do círculo: vira uma Sub-Skill. Com a opção Combinada, todos saem juntos.", known: false },
  { key: "free", group: "control", kind: "free", name: "Livre", techName: "Comentário", meaning: "Texto que o sistema não calcula: o Mestre decide o que faz e quanto custa.", known: false },
  { key: "self", group: "form", kind: "form", name: "Em si", techName: "Autoteste", meaning: "Só em quem lança.", known: true, data: { targetType: "self" } },
  { key: "targeted", group: "form", kind: "form", name: "Projétil", techName: "Emissor", meaning: "Um alvo à escolha, dentro do alcance.", known: true, data: { targetType: "targeted" } },
  { key: "circle", group: "form", kind: "form", name: "Esfera", techName: "Pulso", meaning: "Uma área redonda: todos dentro dela.", known: false, data: { targetType: "emission", areaShape: "circle" } },
  { key: "cone", group: "form", kind: "form", name: "Cone", techName: "Leque", meaning: "Uma área em leque a partir de quem lança.", known: false, data: { targetType: "emission", areaShape: "cone" } },
  { key: "ray", group: "form", kind: "form", name: "Linha", techName: "Feixe", meaning: "Uma linha reta a partir de quem lança.", known: false, data: { targetType: "emission", areaShape: "ray" } },
  { key: "zone", group: "form", kind: "form", name: "Zona", techName: "Campo", meaning: "Uma área que fica no chão e age todo turno, por algumas rodadas.", known: false, data: { targetType: "zone", areaShape: "circle" } },
  { key: "damage", group: "effect", kind: "damage", name: "Ferir", techName: "Descarga", meaning: "Causa dano. Os dados vêm do Número (N d6) ou da fórmula da runa; os elementos ligados escolhem o tipo.", known: true }
];

/** Nomes técnicos de runas derivadas que o plano já fixou; o resto sai do padrão `TECH_PREFIX`. */
const TECH_NAMES = { "element:fire": "Bobina térmica" };
const TECH_PREFIX = { element: "Bobina de", condition: "Módulo", effect: "Rotina de", structure: "Gerador de" };

/** Texto limpo para virar chave de runa do Mestre. */
function slug(text) {
  return String(text ?? "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export function runeId(group, key) {
  return `${group}:${key}`;
}

/**
 * Limpa as runas do Mestre (o formato guardado): `{key, name, techName, meaning, text, everyoneKnows}`. Sem nome ou texto a
 * runa não existe; a chave repetida fica com a primeira. Uma runa do Mestre compila como parte Livre com o texto pronto.
 */
export function sanitizeGmRunes(list) {
  const out = [];
  const seen = new Set();
  for (const raw of Array.isArray(list) ? list : []) {
    const name = String(raw?.name ?? "").trim();
    const text = String(raw?.text ?? "").trim();
    const key = slug(raw?.key || name);
    if (!name || !text || !key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      key,
      name,
      techName: String(raw?.techName ?? "").trim() || name,
      meaning: String(raw?.meaning ?? "").trim() || text,
      text,
      everyoneKnows: Boolean(raw?.everyoneKnows)
    });
  }
  return out;
}

/**
 * Monta o catálogo de runas.
 * @param {object} input
 * @param {string} input.seed - a semente do mundo (glifos)
 * @param {Array<{id: string, label?: string}>} [input.elements] - Tipos de Dano (getActiveDamageElements)
 * @param {Array<{id: string, label?: string, explanation?: string}>} [input.conditions] - Condições (getActiveStatusConditions)
 * @param {string[]} [input.effectTargets] - NIHILITY.EFFECT_TARGETS
 * @param {Record<string, string>} [input.effectLabels] - rótulos dos alvos (atributos pelo nome que o Mestre deu)
 * @param {Array<{id: string, label?: string}>} [input.structures] - getStructures()
 * @param {Array<object>} [input.gmRunes] - as runas do Mestre (sanitizeGmRunes)
 * @param {Record<string, {name?: string, techName?: string, meaning?: string, everyoneKnows?: boolean, glyph?: string, glyphAttempt?: number}>} [input.overrides]
 *   o que o Mestre mexeu num cartão do catálogo: nomes, "todos conhecem", glifo travado (`glyph` = o caractere do glifo, ex. "🜂") ou "Redesenhar" (`glyphAttempt`)
 * @returns {{runes: object[], byId: Record<string, object>, counts: Record<string, number>}}
 */
export function buildRuneCatalog({ seed, elements = [], conditions = [], effectTargets = [], effectLabels = {}, structures = [], gmRunes = [], overrides = {} } = {}) {
  const raw = [];
  for (const f of FIXED) raw.push({ id: runeId(f.group, f.key), group: f.group, key: f.key, kind: f.kind, name: f.name, techName: f.techName, meaning: f.meaning, everyoneKnows: f.known, data: f.data ? { ...f.data } : {}, source: "fixed", supported: true });
  for (const el of elements) {
    if (!el?.id) continue;
    const id = runeId("element", el.id);
    const label = el.label || el.id;
    raw.push({ id, group: "element", key: el.id, kind: "element", name: label, techName: TECH_NAMES[id] ?? `${TECH_PREFIX.element} ${label}`, meaning: `Dano do tipo ${label}.`, everyoneKnows: el.id === "physical", data: { elementId: el.id }, source: "catalog", supported: true });
  }
  for (const c of conditions) {
    if (!c?.id) continue;
    const label = c.label || c.id;
    raw.push({ id: runeId("condition", c.id), group: "condition", key: c.id, kind: "condition", name: label, techName: `${TECH_PREFIX.condition} ${label}`, meaning: `Põe a Condição ${label}.${c.explanation ? ` ${c.explanation}` : ""}`, everyoneKnows: false, data: { conditionId: c.id }, source: "catalog", supported: true });
  }
  for (const target of effectTargets) {
    if (!target) continue;
    const label = effectLabels[target] || target;
    raw.push({ id: runeId("effect", target), group: "effect", key: target, kind: "effect", name: label, techName: `${TECH_PREFIX.effect} ${label}`, meaning: `Efeito: ${label}.`, everyoneKnows: false, data: { target }, source: "catalog", supported: SUPPORTED_EFFECT_TARGETS.includes(target) });
  }
  for (const s of structures) {
    if (!s?.id) continue;
    const label = s.label || s.id;
    raw.push({ id: runeId("structure", s.id), group: "structure", key: s.id, kind: "structure", name: label, techName: `${TECH_PREFIX.structure} ${label}`, meaning: `Ergue a Estrutura ${label} no mapa.`, everyoneKnows: false, data: { structureId: s.id }, source: "catalog", supported: true });
  }
  for (const g of sanitizeGmRunes(gmRunes)) {
    raw.push({ id: runeId("gm", g.key), group: "gm", key: g.key, kind: "gm", name: g.name, techName: g.techName, meaning: g.meaning, everyoneKnows: g.everyoneKnows, data: { text: g.text }, source: "gm", supported: true });
  }

  // Ids repetidos (um elemento e um alvo com a mesma chave não colidem: o grupo está no id): a primeira ganha.
  const unique = [];
  const seen = new Set();
  for (const r of raw) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    unique.push(r);
  }

  const fixedGlyphs = {};
  const attempts = {};
  for (const r of unique) {
    const o = overrides?.[r.id];
    if (typeof o?.glyph === "string" && glyphByChar(o.glyph)) fixedGlyphs[r.id] = o.glyph;
    if (o?.glyphAttempt) attempts[r.id] = o.glyphAttempt;
  }
  const glyphs = assignGlyphs(seed, unique.map(r => r.id), { fixed: fixedGlyphs, attempts });

  const order = Object.fromEntries(RUNE_GROUPS.map((g, i) => [g.id, i]));
  const runes = unique
    .map(r => {
      const o = overrides?.[r.id] ?? {};
      return {
        ...r,
        name: o.name || r.name,
        techName: o.techName || r.techName,
        meaning: o.meaning || r.meaning,
        everyoneKnows: o.everyoneKnows ?? r.everyoneKnows,
        locked: Boolean(fixedGlyphs[r.id]) && glyphs.get(r.id)?.char === fixedGlyphs[r.id],
        glyph: glyphs.get(r.id)
      };
    })
    // Ordem do catálogo: grupo, depois a ordem em que a fonte entregou (fixas primeiro). Estável por construção.
    .sort((a, b) => order[a.group] - order[b.group]);
  const byId = Object.fromEntries(runes.map(r => [r.id, r]));
  const counts = Object.fromEntries(RUNE_GROUPS.map(g => [g.id, runes.filter(r => r.group === g.id).length]));
  return { runes, byId, counts };
}

/** O nome da runa na pele pedida: "magic" (círculo) ou "tech" (placa). */
export function runeName(rune, nature = "magic") {
  return nature === "tech" ? rune?.techName || rune?.name || "" : rune?.name || "";
}

/** Procura no catálogo pelo nome ou significado (a busca da paleta). */
export function searchRunes(catalog, text) {
  const q = String(text ?? "").trim().toLowerCase();
  if (!q) return catalog.runes;
  return catalog.runes.filter(r => `${r.name} ${r.techName} ${r.meaning}`.toLowerCase().includes(q));
}
