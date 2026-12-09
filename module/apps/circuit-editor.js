/**
 * Editor do círculo mágico (Magia, Lote 4a; pranchas aprovadas "Editor do círculo mágico" e "Editor em modo lista").
 *
 * Duas formas de editar o MESMO grafo (`magic/circuit-rules.js`): o **Círculo** (runas soltas no desenho, ligadas
 * arrastando de uma para outra) e a **Lista** (esboço indentado a partir da Ignição, com os Números como campos na linha
 * da runa). Trocar de modo não muda nada; no Círculo as runas sem lugar ganham um sozinhas (`autoLayout`). A posição
 * nunca muda um número.
 *
 * Quem desenha vê só as runas ("às cegas"): validador, tradução e complexidade são do Mestre (a linha de veredito aqui
 * só aparece para ele). Lançar (Lote 4b): só com a impressão aprovada (o Mestre lança sempre, e pode lançar sem custo, para testar).
 *
 * Partes (ver `_onRender`): `head`, `palette`, `main` (Círculo ou Lista), `side`. Mudou a estrutura do grafo:
 * redesenha `head`+`main`+`side`; só um valor (Número, parâmetro): redesenha `side`; nome e descrição: nada.
 */
import { SYSTEM_ID, getActiveStatusConditions } from "../core/config.js";
import { escapeHtml } from "../helpers/html.js";
import { reportError } from "../helpers/report.js";
import { NUMBER_RUNE, isCircuitRoot, newCircuit, addNode, connect, disconnect, moveNode, setParam, findNode, attachedNumbers } from "../magic/circuit-rules.js";
import { buildOutline, addBelow, setNodeNumber, removeKeepChildren, moveUnder, autoLayout, paramFieldsFor, NUMBER_SLOTS } from "../magic/circuit-outline.js";
import { paletteRunes, PALETTE_CATEGORIES, runeCategoryOf, runeCategoryLabel } from "../magic/known-runes.js";
import { glyphSvg, circleSvg } from "../magic/magic-svg.js";
import { circleSpec } from "../magic/circle-spec.js";
import { runeName } from "../magic/rune-rules.js";
import { verdictText } from "../magic/circuit-validator.js";
import { sanitizeCircuit, sanitizeGrimoire } from "../magic/grimoire-rules.js";
import { onlyIfNeeds, ONLY_IF_KINDS, ONLY_IF_LABELS } from "../skills/only-if-rules.js";
import { getRuneCatalog, knownRunesOf, grimoireItemsOf, saveToGrimoire, approvalOf, translateCircuit } from "../magic/magic-world.js";
import { sendCircuitToGm } from "../magic/circuit-approval.js";
import { castCircuit, circuitInfuseInfo } from "../magic/cast.js";
import { isWeaponEnchantment } from "../magic/weapon-enchantment-rules.js";
import { castDecision, infuseValue } from "../magic/cast-rules.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const TEMPLATE = name => `systems/${SYSTEM_ID}/templates/apps/circuit-editor-${name}.hbs`;
const STAGE = 1400;
const ORIGIN = STAGE / 2;
/** Zoom do Círculo: limites, passo dos botões e o fator de cada clique da roda. */
const ZOOM_MIN = 0.3;
const ZOOM_MAX = 2;
const ZOOM_STEP = 1.2;
const HISTORY_CAP = 60;

const windowId = actor => `nihility-circuit-editor-${actor.uuid.replace(/[^a-zA-Z0-9]/g, "-")}`;
const uid = () => foundry.utils.randomID(8);

/** Os campos de uma runa (parâmetros) prontos para o template, com as listas que só o Foundry sabe. */
function fieldViews(rune, params) {
  const need = onlyIfNeeds(params?.kind);
  const conditions = getActiveStatusConditions().map(c => ({ value: c.id, label: c.label }));
  return paramFieldsFor(rune)
    .filter(f => !f.needs || f.needs === need)
    .map(f => {
      let options = f.options;
      if (f.optionsKey === "onlyIfKinds") options = [{ value: "", label: "— escolha —" }, ...ONLY_IF_KINDS.map(k => ({ value: k, label: ONLY_IF_LABELS[k] }))];
      if (f.optionsKey === "conditions") options = [{ value: "", label: "— escolha —" }, ...conditions];
      const value = params?.[f.name];
      const current = value ?? options?.[0]?.value ?? "";
      return {
        ...f,
        isBool: f.type === "bool",
        isNumber: f.type === "number",
        isText: f.type === "text",
        isSelect: f.type === "select",
        value: value ?? "",
        checked: Boolean(value),
        options: options?.map(o => ({ ...o, selected: String(o.value) === String(current) }))
      };
    });
}

