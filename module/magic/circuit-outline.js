/**
 * O circuito visto como lista e a arrumação do círculo (Magia, Lote 4a). PURO.
 *
 * O editor tem dois modos sobre o MESMO grafo (`circuit-rules.js`): o Círculo (runas soltas num desenho) e a Lista (um
 * esboço indentado a partir da Ignição). Aqui ficam as contas da Lista (de grafo para linhas, e de uma ação na linha
 * para o grafo novo) e a arrumação automática do Círculo para quem ainda não tem posição. Nada muda número nenhum:
 * posição é só desenho.
 *
 * Toda função que muda o circuito devolve `{circuit, error}` (o mesmo circuito e um erro em pt-BR quando recusa).
 */
import {
  isCircuitRoot,
  NUMBER_RUNE,
  addNode,
  attachedNumbers,
  connect,
  disconnect,
  findNode,
  flowChildren,
  ignitionNodes,
  removeNode,
  setParam
} from "./circuit-rules.js";

const clone = value => JSON.parse(JSON.stringify(value));
const hasPosition = node => Number.isFinite(node?.x) && Number.isFinite(node?.y) && node.x !== null && node.y !== null;
const defaultMakeUid = () => Math.random().toString(36).slice(2, 10);

/** O que cada tipo de runa pede como Número ligado (o campo na linha da lista), e como o campo se chama. */
export const NUMBER_SLOTS = Object.freeze({
  damage: "dados",
  cost: "custo",
  range: "alcance (m)",
  area: "tamanho (m)",
  repeat: "vezes (1 a 10)",
  while: "gasto por rodada",
  effect: "quanto"
});

const AFFECTS_OPTIONS = [
  { value: "all", label: "todos" },
  { value: "notCaster", label: "todos menos quem lança" },
  { value: "allies", label: "aliados" },
  { value: "enemies", label: "inimigos" }
];

/**
 * Os campos próprios de uma runa (os parâmetros do nó, fora o Número ligado): para a linha da lista e para o painel da
 * runa escolhida no Círculo. `optionsKey` pede uma lista que só o lado Foundry sabe (`onlyIfKinds`, `conditions`).
 * @returns {Array<{name: string, label: string, type: "number"|"bool"|"text"|"select", options?: Array, optionsKey?: string, placeholder?: string}>}
 */
export function paramFieldsFor(rune) {
  switch (rune?.kind) {
    case "effect":
      return [
        { name: "negative", label: "reduz", type: "bool" },
        { name: "rounds", label: "rodadas", type: "number", placeholder: "3" }
      ];
    case "condition":
      return [
        { name: "rounds", label: "rodadas", type: "number", placeholder: "3" },
        { name: "chance", label: "chance %", type: "number", placeholder: "100" }
      ];
    case "if":
      return [
        { name: "kind", label: "quando", type: "select", optionsKey: "onlyIfKinds" },
        { name: "value", label: "qual", type: "select", optionsKey: "conditions", needs: "condition" },
        { name: "value", label: "Traço", type: "text", needs: "trait" },
        { name: "threshold", label: "abaixo de %", type: "number", needs: "threshold", placeholder: "50" }
      ];
    case "free":
      return [{ name: "text", label: "texto", type: "text", wide: true }];
    case "target":
      return [{ name: "who", label: "quem", type: "select", options: AFFECTS_OPTIONS }];
    case "structure":
      return [{ name: "place", label: "onde", type: "select", options: [{ value: "click", label: "onde eu clicar" }, { value: "caster", label: "em mim" }] }];
    case "form":
      if (rune.key === "cone") return [{ name: "angle", label: "ângulo", type: "number", placeholder: "53" }];
      if (rune.key === "zone") return [{ name: "rounds", label: "rodadas", type: "number", placeholder: "3" }];
      return [];
    default:
      return [];
  }
}

