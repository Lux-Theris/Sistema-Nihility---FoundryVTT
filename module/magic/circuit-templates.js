/**
 * Circuitos-modelo de NPC mago (Magia, Lote 4b): círculos prontos e simples, montados só com runas do catálogo, para o
 * gerador de NPCs dar 1 a 3 circuitos a um mago. Puro: nada aqui importa o Foundry. Cada modelo compila e passa no validador
 * (teste em `test/magic-cast.test.mjs`). Os uids são fixos (`t1`, `t2`…): o mesmo modelo dá sempre a mesma impressão, então a
 * aprovação do Mestre que o gerador grava vale para todo NPC que o receber.
 */
import { newCircuit, addNode, connect } from "./circuit-rules.js";
import { circuitFingerprint, grimoireSaved, registrySubmitted, registryDecided } from "./grimoire-rules.js";

/** [runa, parâmetros, números] em cadeia a partir da Ignição; os Números vão ligados à runa. */
function chain(name, steps) {
  let n = 0;
  const makeUid = () => `t${++n}`;
  let circuit = newCircuit({ name, nature: "magic", makeUid });
  let last = circuit.nodes[0].uid;
  for (const [rune, params = {}, numbers = []] of steps) {
    const added = addNode(circuit, rune, { params, uid: makeUid() });
    circuit = connect(added.circuit, last, added.uid).circuit;
    for (const value of numbers) {
      const number = addNode(circuit, "control:number", { params: { value }, uid: makeUid() });
      circuit = connect(number.circuit, number.uid, added.uid).circuit;
    }
    last = added.uid;
  }
  return circuit;
}

/** Os modelos: id estável, nome, o que faz e como se monta. */
export const CIRCUIT_TEMPLATES = Object.freeze([
  {
    id: "fire-bolt",
    name: "Projétil de Fogo",
    description: "Uma lança de fogo contra um alvo à vista.",
    steps: [["control:range", {}, [20]], ["form:targeted"], ["element:fire"], ["effect:damage", {}, [3]]]
  },
  {
    id: "heal",
    name: "Cura",
    description: "Fecha feridas de quem estiver ao alcance.",
    steps: [["control:range", {}, [10]], ["form:targeted"], ["effect:heal", {}, [25]]]
  },
  {
    id: "shield",
    name: "Escudo",
    description: "Uma película de força em volta de quem lança.",
    steps: [["form:self"], ["effect:shield", {}, [20]]]
  },
  {
    id: "frost-ray",
    name: "Raio de Gelo",
    description: "Um feixe de gelo que queima de frio.",
    steps: [["control:range", {}, [15]], ["form:targeted"], ["element:ice"], ["effect:damage", {}, [2]]]
  }
]);

export const CIRCUIT_TEMPLATE_IDS = Object.freeze(CIRCUIT_TEMPLATES.map(t => t.id));

/** O circuito de um modelo (novo a cada chamada), ou null se o id não existe. */
export function templateCircuit(id) {
  const template = CIRCUIT_TEMPLATES.find(t => t.id === id);
  return template ? chain(template.name, template.steps) : null;
}

/** Só os ids que existem, sem repetir (o que o arquétipo guarda). */
export function keepTemplateIds(ids) {
  const seen = new Set();
  return (Array.isArray(ids) ? ids : []).filter(id => CIRCUIT_TEMPLATE_IDS.includes(id) && !seen.has(id) && seen.add(id));
}

/** Sorteia até `max` (0 a 3) modelos diferentes da lista do arquétipo. `rng` devolve [0, 1). */
export function pickTemplateIds(ids, max, rng = Math.random) {
  const pool = keepTemplateIds(ids);
  const count = Math.min(3, Math.max(0, Math.round(Number(max) || 0)), pool.length);
  const out = [];
  while (out.length < count) {
    const i = Math.min(pool.length - 1, Math.floor(rng() * pool.length));
    out.push(pool.splice(i, 1)[0]);
  }
  return out;
}

/** As runas (ids) de um circuito que o catálogo não dá a todos: o que o NPC precisa conhecer. */
export function runesToTeach(circuit, catalog) {
  const out = new Set();
  for (const node of circuit?.nodes ?? []) {
    const rune = catalog?.byId?.[node.rune];
    if (rune && !rune.everyoneKnows) out.add(rune.id);
  }
  return [...out];
}

/** O grimório de um NPC: uma entrada por modelo (uid estável `npc-<id>`), pronta para `system.grimoire.circuits`. */
export function npcGrimoireEntries(ids, { at = 0 } = {}) {
  let list = [];
  for (const id of keepTemplateIds(ids)) {
    const template = CIRCUIT_TEMPLATES.find(t => t.id === id);
    list = grimoireSaved(list, { uid: `npc-${id}`, name: template.name, description: template.description, circuit: templateCircuit(id), savedAt: at });
  }
  return list;
}

/** O registro de aprovações com os modelos aprovados (o Mestre cria o NPC; quem já foi decidido igual fica como está). */
export function registryWithTemplates(registry, ids, { actorName = "", actorUuid = "", at = 0 } = {}) {
  let next = registry ?? {};
  for (const id of keepTemplateIds(ids)) {
    const circuit = templateCircuit(id);
    const fingerprint = circuitFingerprint(circuit);
    if (!fingerprint || next[fingerprint]?.status === "approved") continue;
    next = registryDecided(registrySubmitted(next, fingerprint, { name: circuit.name, actorName, actorUuid, at }), fingerprint, "approved", { note: "Modelo do gerador de NPCs", at });
  }
  return next;
}
