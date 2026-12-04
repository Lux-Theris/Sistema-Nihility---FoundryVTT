/**
 * `circleSpec`: os DADOS do desenho do círculo mágico (Magia, Lote 0). PURO e sem sorteio: o mesmo circuito (mesma forma
 * lógica) dá o mesmo círculo, e a posição dos nós na tela não conta. Quem desenha o SVG é o Lote 4; aqui só a tabela
 * do plano, seção 17: centro = Ignição, polígono = Forma, vértices = elementos, anéis duplos/repetidos = Enquanto/Repetir,
 * figura tracejada = Se, selo quadrado = Livre, anel externo = as runas na ordem do fluxo.
 */
import { circuitSignature, flowOrder, attachedNumbers } from "./circuit-rules.js";

/** Lados do polígono principal por Forma (0 = círculo, "sector" = setor, "lines" = traços paralelos). */
const FORM_SHAPE = { self: 0, targeted: 3, circle: 0, cone: "sector", ray: "lines", zone: 0 };

export function circleSpec(circuit, catalog) {
  const order = flowOrder(circuit);
  const runes = order.map(({ node }) => ({ node, rune: catalog?.byId?.[node.rune] })).filter(r => r.rune);
  const form = runes.find(r => r.rune.kind === "form");
  const structure = runes.find(r => r.rune.kind === "structure");
  const repeat = runes.find(r => r.rune.kind === "repeat");
  const repeatN = repeat ? Math.max(1, Math.min(10, Math.round(Number(attachedNumbers(circuit, repeat.node.uid)[0]?.params?.value ?? repeat.node.params?.value) || 1))) : 1;
  return {
    signature: circuitSignature(circuit),
    center: runes.find(r => r.rune.kind === "ignition")?.rune.id ?? null,
    polygon: structure ? 4 : form ? FORM_SHAPE[form.rune.key] ?? 0 : 0,
    vertices: runes.filter(r => r.rune.kind === "element").map(r => r.rune.id),
    rings: repeatN,
    doubleRing: runes.some(r => r.rune.kind === "while"),
    dashed: runes.some(r => r.rune.kind === "if"),
    seals: runes.filter(r => r.rune.kind === "free" || r.rune.kind === "gm").length,
    outer: runes.filter(r => r.rune.kind !== "number").map(r => r.rune.id)
  };
}
