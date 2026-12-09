/**
 * O grafo do circuito (Magia, Lote 0). PURO. Um circuito é um conjunto de nós (instâncias de runa, com uid estável e
 * parâmetros) e de ligações. As funções daqui NÃO mexem no que recebem: devolvem um circuito novo (ou o mesmo, com um
 * erro em pt-BR, quando a operação não é permitida).
 *
 * Forma guardada:
 *   { v: 1, name, nature: "magic"|"tech", combined: false,
 *     nodes: [{ uid, rune, params: {}, x, y }],
 *     edges: [{ from, to }],
 *     subCircuits: [{ uid, name, nodes, edges }] }
 * `rune` é o id do catálogo (`element:fire`); os uids são chaves estáveis (a posição na lista nunca é chave).
 * Um Número liga-se a uma runa por uma ligação em QUALQUER direção; as demais ligações são o fluxo a partir da Ignição.
 */

export const IGNITION_RUNE = "control:ignition";
export const NUMBER_RUNE = "control:number";
export const SUB_RUNE = "control:sub";

/** Gerador de uid: injetável nos testes. */
const defaultMakeUid = () => Math.random().toString(36).slice(2, 10);

const clone = value => JSON.parse(JSON.stringify(value));

/** Um circuito novo, com a Ignição já posta. */
export function newCircuit({ name = "", nature = "magic", makeUid = defaultMakeUid } = {}) {
  return {
    v: 1,
    name: String(name),
    nature: nature === "tech" ? "tech" : "magic",
    combined: false,
    nodes: [{ uid: makeUid(), rune: IGNITION_RUNE, params: {}, x: 0, y: 0 }],
    edges: [],
    subCircuits: []
  };
}

export function findNode(circuit, uid) {
  return circuit?.nodes?.find(n => n.uid === uid) ?? null;
}

export const FIXATION_RUNE = "control:fixation";

export function isCircuitRoot(rune) {
  return rune === IGNITION_RUNE || rune === FIXATION_RUNE;
}

export function ignitionNodes(circuit) {
  return (circuit?.nodes ?? []).filter(n => isCircuitRoot(n.rune));
}

/** Põe uma runa no circuito. Uma segunda Ignição é recusada. */
export function addNode(circuit, runeId, { params = {}, x = 0, y = 0, uid = defaultMakeUid() } = {}) {
  if (!runeId) return { circuit, error: "Escolha uma runa." };
  const root = ignitionNodes(circuit)[0];
  if (isCircuitRoot(runeId) && root) {
    if (root.rune === runeId) {
      const label = runeId === FIXATION_RUNE ? "Fixação" : "Ignição";
      return { circuit, error: `O circuito já tem uma ${label}.` };
    }
    const next = clone(circuit);
    findNode(next, root.uid).rune = runeId;
    return { circuit: next, uid: root.uid };
  }
  if (findNode(circuit, uid)) return { circuit, error: "Já existe um nó com esse identificador." };
  const next = clone(circuit);
  next.nodes.push({ uid, rune: runeId, params: clone(params), x, y });
  return { circuit: next, uid, error: null };
}

/** Tira um nó e as ligações dele. A Ignição não sai (sem ela o circuito não começa). */
export function removeNode(circuit, uid) {
  const node = findNode(circuit, uid);
  if (!node) return { circuit, error: "Nó não encontrado." };
  if (isCircuitRoot(node.rune)) return { circuit, error: "A Ignição não pode ser tirada." };
  const next = clone(circuit);
  next.nodes = next.nodes.filter(n => n.uid !== uid);
  next.edges = next.edges.filter(e => e.from !== uid && e.to !== uid);
  return { circuit: next, error: null };
}

export function moveNode(circuit, uid, x, y) {
  const next = clone(circuit);
  const node = findNode(next, uid);
  if (node) {
    node.x = Number(x) || 0;
    node.y = Number(y) || 0;
  }
  return next;
}

