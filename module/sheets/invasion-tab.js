/**
 * Aba "Invasão" da ficha de Personagem (1.127.0; prancha 1 do canvas aprovado). Uma seção por hospedeiro de Invasão
 * (placa com programas de Invasão, ou foco arcano) com a Reserva (ou "Mana normal"), os softwares/feitiços instalados com
 * custo e minigame, os encaixes livres e o "Tirar"; e, embaixo, as defesas do próprio personagem: Firewall (tecnológica) e
 * Proteção arcana (mágica), com a base editável só pelo Mestre e o "De onde vem" (ⓘ).
 *
 * A aba só existe com alguma das duas Invasões ligadas. Fica fora de actor-sheet.js: a ficha só ganha a parte e a lista de
 * abas. Instalar, tirar e recarregar são as ações de sempre das placas (`data-device-ref`).
 */
import { isInvasionEnabled, isInvasionTechEnabled, isInvasionMagicEnabled, isDevicesEnabled, getEnergyLabelForActor } from "../core/config.js";
import { devicePanelContext } from "../economy/devices.js";

const NATURE_TAG = {
  tech: { text: "Tecnológica", cls: "a" },
  technomagic: { text: "Tecnomágica", cls: "g" },
  magic: { text: "Mágica", cls: "g" }
};

/** A aba existe nesta ficha? Personagem, com o motor das placas e alguma Invasão ligada. */
export function invasionTabAvailable(actor) {
  return actor?.type === "character" && isDevicesEnabled() && isInvasionEnabled();
}

/** O hospedeiro aparece (a versão dele está ligada)? A tecnomágica aparece com qualquer uma. */
function hostVisible(nature, techOn, magicOn) {
  if (nature === "magic") return magicOn;
  if (nature === "technomagic") return techOn || magicOn;
  return techOn;
}

/** Contexto da parte "invasion" da ficha. */
export function invasionTabContext(sheet, context) {
  const actor = sheet.actor;
  const techOn = isInvasionTechEnabled();
  const magicOn = isInvasionMagicEnabled();
  const energy = getEnergyLabelForActor(actor);
  const panel = devicePanelContext(actor);
  const hosts = (panel?.rows ?? [])
    .filter(row => row.invasionHost && hostVisible(row.hostNature, techOn, magicOn))
    .map(row => {
      const software = row.programs.filter(p => p.invasion);
      const others = row.programs.length - software.length;
      const tag = NATURE_TAG[row.hostNature] ?? NATURE_TAG.tech;
      const magic = row.hostNature === "magic";
      return {
        ...row,
        software,
        otherCount: others,
        tag: tag.text,
        tagClass: tag.cls,
        magic,
        costLabel: magic ? "Custo" : "Reserva",
        costNote: magic
          ? `Feitiços de quebra gravados no foco. O Custo da Habilidade sai da ${energy} normal; a Manipulação de Mana dá tempo extra nos minigames.`
          : row.hostNature === "technomagic"
            ? `Gasta Reserva e, sem Reserva, ${energy}. PEM e Antimagia suprimem.`
            : "Cada software gasta Reserva da placa. O PEM drena.",
        slotNoun: magic ? "um feitiço" : "um software"
      };
    });
  const defense = actor.system.invasionDefense ?? { firewall: { base: 0, bonus: 0, total: 0 }, arcane: { base: 0, bonus: 0, total: 0 } };
  context.invasionTab = {
    hosts,
    techOn,
    magicOn,
    canEditBase: Boolean(game.user?.isGM),
    defenses: [
      ...(techOn ? [{ key: "firewall", label: "Minha Firewall", path: "system.invasion.firewall", ...defense.firewall, hint: "Contra a Invasão tecnológica: quanto maior contra o nível da Skill de quem invade, mais difícil o minigame." }] : []),
      ...(magicOn ? [{ key: "arcane", label: "Minha Proteção arcana", path: "system.invasion.arcane", ...defense.arcane, hint: "Contra a Invasão mágica (feitiços de quebra), do mesmo jeito." }] : [])
    ].map(d => ({ ...d, hasBonus: d.bonus !== 0, bonusText: `${d.bonus > 0 ? "+" : "−"}${Math.abs(d.bonus)}` }))
  };
}
