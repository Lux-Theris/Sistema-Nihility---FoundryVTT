/**
 * Invasão, lote 3 (1.129.0) — o "Hackear" da Abordagem (F2) passa pelo minigame antes do card do Mestre.
 *
 * Quem hackeia joga o minigame no cliente dele (`playShipHack`); o resultado vai junto do pedido `boardingAction`. O Mestre
 * recalcula a dificuldade pela ficha da nave (`shipHackGate`): sucesso → segue o card de pedido de sempre (Aprovar/Recusar);
 * falha → o card de falha da Invasão (Alarme, Choque, Eu narro; sem "deck travado", que não há placa de programa aqui) e o
 * pedido NÃO é criado. Só com a Invasão tecnológica ligada; desligada, o Hackear é o de antes. O Mestre que aperta o botão
 * não joga (ele já é quem aprova).
 *
 * A defesa é o Firewall da nave (`system.firewall`, base que o Mestre define na aba Sistemas); o nível de quem hackeia é o da
 * melhor Habilidade de Invasão tecnológica instalada (`hackerLevel`, dono 28/11), ou 1 (`HACK_LEVEL`) sem nenhuma.
 */
import { actorDisplayName } from "../core/config.js";
import { reportError } from "../helpers/report.js";
import { InvasionMinigameApp } from "../apps/invasion-minigame.js";
import { resolveMinigame, invasionDifficulty, normalizeInvasionResult, hackerLevelFrom } from "./invasion-rules.js";
import { createGame } from "./minigames.js";
import { invasionDefenseOf, invasionTimePercent, invasionVersionOn, invasionProgramOf } from "./invasion-state.js";

export const HACK_LEVEL = 1;

/** O nível de quem hackeia: a melhor Habilidade de Invasão tecnológica da ficha (programa instalado), ou 1. */
export function hackerLevel(boarder) {
  const levels = (boarder?.items ?? [])
    .filter(i => i.type === "skill" && invasionProgramOf(boarder, i)?.version === "tech")
    .map(i => i.system?.level);
  return hackerLevelFrom(levels, HACK_LEVEL);
}

/** A dificuldade de hackear uma nave: Firewall dela contra o nível de quem hackeia. */
export function hackDifficulty(host, boarder = null) {
  return invasionDifficulty({ defense: invasionDefenseOf(host, "tech"), level: hackerLevel(boarder), version: "tech", timePercent: invasionTimePercent() });
}

/** O Hackear passa pelo minigame? (Invasão tecnológica ligada.) */
export function hackNeedsMinigame() {
  return invasionVersionOn("tech");
}

/** Joga o minigame do Hackear neste cliente. Devolve o resultado (`{success, reason, ...}`). */
export async function playShipHack({ host, boarder }) {
  const seed = Math.floor(Math.random() * 2147483647) + 1;
  const difficulty = hackDifficulty(host, boarder);
  const minigame = resolveMinigame("random", seed);
  const plan = {
    kind: "ship", version: "tech", difficulty, seed, minigame, label: "Hackear",
    invaderUuid: boarder.uuid, invaderName: actorDisplayName(boarder), targetUuid: host.uuid, targetName: host.name
  };
  const game = createGame(minigame.played, { difficulty, seed, skin: "tech" });
  const { sendFloat } = await import("./invasion.js");
  const result = await new Promise(resolve => {
    const app = new InvasionMinigameApp({ plan, game, onTick: seconds => sendFloat(plan, "clock", seconds), onFinish: resolve });
    app.render({ force: true });
  });
  sendFloat(plan, result.success ? "success" : "fail", 0);
  ui.notifications?.[result.success ? "info" : "warn"]?.(`Hackear ${host.name}: ${result.success ? "deu certo, o pedido vai ao Mestre" : "falhou"}.`);
  return result;
}

/**
 * Lado do Mestre, dentro de `boardingAction`: confere o resultado do minigame de quem hackeou.
 * `{refuse}` = recusa com o texto; `{pass: true}` = segue o pedido; `{pass: false}` = falhou (o card de falha já foi postado).
 */
export async function shipHackGate({ payload, host, boarder, module }) {
  if (!hackNeedsMinigame()) return { pass: true };
  if (!payload?.hackResult || typeof payload.hackResult !== "object") return { refuse: "jogue o minigame do Hackear primeiro (a Invasão tecnológica está ligada)" };
  const difficulty = hackDifficulty(host, boarder);
  const result = normalizeInvasionResult(payload.hackResult, difficulty);
  if (result.success) return { pass: true };
  try {
    const { cardData, postInvasionCard } = await import("./invasion.js");
    await postInvasionCard(
      cardData({
        invader: boarder, target: host, version: "tech", difficulty, result, useId: "", minigame: result.minigame, label: `Hackear ${module.name}`,
        extra: { kind: "ship", moduleId: module.id, hostRef: "", hostName: "" }
      })
    );
  } catch (err) {
    reportError("Hackear: não consegui postar o card de falha.", err);
  }
  return { pass: false };
}