/** Muda um parâmetro de um nó (`undefined` apaga). */
export function setParam(circuit, uid, name, value) {
  const next = clone(circuit);
  const node = findNode(next, uid);
  if (!node) return next;
  if (value === undefined) delete node.params[name];
  else node.params[name] = value;
  return next;
}

/** Alguém chega em `target` seguindo as ligações de `from` para `to`? (para recusar ciclos) */
export function reaches(circuit, from, target) {
  const seen = new Set();
  const stack = [from];
  while (stack.length) {
    const at = stack.pop();
    if (at === target) return true;
    if (seen.has(at)) continue;
    seen.add(at);
    for (const e of circuit.edges) if (e.from === at) stack.push(e.to);
  }
  return false;
}

/**
 * Liga dois nós. Recusa: nó que não existe, ligar nele mesmo, ligação repetida, entrar na Ignição e ciclos
 * (repetir é a runa Repetir, nunca uma volta no desenho). Entre Números e outras runas qualquer direção serve.
 */
export function connect(circuit, from, to) {
  const a = findNode(circuit, from);
  const b = findNode(circuit, to);
  if (!a || !b) return { circuit, error: "Nó não encontrado." };
  if (from === to) return { circuit, error: "Uma runa não liga em si mesma." };
  if (circuit.edges.some(e => (e.from === from && e.to === to) || (e.from === to && e.to === from))) return { circuit, error: "Essas runas já estão ligadas." };
  if (isCircuitRoot(b.rune)) return { circuit, error: "Nada entra na Ignição: ela é o começo." };
  const numberLink = a.rune === NUMBER_RUNE || b.rune === NUMBER_RUNE;
  if (!numberLink && reaches(circuit, to, from)) return { circuit, error: "Essa ligação fecharia uma volta. Para repetir, use a runa Repetir." };
  const next = clone(circuit);
  next.edges.push({ from, to });
  return { circuit: next, error: null };
}

export function disconnect(circuit, from, to) {
  const next = clone(circuit);
  next.edges = next.edges.filter(e => !(e.from === from && e.to === to));
  return next;
}

/* ---------------------------------------------------------------------------------------------- sub-círculos */

/**
 * Cria um sub-círculo (vira uma Sub-Skill) e põe o nó `control:sub` que aponta para ele (`params.subUid`).
 * Sub-círculo não aninha: o dele é uma Ignição e mais nada de `control:sub`.
 */
export function addSubCircuit(circuit, name, { makeUid = defaultMakeUid, x = 0, y = 0 } = {}) {
  const subUid = makeUid();
  const next = clone(circuit);
  next.subCircuits.push({
    uid: subUid,
    name: String(name ?? ""),
    nodes: [{ uid: makeUid(), rune: IGNITION_RUNE, params: {}, x: 0, y: 0 }],
    edges: []
  });
  const nodeUid = makeUid();
  next.nodes.push({ uid: nodeUid, rune: SUB_RUNE, params: { subUid }, x, y });
  return { circuit: next, subUid, nodeUid };
}

export function findSubCircuit(circuit, uid) {
  return circuit?.subCircuits?.find(s => s.uid === uid) ?? null;
}

/** Um sub-círculo visto como circuito (herda a natureza do pai), para as mesmas funções valerem nele. */
export function subAsCircuit(parent, sub) {
  return { v: 1, name: sub.name, nature: parent.nature, combined: false, nodes: sub.nodes ?? [], edges: sub.edges ?? [], subCircuits: [] };
}

/** Guarda de volta o grafo editado de um sub-círculo (as mesmas funções acima valem em `subAsCircuit`). */
export function replaceSubCircuit(parent, subUid, edited) {
  const next = clone(parent);
  const sub = next.subCircuits.find(s => s.uid === subUid);
  if (sub) {
    sub.nodes = clone(edited.nodes);
    sub.edges = clone(edited.edges);
    sub.name = edited.name ?? sub.name;
  }
  return next;
}