/** Quem é dono de um Número: o nó (que não é Número) a que ele está ligado, em qualquer direção. */
export function ownerOfNumber(circuit, numberUid) {
  for (const e of circuit.edges) {
    const other = e.from === numberUid ? e.to : e.to === numberUid ? e.from : null;
    if (other && findNode(circuit, other)?.rune !== NUMBER_RUNE) return other;
  }
  return null;
}

/* ------------------------------------------------------------------------------------------------- a lista */

/**
 * As linhas da lista, a partir da Ignição.
 * @returns {{rows: object[], loose: object[]}} `rows`: `{uid, runeId, rune, depth, parentUid, number, numberLabel, tags, also}`;
 *   `loose`: o que não liga à Ignição (aparece embaixo, avisando que não entra na magia)
 */
export function buildOutline(circuit, catalog) {
  const start = ignitionNodes(circuit)[0];
  const byUid = new Map((circuit.nodes ?? []).map(n => [n.uid, n]));
  const rows = [];
  const placed = new Set();
  const also = new Map(); // uid -> uids das outras runas de onde ele também liga
  const tagUids = new Set();

  const runeOf = node => catalog?.byId?.[node.rune] ?? null;
  const numberView = node => {
    const n = attachedNumbers(circuit, node.uid)[0];
    return n ? { uid: n.uid, value: n.params?.value ?? "" } : null;
  };

  const visit = (node, depth, parentUid) => {
    placed.add(node.uid);
    const rune = runeOf(node);
    const kids = flowChildren(circuit, node.uid);
    const tags = [];
    const rowKids = [];
    for (const kid of kids) {
      const kidRune = runeOf(kid);
      const kidFlow = flowChildren(circuit, kid.uid);
      const isTag = rune?.kind === "damage" && kidRune?.kind === "element" && !kidFlow.length && !placed.has(kid.uid) && !tagUids.has(kid.uid);
      if (isTag) {
        tags.push({ uid: kid.uid, runeId: kid.rune, rune: kidRune });
        tagUids.add(kid.uid);
        placed.add(kid.uid);
      } else rowKids.push(kid);
    }
    rows.push({
      uid: node.uid,
      runeId: node.rune,
      rune,
      depth,
      parentUid,
      isIgnition: isCircuitRoot(node.rune),
      params: node.params ?? {},
      number: numberView(node),
      numberLabel: NUMBER_SLOTS[rune?.kind] ?? null,
      tags,
      also: []
    });
    for (const kid of rowKids) {
      if (placed.has(kid.uid)) {
        const list = also.get(kid.uid) ?? [];
        list.push(node.uid);
        also.set(kid.uid, list);
        continue;
      }
      visit(kid, depth + 1, node.uid);
    }
  };
  if (start) visit(start, 0, null);

  const nameOf = uid => runeOf(byUid.get(uid))?.name ?? "runa";
  for (const row of rows) row.also = (also.get(row.uid) ?? []).map(uid => ({ uid, name: nameOf(uid) }));

  // Números que pertencem a alguém da lista não são soltos; as runas fora do fluxo e os Números sem dono, sim.
  const numbersShown = new Set(rows.flatMap(r => (r.number ? [r.number.uid] : [])));
  const loose = (circuit.nodes ?? [])
    .filter(n => !placed.has(n.uid) && !numbersShown.has(n.uid))
    .map(n => ({ uid: n.uid, runeId: n.rune, rune: runeOf(n), params: n.params ?? {}, number: n.rune === NUMBER_RUNE ? null : numberView(n), numberLabel: NUMBER_SLOTS[runeOf(n)?.kind] ?? null, isNumber: n.rune === NUMBER_RUNE, tags: [], also: [] }));
  return { rows, loose };
}

/* -------------------------------------------------------------------------------------- ações da lista/círculo */

/**
 * Põe uma runa ligada abaixo de `parentUid`. A runa Número vira o campo da runa escolhida (um só por runa).
 * Sem posição: o Círculo arruma sozinho (`autoLayout`).
 */
