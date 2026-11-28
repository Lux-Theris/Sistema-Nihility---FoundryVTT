/**
 * Ponto único de acesso às APIs do Foundry que o V13 moveu pra dentro de namespaces
 * (`foundry.applications.*`, `foundry.documents.collections.*`, `foundry.utils.*`).
 *
 * O sistema exige **Foundry V13+** (`system.json` → `compatibility.minimum`), então aqui não
 * existe fallback pros nomes globais antigos (`renderTemplate`, `FilePicker`, `TextEditor`,
 * `CompendiumCollection`, `Actors`/`Items`, `saveDataToFile`/`readTextFromFile`): todos eles
 * eram shims de depreciação que somem numa versão futura, e continuar chamando-os só adiava o
 * problema enquanto poluía o console de aviso.
 *
 * **Regra ao mexer no sistema:** nunca chame essas APIs direto — importe o helper equivalente
 * daqui. Quando o Foundry mover algo de lugar de novo, é este o único arquivo a mudar.
 */

/**
 * O ponto está dentro da Região? V14 mudou `RegionDocument#testPoint(point, elevation)` para `testPoint({x, y, elevation})`
 * (sem a elevação no ponto o teste de altura dá falso e nada fica dentro: a Região Âncora nunca ancorava, sessão 11).
 * Passar as duas formas serve às duas versões.
 */
export function regionContainsPoint(region, point, elevation = 0) {
  const elev = Number(elevation) || 0;
  return Boolean(region?.testPoint?.({ x: point.x, y: point.y, elevation: elev }, elev));
}

/** Renderiza um template Handlebars. */
export function renderSystemTemplate(path, data) {
  return foundry.applications.handlebars.renderTemplate(path, data);
}

/**
 * Registra templates como partials do Handlebars, com nome curto: `{nome: caminho}` vira
 * `{{> nome}}` nos templates. Chamado no `init`.
 */
export function registerSystemPartials(partials) {
  return foundry.applications.handlebars.loadTemplates(partials);
}

/** Classe de FilePicker a instanciar. */
export function filePickerClass() {
  return foundry.applications.apps.FilePicker.implementation;
}

/**
 * Abre o seletor de arquivo de imagem e chama `onPick(caminho)` na escolha — usado por toda
 * ficha que deixa trocar o retrato/ícone clicando nele.
 */
export function pickImageFile(current, onPick) {
  const FilePickerClass = filePickerClass();
  new FilePickerClass({ type: "image", current, callback: onPick }).render(true);
}

/** Implementação de TextEditor. */
export function textEditor() {
  return foundry.applications.ux.TextEditor.implementation;
}

/**
 * Lê os dados de um evento de drag&drop (Item/Actor/JournalEntry arrastado da barra lateral).
 * Devolve `null` em vez de lançar quando o payload não é um documento do Foundry — quem chama
 * está sempre num handler de `drop`, onde qualquer coisa pode ser arrastada pra cima da janela.
 */
export function getDragEventData(event) {
  try {
    return textEditor().getDragEventData(event) ?? null;
  } catch (err) {
    return null;
  }
}

/** Classe CompendiumCollection (criação de Compêndios de World). */
export function compendiumCollectionClass() {
  return foundry.documents.collections.CompendiumCollection;
}

/** Coleção de Actors do mundo — usada só pra (des)registrar Sheets no `init`. */
export function actorsCollection() {
  return foundry.documents.collections.Actors;
}

/** Coleção de Items do mundo — usada só pra (des)registrar Sheets no `init`. */
export function itemsCollection() {
  return foundry.documents.collections.Items;
}

/** Classe base de ficha de Actor do core, pra desregistrar antes de registrar a do sistema. */
export function coreActorSheetClass() {
  return foundry.appv1.sheets.ActorSheet;
}

/** Classe base de ficha de Item do core, pra desregistrar antes de registrar a do sistema. */
export function coreItemSheetClass() {
  return foundry.appv1.sheets.ItemSheet;
}

/** Salva um texto como download no navegador. */
export function saveTextToFile(text, mimeType, fileName) {
  return foundry.utils.saveDataToFile(text, mimeType, fileName);
}

/** Lê um `File` escolhido pelo usuário como texto. */
export function readFileAsText(file) {
  return foundry.utils.readTextFromFile(file);
}