/** Tira um sub-círculo e os nós que apontam para ele. */
export function removeSubCircuit(circuit, subUid) {
  const next = clone(circuit);
  next.subCircuits = next.subCircuits.filter(s => s.uid !== subUid);
  const gone = new Set(next.nodes.filter(n => n.rune === SUB_RUNE && n.params?.subUid === subUid).map(n => n.uid));
  next.nodes = next.nodes.filter(n => !gone.has(n.uid));
  next.edges = next.edges.filter(e => !gone.has(e.from) && !gone.has(e.to));
  return next;
}

/* ------------------------------------------------------------------------------------------------ leitura */

/** Os Números ligados a um nó (em qualquer direção), na ordem do circuito. */
export function attachedNumbers(circuit, uid) {
  const linked = new Set();
  for (const e of circuit.edges) {
    if (e.from === uid) linked.add(e.to);
    if (e.to === uid) linked.add(e.from);
  }
  return circuit.nodes.filter(n => n.rune === NUMBER_RUNE && linked.has(n.uid));
}

/** Os nós para onde o fluxo segue a partir de `uid` (os Números não são fluxo). */
export function flowChildren(circuit, uid) {
  const byUid = new Map(circuit.nodes.map(n => [n.uid, n]));
  return circuit.edges.filter(e => e.from === uid).map(e => byUid.get(e.to)).filter(n => n && n.rune !== NUMBER_RUNE);
}

/**
 * Os nós alcançados da Ignição pelo fluxo, em largura, na ordem do circuito (estável). Cada um traz o `gate`: o uid do
 * `control:if` mais perto no caminho (null = sem condição), ou o texto "ambíguo" quando dois caminhos discordam.
 * @returns {Array<{node: object, gate: string|null|"ambiguous"}>}
 */
export function flowOrder(circuit) {
  const start = ignitionNodes(circuit)[0];
  if (!start) return [];
  const order = new Map([[start.uid, { node: start, gate: null }]]);
  const queue = [start.uid];
  const rank = new Map(circuit.nodes.map((n, i) => [n.uid, i]));
  while (queue.length) {
    const at = order.get(queue.shift());
    const kids = flowChildren(circuit, at.node.uid).sort((a, b) => rank.get(a.uid) - rank.get(b.uid));
    for (const kid of kids) {
      const gate = at.node.rune === "control:if" ? at.node.uid : at.gate;
      const seen = order.get(kid.uid);
      if (!seen) {
        order.set(kid.uid, { node: kid, gate });
        queue.push(kid.uid);
      } else if (seen.gate !== gate) {
        seen.gate = "ambiguous";
      }
    }
  }
  return [...order.values()];
}

/**
 * A "forma lógica" do circuito: uma impressão que ignora posições e uids (redesenhar igual = o mesmo texto; mudar uma
 * ligação ou um parâmetro = outro). Cada nó vira `runa{parâmetros}[Números](filhos ordenados)`.
 */
export function circuitSignature(circuit) {
  const start = ignitionNodes(circuit)[0];
  if (!start) return "";
  const subs = new Map((circuit.subCircuits ?? []).map(s => [s.uid, s]));
  const paramText = params => {
    const keys = Object.keys(params ?? {}).filter(k => k !== "subUid").sort();
    return keys.length ? `{${keys.map(k => `${k}=${JSON.stringify(params[k])}`).join(",")}}` : "";
  };
  const walk = (c, node, path) => {
    if (path.has(node.uid)) return "~";
    const nextPath = new Set(path).add(node.uid);
    const numbers = attachedNumbers(c, node.uid).map(n => paramText(n.params)).sort().join("");
    let extra = "";
    if (node.rune === SUB_RUNE && subs.has(node.params?.subUid)) extra = `<${circuitSignature(subAsCircuit(circuit, subs.get(node.params.subUid)))}>`;
    const kids = flowChildren(c, node.uid).map(k => walk(c, k, nextPath)).sort().join(",");
    return `${node.rune}${paramText(node.params)}${numbers ? `#${numbers}` : ""}${extra}(${kids})`;
  };
  return `${walk(circuit, start, new Set())}${circuit.combined ? "+combinada" : ""}${circuit.nature === "tech" ? "+tech" : ""}`;
}