export function addBelow(circuit, parentUid, runeId, { makeUid = defaultMakeUid, params = {}, x = null, y = null } = {}) {
  const parent = findNode(circuit, parentUid);
  if (!parent) return { circuit, error: "Escolha a linha de onde a runa liga." };
  if (runeId === NUMBER_RUNE) {
    if (parent.rune === NUMBER_RUNE) return { circuit, error: "Um Número não liga em outro Número." };
    if (attachedNumbers(circuit, parentUid).length) return { circuit, error: "Essa runa já tem um Número." };
  }
  const added = addNode(circuit, runeId, { params, x, y, uid: makeUid() });
  if (isCircuitRoot(runeId)) return added;
  if (added.error) return { circuit, error: added.error };
  const linked = connect(added.circuit, parentUid, added.uid);
  if (linked.error) return { circuit, error: linked.error };
  return { circuit: linked.circuit, uid: added.uid, error: null };
}

/** Põe o valor do Número de uma runa; se ela ainda não tem Número, cria um ligado a ela. */
export function setNodeNumber(circuit, uid, value, { makeUid = defaultMakeUid } = {}) {
  const existing = attachedNumbers(circuit, uid)[0];
  if (existing) return { circuit: setParam(circuit, existing.uid, "value", value), error: null };
  const made = addBelow(circuit, uid, NUMBER_RUNE, { makeUid, params: { value } });
  return made;
}

/**
 * Tira uma runa e o que era só dela (os Números), e quem estava abaixo sobe: cada filho passa a ligar nos pais dela.
 * A Ignição não sai. Uma ligação que fecharia uma volta é pulada.
 */
export function removeKeepChildren(circuit, uid) {
  const node = findNode(circuit, uid);
  if (!node) return { circuit, error: "Runa não encontrada." };
  if (isCircuitRoot(node.rune)) return { circuit, error: "A Ignição não pode ser tirada." };
  const isNumber = node.rune === NUMBER_RUNE;
  const parents = isNumber ? [] : circuit.edges.filter(e => e.to === uid && findNode(circuit, e.from)?.rune !== NUMBER_RUNE).map(e => e.from);
  const kids = isNumber ? [] : flowChildren(circuit, uid).map(k => k.uid);
  const ownNumbers = isNumber ? [] : attachedNumbers(circuit, uid).filter(n => circuit.edges.filter(e => e.from === n.uid || e.to === n.uid).length <= 1).map(n => n.uid);
  let next = circuit;
  for (const numberUid of ownNumbers) next = removeNode(next, numberUid).circuit;
  const removed = removeNode(next, uid);
  if (removed.error) return { circuit, error: removed.error };
  next = removed.circuit;
  for (const parent of parents) {
    for (const kid of kids) {
      const linked = connect(next, parent, kid);
      if (!linked.error) next = linked.circuit;
    }
  }
  return { circuit: next, error: null };
}

/** Passa uma runa (com tudo o que está abaixo dela) para baixo de outra. Recusa voltas e a Ignição. */
export function moveUnder(circuit, uid, newParentUid) {
  const node = findNode(circuit, uid);
  const parent = findNode(circuit, newParentUid);
  if (!node || !parent) return { circuit, error: "Runa não encontrada." };
  if (isCircuitRoot(node.rune)) return { circuit, error: "A Ignição não se move." };
  if (node.rune === NUMBER_RUNE || parent.rune === NUMBER_RUNE) return { circuit, error: "Um Número fica na runa a que pertence." };
  if (uid === newParentUid) return { circuit, error: "Uma runa não liga em si mesma." };
  let next = clone(circuit);
  next.edges = next.edges.filter(e => !(e.to === uid && findNode(next, e.from)?.rune !== NUMBER_RUNE));
  const linked = connect(next, newParentUid, uid);
  if (linked.error) return { circuit, error: linked.error };
  return { circuit: linked.circuit, error: null };
}