/* ------------------------------------------------------------------ Active Effect (V13 × V14) */

/**
 * A V14 moveu as mudanças do Active Effect de `changes` (com `mode` numérico) para
 * `system.changes` (com `type` em texto: add, multiply, override…); o formato antigo ainda
 * funciona, mas está depreciado. Todo o sistema fala em `{key, mode, value}` (os modos de
 * `CONST.ACTIVE_EFFECT_MODES`) e só este bloco traduz.
 */
const EFFECT_MODES_FALLBACK = Object.freeze({ CUSTOM: 0, MULTIPLY: 1, ADD: 2, DOWNGRADE: 3, UPGRADE: 4, OVERRIDE: 5 });
const CHANGE_TYPE_BY_MODE = { 0: "custom", 1: "multiply", 2: "add", 3: "downgrade", 4: "upgrade", 5: "override" };
const MODE_BY_CHANGE_TYPE = Object.fromEntries(Object.entries(CHANGE_TYPE_BY_MODE).map(([mode, type]) => [type, Number(mode)]));

/** Os modos numéricos (os do Foundry, ou os mesmos valores se a constante sumir numa versão futura). */
export function effectModes() {
  // V14: a constante virou um Proxy que registra aviso de depreciação a CADA leitura (as mudanças
  // agora têm `type` em texto). Os números são os mesmos, então a V14 nem toca nela.
  if (foundryGeneration() >= 14) return EFFECT_MODES_FALLBACK;
  return globalThis.CONST?.ACTIVE_EFFECT_MODES ?? EFFECT_MODES_FALLBACK;
}

/**
 * Opções de `Roll#toMessage` para uma rolagem pública: a V14 pede `messageMode`, a V13 só
 * conhece `rollMode`. Pura (a geração é parâmetro).
 */
export function publicRollModeOption(generation = foundryGeneration()) {
  if (generation >= 14) return { messageMode: "public" };
  return { rollMode: globalThis.CONFIG?.ChatMessage?.modes?.public ? "public" : "publicroll" };
}

/**
 * Prazo de um Active Effect em rodadas, nos dois formatos (achado do teste de 20/11): a V14 guarda
 * `duration: {value, units}` e `start: {round, turn, combat}`; a V13 `duration.rounds` e
 * `duration.startRound`. Na V14, gravar `"duration.rounds": null` NÃO apaga o prazo (a migração do core
 * só converte número) e `duration.startRound` numa atualização não chega ao `start` — por isso toda
 * gravação de prazo passa por `effectRoundsUpdate`, e toda leitura por `effectDurationRounds`/`effectStartRound`.
 */
export function effectDurationRounds(effect) {
  const d = effect?.duration ?? {};
  if (typeof d.value === "number" && d.units === "rounds") return d.value;
  const legacy = Object.getOwnPropertyDescriptor(d, "rounds")?.get ? null : d.rounds;
  return Number(legacy) > 0 ? Number(legacy) : 0;
}

/** A rodada em que o prazo começou a contar (V14 `start.round`, V13 `duration.startRound`), ou null. */
export function effectStartRound(effect) {
  const v14 = effect?.start?.round;
  if (typeof v14 === "number") return v14;
  const v13 = Object.getOwnPropertyDescriptor(effect?.duration ?? {}, "startRound")?.get ? null : effect?.duration?.startRound;
  return typeof v13 === "number" ? v13 : null;
}

/**
 * A atualização que põe (rounds > 0) ou tira (0/null) o prazo em rodadas de um Active Effect. Com
 * `combat`, o prazo recomeça a contar agora. Pura (a geração é parâmetro).
 */
export function effectRoundsUpdate(rounds, { combat = null, generation = foundryGeneration(), worldTime = globalThis.game?.time?.worldTime } = {}) {
  const n = Number(rounds) > 0 ? Math.round(Number(rounds)) : null;
  if (generation >= 14) {
    const update = { "duration.value": n, "duration.units": n ? "rounds" : "seconds", "duration.expiry": n ? "turnStart" : null };
    if (n) {
      // Renovar um efeito que já tinha vencido (achado de 21/11): sem zerar o carimbo de início e o `expired`,
      // ele continuava suspenso mesmo com o prazo novo. `start` espelha `ActiveEffect.getEffectStart` do core.
      update["duration.expired"] = false;
      if (Number.isFinite(Number(worldTime))) update["start.time"] = Math.trunc(Number(worldTime));
      const live = combat?.started === false ? null : combat;
      Object.assign(update, { "start.round": live ? live.round ?? 0 : null, "start.turn": live ? live.turn ?? 0 : null, "start.combat": live ? live.id ?? null : null });
    }
    return update;
  }
  const update = { "duration.rounds": n };
  if (n && combat) Object.assign(update, { "duration.startRound": combat.round ?? 0, "duration.startTurn": combat.turn ?? 0 });
  return update;
}

