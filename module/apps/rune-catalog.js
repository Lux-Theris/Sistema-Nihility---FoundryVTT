/**
 * Catálogo de runas (Magia, Lote 4a; prancha "Catálogo de runas", só a parte mínima). Só o Mestre abre.
 *
 * Mostra o alfabeto deste mundo: cada runa com o símbolo no selo, o nome mágico e o técnico, o significado, a categoria e de onde
 * vem, agrupadas como no plano. "Re-sortear o alfabeto" troca a semente: TODO símbolo muda (o Mestre confirma).
 * Ainda não edita runa nem trava glifo (as runas e os ajustes do Mestre já são lidos do mundo, `magicGmRunes` e
 * `magicRuneOverrides`, mas não têm tela): ver "Limites" em docs/claude/magia.md.
 */
import { SYSTEM_ID } from "../core/config.js";
import { reportError } from "../helpers/report.js";
import { RUNE_GROUPS } from "../magic/rune-rules.js";
import { glyphSvg } from "../magic/magic-svg.js";
import { getRuneCatalog, getMagicSeed, rerollMagicSeed } from "../magic/magic-world.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;
const APP_ID = "nihility-rune-catalog";

export class RuneCatalogApp extends HandlebarsApplicationMixin(ApplicationV2) {
  #search = "";
  #selected = "element:fire";
  #hookId = null;

  static DEFAULT_OPTIONS = {
    id: APP_ID,
    classes: [SYSTEM_ID, "nihility-config-app", "nihility-rune-catalog"],
    window: { title: "Catálogo de runas", resizable: true },
    position: { width: 900, height: 640 },
    actions: {
      pickRune: RuneCatalogApp.#onPick,
      rerollAlphabet: RuneCatalogApp.#onReroll
    }
  };

  static PARTS = {
    body: { template: `systems/${SYSTEM_ID}/templates/apps/rune-catalog.hbs`, scrollable: [".rc-list", ".rc-detail"] }
  };

  static open() {
    if (!game.user?.isGM) return null;
    const existing = foundry.applications.instances?.get(APP_ID);
    if (existing) {
      existing.render({ force: true });
      existing.bringToFront?.();
      return existing;
    }
    return new RuneCatalogApp().render({ force: true });
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const catalog = getRuneCatalog();
    const q = this.#search.trim().toLowerCase();
    const groups = RUNE_GROUPS.map(group => ({
      label: group.label,
      runes: catalog.runes
        .filter(r => r.group === group.id && (!q || `${r.name} ${r.techName} ${r.meaning}`.toLowerCase().includes(q)))
        .map(r => ({ id: r.id, name: r.name, svg: glyphSvg(r.glyph, { size: 30, ring: true }), selected: r.id === this.#selected, locked: r.locked }))
    })).filter(g => g.runes.length);
    const rune = catalog.byId[this.#selected] ?? catalog.runes[0];
    const group = rune ? RUNE_GROUPS.find(g => g.id === rune.group) : null;
    Object.assign(context, {
      seed: getMagicSeed(),
      total: catalog.runes.length,
      search: this.#search,
      groups,
      rune: rune
        ? {
            name: rune.name,
            techName: rune.techName,
            meaning: rune.meaning,
            group: group?.label ?? "",
            origin: rune.source === "catalog" ? "Vem dos catálogos do sistema (automático)" : rune.source === "gm" ? "Runa do Mestre" : "Runa fixa do sistema",
            everyone: rune.everyoneKnows,
            supported: rune.supported,
            locked: rune.locked,
            svg: glyphSvg(rune.glyph, { size: 200, ring: true, className: "nihility-glyph big" })
          }
        : null
    });
    return context;
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    const input = this.element.querySelector(".rc-search");
    input?.addEventListener("input", () => {
      this.#search = input.value;
      this.render().then(() => {
        const again = this.element.querySelector(".rc-search");
        again?.focus();
        again?.setSelectionRange(again.value.length, again.value.length);
      });
    });
    if (this.#hookId === null) this.#hookId = Hooks.on("nihilityMagicChanged", () => this.rendered && this.render());
  }

  async _onClose(options) {
    if (this.#hookId !== null) Hooks.off("nihilityMagicChanged", this.#hookId);
    this.#hookId = null;
    return super._onClose?.(options);
  }

  static #onPick(event, target) {
    this.#selected = target.dataset.rune;
    return this.render();
  }

  static async #onReroll() {
    try {
      const go = await foundry.applications.api.DialogV2.confirm({
        window: { title: "Re-sortear o alfabeto" },
        content: "<p>Isto troca o desenho de <b>todas</b> as runas deste mundo. Os personagens continuam conhecendo as mesmas runas, mas ninguém vai reconhecer os desenhos antigos, nem os círculos já vistos. Re-sortear mesmo?</p>",
        rejectClose: false
      });
      if (!go) return;
      await rerollMagicSeed();
      ui.notifications.info("Alfabeto re-sorteado.");
    } catch (err) {
      reportError("Não deu para re-sortear o alfabeto.", err);
    }
  }
}
