/**
 * Janela "Validar Mundo" (Ferramentas de Admin, só o Mestre): coleta catálogos, Atores (Diretório
 * e Tokens não vinculados de todas as cenas), Itens do Diretório e — se marcado — os Compêndios do
 * sistema, e mostra o que world-validator.js encontrou. Só lê; cada linha abre a ficha para o
 * Mestre decidir o que fazer.
 */
import {
  SYSTEM_ID,
  NIHILITY,
  getActiveStatusConditions,
  getActiveDamageElements,
  getStructures,
  getScaleConfig,
  getActiveAttributes,
  getActiveTraits,
  getActiveSpeciesPresets,
  getActiveHeritages,
  getActiveItemSets,
  getActiveBodyFunctions,
  getAmmoTypes,
  getActiveWeaponTypes,
  getCrewRoles,
  getModuleCategories,
  getVesselSizes,
  getVesselClasses,
  isShopsEnabled,
  isMagicCircuitsEnabled
} from "../core/config.js";
import { buildCatalogIndex, validateActor, validateItem, validateCatalogs, validateTrap, validateTimeSetup, CATALOG_LABELS } from "../world/world-validator.js";
import { skillMaxLevel } from "../core/config.js";
import { getRuneCatalog } from "../magic/magic-world.js";
import { syncPreviewFor } from "../species/species.js";
import { getRawTimelines, sceneTimeFlag, listChambers } from "../core/world-time.js";
import { folderOwn, sceneOwnValues } from "../environment/scene-config.js";
import { collectLootValidation, depotForScene } from "../economy/loot.js";
import { lootIssues } from "../economy/loot-rules.js";
import { aboardRegionIssues } from "../starship/boarding-rules.js";
import { sceneTerminalIssues } from "../invasion/terminal.js";
// Atores do Diretório + sintéticos dos Tokens não vinculados (cada Drone é um Ator diferente).
import { worldActors } from "../helpers/world-actors.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** Os catálogos como o validador os espera (ver buildCatalogIndex). */
function readCatalogs() {
  const scaleConfig = getScaleConfig();
  return {
    conditions: getActiveStatusConditions(),
    elements: getActiveDamageElements(),
    structures: getStructures(),
    scales: scaleConfig.scales,
    scaleMaps: { shipSizeMap: scaleConfig.shipSizeMap, vehicleSizeMap: scaleConfig.vehicleSizeMap },
    attributes: getActiveAttributes().map(a => a.key),
    traits: getActiveTraits(),
    species: getActiveSpeciesPresets(),
    heritages: getActiveHeritages(),
    bodyFunctions: getActiveBodyFunctions(),
    ammoTypes: getAmmoTypes(),
    weaponTypes: getActiveWeaponTypes(),
    crewRoles: getCrewRoles(),
    moduleCategories: getModuleCategories(),
    shipSizes: getVesselSizes("starship"),
    vehicleSizes: getVesselSizes("vehicle"),
    itemSets: getActiveItemSets(),
    runes: isMagicCircuitsEnabled() ? getRuneCatalog().runes : [],
    shipClasses: getVesselClasses("starship"),
    vehicleClasses: getVesselClasses("vehicle"),
    skillMaxLevel: mech => skillMaxLevel(mech),
    formTemplateOk: uuid => {
      try {
        const doc = fromUuidSync(uuid);
        return doc?.documentName === "Actor" && Boolean(doc.system?.formTemplate);
      } catch {
        return false;
      }
    }
  };
}

function uuidExists(uuid) {
  try {
    return Boolean(fromUuidSync(uuid));
  } catch (err) {
    return false;
  }
}

/** Nome de quem vê: Token não vinculado leva o nome do Token e a cena. */
function documentLabel(doc) {
  if (doc.documentName === "Actor" && doc.isToken) return `${doc.token?.name ?? doc.name} (Token em ${doc.token?.parent?.name ?? "cena"})`;
  if (doc.pack) return `${doc.name} (${game.packs.get(doc.pack)?.title ?? doc.pack})`;
  return doc.name;
}

const TYPE_LABELS = {
  character: "Personagem",
  starship: "Nave",
  vehicle: "Veículo",
  skill: "Skill",
  item: "Item Geral",
  starship_module: "Módulo",
  body_part: "Parte do Corpo",
  title: "Título"
};