export class CircuitEditorApp extends HandlebarsApplicationMixin(ApplicationV2) {
  /** @type {object} o circuito em edição */
  circuit;
  /** Mudou desde a última gravação no grimório? */
  dirty = false;
  /** Foi o Mestre quem abriu (conhece todas as runas, vê o validador)? */
  #isGm;
  #history = [];
  #mode = "circle";
  #tool = "select";
  #selected = null;
  #paletteText = "";
  #paletteCat = "all";
  #scroll = null;
  #zoom = 1;
  #bound = false;
  #hookId = null;
  /** A Mana a infundir digitada no painel (null = o diálogo de sempre pergunta) e o teste "sem custo" do Mestre. */
  #infuse = null;
  #free = false;

  constructor(actor, { itemId = null, entryUid = null, circuit = null, description = "" } = {}, options = {}) {
    super({ id: windowId(actor), ...options });
    this.actor = actor;
    this.itemId = itemId;
    this.entryUid = entryUid;
    this.#isGm = Boolean(game.user?.isGM);
    this.circuit = circuit ?? newCircuit({ name: "", nature: "magic", makeUid: uid });
    this.description = description;
    this.#selected = this.circuit.nodes.find(n => isCircuitRoot(n.rune))?.uid ?? null;
  }

  static DEFAULT_OPTIONS = {
    classes: [SYSTEM_ID, "nihility-config-app", "nihility-circuit-editor"],
    window: { title: "Círculo Mágico", resizable: true },
    position: { width: 1220, height: 780 },
    actions: {
      setMode: CircuitEditorApp.#onSetMode,
      setTool: CircuitEditorApp.#onSetTool,
      undo: CircuitEditorApp.#onUndo,
      addRune: CircuitEditorApp.#onAddRune,
      paletteCat: CircuitEditorApp.#onPaletteCat,
      markRow: CircuitEditorApp.#onMarkRow,
      removeNode: CircuitEditorApp.#onRemoveNode,
      removeTag: CircuitEditorApp.#onRemoveNode,
      saveCircuit: CircuitEditorApp.#onSave,
      castCircuit: CircuitEditorApp.#onCast,
      sendToGm: CircuitEditorApp.#onSend
    }
  };

  static PARTS = {
    head: { template: TEMPLATE("head") },
    palette: { template: TEMPLATE("palette"), scrollable: [".ce-pal-list"] },
    main: { template: TEMPLATE("main"), scrollable: [".ce-stage-scroll", ".ce-list"] },
    side: { template: TEMPLATE("side"), scrollable: [""] }
  };

  /** Abre (ou traz para frente) o editor deste Ator, com um circuito novo ou um do grimório. */
  static async open(actor, init = {}) {
    if (!actor) return null;
    const existing = foundry.applications.instances?.get(windowId(actor));
    if (existing) {
      if (existing.dirty) {
        const go = await foundry.applications.api.DialogV2.confirm({ window: { title: "Abrir outro circuito" }, content: "<p>O circuito aberto tem mudanças que não foram gravadas no grimório. Trocar mesmo assim?</p>", rejectClose: false });
        if (!go) {
          existing.bringToFront?.();
          return existing;
        }
      }
      existing.#load(init);
      await existing.render({ force: true });
      existing.bringToFront?.();
      return existing;
    }
    const app = new CircuitEditorApp(actor, init);
    await app.render({ force: true });
    return app;
  }

  /** Abre um circuito do grimório de `actor`. */
  static openEntry(actor, itemId, entryUid) {
    const item = actor.items.get(itemId);
    const entry = sanitizeGrimoire(item?.system?.grimoire?.circuits).find(e => e.uid === entryUid);
    if (!entry) {
      ui.notifications.warn("Esse circuito não está mais no grimório.");
      return null;
    }
    return CircuitEditorApp.open(actor, { itemId, entryUid, circuit: entry.circuit, description: entry.description });
  }