/** Desliga uma ligação do fluxo (o inverso de `connect`), sem apagar nenhuma runa. */
export function unlink(circuit, from, to) {
  return { circuit: disconnect(circuit, from, to), error: null };
}

/* ----------------------------------------------------------------------------------------- arrumar o círculo */

/** O raio do anel de cada profundidade, em unidades do desenho. */
export const LAYOUT = Object.freeze({ firstRing: 140, ringStep: 95, numberOffset: 34 });

/**
 * Dá lugar às runas que ainda não têm posição (as que a Lista criou). Quem já tem posição fica onde está. A Ignição é o
 * centro (0, 0); cada profundidade ganha um anel; cada ramo, uma fatia do círculo proporcional ao que tem abaixo.
 * Um Número se põe ao lado da runa dele; runa solta vai para um anel de fora.
 * @returns {object} o circuito (o mesmo objeto, se nada faltava)
 */
export function autoLayout(circuit) {
  const missing = (circuit.nodes ?? []).filter(n => !isCircuitRoot(n.rune) && !hasPosition(n));
  if (!missing.length) return circuit;
  const next = clone(circuit);
  const start = ignitionNodes(next)[0];
  if (start && !hasPosition(start)) {
    start.x = 0;
    start.y = 0;
  }
  const byUid = new Map(next.nodes.map(n => [n.uid, n]));
  const kidsOf = uid => flowChildren(next, uid);
  const info = new Map(); // uid -> { depth, leaves }
  const order = [];
  const seen = new Set();
  const measure = (node, depth) => {
    seen.add(node.uid);
    let leaves = 0;
    const kids = [];
    for (const kid of kidsOf(node.uid)) {
      if (seen.has(kid.uid)) continue;
      kids.push(kid);
      leaves += measure(kid, depth + 1);
    }
    leaves = Math.max(1, leaves);
    info.set(node.uid, { depth, leaves, kids });
    order.push(node.uid);
    return leaves;
  };
  if (start) measure(start, 0);

  const place = (node, a0, a1) => {
    const meta = info.get(node.uid);
    if (!isCircuitRoot(node.rune) && !hasPosition(node)) {
      const angle = (a0 + a1) / 2;
      const radius = LAYOUT.firstRing + (meta.depth - 1) * LAYOUT.ringStep;
      node.x = Math.round(Math.cos(angle) * radius);
      node.y = Math.round(Math.sin(angle) * radius);
    }
    let from = a0;
    const total = meta.kids.reduce((sum, k) => sum + info.get(k.uid).leaves, 0) || 1;
    for (const kid of meta.kids) {
      const span = ((a1 - a0) * info.get(kid.uid).leaves) / total;
      place(kid, from, from + span);
      from += span;
    }
  };
  if (start) place(start, -Math.PI / 2, (3 * Math.PI) / 2);

  // Números: ao lado da runa dona, para fora do centro.
  for (const node of next.nodes) {
    if (node.rune !== NUMBER_RUNE || hasPosition(node)) continue;
    const owner = byUid.get(ownerOfNumber(next, node.uid));
    if (!owner || !hasPosition(owner)) continue;
    const away = Math.atan2(owner.y, owner.x || 0.001);
    node.x = Math.round(owner.x + Math.cos(away + 0.9) * LAYOUT.numberOffset * 1.7);
    node.y = Math.round(owner.y + Math.sin(away + 0.9) * LAYOUT.numberOffset * 1.7);
  }

  // O que sobrou (runa solta, Número sem dono): um anel de fora, em fila.
  const rest = next.nodes.filter(n => !hasPosition(n));
  rest.forEach((node, i) => {
    const angle = Math.PI / 2 + (i * 2 * Math.PI) / Math.max(rest.length, 6);
    node.x = Math.round(Math.cos(angle) * (LAYOUT.firstRing + 3 * LAYOUT.ringStep));
    node.y = Math.round(Math.sin(angle) * (LAYOUT.firstRing + 3 * LAYOUT.ringStep));
  });
  return next;
}