/** Geração do Foundry em uso (13, 14…). */
export function foundryGeneration() {
  return Number(globalThis.game?.release?.generation) || 13;
}

/**
 * Os dados de mudança de um Active Effect no formato da versão: `{changes}` na V13,
 * `{system: {changes}}` com `type` na V14. Pura (a geração é parâmetro).
 * @param {Array<{key: string, mode: number, value: *}>} changes
 */
export function buildEffectChanges(changes, generation = foundryGeneration()) {
  const list = (changes ?? []).map(c => ({ key: c.key, mode: Number(c.mode), value: String(c.value) }));
  if (generation >= 14) {
    return { system: { changes: list.map(c => ({ key: c.key, type: CHANGE_TYPE_BY_MODE[c.mode] ?? "add", value: c.value })) } };
  }
  return { changes: list };
}

/** As mudanças de um Active Effect (documento ou dados), nos dois formatos, como `{key, mode, value}`. Pura. */
export function readEffectChanges(effect) {
  const v14 = effect?.system?.changes;
  // Documento da V14 com a lista vazia: é vazia mesmo. Cair no `effect.changes` aí só dispara o aviso de
  // depreciação do core (aparecia ao abrir a janela de Efeitos). Dados soltos no formato antigo continuam lidos.
  const v14Doc = Array.isArray(v14) && typeof effect?.documentName === "string";
  const source = v14Doc || (Array.isArray(v14) && v14.length) ? v14 : effect?.changes ?? [];
  return Array.from(source).map(c => ({
    key: c.key,
    // `type` primeiro: na V14 ler `c.mode` de uma mudança dispara o aviso de depreciação do core.
    mode: (c.type !== undefined ? MODE_BY_CHANGE_TYPE[c.type] : undefined) ?? c.mode ?? EFFECT_MODES_FALLBACK.ADD,
    value: c.value
  }));
}

/**
 * Cria Active Effects. Se a versão recusar o formato novo, tenta de novo no antigo (que a V14
 * ainda aceita) em vez de perder o efeito.
 */
export async function createActiveEffects(parent, dataList) {
  try {
    return await parent.createEmbeddedDocuments("ActiveEffect", dataList);
  } catch (err) {
    if (!dataList.some(d => d?.system?.changes)) throw err;
    console.warn("nihility-rpg-system | Formato novo de Active Effect recusado; usando o antigo.", err);
    return parent.createEmbeddedDocuments(
      "ActiveEffect",
      dataList.map(d => {
        const { system, ...rest } = d;
        return { ...rest, changes: readEffectChanges({ system }) };
      })
    );
  }
}

/* -------------------------------------------- */
/*  Combate × Cena                               */
/* -------------------------------------------- */

/**
 * A Cena de um Combatente. Na V14 o Combate nasce SEM cena (`combat.scene === null`, a menos que
 * o Mestre o ligue a uma) e `combatant.scene` não existe: o Combatente guarda `sceneId` e acha o
 * Token por ele. Até a 1.65.0 o sistema lia `combat.scene`/`combatant.scene`, e na V14 Zonas e
 * Estruturas nunca contavam rodada nem davam dano no turno.
 */
export function combatantScene(combatant) {
  if (!combatant) return null;
  return combatant.token?.parent ?? (combatant.sceneId ? game.scenes.get(combatant.sceneId) : null) ?? combatant.parent?.scene ?? null;
}

/** As Cenas onde este Combate acontece: a ligada (se houver) e as dos Tokens dos combatentes, sem repetir. */
export function combatScenes(combat) {
  const scenes = new Map();
  if (combat?.scene) scenes.set(combat.scene.id, combat.scene);
  for (const combatant of combat?.combatants ?? []) {
    const scene = combatantScene(combatant);
    if (scene) scenes.set(scene.id, scene);
  }
  return [...scenes.values()];
}