  #load({ itemId = null, entryUid = null, circuit = null, description = "" }) {
    this.itemId = itemId;
    this.entryUid = entryUid;
    this.circuit = circuit ?? newCircuit({ name: "", nature: "magic", makeUid: uid });
    this.description = description;
    this.#history = [];
    this.dirty = false;
    this.#scroll = null;
    this.#selected = this.circuit.nodes.find(n => isCircuitRoot(n.rune))?.uid ?? null;
  }

  get title() {
    return `Círculo Mágico — ${this.actor.name}`;
  }

  /* ----------------------------------------------------------------------------------------- estado */

  /** Troca o circuito (com Desfazer). */
  #commit(next) {
    if (!next || next === this.circuit) return;
    this.#history.push(this.circuit);
    if (this.#history.length > HISTORY_CAP) this.#history.shift();
    this.circuit = next;
    this.dirty = true;
  }

  #apply(result) {
    if (result?.error) {
      ui.notifications.warn(result.error);
      return false;
    }
    this.#commit(result.circuit);
    return true;
  }

  #structureChanged() {
    return this.render({ parts: ["head", "main", "side"] });
  }

  #valueChanged() {
    this.dirty = true;
    return this.render({ parts: ["side"] });
  }

  #catalog = null;
  get catalog() {
    return (this.#catalog ??= getRuneCatalog());
  }

  /* ---------------------------------------------------------------------------------------- contexto */

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    this.#catalog = getRuneCatalog();
    const catalog = this.#catalog;
    const nature = this.circuit.nature;
    if (this.#mode === "circle") {
      const laid = autoLayout(this.circuit);
      if (laid !== this.circuit) this.circuit = laid;
    }
    const selectedNode = findNode(this.circuit, this.#selected);
    if (this.#selected && !selectedNode) this.#selected = this.circuit.nodes.find(n => isCircuitRoot(n.rune))?.uid ?? null;

    const known = knownRunesOf(this.actor);
    const palette = paletteRunes(catalog, { known, all: this.#isGm }).map(rune => ({
      id: rune.id,
      name: runeName(rune, nature),
      meaning: rune.meaning,
      catLabel: runeCategoryLabel(rune),
      cat: runeCategoryOf(rune),
      search: `${rune.name} ${rune.techName} ${rune.meaning}`.toLowerCase(),
      svg: glyphSvg(rune.glyph, { size: 38, ring: true }),
      isElement: rune.kind === "element"
    }));

    Object.assign(context, {
      actorName: this.actor.name,
      circuitName: this.circuit.name || "Novo circuito",
      isCircle: this.#mode === "circle",
      isList: this.#mode === "list",
      canUndo: this.#history.length > 0,
      isGm: this.#isGm,
      blindText: this.#isGm ? "Mestre: você vê o validador e conhece todas as runas." : "Você desenha às cegas: só vê as runas.",
      search: this.#paletteText,
      categories: PALETTE_CATEGORIES.map(c => ({ id: c.id, label: c.label, on: c.id === this.#paletteCat })),
      palette,
      paletteCount: palette.length
    });

    if (this.#mode === "list") this.#listContext(context, catalog, nature, palette);
    else this.#circleContext(context, catalog, nature);
    this.#sideContext(context, catalog);
    return context;
  }

  #listContext(context, catalog, nature, palette) {
    const outline = buildOutline(this.circuit, catalog);
    const rowView = (row, extra = {}) => {
      const rune = row.rune;
      return {
        uid: row.uid,
        indent: row.depth * 22,
        isIgnition: Boolean(row.isIgnition),
        name: rune ? runeName(rune, nature) : row.runeId,
        kindLabel: rune ? (row.isIgnition ? "o começo: todo circuito parte daqui" : rune.kind === "free" ? "o Mestre decide o que faz" : runeCategoryLabel(rune)) : "runa desconhecida",
        svg: rune ? glyphSvg(rune.glyph, { size: 20 }) : "",
        selected: row.uid === this.#selected,
        numberLabel: row.numberLabel,
        number: row.number ? { value: row.number.value } : { value: "" },
        fields: rune ? fieldViews(rune, row.params) : [],
        tags: (row.tags ?? []).map(t => ({ uid: t.uid, name: runeName(t.rune, nature), svg: glyphSvg(t.rune.glyph, { size: 14 }) })),
        canAddElement: rune?.kind === "damage",
        also: row.also ?? [],
        ...extra
      };
    };
    const elementChoices = palette.filter(p => p.isElement).map(p => ({ id: p.id, name: p.name }));
    const rows = outline.rows.map(r => rowView(r));
    const parents = outline.rows.map(r => ({ uid: r.uid, name: r.rune ? runeName(r.rune, nature) : r.runeId }));
    const loose = outline.loose.map(l => {
      const view = rowView({ ...l, depth: 0 });
      return { ...view, isNumber: l.isNumber, number: l.isNumber ? { value: l.params?.value ?? "" } : view.number, numberLabel: l.isNumber ? null : view.numberLabel, parents };
    });
    const target = outline.rows.find(r => r.uid === this.#selected);
    Object.assign(context, {
      rows,
      loose,
      elementChoices,
      targetName: target?.rune ? runeName(target.rune, nature) : "Ignição",
      ignitionUid: this.circuit.nodes.find(n => isCircuitRoot(n.rune))?.uid ?? ""
    });
  }

  #circleContext(context, catalog, nature) {
    const circuit = this.circuit;
    const pos = n => ({ x: ORIGIN + (Number(n.x) || 0), y: ORIGIN + (Number(n.y) || 0) });
    const nodes = circuit.nodes.map(n => {
      const rune = catalog.byId[n.rune];
      const p = pos(n);
      const isNumber = n.rune === NUMBER_RUNE;
      return {
        uid: n.uid,
        left: p.x,
        top: p.y,
        name: rune ? runeName(rune, nature) : n.rune,
        svg: rune && !isNumber ? glyphSvg(rune.glyph, { size: isCircuitRoot(n.rune) ? 34 : 28 }) : "",
        isNumber,
        isIgnition: isCircuitRoot(n.rune),
        isFree: rune?.kind === "free",
        freeText: n.params?.text ?? "",
        numberValue: n.params?.value ?? "",
        selected: n.uid === this.#selected,
        kindClass: rune ? `k-${rune.kind}` : "k-missing"
      };
    });
    const at = new Map(nodes.map(n => [n.uid, n]));
    const edges = circuit.edges
      .map(e => {
        const a = at.get(e.from);
        const b = at.get(e.to);
        if (!a || !b) return null;
        return { from: e.from, to: e.to, x1: a.left, y1: a.top, x2: b.left, y2: b.top, kind: a.isNumber || b.isNumber ? "number" : "flow" };
      })
      .filter(Boolean);
    const sel = findNode(circuit, this.#selected);
    const selRune = sel ? catalog.byId[sel.rune] : null;
    const inspector = sel && selRune && sel.rune !== NUMBER_RUNE
      ? {
          uid: sel.uid,
          name: runeName(selRune, nature),
          isIgnition: isCircuitRoot(sel.rune),
          numberLabel: NUMBER_SLOTS[selRune.kind] ?? null,
          number: { value: attachedNumbers(circuit, sel.uid)[0]?.params?.value ?? "" },
          fields: fieldViews(selRune, sel.params)
        }
      : null;
    Object.assign(context, { stage: STAGE, zoom: this.#zoom, zoomPct: Math.round(this.#zoom * 100), stageZoomed: Math.round(STAGE * this.#zoom), nodes, edges, inspector, toolSelect: this.#tool === "select", toolLink: this.#tool === "link" });
  }

  #sideContext(context, catalog) {
    const circuit = this.circuit;
    const approval = approvalOf(circuit);
    context.name = circuit.name ?? "";
    context.description = this.description ?? "";
    context.status = { label: approval.label, tone: approval.tone, note: approval.note, text: approval.status === "approved" ? "Aprovado pelo Mestre" : approval.status === "pending" ? "Com o Mestre, esperando a resposta" : approval.status === "changes" ? "O Mestre pediu uma mudança" : approval.status === "refused" ? "O Mestre recusou" : "Novo: ainda não foi ao Mestre" };
    context.preview = circleSvg(circleSpec(circuit, catalog), catalog, { size: 170 });
    context.dirty = this.dirty;
    const enchanting = isWeaponEnchantment(circuit);
    const decision = castDecision({ status: approval.status, isGm: this.#isGm && !enchanting });
    const info = circuitInfuseInfo(this.actor, circuit);
    context.cast = {
      can: decision.ok,
      label: enchanting ? "Encantar" : "Lançar",
      title: decision.ok ? (enchanting ? "Escolhe a arma" : "Lança o circuito agora") : decision.reason,
      sub: decision.ok ? (enchanting ? "escolher arma" : this.#isGm && approval.status !== "approved" ? "teste do Mestre" : "lança agora") : "precisa de aprovação",
      info,
      infuse: this.#infuse ?? "",
      showFree: this.#isGm && !enchanting,
      free: this.#isGm && !enchanting && this.#free
    };
    if (this.#isGm) {
      const view = translateCircuit(circuit, this.actor, catalog);
      context.verdict = { text: verdictText(view.validation), tone: view.validation.verdict === "ok" ? "ok" : view.validation.verdict === "check" ? "warn" : "bad", complexity: view.complexity.total, sentence: view.sentence };
    }
  }

  /* ------------------------------------------------------------------------------------------ ligação */

  _onRender(context, options) {
    super._onRender?.(context, options);
    const parts = options.parts ?? [];
    const root = this.element;
    if (!this.#bound) {
      this.#bound = true;
      root.addEventListener("change", event => this.#onChange(event));
      root.addEventListener("input", event => this.#onInput(event));
      // Enter num campo de uma linha confirma (vira "change" ao sair do campo), como Tab (sessão 20).
      root.addEventListener("keydown", event => {
        if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement)) return;
        event.preventDefault();
        event.target.blur();
      });
      // Alfabeto re-sorteado ou ajuste do Mestre: paleta, círculo e lista também trocam de desenho (bug B2, sessão 21).
      this.#hookId = Hooks.on("nihilityMagicChanged", () => this.rendered && this.render());
    }
    if (parts.includes("palette")) this.#bindPalette(root);
    if (parts.includes("main")) {
      if (this.#mode === "circle") this.#bindStage(root);
      else this.#bindList(root);
    }
  }

  async _onClose(options) {
    if (this.#hookId !== null) Hooks.off("nihilityMagicChanged", this.#hookId);
    return super._onClose?.(options);
  }

  #applyPaletteFilter(root = this.element) {
    const q = this.#paletteText.trim().toLowerCase();
    let shown = 0;
    root.querySelectorAll(".ce-pal").forEach(el => {
      const ok = (this.#paletteCat === "all" || el.dataset.cat === this.#paletteCat) && (!q || el.dataset.search.includes(q));
      el.hidden = !ok;
      if (ok) shown++;
    });
    root.querySelectorAll("[data-action=paletteCat]").forEach(chip => chip.classList.toggle("on", chip.dataset.cat === this.#paletteCat));
    const empty = root.querySelector(".ce-pal-empty");
    if (empty) empty.hidden = shown > 0;
  }

  #bindPalette(root) {
    const search = root.querySelector(".ce-search");
    search?.addEventListener("input", () => {
      this.#paletteText = search.value;
      this.#applyPaletteFilter();
    });
    root.querySelectorAll(".ce-pal").forEach(el => {
      el.addEventListener("dragstart", event => {
        event.dataTransfer.setData("text/plain", `nihility-rune:${el.dataset.rune}`);
        event.dataTransfer.effectAllowed = "copy";
      });
    });
    this.#applyPaletteFilter(root);
  }

  /* ---- Lista */

  #bindList(root) {
    const rows = root.querySelectorAll(".ce-row");
    rows.forEach(row => {
      row.addEventListener("click", event => {
        if (event.target.closest("input, select, button, textarea, label")) return;
        this.#selected = row.dataset.uid;
        this.#structureChanged();
      });
      row.addEventListener("dragover", event => {
        event.preventDefault();
        row.classList.add("drop");
      });
      row.addEventListener("dragleave", () => row.classList.remove("drop"));
      row.addEventListener("drop", event => {
        event.preventDefault();
        row.classList.remove("drop");
        const data = event.dataTransfer.getData("text/plain");
        if (data.startsWith("nihility-rune:")) this.#addRuneBelow(data.slice("nihility-rune:".length), row.dataset.uid);
        else if (data.startsWith("nihility-row:")) {
          if (this.#apply(moveUnder(this.circuit, data.slice("nihility-row:".length), row.dataset.uid))) this.#structureChanged();
        }
      });
    });
    root.querySelectorAll(".ce-grip").forEach(grip => {
      grip.addEventListener("dragstart", event => {
        event.dataTransfer.setData("text/plain", `nihility-row:${grip.dataset.uid}`);
        event.dataTransfer.effectAllowed = "move";
      });
    });
  }

  /** Põe a runa abaixo de uma linha (clique na paleta, arrasto sobre a linha). */
  #addRuneBelow(runeId, parentUid) {
    const result = addBelow(this.circuit, parentUid, runeId, { makeUid: uid });
    if (!this.#apply(result)) return;
    if (result.uid && runeId !== NUMBER_RUNE) this.#selected = result.uid;
    this.#structureChanged();
  }

  /* ---- Círculo */

  /** Ponto do círculo (em coordenadas do circuito, sem zoom) sob o ponteiro. O retângulo do palco já vem escalado. */
  #stagePoint(event, stage) {
    const rect = stage.getBoundingClientRect();
    const z = this.#zoom || 1;
    return { x: Math.round((event.clientX - rect.left) / z - ORIGIN), y: Math.round((event.clientY - rect.top) / z - ORIGIN) };
  }

  /**
   * Muda o zoom sem redesenhar a janela, mantendo parado o ponto do circuito que está sob `anchor` (o cursor, ou o
   * centro da vista nos botões). `center` = voltar a 100% com a Ignição no meio.
   */
  #setZoom(root, next, { anchor = null, center = false } = {}) {
    const scroll = root.querySelector(".ce-stage-scroll");
    const size = root.querySelector(".ce-stage-size");
    const stage = root.querySelector(".ce-stage");
    if (!scroll || !size || !stage) return;
    const old = this.#zoom || 1;
    const z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(Number(next) * 100) / 100 || 1));
    const rect = scroll.getBoundingClientRect();
    const ax = anchor ? anchor.x - rect.left : scroll.clientWidth / 2;
    const ay = anchor ? anchor.y - rect.top : scroll.clientHeight / 2;
    const cx = (scroll.scrollLeft + ax) / old;
    const cy = (scroll.scrollTop + ay) / old;
    this.#zoom = z;
    size.style.width = size.style.height = `${Math.round(STAGE * z)}px`;
    stage.style.transform = `scale(${z})`;
    const pct = root.querySelector(".ce-zoom-pct");
    if (pct) pct.textContent = `${Math.round(z * 100)}%`;
    if (center) {
      scroll.scrollLeft = ORIGIN * z - scroll.clientWidth / 2;
      scroll.scrollTop = ORIGIN * z - scroll.clientHeight / 2;
    } else {
      scroll.scrollLeft = cx * z - ax;
      scroll.scrollTop = cy * z - ay;
    }
    this.#scroll = { left: scroll.scrollLeft, top: scroll.scrollTop };
  }

  /** Arrastar a vista: botão do meio em qualquer lugar, ou o esquerdo no fundo vazio (fora das runas e das linhas). */
  #bindPan(scroll) {
    scroll.addEventListener("auxclick", event => event.button === 1 && event.preventDefault());
    scroll.addEventListener("pointerdown", event => {
      const middle = event.button === 1;
      const background = event.button === 0 && !event.target.closest(".ce-node, .ce-edge-hit, input, textarea, select, button");
      if (!middle && !background) return;
      event.preventDefault();
      const start = { x: event.clientX, y: event.clientY, left: scroll.scrollLeft, top: scroll.scrollTop };
      scroll.setPointerCapture?.(event.pointerId);
      scroll.classList.add("panning");
      const onMove = move => {
        scroll.scrollLeft = start.left - (move.clientX - start.x);
        scroll.scrollTop = start.top - (move.clientY - start.y);
      };
      const onUp = up => {
        scroll.removeEventListener("pointermove", onMove);
        scroll.removeEventListener("pointerup", onUp);
        scroll.removeEventListener("pointercancel", onUp);
        scroll.releasePointerCapture?.(up.pointerId);
        scroll.classList.remove("panning");
      };
      scroll.addEventListener("pointermove", onMove);
      scroll.addEventListener("pointerup", onUp);
      scroll.addEventListener("pointercancel", onUp);
    });
  }

  #bindStage(root) {
    const scroll = root.querySelector(".ce-stage-scroll");
    const stage = root.querySelector(".ce-stage");
    if (!scroll || !stage) return;
    // A posição de rolagem: a que ficou, ou o centro (a Ignição) na primeira vez.
    if (this.#scroll) {
      scroll.scrollLeft = this.#scroll.left;
      scroll.scrollTop = this.#scroll.top;
    } else {
      scroll.scrollLeft = ORIGIN * this.#zoom - scroll.clientWidth / 2;
      scroll.scrollTop = ORIGIN * this.#zoom - scroll.clientHeight / 2;
    }
    scroll.addEventListener("scroll", () => (this.#scroll = { left: scroll.scrollLeft, top: scroll.scrollTop }), { passive: true });
    // Zoom: a roda aproxima/afasta no cursor; os botões, no centro da vista; "100%" volta e centraliza.
    scroll.addEventListener("wheel", event => {
      if (event.target.closest("input, textarea, select")) return;
      event.preventDefault();
      const factor = event.deltaY < 0 ? ZOOM_STEP : 1 / ZOOM_STEP;
      this.#setZoom(root, this.#zoom * factor, { anchor: { x: event.clientX, y: event.clientY } });
    }, { passive: false });
    root.querySelectorAll("[data-zoom]").forEach(button => button.addEventListener("click", () => {
      const how = button.dataset.zoom;
      if (how === "reset") this.#setZoom(root, 1, { center: true });
      else this.#setZoom(root, this.#zoom * (how === "in" ? ZOOM_STEP : 1 / ZOOM_STEP));
    }));
    this.#bindPan(scroll);

    stage.addEventListener("dragover", event => event.preventDefault());
    stage.addEventListener("drop", event => {
      event.preventDefault();
      const data = event.dataTransfer.getData("text/plain");
      if (!data.startsWith("nihility-rune:")) return;
      const runeId = data.slice("nihility-rune:".length);
      const point = this.#stagePoint(event, stage);
      // Largar na tela põe a runa SOLTA no lugar; ligar é arrastar de uma para outra (ou a ferramenta Ligar).
      const added = addNode(this.circuit, runeId, { x: point.x, y: point.y, uid: uid() });
      if (this.#apply(added)) {
        if (added.uid && runeId !== NUMBER_RUNE) this.#selected = added.uid;
        this.#structureChanged();
      }
    });

    stage.querySelectorAll(".ce-edge-hit").forEach(line => {
      line.addEventListener("click", () => {
        if (this.#tool !== "select") return;
        this.#commit(disconnect(this.circuit, line.dataset.from, line.dataset.to));
        this.#structureChanged();
      });
    });

    stage.querySelectorAll(".ce-node").forEach(el => el.addEventListener("pointerdown", event => this.#onNodePointerDown(event, el, stage)));
  }

  #onNodePointerDown(event, el, stage) {
    if (event.button !== 0 || event.target.closest("input, textarea, select")) return;
    event.preventDefault();
    const nodeUid = el.dataset.uid;
    const linking = this.#tool === "link" || event.shiftKey;
    const start = this.#stagePoint(event, stage);
    const node = findNode(this.circuit, nodeUid);
    const origin = { x: Number(node?.x) || 0, y: Number(node?.y) || 0 };
    let moved = false;
    let ghost = null;
    if (linking) {
      const svg = stage.querySelector(".ce-edges");
      ghost = document.createElementNS("http://www.w3.org/2000/svg", "line");
      ghost.setAttribute("class", "ce-edge ghost");
      ghost.setAttribute("x1", ORIGIN + origin.x);
      ghost.setAttribute("y1", ORIGIN + origin.y);
      ghost.setAttribute("x2", ORIGIN + origin.x);
      ghost.setAttribute("y2", ORIGIN + origin.y);
      svg.appendChild(ghost);
    }
    el.setPointerCapture?.(event.pointerId);

    const onMove = move => {
      const p = this.#stagePoint(move, stage);
      if (Math.abs(p.x - start.x) + Math.abs(p.y - start.y) > 3) moved = true;
      if (linking) {
        ghost.setAttribute("x2", ORIGIN + p.x);
        ghost.setAttribute("y2", ORIGIN + p.y);
        return;
      }
      if (!moved) return;
      const x = origin.x + (p.x - start.x);
      const y = origin.y + (p.y - start.y);
      el.style.left = `${ORIGIN + x}px`;
      el.style.top = `${ORIGIN + y}px`;
      stage.querySelectorAll(`.ce-edge[data-from="${nodeUid}"], .ce-edge-hit[data-from="${nodeUid}"]`).forEach(line => {
        line.setAttribute("x1", ORIGIN + x);
        line.setAttribute("y1", ORIGIN + y);
      });
      stage.querySelectorAll(`.ce-edge[data-to="${nodeUid}"], .ce-edge-hit[data-to="${nodeUid}"]`).forEach(line => {
        line.setAttribute("x2", ORIGIN + x);
        line.setAttribute("y2", ORIGIN + y);
      });
      el.dataset.x = x;
      el.dataset.y = y;
    };
    const onUp = up => {
      el.removeEventListener("pointermove", onMove);
      el.removeEventListener("pointerup", onUp);
      el.releasePointerCapture?.(up.pointerId);
      ghost?.remove();
      if (linking) {
        const target = document.elementFromPoint(up.clientX, up.clientY)?.closest?.(".ce-node");
        if (target && target.dataset.uid !== nodeUid) {
          if (this.#apply(connect(this.circuit, nodeUid, target.dataset.uid))) this.#structureChanged();
        }
        return;
      }
      if (moved) {
        this.#commit(moveNode(this.circuit, nodeUid, Number(el.dataset.x) || origin.x, Number(el.dataset.y) || origin.y));
        this.#selected = nodeUid;
        this.#structureChanged();
      } else {
        this.#selected = nodeUid;
        this.#structureChanged();
      }
    };
    el.addEventListener("pointermove", onMove);
    el.addEventListener("pointerup", onUp);
  }

  /* ---------------------------------------------------------------------------------------- campos */

  #onChange(event) {
    const el = event.target;
    if (!(el instanceof HTMLElement)) return;
    try {
      if (el.dataset.field === "name") {
        this.circuit = { ...this.circuit, name: el.value.slice(0, 80) };
        this.dirty = true;
        return;
      }
      if (el.dataset.field === "infuse") {
        this.#infuse = infuseValue(el.value);
        return;
      }
      if (el.dataset.field === "free") {
        this.#free = Boolean(el.checked);
        return this.render({ parts: ["side"] });
      }
      if (el.dataset.field === "description") {
        this.description = el.value.slice(0, 400);
        this.dirty = true;
        return;
      }
      if (el.dataset.numberFor) {
        const value = el.value.trim() === "" ? "" : Number(el.value.replace(",", "."));
        if (value !== "" && !Number.isFinite(value)) return ui.notifications.warn("Escreva um número.");
        const result = setNodeNumber(this.circuit, el.dataset.numberFor, value, { makeUid: uid });
        if (!this.#apply(result)) return;
        const created = !attachedNumbers(this.#history.at(-1), el.dataset.numberFor).length;
        return created ? this.#structureChanged() : this.#valueChanged();
      }
      if (el.dataset.numberNode) {
        const value = el.value.trim() === "" ? "" : Number(el.value.replace(",", "."));
        if (value !== "" && !Number.isFinite(value)) return ui.notifications.warn("Escreva um número.");
        this.#commit(setParam(this.circuit, el.dataset.numberNode, "value", value));
        return this.#valueChanged();
      }
      if (el.dataset.param) {
        const type = el.dataset.type;
        let value;
        if (type === "bool") value = el.checked ? true : undefined;
        else if (type === "number") value = el.value.trim() === "" ? undefined : Number(el.value.replace(",", "."));
        else value = el.value === "" ? undefined : el.value;
        if (type === "number" && value !== undefined && !Number.isFinite(value)) return ui.notifications.warn("Escreva um número.");
        this.#commit(setParam(this.circuit, el.dataset.uid, el.dataset.param, value));
        // Trocar a condição do "Se" muda quais campos aparecem.
        return el.dataset.param === "kind" ? this.#structureChanged() : this.#valueChanged();
      }
      if (el.dataset.addElement !== undefined && el.value) {
        const parent = el.dataset.addElement;
        const runeId = el.value;
        el.value = "";
        this.#addRuneBelow(runeId, parent);
        return;
      }
      if (el.dataset.linkLoose !== undefined && el.value) {
        const uidLoose = el.dataset.linkLoose;
        const parent = el.value;
        const node = findNode(this.circuit, uidLoose);
        const result = node?.rune === NUMBER_RUNE ? connect(this.circuit, parent, uidLoose) : moveUnder(this.circuit, uidLoose, parent);
        if (this.#apply(result)) this.#structureChanged();
      }
    } catch (err) {
      reportError("O editor de circuito não pôde aplicar a mudança.", err);
    }
  }

  /** Nome do circuito aparece no cabeçalho: atualiza sem redesenhar. */
  #onInput(event) {
    const el = event.target;
    if (el?.dataset?.field === "name") {
      const sub = this.element.querySelector(".ce-sub");
      if (sub) sub.textContent = `${this.actor.name} · ${el.value || "Novo circuito"}`;
    }
  }

  /* ---------------------------------------------------------------------------------------- ações */

  static #onSetMode(event, target) {
    this.#mode = target.dataset.mode === "list" ? "list" : "circle";
    this.#scroll = null;
    return this.render({ parts: ["head", "main", "side"] });
  }

  static #onSetTool(event, target) {
    this.#tool = target.dataset.tool === "link" ? "link" : "select";
    return this.render({ parts: ["main"] });
  }

  static #onUndo() {
    const prev = this.#history.pop();
    if (!prev) return;
    this.circuit = prev;
    this.dirty = true;
    return this.#structureChanged();
  }

  static #onPaletteCat(event, target) {
    this.#paletteCat = target.dataset.cat || "all";
    this.#applyPaletteFilter();
  }

  static #onAddRune(event, target) {
    const parent = this.#selected ?? this.circuit.nodes.find(n => isCircuitRoot(n.rune))?.uid;
    this.#addRuneBelow(target.dataset.rune, parent);
  }

  static #onMarkRow(event, target) {
    this.#selected = target.dataset.uid;
    return this.#structureChanged();
  }

  static #onRemoveNode(event, target) {
    const result = removeKeepChildren(this.circuit, target.dataset.uid);
    if (this.#apply(result)) {
      if (this.#selected === target.dataset.uid) this.#selected = this.circuit.nodes.find(n => isCircuitRoot(n.rune))?.uid ?? null;
      return this.#structureChanged();
    }
  }

  /** Grava no grimório (pergunta qual, se houver mais de um). Devolve se gravou. */
  async #saveToGrimoire({ quiet = false } = {}) {
    const items = grimoireItemsOf(this.actor);
    if (!items.length) {
      ui.notifications.warn("Você não tem um grimório. Peça ao Mestre um Item com o bloco Grimório ligado.");
      return false;
    }
    let item = this.itemId ? items.find(i => i.id === this.itemId) : null;
    if (!item) item = items.length === 1 ? items[0] : await this.#pickGrimoire(items);
    if (!item) return false;
    const clean = sanitizeCircuit(this.circuit);
    if (!clean) {
      ui.notifications.warn("O circuito está incompleto.");
      return false;
    }
    this.entryUid ??= uid();
    this.itemId = item.id;
    await saveToGrimoire(item, { uid: this.entryUid, name: this.circuit.name || "Sem nome", description: this.description, circuit: clean });
    this.dirty = false;
    if (!quiet) ui.notifications.info(`Circuito gravado em ${item.name}.`);
    return true;
  }

  async #pickGrimoire(items) {
    const { DialogV2 } = foundry.applications.api;
    const options = items.map(i => `<option value="${escapeHtml(i.id)}">${escapeHtml(i.name)}</option>`).join("");
    const id = await DialogV2.wait({
      window: { title: "Gravar em qual grimório?" },
      content: `<div class="nihility-circuit-note"><label>Grimório<select name="grimoire">${options}</select></label></div>`,
      buttons: [
        { action: "ok", label: "Gravar", default: true, callback: (event, button, dialog) => dialog.element.querySelector('[name="grimoire"]')?.value },
        { action: "cancel", label: "Cancelar", callback: () => null }
      ],
      rejectClose: false
    });
    return typeof id === "string" ? items.find(i => i.id === id) ?? null : null;
  }

  static async #onSave() {
    try {
      if (await this.#saveToGrimoire()) await this.render({ parts: ["side"] });
    } catch (err) {
      reportError("Não deu para gravar o circuito no grimório.", err);
    }
  }

  static async #onCast() {
    try {
      await castCircuit(this.actor, {
        circuit: this.circuit,
        name: this.circuit.name,
        description: this.description,
        entryUid: this.entryUid ?? "",
        infuse: this.#infuse,
        free: this.#isGm && this.#free
      });
      await this.render({ parts: ["side"] });
    } catch (err) {
      reportError("Não deu para lançar o circuito.", err);
    }
  }

  static async #onSend() {
    try {
      // Guarda no grimório antes, se houver um (o aprovado é lançado de lá); sem grimório, o envio vale assim mesmo.
      if (grimoireItemsOf(this.actor).length) await this.#saveToGrimoire({ quiet: true });
      else ui.notifications.warn("Sem grimório: o circuito foi ao Mestre, mas não ficou guardado.");
      await sendCircuitToGm(this.actor, { name: this.circuit.name, description: this.description, circuit: this.circuit });
      await this.render({ parts: ["side"] });
    } catch (err) {
      reportError("Não deu para enviar o circuito ao Mestre.", err);
    }
  }
}
