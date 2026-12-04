/**
 * NPC mago (Magia, Lote 4b), lado Foundry: dá ao NPC recém-criado as runas dos circuitos-modelo, um grimório com eles e a
 * aprovação do Mestre no registro do mundo (quem cria o NPC é o Mestre, então os modelos já nascem aprovados). Os modelos e a
 * montagem estão em `circuit-templates.js` (puro, testado). Só roda com os Circuitos mágicos ligados.
 */
import { isMagicCircuitsEnabled } from "../core/config.js";
import { sanitizeKnown } from "./known-runes.js";
import { keepTemplateIds, templateCircuit, runesToTeach, npcGrimoireEntries, registryWithTemplates } from "./circuit-templates.js";
import { getRuneCatalog, knownRunesOf, getApprovals, setApprovals } from "./magic-world.js";

/** Os circuitos-modelo sorteados num rascunho só valem com o bloco ligado. */
export function npcCircuitsAllowed() {
  return isMagicCircuitsEnabled();
}

/** Dá runas, grimório e aprovação ao NPC. Devolve quantos circuitos entraram. */
export async function giveNpcCircuits(actor, ids) {
  if (!game.user?.isGM || !isMagicCircuitsEnabled() || !actor) return 0;
  const keep = keepTemplateIds(ids);
  if (!keep.length) return 0;
  const catalog = getRuneCatalog();
  const runes = new Set(knownRunesOf(actor));
  for (const id of keep) for (const rune of runesToTeach(templateCircuit(id), catalog)) runes.add(rune);
  const now = Date.now();
  await actor.update({ "system.magic.knownRunes": sanitizeKnown([...runes]) });
  // O equipamento do arquétipo já pode trazer um "Grimório" comum (o Mago traz): ele vira o grimório de verdade, em vez
  // de um segundo Item com o mesmo nome (sessão 20).
  const grimoire = { enabled: true, circuits: npcGrimoireEntries(keep, { at: now }) };
  const existing = actor.items.find(i => i.type === "item" && i.name === "Grimório");
  if (existing) await existing.update({ "system.grimoire": grimoire });
  else await actor.createEmbeddedDocuments("Item", [{ name: "Grimório", type: "item", img: "icons/svg/book.svg", system: { grimoire } }]);
  await setApprovals(registryWithTemplates(getApprovals(), keep, { actorName: actor.name, actorUuid: actor.uuid, at: now }));
  return keep.length;
}