/* -------------------------------------------- */
/*  Apagar uma chave e tipos de parede           */
/* -------------------------------------------- */

/**
 * Pedaço de `update()` que APAGA a chave no fim de `path` (ex.: "flags.sistema.estruturas.ID").
 * A V14 trocou a forma antiga `"…-=ID": null` por um operador (`ForcedDeletion`) e avisa a cada
 * uso da antiga (sai na V16); a V13 só conhece a antiga. Use com spread: `{...deleteKeyUpdate(p)}`.
 */
export function deleteKeyUpdate(path) {
  const Deletion = foundry.data?.operators?.ForcedDeletion;
  if (Deletion) return { [path]: new Deletion() };
  const cut = path.lastIndexOf(".");
  return { [`${path.slice(0, cut + 1)}-=${path.slice(cut + 1)}`]: null };
}

/** Tipos de bloqueio de visão/luz/som de uma parede. V14: `EDGE_SENSE_TYPES` (o nome antigo avisa). */
export function wallSenseTypes() {
  return CONST.EDGE_SENSE_TYPES ?? CONST.WALL_SENSE_TYPES;
}

/* -------------------------------------------- */
/*  Elemento do canvas (1.122.1)                 */
/* -------------------------------------------- */

/**
 * O `<canvas>` do mapa. O PIXI v7 (V13/V14 antigo) expõe `app.view`; o v8 expõe `app.canvas`; `renderer.canvas`/`renderer.view`
 * e `#board` são os últimos recursos. Na V14.370 `canvas.app.canvas` veio undefined e quebrou o marcador de último contato.
 */
export function canvasElement() {
  const app = globalThis.canvas?.app;
  return app?.canvas ?? app?.view ?? app?.renderer?.canvas ?? app?.renderer?.view ?? document.getElementById("board") ?? null;
}

/* -------------------------------------------- */
/*  Escuridão da cena (J9)                       */
/* -------------------------------------------- */

/** Escuridão da cena (0 a 1). V14: `environment.darknessLevel`; V13: `darkness`. */
export function sceneDarkness(scene, generation = foundryGeneration()) {
  const value = generation >= 14 ? scene?.environment?.darknessLevel : scene?.darkness;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** Pedaço de `scene.update()` que põe a escuridão da cena em `level` (0 a 1). */
export function sceneDarknessUpdate(level, generation = foundryGeneration()) {
  const value = Math.min(1, Math.max(0, Number(level) || 0));
  // V14: `environment.cycle` (padrão true de cena nova) deixa o ciclo dia/noite mandar na escuridão; quem escurece
  // pelo relógio do sistema grava `cycle: false` na mesma escrita (achado da sessão 4, D9).
  return generation >= 14 ? { "environment.darknessLevel": value, "environment.cycle": false } : { darkness: value };
}

/** Escuridão GRAVADA da cena (`_source`): o valor preparado pode ser sobreposto e enganar a comparação. */
export function sceneStoredDarkness(scene, generation = foundryGeneration()) {
  const value = generation >= 14 ? (scene?._source?.environment?.darknessLevel ?? scene?.environment?.darknessLevel) : scene?.darkness;
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** V14: a cena ainda está com o ciclo do núcleo ligado (precisa de `cycle: false` para o relógio escurecer). */
export function sceneCycleOn(scene, generation = foundryGeneration()) {
  return generation >= 14 && (scene?._source?.environment?.cycle ?? scene?.environment?.cycle) === true;
}

/**
 * A elevação REAL de um Token (placeable ou documento), em unidades da cena. Lê `_source.elevation`, nunca
 * `document.elevation`: o documento recebe os quadros da animação do movimento (o core faz `mergeObject(document,
 * animationData)` a cada frame; com a aba do Mestre em segundo plano o valor ficava velho — a 6 depois do ↓) e, na
 * V14 com Níveis, o valor preparado pode não refletir o gravado. `_source` é o que foi salvo. Pura.
 */
export function tokenElevation(token) {
  const doc = token?.document ?? token;
  return Number(doc?._source?.elevation ?? doc?.elevation) || 0;
}