export class WorldValidatorApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "nihility-world-validator",
    classes: [SYSTEM_ID, "nihility-config-app", "nihility-world-validator"],
    window: { title: "Validar Mundo", resizable: true },
    position: { width: 640, height: 680 },
    actions: {
      revalidate: WorldValidatorApp.#onRevalidate,
      openDocument: WorldValidatorApp.#onOpenDocument
    }
  };

  static PARTS = {
    body: { template: `systems/${SYSTEM_ID}/templates/apps/world-validator.hbs`, scrollable: [".wv-body"] }
  };

  /** Incluir os Compêndios do sistema (lento: carrega cada documento). */
  includePacks = false;

  static open() {
    const existing = foundry.applications.instances.get("nihility-world-validator");
    if (existing) {
      existing.render({ force: true });
      existing.bringToFront?.();
      return existing;
    }
    return new WorldValidatorApp().render({ force: true });
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const catalogs = readCatalogs();
    const idx = buildCatalogIndex(catalogs);

    const catalogIssues = validateCatalogs(catalogs, idx);
    const catalogGroups = [];
    for (const issue of catalogIssues) {
      const label = `${CATALOG_LABELS[issue.catalog] ?? issue.catalog} › ${issue.entry}`;
      let group = catalogGroups.find(g => g.label === label);
      if (!group) catalogGroups.push((group = { label, issues: [] }));
      group.issues.push(issue);
    }

    const documents = [];
    const actors = worldActors();
    // Lojas online (lote C): existe alguma cena (ou pasta) que aponte um depósito para as entregas?
    const depotAnywhere = !isShopsEnabled() || game.scenes.some(scene => depotForScene(scene));
    for (const actor of actors) {
      const issues = validateActor(actor.toObject(), idx, {
        uuidExists,
        catalogs,
        shops: isShopsEnabled(),
        depotAnywhere
      });
      // Ficha atrás do catálogo (a Espécie foi editada depois de aplicada): só aviso, a origem
      // continua funcionando — sincronizar é pela aba Origem ou pelo editor de Espécies.
      if (actor.type === "character" && syncPreviewFor(actor)) {
        issues.push({ where: "Espécie", catalog: "species", ref: actor.system.species, message: "a Espécie foi editada no catálogo depois de aplicada (sincronize pela aba Origem)" });
      }
      if (issues.length) documents.push(this.#documentRow(actor, issues));
    }
    for (const item of game.items) {
      const issues = validateItem(item.toObject(), idx);
      if (issues.length) documents.push(this.#documentRow(item, issues));
    }

    // Armadilhas de Região (I1): Condição, elemento ou Traço que sumiu do catálogo.
    for (const scene of game.scenes) {
      for (const region of scene.regions ?? []) {
        for (const behavior of region.behaviors ?? []) {
          if (behavior.type === "nihilityAboard") {
            // Região "A bordo" (F2): a nave e a sala ainda existem?
            const ship = behavior.system.shipUuid ? fromUuidSync(behavior.system.shipUuid) : null;
            const wanted = String(behavior.system.roomName ?? "").trim().toLowerCase();
            const aboard = aboardRegionIssues({
              shipUuid: behavior.system.shipUuid,
              shipExists: Boolean(ship),
              roomName: behavior.system.roomName,
              roomFound: !wanted || Boolean(ship?.items?.some(i => i.type === "starship_module" && i.name.trim().toLowerCase() === wanted))
            });
            if (aboard.length) {
              documents.push({ uuid: region.uuid, img: "icons/svg/door-exit.svg", name: `${scene.name} › ${region.name}`, type: "Região (A bordo)", issues: aboard.map(issue => ({ where: issue.where, message: issue.message, itemUuid: "" })) });
            }
            continue;
          }
          if (behavior.type !== "nihilityTrap") continue;
          const issues = validateTrap(behavior.system, idx);
          if (!issues.length) continue;
          documents.push({
            uuid: region.uuid,
            img: "icons/svg/hazard.svg",
            name: `${scene.name} › ${region.name}`,
            type: "Região (Armadilha)",
            issues: issues.map(issue => ({ where: issue.where, message: issue.message, itemUuid: "" }))
          });
        }
      }
    }

    // Terminais e Selos (Invasão, lote 3): porta, Armadilha, Diário ou câmera que sumiram; Terminal que não faz nada.
    for (const scene of game.scenes) {
      const byRegion = new Map();
      for (const issue of sceneTerminalIssues(scene)) {
        if (!byRegion.has(issue.uuid)) byRegion.set(issue.uuid, { uuid: issue.uuid, img: "icons/svg/terror.svg", name: issue.name, type: `Região (${issue.kind})`, issues: [] });
        byRegion.get(issue.uuid).issues.push({ where: issue.where, message: issue.message, itemUuid: "" });
      }
      documents.push(...byRegion.values());
    }

    // Linhas do tempo (J9b): ritmo fora dos limites, cena numa linha apagada, módulo de calendário ativo.
    const timeIssues = validateTimeSetup({
      timelines: getRawTimelines(),
      scenes: game.scenes.map(scene => ({ name: scene.name, lineId: sceneTimeFlag(scene).lineId })),
      folders: game.folders.filter(f => f.type === "Scene").map(f => ({ name: f.name, lineId: folderOwn(f).lineId })),
      activeModules: game.modules.filter(m => m.active).map(m => m.id),
      chambers: listChambers().map(c => ({ where: `${c.scene.name} › ${c.region.name}`, rate: c.behavior.system?.rate }))
    });
    if (timeIssues.length) documents.push({ uuid: "", img: "icons/svg/clockwork.svg", name: "Calendário e linhas do tempo", type: "Tempo", issues: timeIssues.map(i => ({ ...i, itemUuid: "" })) });

    // Lojas, lote B: depósito que sumiu, pilha vazia esquecida no mapa, item sem dono no depósito.
    if (isShopsEnabled()) {
      const loot = collectLootValidation();
      const lootList = lootIssues({
        scenes: game.scenes.map(scene => {
          const uuid = sceneOwnValues(scene).depotId ?? "";
          return { name: scene.name, depotUuid: uuid, depotExists: loot.exists(uuid) };
        }),
        folders: game.folders.filter(f => f.type === "Scene").map(f => {
          const uuid = folderOwn(f).depotId ?? "";
          return { name: f.name, depotUuid: uuid, depotExists: loot.exists(uuid) };
        }),
        piles: loot.piles,
        deposits: loot.deposits
      });
      if (lootList.length) documents.push({ uuid: "", img: "icons/svg/chest.svg", name: "Pilhas e depósitos de entregas", type: "Lojas", issues: lootList.map(i => ({ ...i, itemUuid: "" })) });
    }

    let packCount = 0;
    if (this.includePacks) {
      const keys = Object.values(NIHILITY.COMPENDIUM).filter(c => c.type === "Item").map(c => `world.${c.key}`);
      for (const key of keys) {
        const pack = game.packs.get(key);
        if (!pack) continue;
        for (const item of await pack.getDocuments()) {
          packCount += 1;
          const issues = validateItem(item.toObject(), idx);
          if (issues.length) documents.push(this.#documentRow(item, issues));
        }
      }
    }

    const total = catalogIssues.length + documents.reduce((sum, d) => sum + d.issues.length, 0);
    return Object.assign(context, {
      includePacks: this.includePacks,
      counts: { actors: actors.length, items: game.items.size, packs: packCount, total },
      catalogGroups,
      documents
    });
  }

  #documentRow(doc, issues) {
    return {
      uuid: doc.uuid,
      img: doc.img,
      name: documentLabel(doc),
      type: TYPE_LABELS[doc.type] ?? doc.type,
      issues: issues.map(issue => ({
        where: issue.where,
        message: issue.message,
        // Problema dentro de um Item do Ator: "Abrir" vai direto na ficha do Item.
        itemUuid: issue.itemId && doc.documentName === "Actor" ? doc.items.get(issue.itemId)?.uuid ?? "" : ""
      }))
    };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    this.element.querySelector("[name=includePacks]")?.addEventListener("change", event => {
      this.includePacks = event.currentTarget.checked;
    });
  }

  static async #onRevalidate() {
    await this.render();
  }

  static async #onOpenDocument(event, target) {
    const doc = await fromUuid(target.dataset.uuid);
    if (doc?.sheet) doc.sheet.render(true);
    else ui.notifications.warn("Documento não encontrado.");
  }
}
