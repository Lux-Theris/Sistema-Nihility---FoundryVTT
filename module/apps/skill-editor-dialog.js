import {
  NIHILITY,
  getActiveDamageElements,
  getActiveStatusConditions,
  getActiveTraits,
  getResistanceTargetOptions,
  getCharacterEnergyLabel,
  isResistancesEnabled,
  isStatusConditionsEnabled,
  isAreaEffectsEnabled,
  getVisibleAttributes,
  getAttributeLabel,
  getScaleConfig,
  isScaleEnabled,
  getEffectTargetGroups,
  getStructures,
  isStructuresEnabled,
  isFormsEnabled,
  isAnalysisEnabled,
  isPredationEnabled,
  isRerollEnabled,
  isStructureMechanic,
  isMagicUse,
  isTechUse,
  isSkillRangeEnabled
} from "../core/config.js";
import { computeResistanceName, computeResistancePercent, resistanceMaxLevel } from "../combat/resistance.js";
import { pickerFieldHtml, readPickerField, wireElementPickerField, wireTraitPickerField } from "./checklist-picker.js";
import { openLightConfigDialog, describeLight } from "../combat/lights.js";
import { advancedFold } from "../helpers/advanced-fold.js";
import { ATTRIBUTE_PERCENT_TARGETS, PERCENT_AMOUNT_TARGETS } from "../economy/consumable-rules.js";
import { ONLY_IF_KINDS, ONLY_IF_LABELS, onlyIfNeeds, normalizeOnlyIf } from "../skills/only-if-rules.js";
import { escapeHtml } from "../helpers/html.js";
import { getDragEventData } from "../helpers/foundry-compat.js";
import { formTemplateOf } from "../skills/forms.js";
import { AREA_AFFECTS_OPTIONS } from "../combat/area-geometry.js";
import { STRUCTURE_PLACE_OPTIONS } from "../skills/combined-rules.js";
import { getCompendiumForItemType } from "../core/compendium.js";
import { isWeaponMasteryEnabled, weaponTypeChoices } from "../combat/weapon-mastery.js";
import { REROLL_WHO, REROLL_WHO_LABELS, REROLL_KEEP, REROLL_KEEP_LABELS, REROLL_KIND_KEYS, REROLL_KIND_LABELS, normalizeRerollKinds, rerollKeepOptions } from "../skills/reroll-rules.js";
import { DISPEL_SCOPES, DISPEL_SCOPE_LABELS } from "../core/magic-rules.js";
import { clampTimeFactor } from "../combat/time-rate-rules.js";
import { liveSpaceModes, normalizeSpaceMode } from "../combat/space-rules.js";
import { targetAcceptsDrain } from "../skills/drain-rules.js";
import { skillAssist, warningsBoxHtml, costChipHtml, templateGroups, templateFillSentence, skillFromTemplate } from "../skills/skill-assist.js";

const { DialogV2 } = foundry.applications.api;

/** A linha "Avançado ▸" (K1) de um <details class="adv">, a partir de advancedFold. */
function advSummaryHtml(fold) {
  return `<summary class="adv-summary"><span class="adv-toggle">Avançado</span><span class="adv-labels">${escapeHtml(fold.labels)}</span><span class="sp"></span>${fold.used ? `<span class="adv-used">em uso: ${escapeHtml(fold.used)}</span>` : ""}</summary>`;
}

/** true = alvo aceita "Periódico" (veneno/cura contínua) — só faz sentido pra HP/Energia. */
function targetAcceptsPeriodic(target) {
  return ["hp", "energy", "shipCasco", "shipHull"].includes(target);
}

/** Golpes N e a corrente "Saltar entre alvos" (1.123.0); `suffix` separa os nomes dos dois painéis (Dano e Efeitos). */
function strikesHtml(data, suffix = "") {
  return `<div class="form-group se-strikes" title="Golpes: o dano ou os efeitos saem N vezes no mesmo uso, sem pagar de novo. Corrente: depois de cada golpe, cada alvo até o raio do último rola a chance e o raio salta para o mais perto que passou; sem corrente os golpes caem no mesmo alvo.">
    <label>Golpes</label><input type="number" name="strikes${suffix}" min="1" max="10" value="${Math.round(Number(data.strikes) || 1)}" style="width:4em"/>
    <span class="hint-inline">Corrente (Saltar entre alvos): chance %</span><input type="number" name="chainChance${suffix}" min="0" max="100" value="${Math.round(Number(data.chainChance) || 0)}" style="width:4.2em"/>
    <span class="hint-inline">raio m</span><input type="number" name="chainRadius${suffix}" min="0" step="0.5" value="${Number(data.chainRadius) || 0}" style="width:4.2em"/>
    <label class="checkbox-line small"><input type="checkbox" name="chainRepeat${suffix}" ${data.chainRepeat ? "checked" : ""}/> pode repetir o alvo</label>
  </div>`;
}

function buildEffectRowHtml(entry) {
  // Atributo oculto pela campanha sai da lista de alvos — mas uma entrada JÁ salva apontando
  // pra ele continua na lista, senão editar a Skill apagaria o alvo dela sem avisar (a regra
  // mora em getEffectTargetGroups).
  // Agrupado (Atributos / Vitais / Arma / Nave) — ver EFFECT_TARGET_GROUPS em config.js.
  const options = getEffectTargetGroups(entry.target)
    .map(group => `<optgroup label="${escapeHtml(group.label)}">${group.options
      .map(opt => `<option value="${opt.value}" ${opt.selected ? "selected" : ""}>${escapeHtml(opt.label)}</option>`)
      .join("")}</optgroup>`)
    .join("");
  const elementIdOptions =
    `<option value="">— elemento —</option>` +
    getActiveDamageElements().map(el => `<option value="${el.id}" ${el.id === entry.elementId ? "selected" : ""}>${escapeHtml(el.label)}</option>`).join("");
  const weaponTypeIdOptions =
    `<option value="">— tipo de arma —</option>` +
    weaponTypeChoices(entry.weaponTypeId ?? "").map(o => `<option value="${escapeHtml(o.value)}" ${o.value === entry.weaponTypeId ? "selected" : ""}>${escapeHtml(o.label)}</option>`).join("");
  // Campanha sem Condições nomeadas: o <select> continua existindo (o resto do editor e o
  // `readForm` contam com ele), mas fica escondido e só com a opção vazia — o efeito numérico
  // da entrada continua funcionando igual, sem ganhar nome/ícone de status.
  const conditionsEnabled = isStatusConditionsEnabled();
  const conditionOptions = conditionsEnabled
    ? `<option value="">— sem Condição —</option>` +
      getActiveStatusConditions()
        .map(c => `<option value="${escapeHtml(c.id)}" ${c.id === entry.conditionId ? "selected" : ""}>${escapeHtml(c.label)}</option>`)
        .join("")
    : `<option value="" selected>— sem Condição —</option>`;
  const tickUnitOptions = NIHILITY.PERIODIC_TICK_UNITS.map(
    u => `<option value="${u}" ${u === entry.tickUnit ? "selected" : ""}>${NIHILITY.PERIODIC_TICK_UNIT_LABELS[u]}</option>`
  ).join("");
  const modifierTypeOptions = NIHILITY.EFFECT_MODIFIER_TYPES.map(
    m => `<option value="${m}" ${m === (entry.modifierType || "flat") ? "selected" : ""}>${NIHILITY.EFFECT_MODIFIER_TYPE_LABELS[m]}</option>`
  ).join("");
  const periodicVisible = targetAcceptsPeriodic(entry.target);
  // Periódico de Vida positivo = cura: o Tipo diz o que ela faz nas Partes do Corpo.
  const healKindOptions = NIHILITY.HEAL_KINDS.map(
    k => `<option value="${k}" ${k === (entry.healKind || "cura") ? "selected" : ""}>${NIHILITY.HEAL_KIND_LABELS[k]} — ${NIHILITY.HEAL_KIND_HINTS[k]}</option>`
  ).join("");
  const modifierTypeVisible = NIHILITY.SHIP_EFFECT_TARGETS.includes(entry.target);
  const entryElements = Array.isArray(entry.damageElements) ? entry.damageElements : [];
  const onlyIfNow = normalizeOnlyIf(entry.onlyIf) ?? { kind: "", value: "", threshold: 50 };

  return `
    <div class="effect-row-main">
      <select class="se-effect-target">${options}</select>
      <select class="se-effect-element-id" title="Elemento (das armas, ou que o alvo passa a ser)" style="display:${["weaponElement", "bodyElement", "createSurface"].includes(entry.target) ? "inline-block" : "none"};">${elementIdOptions}</select>
      <select class="se-effect-weapon-type" title="O ataque desarmado passa a contar como este tipo de arma (Maestria, XP e aprendizado)" style="display:${entry.target === "unarmedType" ? "inline-block" : "none"};">${weaponTypeIdOptions}</select>
      <input type="number" class="se-effect-amount" value="${entry.amount}" placeholder="${entry.target === "push" ? "Metros" : entry.target === "createSurface" ? "Raio m (0 = o do elemento)" : String(entry.target).startsWith("sense") ? "Alcance m (0 = sem limite)" : "Qtd."}" style="display:${["antimagic", "emp", "mark", "dispelMagic", "flight", "burrow", "unarmedType", "timeRate", "space"].includes(entry.target) ? "none" : ""};"/>
      <select class="se-effect-amount-mode" title="Pontos, ou % do máximo do alvo (Vida, Mana, Escudo) / % do total do atributo (−100% tira o total inteiro)" style="display:${PERCENT_AMOUNT_TARGETS.includes(entry.target) ? "inline-block" : "none"};"><option value="flat" ${entry.amountMode === "percentMax" ? "" : "selected"}>pts</option><option value="percentMax" ${entry.amountMode === "percentMax" ? "selected" : ""}>${ATTRIBUTE_PERCENT_TARGETS.includes(entry.target) ? "% total" : "% máx."}</option></select>
      <input type="number" class="se-effect-time-factor" value="${Number(entry.timeFactor ?? 2)}" min="0.01" max="1000" step="0.1" title="Ritmo do tempo: o fator. 3 = Acelerado ×3 (3 de tempo por turno); 0,5 = Desacelerado ×½. Mana investida aumenta o fator. Alvo de nível maior que a Skill sente menos." style="width:4.5em;display:${entry.target === "timeRate" ? "inline-block" : "none"};"/>
      <label class="checkbox-line small se-effect-time-stop-label" title="Parar o tempo do alvo (fator 0): ele não age nem se move e nada nele anda; o dano que leva cai quando o tempo volta. A duração é em rodadas de quem lança." style="display:${entry.target === "timeRate" ? "inline-flex" : "none"};"><input type="checkbox" class="se-effect-time-stop" ${entry.timeStop ? "checked" : ""}/> Parar</label>
      <label class="checkbox-line small se-effect-time-rewind-label" title="Reverter o tempo do alvo: ele volta ao que era N rodadas atrás (a duração ao lado). Em combate volta Vida, energia, Escudo, efeitos, partes do corpo, Itens e o lugar; fora dele, os efeitos de status e o tempo de vida. Ligado a alguém por Nomeação ou Pacto, volta os dois e custa o dobro. O teto de rodadas está nas Regras desta mesa." style="display:${entry.target === "timeRate" ? "inline-flex" : "none"};"><input type="checkbox" class="se-effect-time-rewind" ${entry.timeRewind ? "checked" : ""}/> Reverter</label>
      <span class="se-effect-space" title="Espaço: Saltar leva quem usa (ou o alvo) a um ponto do mapa dentro do alcance da Skill, ou até uma Marca; Trocar troca o alvo de lugar com quem usa (ou com outro Token). A Âncora bloqueia." style="display:${entry.target === "space" ? "inline-flex" : "none"};gap:.4em;align-items:center;"><select class="se-effect-space-mode">${liveSpaceModes().map(m => `<option value="${m.id}" ${m.id === normalizeSpaceMode(entry.spaceMode) ? "selected" : ""}>${m.label}</option>`).join("")}</select><label class="checkbox-line small" data-space-modes="jump swap" title="Respeita paredes: parede no caminho recusa o uso."><input type="checkbox" class="se-effect-space-walls" ${entry.spaceWalls ? "checked" : ""}/> Respeita paredes</label><label class="checkbox-line small" data-space-modes="swap" title="Trocar com outro Token escolhido no mapa, em vez de com quem usa."><input type="checkbox" class="se-effect-space-other" ${entry.spaceSwapOther ? "checked" : ""}/> Com outro Token</label><label class="checkbox-line small" data-space-modes="portal" title="Ao abrir o portal você escolhe a cena de destino e o ponto (um Token marcado por você, ou o ponto inicial da cena)."><input type="checkbox" class="se-effect-space-scene" ${entry.spaceOtherScene ? "checked" : ""}/> Pode ligar outra cena</label><label class="checkbox-line small" data-space-modes="portal domain" title="Raio em metros (0 = 1 m no Portal, 10 m no Domínio). A duração é a do campo ao lado."><input type="number" class="se-effect-space-radius" value="${Number(entry.spaceRadius) || 0}" min="0" step="0.5" style="width:4.5em;"/> m de raio</label><label class="checkbox-line small" data-space-modes="domain" title="Ritmo do tempo lá dentro (1 = normal). Só age com o bloco de Manipulação do tempo, o Relógio e o calendário ligados."><input type="number" class="se-effect-space-rate" value="${Number(entry.spaceTimeRate ?? 1)}" min="0.0000000001" max="1000000" step="any" style="width:4.5em;"/> ritmo ×</label><label class="checkbox-line small" data-space-modes="pocket" title="Espaços do Bolso no nível 1 e quantos a mais por nível. O que está dentro não pesa."><input type="number" class="se-effect-pocket-base" value="${Number(entry.pocketBase ?? 5)}" min="0" step="1" style="width:4em;"/> espaços +<input type="number" class="se-effect-pocket-per" value="${Number(entry.pocketPerLevel ?? 5)}" min="0" step="1" style="width:4em;"/> por nível</label></span>
      <input type="number" class="se-effect-chance" value="${Number(entry.chance ?? 100)}" min="0" max="100" title="Magia enfraquecida: chance (%) de cada uso mágico do alvo sair com a força indicada em Qtd. (% da força que sobra)" style="width:4.5em;display:${entry.target === "magicDampen" ? "inline-block" : "none"};"/>
      <span class="se-effect-luck" title="Sorte: Qtd. = % de sorte (negativo = azar). Marque onde vale." style="display:${entry.target === "luck" ? "inline-flex" : "none"};gap:.4em;">${["attributes", "Atributos", "damage", "Dano", "chances", "Chances"].reduce((acc, v, i, a) => (i % 2 ? acc : acc + `<label class="checkbox-line small"><input type="checkbox" class="se-effect-luck-scope" data-scope="${v}" ${entry.luckScopes?.[v] ? "checked" : ""}/> ${a[i + 1]}</label>`), "")}</span>
      <select class="se-effect-dispel-scope" title="Dissipar: o que termina (só efeitos mágicos do alvo de nível até o desta Skill). Em &quot;só uma Condição&quot;, escolha a Condição abaixo." style="display:${entry.target === "dispelMagic" ? "inline-block" : "none"};">${DISPEL_SCOPES.map(sc => `<option value="${sc}" ${sc === (entry.dispelScope || "all") ? "selected" : ""}>${escapeHtml(DISPEL_SCOPE_LABELS[sc])}</option>`).join("")}</select>
      <input type="number" class="se-effect-duration" value="${entry.durationRounds}" min="0" placeholder="Rounds/Ticks"/>
      <a class="se-effect-delete" title="Remover"><i class="fas fa-trash"></i></a>
    </div>
    <div class="effect-row-extra">
      <select class="se-effect-condition" title="Condição nomeada (ícone de status no token — opcional)" ${conditionsEnabled ? "" : 'style="display:none"'}>${conditionOptions}</select>
      <input type="text" class="se-effect-icon" value="${escapeHtml(entry.icon ?? "")}" placeholder="herdar ícone"
             title="Ícone deste efeito. Em branco herda o da Condição (e, sem Condição, o da própria Skill)."
             ${conditionsEnabled ? "" : 'style="display:none"'}/>
      <label class="checkbox-line small se-effect-pierce-line" title="Pega mesmo em quem é imune (faz sangrar o que não sangra) e sem a demora da Resistência. Vale por efeito, não pela Skill inteira." style="display:${entry.conditionId ? "inline-flex" : "none"};">
        <input type="checkbox" class="se-effect-pierce" ${entry.piercesCondition ? "checked" : ""}/> Fura imunidade e resistência a Condição
      </label>
      <label class="checkbox-line small se-effect-periodic-line" style="display:${periodicVisible ? "inline-flex" : "none"};">
        <input type="checkbox" class="se-effect-periodic" ${entry.periodic ? "checked" : ""}/> Periódico
      </label>
      <select class="se-effect-tick-unit" style="display:${periodicVisible && entry.periodic ? "inline-block" : "none"};">${tickUnitOptions}</select>
      <select class="se-effect-push-direction" title="Empurrar afasta de quem usou (ou do centro da área); puxar aproxima. O alvo que vence o teste de Defesa anda só metade." style="display:${entry.target === "push" ? "inline-block" : "none"};">${[["push", "Empurrar"], ["pull", "Puxar"], ["choose", "Escolher ao usar"]].map(([v, l]) => `<option value="${v}" ${v === (entry.pushDirection || "push") ? "selected" : ""}>${l}</option>`).join("")}</select>
      <select class="se-effect-modifier-type" style="display:${modifierTypeVisible ? "inline-block" : "none"};" title="Fixo soma direto no resultado; Multiplicador lê Quantidade como percentual (20 = ×1.20)">${modifierTypeOptions}</select>
    </div>
    <details class="adv se-effect-adv">
    <summary class="adv-summary"></summary>
    <div class="adv-body">
    <div class="effect-row-adv-selects">
      <label class="checkbox-line small" title="Chance de o efeito pegar (100 = sempre). Sobe nos níveis de Chance da Skill."><input type="number" class="se-effect-chance-all" min="1" max="100" style="width:4.2em" value="${Number(entry.chance) > 0 && Number(entry.chance) < 100 ? Number(entry.chance) : 100}"/> % de chance</label>
      <label class="checkbox-line small se-effect-drain-line" title="Quem usa recebe o que o alvo perder (Vida/Mana na hora ou por rodada; atributo pelo mesmo tempo). Valor negativo." style="display:${targetAcceptsDrain(entry.target, entry.periodic) ? "inline-flex" : "none"};"><input type="checkbox" class="se-effect-drain" ${entry.drain ? "checked" : ""}/> Drenar</label>
      <label class="checkbox-line small se-effect-reflect-line" title="Refletir: só o que o Escudo segurou conta." style="display:${entry.target === "reflect" ? "inline-flex" : "none"};"><input type="checkbox" class="se-effect-reflect-shield" ${entry.reflectShieldOnly ? "checked" : ""}/> Só o que o Escudo segura</label>
      <select class="se-effect-curse-unpaid" title="Maldição: quando a vítima não tem Mana para pagar (só para esta Skill)" style="display:${getActiveStatusConditions().find(c => c.id === entry.conditionId)?.curse?.enabled ? "inline-block" : "none"};">${[["", "Como na maldição"], ["hp", "Paga com Vida"], ["sleep", "Dorme"], ["worsen", "Piora"], ["continue", "Continua igual"]].map(([v, l]) => `<option value="${v}" ${v === (entry.curseOnUnpaid ?? "") ? "selected" : ""}>Sem Mana: ${l}</option>`).join("")}</select>
      <select class="se-effect-heal-kind" title="Se o tick for cura (valor positivo): o que ela faz nas Partes do Corpo" style="display:${periodicVisible && entry.periodic && entry.target === "hp" ? "inline-block" : "none"};">${healKindOptions}</select>
    </div>
    <div class="effect-row-only-if" style="display:${entry.target === "push" ? "none" : "flex"};">
      <span class="hint-inline" style="display:inline;" title="O efeito só pega se isto vale no alvo (ou em quem usou). Falhou: o resumo diz &quot;não aplicado&quot;.">Só se…</span>
      <select class="se-effect-onlyif-kind"><option value="">— sempre —</option>${ONLY_IF_KINDS.map(k => `<option value="${k}" ${k === onlyIfNow.kind ? "selected" : ""}>${escapeHtml(ONLY_IF_LABELS[k])}</option>`).join("")}</select>
      <select class="se-effect-onlyif-condition" style="display:${onlyIfNeeds(onlyIfNow.kind) === "condition" ? "inline-block" : "none"};">${getActiveStatusConditions().map(c => `<option value="${escapeHtml(c.id)}" ${c.id === onlyIfNow.value ? "selected" : ""}>${escapeHtml(c.label)}</option>`).join("")}</select>
      <select class="se-effect-onlyif-trait" style="display:${onlyIfNeeds(onlyIfNow.kind) === "trait" ? "inline-block" : "none"};">${getActiveTraits().map(t => `<option value="${escapeHtml(t.id)}" ${t.id === onlyIfNow.value ? "selected" : ""}>${escapeHtml(t.label)}</option>`).join("")}</select>
      <input type="number" class="se-effect-onlyif-threshold" min="0" max="100" value="${onlyIfNow.threshold}" style="width:4.5em;display:${onlyIfNeeds(onlyIfNow.kind) === "threshold" ? "inline-block" : "none"};"/>
    </div>
    <div class="effect-row-periodic-extra" style="display:${(periodicVisible && entry.periodic) || entry.target === "shield" || entry.target === "push" ? "flex" : "none"};">
      <span class="hint-inline se-elements-label" style="display:inline;">${entry.target === "push" ? "Elemento do empurrão (vazio = só a Defesa Mágica):" : entry.target === "shield" ? "Elemento do escudo (vazio = neutro):" : "Elemento do tick (ignorado se o tick for cura):"}</span>
      ${pickerFieldHtml(entryElements, "se-effect-elements")}
    </div>
    <div class="effect-row-push-traits" style="display:${entry.target === "push" ? "flex" : "none"};">
      <span class="hint-inline" style="display:inline;">Traços que não saem do lugar:</span>
      ${pickerFieldHtml(Array.isArray(entry.immuneTraits) ? entry.immuneTraits : [], "se-effect-immune-traits")}
    </div>
    <div class="effect-row-shield" style="display:${entry.target === "shield" ? "flex" : "none"};">
      <label class="hint-inline" title="Só numa Habilidade Ativa: Escudo mantido, regenera no início de cada turno de quem mantém, até o Teto, e some ao desligar.">Regenera/rodada <input type="number" class="se-effect-shield-regen" value="${Number(entry.shieldRegen) || 0}" min="0"/></label>
      <label class="hint-inline" title="Total de Escudo que esta Skill mantém. 0 = sem teto.">Teto <input type="number" class="se-effect-shield-cap" value="${Number(entry.shieldCap) || 0}" min="0"/></label>
    </div>
    <div class="effect-row-light" style="display:${entry.target === "shield" ? "flex" : "none"};" data-light="${escapeHtml(JSON.stringify(entry.light ?? null))}">
      <span class="hint-inline" style="display:inline;" title="Acende no Token de quem recebe o Escudo; é apagada quando o Escudo chega a 0 ou a Skill Ativa é desligada.">Luz do escudo: <span class="se-light-text">${escapeHtml(describeLight(entry.light))}</span></span>
      <button type="button" class="se-light-edit">Configurar luz…</button>
    </div>
    </div>
    </details>
  `;
}

/** Resumo de uma linha de mecânica (Sub-Skill ou Skill inteira) pra mostrar na lista só-leitura. */
export function mechanicSummaryFor(mech) {
  if (mech.effectType === "damage") {
    const elLabels = (mech.damageElements ?? [])
      .map(id => getActiveDamageElements().find(el => el.id === id)?.label)
      .filter(Boolean);
    const extra = (mech.effects ?? []).length;
    return `Dano: ${mech.damageFormula || "(sem fórmula)"}${mech.isMagicDamage ? " · Mágico" : ""}${elLabels.length ? ` · ${elLabels.join("+")}` : ""}${extra ? ` · + ${extra} efeito${extra === 1 ? "" : "s"}` : ""}`;
  }
  if (mech.effectType === "temporary") {
    const count = (mech.effects ?? []).length;
    return `Efeito Temporário: ${count} efeito${count === 1 ? "" : "s"}`;
  }
  if (mech.effectType === "form") return `Forma: ${formTemplateOf(mech)?.name ?? "(sem ficha)"}`;
  if (mech.effectType === "analysis") return "Análise: revela a ficha de um alvo";
  if (mech.effectType === "predation") return "Predação: absorve de um alvo derrotado";
  if (mech.effectType === "reroll") return "Rerrolar: reage a uma rolagem no chat";
  if (isStructureMechanic(mech)) {
    return `Estrutura: ${getStructures().find(st => st.id === mech.structureId)?.label ?? "(nenhuma escolhida)"}`;
  }
  return "Descritiva (sem mecânica)";
}

/**
 * Editor ÚNICO de Skill (Nome/Tier/Nível/Custo/Descrição/Resistência/Mecânica ao Usar/Alcance),
 * reaproveitado em todo lugar onde uma Skill precisa ser criada ou ter sua mecânica editada,
 * fora da manual/automática por IA:
 *  - Skills Raciais de um Preset de Espécie (species-config.js) — dados "soltos", sem Item.
 *  - "+ Nova Habilidade (direto)" na ficha de Ator (actor-sheet.js) — coleta tudo antes de
 *    criar o Item, em vez de nascer em branco e forçar preencher campo a campo na ficha.
 *  - Botão "Editar Skill" na aba Detalhes da ficha de Item (item-sheet.js) — mesmo editor,
 *    populado com os dados atuais, grava de volta com `item.update()`.
 * Sub-Skills, Linhagem de Fusão e "Evoluiu de" são sempre só-leitura aqui (nunca digitados à
 * mão): só existem quando `initialData` já os traz — vêm de uma Fusão/Evolução de verdade
 * (skill-economy.js), não de algo definido neste modal. Os painéis de Dano/Efeito Temporário/
 * Resistência/Alcance só aparecem quando escolhidos, e trocar de opção antes de Salvar apaga
 * de verdade os dados do modo anterior (nunca fica "fantasma" no documento salvo).
 *
 * @param {object} [initialData] - dados atuais (name, level, cost, description, effectType,
 *   damageFormula, isMagicDamage, damageElements, effects, resistanceTarget, targetType,
 *   areaShape, areaDistance, areaAngle, subSkills?, fusionSources?, evolvedFrom?)
 * @param {object} [options]
 * @param {string} [options.lockTier] - se informado, esconde o seletor de Tier e sempre usa
 *   esse valor (ex: "racial", já que Skills Raciais nunca têm outro tier).
 * @param {string[]} [options.tierChoices] - lista de Tiers selecionáveis quando `lockTier` não
 *   é usado (default: todo SKILL_TIERS exceto "racial" — Racial só entra via `lockTier`).
 * @param {boolean} [options.levelReadonly] - trava o campo Nível (mesma regra da ficha: só o
 *   Mestre sobe nível à mão — jogador usa o botão de Level Up, GM-only, fora deste modal).
 * @returns {Promise<object|null>} os dados editados, ou null se cancelado
 */

/** Normaliza o que chega ao editor no objeto `data` que as seções leem (defaults de toda Skill). */
function buildEditorData(initialData, { lockTier, offerTemplates }) {
  const data = {
    name: initialData.name ?? "",
    tier: initialData.tier ?? lockTier ?? NIHILITY.SKILL_TIERS[0],
    level: initialData.level ?? 1,
    cost: initialData.cost ?? 0,
    hasUpkeep: Boolean(initialData.hasUpkeep),
    variableMana: Boolean(initialData.variableMana),
    magicTag: initialData.magicTag || "auto",
    onlyIf: normalizeOnlyIf(initialData.onlyIf) ?? { kind: "", value: "", threshold: 50 },
    // "Ao acertar" não tem campo aqui (mora na ficha da Skill): passa intacto até o Salvar.
    onHit: initialData.onHit ?? null,
    // Duelo (8c.2): a ficha da Skill edita; aqui passam intactos até o Salvar (a colocação da Estrutura é visível abaixo).
    structurePlace: initialData.structurePlace ?? "click",
    areaPerLevel: Number(initialData.areaPerLevel) || 0,
    structureSize: Math.max(0, Number(initialData.structureSize) || 0),
    structureFollows: Boolean(initialData.structureFollows),
    zoneDarkens: Boolean(initialData.zoneDarkens),
    predationTakes: initialData.predationTakes === "forms" ? "forms" : "all",
    endsWhenTargetFalls: Boolean(initialData.endsWhenTargetFalls),
    intruderRule: initialData.intruderRule ?? "",
    rerollWho: REROLL_WHO.includes(initialData.rerollWho) ? initialData.rerollWho : "own",
    rerollKeep: REROLL_KEEP.includes(initialData.rerollKeep) ? initialData.rerollKeep : "new",
    rerollKinds: normalizeRerollKinds(initialData.rerollKinds),
    isMagic: initialData.isMagic ?? null,
    isTech: initialData.isTech ?? null,
    upkeepCost: initialData.upkeepCost ?? 0,
    cooldown: initialData.cooldown ?? 0,
    prepTurns: initialData.prepTurns ?? 0,
    // Alcance (H4): Skill nova nasce com a forma presa em quem lança; uma que já existe e não tem o campo fica livre.
    range: Number(initialData.range) || 0,
    areaOrigin: initialData.areaOrigin ?? (offerTemplates ? "caster" : "free"),
    areaFreeLevel: Number(initialData.areaFreeLevel) || 0,
    areaAffects: initialData.areaAffects ?? "all",
    animationPath: initialData.animationPath ?? "",
    description: initialData.description ?? "",
    resistanceTarget: initialData.resistanceTarget ?? "",
    weaponMastery: initialData.weaponMastery ?? "",
    weaponStrike: initialData.weaponStrike ?? "",
    strikeRequiresWeapon: initialData.strikeRequiresWeapon ?? true,
    masteryRank: Number(initialData.masteryRank) || 1,
    effectType: initialData.effectType ?? "none",
    damageFormula: initialData.damageFormula ?? "",
    scalingAttribute: initialData.scalingAttribute ?? "",
    isMagicDamage: Boolean(initialData.isMagicDamage),
    isAbsoluteDamage: Boolean(initialData.isAbsoluteDamage),
    lifeSteal: Math.min(100, Math.max(0, Math.round(Number(initialData.lifeSteal) || 0))),
    strikes: Math.min(10, Math.max(1, Math.round(Number(initialData.strikes) || 1))),
    chainChance: Math.min(100, Math.max(0, Math.round(Number(initialData.chainChance) || 0))),
    chainRadius: Math.max(0, Number(initialData.chainRadius) || 0),
    chainRepeat: Boolean(initialData.chainRepeat),
    damageScale: initialData.damageScale ?? "",
    damageElements: Array.isArray(initialData.damageElements) ? initialData.damageElements : [],
    effects: Array.isArray(initialData.effects) ? foundry.utils.deepClone(initialData.effects) : [],
    targetType: initialData.targetType ?? "targeted",
    structureId: initialData.structureId ?? "",
    structureRegen: Number(initialData.structureRegen) || 0,
    structureRegenCost: Number(initialData.structureRegenCost) || 0,
    formActorUuid: initialData.formActorUuid ?? "",
    areaShape: initialData.areaShape ?? "",
    areaDistance: initialData.areaDistance ?? 0,
    areaAngle: initialData.areaAngle ?? 53,
    zoneRounds: initialData.zoneRounds ?? 3,
    subSkills: Array.isArray(initialData.subSkills) ? initialData.subSkills : [],
    fusionSources: Array.isArray(initialData.fusionSources) ? initialData.fusionSources : [],
    evolvedFrom: initialData.evolvedFrom ?? ""
  };
  // Estrutura era um Tipo de Alvo em 1.37; hoje é uma Mecânica ao Usar.
  if (data.targetType === "structure") {
    data.effectType = "structure";
    data.targetType = "targeted";
  }
  return data;
}


/** Bloco de cima: modelo ("Começar de"), Nome, Tier, complexidade, campos escondidos e "Evoluiu de". */
function buildIdentitySectionHtml(data, ctx) {
  const { options, lockTier, tierChoices, tierLabels, request, offerTemplates } = ctx;
  const tierField = lockTier
    ? `<div class="skill-editor-tier-lock"><i class="fas fa-lock"></i> Tier travado: ${NIHILITY.SKILL_TIER_LABELS[lockTier] ?? lockTier}</div>`
    : `<div class="form-group"><label>Tier</label><select name="tier">
        ${(tierChoices ?? NIHILITY.SKILL_TIERS.filter(t => t !== "racial"))
          .map(t => `<option value="${t}" ${t === data.tier ? "selected" : ""}>${escapeHtml(tierLabels[t] ?? NIHILITY.SKILL_TIER_LABELS[t])}</option>`)
          .join("")}
      </select></div>`;

  const evolvedField = data.evolvedFrom
    ? `<div class="evolved-lock"><i class="fas fa-level-up-alt"></i> Evoluiu de: ${escapeHtml(data.evolvedFrom)}
        <span class="hint-inline">(só um vínculo histórico — a skill antiga não existe mais, essa aqui foi definida do zero)</span>
      </div>`
    : "";

  const groups = offerTemplates ? templateGroups() : [];
  // Pedido de Skill (J10, prancha 3 B): "Começar de" em ladrilhos, com "Do Compêndio…" e "Só
  // descrever" (o "Em branco" de sempre — sem mecânica, só o texto). Escolher reabre preenchido.
  const tile = (id, label) => `<button type="button" class="sa-tile se-tpl-tile ${id === (options.templateChosen ?? "") ? "on" : ""}" data-template="${escapeHtml(id)}">${escapeHtml(label)}</button>`;
  const allTemplates = groups.flatMap(g => g.templates);
  const chosenText = options.templateChosen === "__compendium" ? `uma cópia de "${options.compendiumName ?? ""}"` : options.templateChosen ? templateFillSentence(options.templateChosen) : "";
  const requestTemplateField = request && offerTemplates
    ? `<div class="form-group se-template se-template-tiles"><label>Começar de</label>
        <select name="templatePick" hidden><option value=""></option><option value="__compendium"></option>${allTemplates.map(t => `<option value="${escapeHtml(t.id)}"></option>`).join("")}</select>
        <div class="se-tpl-grid">${allTemplates.map(t => tile(t.id, t.label)).join("")}${tile("__compendium", "Do Compêndio…")}${tile("", "Só descrever")}</div>
        ${chosenText ? `<span class="hint-inline">Veio preenchido: ${escapeHtml(chosenText)}. Ajuste nome e números.</span>` : ""}</div>`
    : "";
  const templateField = request
    ? requestTemplateField
    : groups.length
    ? `<div class="form-group se-template"><label>Começar de um modelo</label><select name="templatePick">
        <option value="">Em branco</option>
        ${groups.map(g => `<optgroup label="${escapeHtml(g.label)}">${g.templates.map(t => `<option value="${escapeHtml(t.id)}" ${t.id === options.templateChosen ? "selected" : ""}>${escapeHtml(t.label)}</option>`).join("")}</optgroup>`).join("")}
      </select>${options.templateChosen ? `<span class="hint-inline">Veio preenchido: ${escapeHtml(templateFillSentence(options.templateChosen))}. Ajuste nome e números.</span>` : ""}</div>`
    : "";
  return `${templateField}
      <div class="form-group"><label>Nome</label><input type="text" name="name" value="${escapeHtml(data.name)}"/></div>
      ${tierField}
      <p class="hint-inline se-complexity" style="margin:0 0 .4em;"></p>
      <input type="hidden" name="onHitJson" value="${escapeHtml(JSON.stringify(data.onHit ?? null))}"/>
      <input type="hidden" name="duelJson" value="${escapeHtml(JSON.stringify({ endsWhenTargetFalls: data.endsWhenTargetFalls, intruderRule: data.intruderRule }))}"/>
      ${evolvedField}`;
}


/** Nível, Custo, Recarga, Preparo e "Habilidade Ativa" (com o Custo por Rodada). */
function buildCostSectionHtml(data, ctx) {
  const { energyLabel, request, levelReadonly } = ctx;
  return `<div class="row-2">
        ${request
          ? `<input type="hidden" name="level" value="1"/>`
          : `<div class="form-group"><label>Nível</label><input type="number" name="level" value="${data.level}" min="1" ${levelReadonly ? "readonly" : ""}/></div>`}
        <div class="form-group"><label>Custo de ${energyLabel}</label><span class="sa-costrow"><input type="number" name="cost" value="${data.cost}" min="0"/><span class="se-sug" data-sug="cost"></span></span></div>
      </div>
      <div class="row-2">
        <div class="form-group" title="Depois de usada, a Skill fica bloqueada por este tanto de turnos seus (só em combate). 0 = sem recarga."><label>Recarga (rodadas)</label><input type="number" name="cooldown" value="${data.cooldown}" min="0" step="1"/></div>
        <div class="form-group" title="Preparo: só dispara este tanto de turnos seus depois; o Custo é pago em partes, uma por turno. 0 = na hora."><label>Fica pronta em (rodadas)</label><input type="number" name="prepTurns" value="${data.prepTurns}" min="0" step="1"/></div>
      </div>
      <label class="checkbox-line">
        <input type="checkbox" name="hasUpkeep" ${data.hasUpkeep ? "checked" : ""}/>
        Habilidade Ativa
      </label>
      <div class="form-group se-upkeep-field" style="display:${data.hasUpkeep ? "flex" : "none"};">
        <label>Custo de ${energyLabel} por Rodada</label>
        <span class="sa-costrow"><input type="number" name="upkeepCost" value="${data.upkeepCost}" min="0"/><span class="se-sug" data-sug="upkeepCost"></span></span>
      </div>`;
}


/** "Avançado ▸" de cima: Só se…, variar a energia, Natureza e Animação. */
function buildAdvancedTopHtml(data, ctx) {
  const { energyLabel } = ctx;
  // "Avançado ▸" (K1): abre sozinho quando algum campo de dentro tem valor.
  const advTop = advancedFold([
    { label: "Só se… (a Skill inteira)", used: Boolean(data.onlyIf.kind) },
    { label: `Variar a ${energyLabel}`, used: Boolean(data.variableMana) },
    { label: "Mágico / Tecnológico", used: Boolean(data.isTech) || data.isMagic === false || data.magicTag === "mundane" },
    { label: "Animação", used: Boolean(data.animationPath) }
  ]);
  return `<details class="adv" ${advTop.open ? "open" : ""}>
      ${advSummaryHtml(advTop)}
      <div class="adv-body">
      <div class="form-group se-skill-onlyif" title="Conferido depois de escolher o alvo e ANTES de pagar o Custo: se não vale, a Skill nem sai. Desligar uma Ativa nunca é barrado.">
        <label>Só se… (a Skill inteira)</label>
        <select name="skillOnlyIfKind"><option value="">— sempre —</option>${ONLY_IF_KINDS.map(k => `<option value="${k}" ${k === data.onlyIf.kind ? "selected" : ""}>${escapeHtml(ONLY_IF_LABELS[k])}</option>`).join("")}</select>
        <select name="skillOnlyIfCondition" style="display:${onlyIfNeeds(data.onlyIf.kind) === "condition" ? "inline-block" : "none"};">${getActiveStatusConditions().map(c => `<option value="${escapeHtml(c.id)}" ${c.id === data.onlyIf.value ? "selected" : ""}>${escapeHtml(c.label)}</option>`).join("")}</select>
        <select name="skillOnlyIfTrait" style="display:${onlyIfNeeds(data.onlyIf.kind) === "trait" ? "inline-block" : "none"};">${getActiveTraits().map(t => `<option value="${escapeHtml(t.id)}" ${t.id === data.onlyIf.value ? "selected" : ""}>${escapeHtml(t.label)}</option>`).join("")}</select>
        <input type="number" name="skillOnlyIfThreshold" min="0" max="100" value="${data.onlyIf.threshold}" style="width:4.5em;display:${onlyIfNeeds(data.onlyIf.kind) === "threshold" ? "inline-block" : "none"};"/>
      </div>
      <label class="checkbox-line" title="Ao usar, escolhe quanta ${energyLabel} investir: menos enfraquece na mesma proporção; mais fortalece sem teto, rendendo cada vez menos por ${energyLabel}.">
        <input type="checkbox" name="variableMana" ${data.variableMana ? "checked" : ""}/>
        Aceita variar a ${energyLabel}
      </label>
      <div class="form-group" title="Mágico: a Antimagia o alcança. Tecnológico: o PEM o alcança. As duas = tecnomágico (sofre as duas, sai mais forte); nenhuma = analógico, imune aos dois. Sem mexer, vale o automático: mágico quando custa ${energyLabel} (ou tem Dano Mágico).">
        <label>Natureza</label>
        <label class="checkbox-line"><input type="checkbox" name="isMagic" ${isMagicUse(data, null) ? "checked" : ""}/> Mágico</label>
        <label class="checkbox-line"><input type="checkbox" name="isTech" ${isTechUse(data, null) ? "checked" : ""}/> Tecnológico</label>
      </div>
      <div class="form-group">
        <label>Animação</label>
        <input type="text" name="animationPath" value="${escapeHtml(data.animationPath)}" placeholder="modules/jb2a_patreon/Library/.../explosion.webm"/>
      </div>
      </div>
      </details>`;
}


/** Descrição rica (`<prose-mirror>` é campo real do form: nada de handler próprio). */
function buildDescriptionHtml(data) {
  return `<div class="form-group">
        <label>Descrição</label>
        <prose-mirror name="description" value="${escapeHtml(data.description)}"></prose-mirror>
      </div>`;
}


/** Sub-Skills de uma Fusão (só leitura). */
function buildSubSkillsHtml(data) {
  return data.subSkills.length
    ? `<div class="form-group sub-skills-block">
        <label>Sub-Skills <span class="hint-inline" style="display:inline;">(componentes desta Fusão — cada um com o efeito que ele mesmo tinha; clique pra ver a Descrição original)</span></label>
        <div class="subskill-mini-list">
          ${data.subSkills
            .map(
              (sub, i) => `
            <div class="subskill-mini-item">
              <div class="subskill-mini-row" data-i="${i}">
                <span class="subskill-tier-chip tier-${sub.tier}">${NIHILITY.SKILL_TIER_LABELS[sub.tier] ?? sub.tier}</span>
                <span class="subskill-mini-name">${escapeHtml(sub.name)}</span>
                <span class="subskill-mini-mechanic">${mechanicSummaryFor(sub)}</span>
                <svg class="subskill-chevron" viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4"><path d="m6 9 6 6 6-6"/></svg>
              </div>
              <div class="subskill-mini-desc">${sub.description || "<i>Sem descrição.</i>"}</div>
            </div>`
            )
            .join("")}
        </div>
      </div>`
    : "";
}


/** Linhagem de Fusão (só leitura). */
function buildFusionLineageHtml(data) {
  return data.fusionSources.length
    ? `<div class="form-group fusion-lineage">
        <label>Linhagem de Fusão <span class="hint-inline" style="display:inline;">(só leitura — quais Skills foram consumidas pra gerar esta)</span></label>
        <p class="hint-inline" style="margin:0;">${data.fusionSources.map(escapeHtml).join(" · ")}</p>
      </div>`
    : "";
}


/** Bloco de Resistência passiva. */
function buildResistanceHtml(data) {
  const resistChips = getResistanceTargetOptions()
    .map(
      opt =>
        `<label class="element-chip resist-chip ${data.resistanceTarget === opt.value ? "checked" : ""}">
          <input type="radio" name="resistTarget" value="${escapeHtml(opt.value)}" ${data.resistanceTarget === opt.value ? "checked" : ""}/>${escapeHtml(opt.label)}
        </label>`
    )
    .join("");

  // Bloco de Resistência: sai inteiro do editor quando a campanha não usa Resistências. O
  // `resistEnable` ausente faz `readForm` devolver resistanceTarget "" — uma Skill que JÁ era de
  // Resistência mantém o valor salvo intocado (desligar nunca reescreve dado), ela só deixa de
  // ser editável por aqui.
  return isResistancesEnabled()
    ? `
      <label class="checkbox-line">
        <input type="checkbox" name="resistEnable" ${data.resistanceTarget ? "checked" : ""}/>
        Esta Skill concede Resistência/Imunidade passiva
        <span class="hint-inline">(independente da Mecânica ao Usar abaixo — pode ter as duas)</span>
      </label>
      <div class="mechanic-panel resist se-resist-panel">
        <div class="field-hint-label">Alvo <span class="hint-inline" style="display:inline;">(escolha um — Geral cobre qualquer dano, Elemento só aquele tipo)</span></div>
        <div class="element-grid">${resistChips}</div>
        <p class="hint-inline se-resist-info">&nbsp;</p>
      </div>`
    : "";
}


/** Maestria de arma (H6). */
function buildMasteryHtml(data, ctx) {
  const { masteryOn } = ctx;
  // Maestria de arma (H6): uma Skill passiva de um Tipo de arma. Com o recurso desligado o campo some,
  // mas o valor salvo vai num input escondido — o editor nunca o apaga sem querer.
  return masteryOn
    ? `
      <div class="form-group se-mastery-field" title="Passiva: sem botão Usar. Dá +% de dano com as armas do tipo (grupo: todos os subtipos; subtipo: só ele). Uma Maestria nasce mundana.">
        <label>Maestria de arma <span class="hint-inline" style="display:inline;">(passiva — o tipo de arma que esta Skill treina)</span></label>
        <select name="weaponMastery">
          <option value="" ${data.weaponMastery ? "" : "selected"}>— não é uma Maestria —</option>
          ${weaponTypeChoices(data.weaponMastery).map(o => `<option value="${escapeHtml(o.value)}" ${o.value === data.weaponMastery ? "selected" : ""}>${escapeHtml(o.label)}</option>`).join("")}
        </select>
        <input type="hidden" name="masteryRank" value="${data.masteryRank}"/>
      </div>`
    : `<input type="hidden" name="weaponMastery" value="${escapeHtml(data.weaponMastery)}"/><input type="hidden" name="masteryRank" value="${data.masteryRank}"/>`;
}


/** Seletor da Mecânica ao Usar. */
function buildMechanicSelectHtml(data) {
  const effectTypeOptions = NIHILITY.SKILL_EFFECT_TYPES.filter(t => (t !== "structure" || isStructuresEnabled() || data.effectType === "structure") && (t !== "form" || isFormsEnabled() || data.effectType === "form") && (t !== "analysis" || isAnalysisEnabled() || data.effectType === "analysis") && (t !== "predation" || isPredationEnabled() || data.effectType === "predation") && (t !== "reroll" || isRerollEnabled() || data.effectType === "reroll")).map(
    t => `<option value="${t}" ${t === data.effectType ? "selected" : ""}>${NIHILITY.SKILL_EFFECT_TYPE_LABELS[t]}</option>`
  ).join("");
  return `<div class="form-group"><label>Mecânica ao Usar</label><select name="effectType">${effectTypeOptions}</select></div>`;
}


/** Tipo de Alvo, Alcance e o painel de Emissão/Zona (origem, quem atinge, formato, distância, ângulo). */
function buildRangeSectionHtml(data, ctx) {
  const { rangeOn } = ctx;
  // Tipo desligado pela campanha sai da lista — a menos que a Skill já esteja nele.
  const availableTargetTypes = NIHILITY.SKILL_TARGET_TYPES.filter(
    t => t === data.targetType || isAreaEffectsEnabled() || (t !== "emission" && t !== "zone")
  );
  const targetTypeOptions = availableTargetTypes.map(
    t => `<option value="${t}" ${t === data.targetType ? "selected" : ""}>${NIHILITY.SKILL_TARGET_TYPE_LABELS[t]}</option>`
  ).join("");

  const areaShapeOptions = NIHILITY.SKILL_AREA_SHAPES.map(
    s => `<option value="${s}" ${s === data.areaShape ? "selected" : ""}>${NIHILITY.SKILL_AREA_SHAPE_LABELS[s]}</option>`
  ).join("");
  return `<div class="se-range-section">
        <div class="form-group se-target-type-field"><label>Tipo de Alvo</label><select name="targetType">${targetTypeOptions}</select></div>
        ${rangeOn ? `<div class="form-group se-reach-field" title="Até onde a Skill chega, em metros (0 = sem limite). Fora dele só pela Marca de quem usa (custo × (distância ÷ alcance)²)."><label>Alcance <span class="hint-inline" style="display:inline;">(metros, 0 = sem limite)</span></label><input type="number" name="range" value="${data.range}" min="0" step="0.5"/></div>` : `<input type="hidden" name="range" value="${data.range}"/>`}
        <div class="mechanic-panel se-emission-panel">
          ${rangeOn ? `<div class="row-2">
            <div class="form-group" title="Sai de quem lança: o círculo fica em volta do Token e o cone/linha só giram. Livre: você põe a forma onde quiser, dentro do alcance."><label>Origem da forma</label><select name="areaOrigin"><option value="caster" ${data.areaOrigin === "caster" ? "selected" : ""}>Sai de quem lança</option><option value="free" ${data.areaOrigin !== "caster" ? "selected" : ""}>Livre</option></select></div>
            <div class="form-group se-free-level-field" title="A partir deste nível a forma presa passa a ser livre. 0 = nunca."><label>Livre a partir do nível</label><input type="number" name="areaFreeLevel" value="${data.areaFreeLevel}" min="0"/></div>
          </div>` : `<input type="hidden" name="areaOrigin" value="${data.areaOrigin}"/><input type="hidden" name="areaFreeLevel" value="${data.areaFreeLevel}"/>`}
          <div class="form-group" title="Quem dentro da área sofre o efeito. Aliado = mesma disposição do Token (amigo/neutro/hostil) de quem lança. Morto nunca é atingido por área."><label>Quem a área atinge</label><select name="areaAffects">${AREA_AFFECTS_OPTIONS.map(([v, l]) => `<option value="${v}" ${data.areaAffects === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
          <div class="form-group se-zone-rounds-field"><label>Duração da Zona <span class="hint-inline" style="display:inline;">(rodadas de combate)</span></label><input type="number" name="zoneRounds" value="${data.zoneRounds}" min="1"/></div>
          <label class="checkbox-line se-zone-darkens-field" title="A Zona escurece o mapa de verdade (uma luz negativa do Foundry no lugar dela, apagada junto com a Zona). Quem está dentro conta como no escuro (Quando → Então e Só se estou no escuro)."><input type="checkbox" name="zoneDarkens" ${data.zoneDarkens ? "checked" : ""}/> Escurece o mapa</label>
          <div class="form-group"><label>Formato de Área</label><select name="areaShape">${areaShapeOptions}</select></div>
          <div class="row-2">
            <div class="form-group"><label>Distância <span class="hint-inline" style="display:inline;">(unidades de grid)</span></label><input type="number" name="areaDistance" value="${data.areaDistance}" min="0"/></div>
            <div class="form-group" title="Metros que a área ganha a cada nível além do primeiro. Tamanho no nível = Distância + este valor × (nível − 1). Na hora de usar dá para diminuir (Ctrl+roda)."><label>+ por nível <span class="hint-inline" style="display:inline;">(m)</span></label><input type="number" name="areaPerLevel" value="${data.areaPerLevel}" min="0" step="0.5"/></div>
            <div class="form-group se-area-angle-field"><label>Ângulo <span class="hint-inline" style="display:inline;">(graus)</span></label><input type="number" name="areaAngle" value="${data.areaAngle}" min="1" max="360"/></div>
          </div>
        </div>
      </div>`;
}


/** Painel de Rerrolar. */
function buildRerollPanelHtml(data) {
  return `<div class="mechanic-panel se-reroll-panel">
        <p class="hint-inline" style="display:block;">Rerrolar é usada no chat, depois de ver uma rolagem: o botão "Rerrolar" aparece no card das rolagens que ela alcança. Paga o Custo e a Recarga como qualquer Skill.</p>
        <div class="form-group"><label>De quem</label><select name="rerollWho">${REROLL_WHO.map(w => `<option value="${w}" ${w === data.rerollWho ? "selected" : ""}>${escapeHtml(REROLL_WHO_LABELS[w])}</option>`).join("")}</select></div>
        <div class="form-group"><label>O que fica</label><select name="rerollKeep">${rerollKeepOptions(data.tier === "ultimate" || data.rerollKeep === "choose" ? "ultimate" : data.tier).map(k => `<option value="${k}" ${k === data.rerollKeep ? "selected" : ""}>${escapeHtml(REROLL_KEEP_LABELS[k])}</option>`).join("")}</select></div>
        <div class="form-group"><label>Quais rolagens</label>${REROLL_KIND_KEYS.map(k => `<label class="checkbox-line"><input type="checkbox" name="rerollKind_${k}" ${data.rerollKinds[k] ? "checked" : ""}/> ${escapeHtml(REROLL_KIND_LABELS[k])}</label>`).join("")}</div>
      </div>`;
}


/** Painel de Forma. */
function buildFormPanelHtml(data) {
  return `<div class="mechanic-panel se-form-panel">
        <div class="form-group"><label>Ficha da forma</label><input type="text" name="formActorUuid" value="${escapeHtml(data.formActorUuid)}" placeholder="Arraste a ficha-molde para cá">
          <span class="hint-inline">Um Personagem marcado como "Molde de forma". Precisa ser Habilidade Ativa: desligar volta ao normal.</span>
        </div>
      </div>`;
}


/** Painel de Predação (1.120.0): o que ela leva. */
function buildPredationPanelHtml(data) {
  return `<div class="mechanic-panel se-predation-panel">
        <div class="form-group"><label>O que a Predação leva</label>
          <select name="predationTakes">
            <option value="forms" ${data.predationTakes === "forms" ? "selected" : ""}>Só formas</option>
            <option value="all" ${data.predationTakes !== "forms" ? "selected" : ""}>Tudo</option>
          </select>
          <span class="hint-inline"><strong>Tudo</strong>: Skills, pontos e a forma (só com Skill de Forma própria). <strong>Só formas</strong>: guarda o DNA na própria Skill (uma Sub-Skill de Forma por criatura) e transforma por ela; sem Skills; metade dos pontos de atributo (Regra da Mesa).</span>
        </div>
      </div>`;
}


/** Painel de Estrutura. */
function buildStructurePanelHtml(data, ctx) {
  const { rangeOn, energyLabel } = ctx;
  const structureOptions =
    `<option value="">— escolha —</option>` +
    getStructures().map(st => `<option value="${escapeHtml(st.id)}" ${st.id === data.structureId ? "selected" : ""}>${escapeHtml(st.label)}</option>`).join("");
  return `<div class="mechanic-panel se-structure-panel">
        <div class="form-group"><label>Estrutura</label><select name="structureId">${structureOptions}</select>
          <span class="hint-inline">Formato, tamanho e Vida vêm do catálogo (Configurações Gerais › Estruturas). Skill Ativa com Estrutura sem prazo: ela fica até a Skill ser desligada.</span>
        </div>
        <div class="form-group" title="Clicar no mapa: você põe a Estrutura. Em volta de quem usa ou do alvo: sem clique, o centro é ele (forma e tamanho do catálogo)."><label>De onde sai</label><select name="structurePlace">${STRUCTURE_PLACE_OPTIONS.map(([v, l]) => `<option value="${v}" ${v === data.structurePlace ? "selected" : ""}>${l}</option>`).join("")}</select></div>
        <div class="row-2">
          <div class="form-group" title="Tamanho de partida da Estrutura desta Skill (m). Em branco (0), vale o do catálogo de Estruturas. Tamanho no nível = Raio base + por nível × (nível − 1)."><label>Raio base <span class="hint-inline" style="display:inline;">(m, 0 = o do catálogo)</span></label><input type="number" name="structureSize" value="${data.structureSize}" min="0" step="0.5"/></div>
        </div>
        <div class="hint-inline" style="display:block;">Na hora de pôr, o Ctrl+roda muda o tamanho de 1 m até onde o nível do efeito chega a 1 (no máximo 5× o padrão), sem custo: cada metro a menos é +1 nível do efeito, cada metro a mais é −1.</div>
        <div class="row-2">
          <div class="form-group" title="Metros que a Estrutura ganha a cada nível da Skill além do primeiro (o tamanho base é o Raio base, ou o do catálogo). Na hora de pôr dá para mudar o tamanho (Ctrl+roda): menor é mais potente, maior é menos, sem custo."><label>+ por nível <span class="hint-inline" style="display:inline;">(m)</span></label><input type="number" name="areaPerLevel" value="${data.areaPerLevel}" min="0" step="0.5"/></div>
          <label class="checkbox-line" title="O campo anda junto com o Token. Quem lançou fica de fora do próprio campo; aliados e inimigos dentro dele, não. A Antimagia nunca desliga a Skill que sustenta o próprio campo."><input type="checkbox" name="structureFollows" ${data.structureFollows ? "checked" : ""}/> Segue quem lançou</label>
        </div>
        ${rangeOn ? `<div class="form-group" title="Até onde a Estrutura pode ser posta, em metros (0 = sem limite)."><label>Alcance <span class="hint-inline" style="display:inline;">(metros, 0 = sem limite)</span></label><input type="number" name="structureRange" value="${data.range}" min="0" step="0.5"/></div>` : `<input type="hidden" name="structureRange" value="${data.range}"/>`}
        <div class="row-2 se-regen-field" style="display:${data.hasUpkeep ? "flex" : "none"};">
          <div class="form-group"><label title="No início do seu turno, depois da manutenção, a Estrutura ferida recupera esta Vida, sem passar do teto">Regenera (Vida/rodada)</label><input type="number" name="structureRegen" value="${data.structureRegen}" min="0"/></div>
          <div class="form-group"><label title="${energyLabel} paga para recuperar; sem ferida não custa, sem ${energyLabel} não regenera">Custo da regeneração</label><input type="number" name="structureRegenCost" value="${data.structureRegenCost}" min="0"/></div>
        </div>
      </div>`;
}


/** Painel de Dano (fórmula, escala, elementos, golpe de arma e o "Avançado ▸" do dano). */
function buildDamagePanelHtml(data, ctx) {
  const { masteryOn } = ctx;
  // Atributo de Escala: "nenhum" na frente (o padrão, e o estado de toda Skill anterior à regra).
  // Um atributo escondido pela campanha some da lista, mas continua listado se a Skill JÁ usa ele
  // — senão editar a Skill apagaria a escala dela sem avisar.
  const scalingAttributeOptions =
    `<option value="" ${data.scalingAttribute ? "" : "selected"}>— sem escala —</option>` +
    getVisibleAttributes()
      .concat(
        data.scalingAttribute && !getVisibleAttributes().some(a => a.key === data.scalingAttribute)
          ? [{ key: data.scalingAttribute, label: `${getAttributeLabel(data.scalingAttribute)} (oculto)` }]
          : []
      )
      .map(a => `<option value="${a.key}" ${a.key === data.scalingAttribute ? "selected" : ""}>${escapeHtml(a.label)}</option>`)
      .join("");

  const scaleField = isScaleEnabled()
    ? `<div class="form-group"><label>Escala do golpe</label><select name="damageScale">
        ${[{ id: "", label: "— a de quem usa —" }, ...getScaleConfig().scales]
          .map(sc => `<option value="${escapeHtml(sc.id)}" ${sc.id === data.damageScale ? "selected" : ""}>${escapeHtml(sc.label)}</option>`)
          .join("")}
      </select></div>`
    : "";
  const advDamage = advancedFold([
    { label: "Dano Absoluto", used: Boolean(data.isAbsoluteDamage) },
    isScaleEnabled() ? { label: "Escala do golpe", used: Boolean(data.damageScale) } : null
  ]);
  return `<div class="mechanic-panel se-damage-panel">
        <div class="form-group"><label>Fórmula de Dano</label><input type="text" name="damageFormula" value="${escapeHtml(data.damageFormula)}" placeholder="2d6+3"/></div>
        <div class="form-group">
          <label>Atributo de Escala</label>
          <select name="scalingAttribute">${scalingAttributeOptions}</select>
          <span class="hint-inline">Multiplica o dano por (Atributo.Total)² ÷ divisor. Sem escala, a fórmula vale como escrita.</span>
        </div>
        <label class="checkbox-line"><input type="checkbox" name="isMagicDamage" ${data.isMagicDamage ? "checked" : ""}/> Dano Mágico</label>
        <div class="form-group"><label>Elemento(s)</label>${pickerFieldHtml(data.damageElements, "se-damage-elements")}</div>
        <div class="form-group" title="Cura quem usou o golpe com este % do dano que realmente entrou na Vida do alvo (depois de resistências, fraquezas e Escudo). A cura sai quando o Mestre clica Aplicar no card, e o Desfazer do card desfaz a cura junto. 0 = não cura."><label>Drenar Vida (% do dano)</label><input type="number" name="lifeSteal" min="0" max="100" value="${Math.round(Number(data.lifeSteal) || 0)}"/><span class="hint-inline">Sai quando o Mestre clica Aplicar, sobre o dano que entrou de verdade na Vida (depois de resistências e Escudo). Desfazer desfaz os dois.</span></div>
        ${strikesHtml(data)}
        ${masteryOn
          ? `<div class="form-group" title="Arte marcial: a Skill conta como um ataque deste tipo (Desarmado = golpe desarmado). Sub-Skill vazia herda a da Skill-mãe."><label>Golpe de arma</label><select name="weaponStrike">
              <option value="" ${data.weaponStrike ? "" : "selected"}>— nenhum —</option>
              ${weaponTypeChoices(data.weaponStrike).map(o => `<option value="${escapeHtml(o.value)}" ${o.value === data.weaponStrike ? "selected" : ""}>${escapeHtml(o.label)}</option>`).join("")}
            </select></div>
            <label class="checkbox-line" title="Golpe de arma (não desarmado): só sai com uma arma do tipo (ou de um subtipo dele) equipada."><input type="checkbox" name="strikeRequiresWeapon" ${data.strikeRequiresWeapon !== false ? "checked" : ""}/> Exige arma do tipo equipada</label>`
          : `<input type="hidden" name="weaponStrike" value="${escapeHtml(data.weaponStrike)}"/><input type="hidden" name="strikeRequiresWeapon" value="${data.strikeRequiresWeapon !== false ? "1" : ""}"/>`}
        <details class="adv" ${advDamage.open ? "open" : ""}>
        ${advSummaryHtml(advDamage)}
        <div class="adv-body">
        <label class="checkbox-line" title="Não pode ser resistido (Defesa Mágica, Resistências, Imunidade, Escudo pessoal). Contra Nave, a Evasão ainda vale e o resto vai direto na Integridade Estrutural."><input type="checkbox" name="isAbsoluteDamage" ${data.isAbsoluteDamage ? "checked" : ""}/> Dano Absoluto</label>
        ${scaleField}
        </div>
        </details>
      </div>`;
}


/** Painel de Efeitos (as linhas entram por `setupEffects`). */
function buildEffectsPanelHtml(data, ctx) {
  const { energyLabel } = ctx;
  return `<div class="mechanic-panel se-temp-panel">
        <div class="field-hint-label">Efeitos <span class="hint-inline" style="display:inline;">(pode combinar quantos alvos quiser)</span></div>
        <p class="hint-inline se-damage-effects-note" style="display:${data.effectType === "damage" ? "block" : "none"};">
          Junto do dano: estes Efeitos caem no alvo quando o Mestre clica Aplicar no card de dano (sem Aplicar, nada cai; o Desfazer do card tira os dois). Empurrar/Puxar, Espaço e Cria superfície não saem por aqui.
        </p>
        <p class="hint-inline se-temp-upkeep-note" style="display:${data.hasUpkeep ? "block" : "none"};">
          Habilidade Ativa marcada acima: todo Efeito abaixo (buff/debuff comum OU Periódico/
          Veneno/cura) dura até desativar em vez da "Duração (rounds)" configurada — Periódico
          continua tickando normalmente (por rodada ou manual), só não conta pra expirar sozinho.
        </p>
        <div class="effect-list-header"><span>Alvo</span><span>Quantidade</span><span>Duração (rounds)</span><span></span></div>
        <ol class="sub-list effect-list se-effect-list"></ol>
        <a class="config-add-row se-add-effect">+ Efeito</a>
        <div class="se-temp-strikes">${strikesHtml(data, "T")}</div>
        <p class="hint-inline">
          Quantidade negativa = debuff/drawback. Escudo ignora Duração (some só ao absorver dano).
          Condição dá ícone reconhecível no token (opcional). "Periódico" (só HP/${energyLabel}) aplica a
          Quantidade a CADA tick em vez de uma vez só — Duração vira "quantos ticks". Reaplicar a
          MESMA Condição em quem já a tem RENOVA a duração (não soma) e fica com o valor mais forte.
        </p>
      </div>`;
}


export async function openSkillEditorDialog(initialData = {}, options = {}) {
  const { lockTier = null, tierChoices = null, levelReadonly = false, actor = null, request = false, tierLabels = {} } = options;
  // Modelos (L7): só numa Skill NOVA — editando uma que existe, trocar de modelo apagaria o que ela tem.
  const offerTemplates = options.offerTemplates ?? !initialData.name;
  const data = buildEditorData(initialData, { lockTier, offerTemplates });

  // Valores de campanha lidos uma vez e repassados às seções (o mesmo valor em todas).
  const ctx = {
    options, lockTier, tierChoices, tierLabels, levelReadonly, request, offerTemplates,
    energyLabel: getCharacterEnergyLabel(),
    rangeOn: isSkillRangeEnabled(),
    masteryOn: isWeaponMasteryEnabled()
  };

  const content = `
    <div class="skill-editor-form">
      ${buildIdentitySectionHtml(data, ctx)}
      ${buildCostSectionHtml(data, ctx)}
      ${buildAdvancedTopHtml(data, ctx)}
      ${buildDescriptionHtml(data)}

      ${buildSubSkillsHtml(data)}
      ${buildFusionLineageHtml(data)}

      ${buildResistanceHtml(data)}
      ${buildMasteryHtml(data, ctx)}

      <hr/>

      ${buildMechanicSelectHtml(data)}

      ${buildRangeSectionHtml(data, ctx)}

      ${buildRerollPanelHtml(data)}

      ${buildFormPanelHtml(data)}

      ${buildPredationPanelHtml(data)}

      ${buildStructurePanelHtml(data, ctx)}

      ${buildDamagePanelHtml(data, ctx)}

      ${buildEffectsPanelHtml(data, ctx)}
      <div class="se-assist"></div>
    </div>`;


  const result = await DialogV2.wait({
    window: {
      title: options.title ?? (initialData.name && !options.templateChosen ? `Editar Skill: ${initialData.name}` : "Nova Skill"),
      resizable: true
    },
    classes: ["nihility-skill-editor-dialog"],
    // `height: "auto"` mede o `scrollHeight` do conteúdo pra dimensionar a janela — isso
    // ignora o `max-height: 70vh; overflow-y: auto` do CSS de `.skill-editor-form` (scrollHeight
    // sempre reporta a altura TOTAL, mesmo do que está clipado/rolável), então a janela crescia
    // pro tamanho do formulário inteiro e empurrava Salvar/Cancelar pra fora da tela. Altura fixa
    // faz o form realmente rolar dentro do limite, deixando os botões sempre visíveis embaixo.
    position: { width: 520, height: Math.min(700, window.innerHeight - 40) },
    content,
    render: (event, dialog) => setupSkillEditorInteractivity(dialog.element, data, { lockTier, actor }),
    buttons: [
      {
        action: "save",
        label: options.saveLabel ?? "Salvar",
        default: true,
        callback: (event, button, dialog) => readSkillEditorForm(dialog.element, lockTier)
      },
      // Escondido: escolher um modelo fecha esta janela e reabre já preenchida (ver abaixo).
      {
        action: "template",
        label: "Modelo",
        callback: (event, button, dialog) => ({
          __template: dialog.element.querySelector('[name="templatePick"]')?.value ?? "",
          name: dialog.element.querySelector('[name="name"]')?.value.trim() ?? "",
          tier: dialog.element.querySelector('[name="tier"]')?.value ?? ""
        })
      },
      // DialogV2.wait faz `result ?? button.action`: se o callback devolve null/undefined,
      // ele substitui pela STRING "cancel" (o `action`), não por um valor falsy de verdade —
      // "cancel" é truthy, então `if (!data) return;` no chamador nunca dispara. `false`
      // sobrevive ao `??` (só null/undefined são substituídos) e continua falsy.
      { action: "cancel", label: "Cancelar", callback: () => false }
    ],
    rejectClose: false
  });
  if (result && typeof result === "object" && "__template" in result) {
    const tier = lockTier ?? (result.tier || data.tier);
    if (result.__template === "__compendium") {
      const picked = await pickCompendiumSkill(tierChoices ?? NIHILITY.SKILL_TIERS);
      if (!picked) return openSkillEditorDialog({ name: result.name, tier }, { ...options, offerTemplates: true, templateChosen: null });
      const copy = { ...foundry.utils.deepClone(picked.system), name: result.name || picked.name, tier, level: 1 };
      for (const key of ["subSkills", "fusionSources", "evolvedFrom", "isItemGranted", "xp", "active"]) delete copy[key];
      return openSkillEditorDialog(copy, { ...options, offerTemplates: true, templateChosen: "__compendium", compendiumName: picked.name });
    }
    const filled = result.__template ? skillFromTemplate(result.__template, { name: result.name, tier }) : { name: result.name, tier };
    return openSkillEditorDialog(filled ?? {}, { ...options, offerTemplates: true, templateChosen: result.__template || null });
  }
  return result;
}

/**
 * "Do Compêndio…" (pedido de Skill): escolhe uma Skill do Compêndio de Skills do mundo, dos Tiers
 * permitidos, para começar de uma cópia. Lista com busca; nada é criado aqui.
 * @returns {Promise<Item|null>}
 */
async function pickCompendiumSkill(tiers) {
  const pack = getCompendiumForItemType("skill");
  if (!pack || !pack.visible) {
    ui.notifications?.warn("O Compêndio de Skills não está liberado para você.");
    return null;
  }
  const index = await pack.getIndex({ fields: ["system.tier"] });
  const entries = [...index].filter(e => tiers.includes(e.system?.tier)).sort((a, b) => a.name.localeCompare(b.name));
  if (!entries.length) {
    ui.notifications?.info("Nenhuma Skill desses Tiers no Compêndio ainda.");
    return null;
  }
  const options = entries.map(e => `<option value="${escapeHtml(e._id)}">${escapeHtml(e.name)} · ${escapeHtml(NIHILITY.SKILL_TIER_LABELS[e.system?.tier] ?? "")}</option>`).join("");
  const id = await DialogV2.wait({
    window: { title: "Começar de uma Skill do Compêndio" },
    content: `<div class="nihility-creation-dialog se-compendium-pick">
      <input type="search" name="filter" placeholder="Buscar…" aria-label="Buscar Skill"/>
      <select name="pick" size="12">${options}</select>
      <p class="hint-inline">Vem uma cópia: você ajusta o que quiser antes de enviar.</p></div>`,
    render: (event, dialog) => {
      const select = dialog.element.querySelector("[name=pick]");
      select.selectedIndex = 0;
      dialog.element.querySelector("[name=filter]").addEventListener("input", ev => {
        const term = ev.target.value.trim().toLowerCase();
        for (const opt of select.options) opt.hidden = Boolean(term) && !opt.textContent.toLowerCase().includes(term);
      });
    },
    buttons: [
      { action: "use", label: "Usar esta", default: true, callback: (event, button, dialog) => dialog.element.querySelector("[name=pick]").value || false },
      { action: "cancel", label: "Cancelar", callback: () => false }
    ],
    rejectClose: false
  });
  return typeof id === "string" && id ? pack.getDocument(id) : null;
}

/** Liga a interatividade do modal, uma seção por vez, na ordem em que os listeners sempre foram ligados. */
function setupSkillEditorInteractivity(root, data, { lockTier = null, actor = null } = {}) {
  setupScrollFit(root);
  setupMechanic(root);
  setupTargetArea(root);
  setupResistance(root);
  setupUpkeep(root);
  setupDamageElements(root);
  setupSubSkills(root);
  setupEffects(root, data);
  setupTemplatePicker(root);
  setupSkillOnlyIf(root);
  setupAssist(root, { lockTier, actor });
}

/** Mede a altura real da janela e limita o formulário (o porquê está nos comentários). */
function setupScrollFit(root) {
  // Nenhuma tentativa via CSS de cascata (classe no DialogV2.wait, flex em .window-content)
  // sobreviveu tanto na janela embutida quanto numa Pop Out (Foundry renderiza o mesmo App numa
  // janela de navegador separada, "/detached/index.html" — contexto de ancestrais diferente,
  // sem garantia de que a mesma cadeia de flex/altura se aplique). Em vez de continuar
  // adivinhando, mede a altura REAL renderizada da janela toda vez que ela existe/muda de
  // tamanho e força um `max-height` em pixel direto no formulário — funciona igual em
  // qualquer contexto, porque não depende de nenhum ancestral estar configurado de um jeito
  // específico, só do que `getBoundingClientRect()` realmente reporta.
  const form = root.querySelector(".skill-editor-form");
  if (form) {
    const fitScroll = () => {
      const appHeight = root.getBoundingClientRect().height;
      // Reserva ~110px pro cabeçalho da janela + a barra de Salvar/Cancelar abaixo do form.
      // NUNCA cai pra "none": uma medição ruim/transitória (ex: primeiro paint, antes do
      // layout da janela assentar) não pode desarmar o limite de altura, senão o form vaza
      // pra fora de `.window-content` (que corta overflow) e leva a barra de Salvar/Cancelar
      // junto — sem scrollbar nenhuma pra alcançá-la de volta. Um piso de 200px garante que o
      // form sempre role de verdade, mesmo com `appHeight` momentaneamente errado.
      const available = Math.max(appHeight - 110, 200);
      form.style.maxHeight = `${available}px`;
      form.style.overflowY = "auto";
    };
    // Primeira medição só depois de um paint (rAF) em vez de síncrona dentro do `render:` do
    // DialogV2 — dá tempo da janela assentar no tamanho real antes de medir `root`.
    // Numa janela destacada (Pop Out) o elemento vive em OUTRA window: o rAF/ResizeObserver da
    // janela principal não dispara pra ela (pausa quando a principal fica atrás), o máximo de
    // altura nunca era aplicado e o form vazava sem scroll. Usa sempre a window dona do elemento.
    const ownerWindow = root.ownerDocument?.defaultView ?? window;
    ownerWindow.requestAnimationFrame(fitScroll);
    fitScroll();
    new ownerWindow.ResizeObserver(fitScroll).observe(root);

    // Sem isso, o `wheel` disparado sobre o form (que já tem overflow-y:auto e scrolla
    // normalmente) continua BORBULHANDO pro document depois — e o listener global de zoom/pan
    // do canvas do Foundry (fora da hierarquia do dialog) pega esse evento e mexe na cena atrás,
    // em vez do dialog. `stopPropagation` deixa o scroll nativo do form intacto (não mexe em
    // preventDefault) e só impede o evento de continuar subindo depois de rolar o form.
    form.addEventListener("wheel", event => event.stopPropagation());
  }
}

/** Mecânica ao Usar: mostra só o painel da mecânica escolhida; "Ficha da forma" aceita arrastar a ficha. */
function setupMechanic(root) {
  const mechanicSelect = root.querySelector('[name="effectType"]');
  const rangeSection = root.querySelector(".se-range-section");
  const damagePanel = root.querySelector(".se-damage-panel");
  const tempPanel = root.querySelector(".se-temp-panel");
  const structurePanel = root.querySelector(".se-structure-panel");
  const formPanel = root.querySelector(".se-form-panel");
  const predationPanel = root.querySelector(".se-predation-panel");
  const rerollPanel = root.querySelector(".se-reroll-panel");
  const formInput = root.querySelector('[name="formActorUuid"]');
  if (formInput) {
    formInput.addEventListener("dragover", event => event.preventDefault());
    formInput.addEventListener("drop", event => {
      event.preventDefault();
      const dropped = getDragEventData(event);
      if (dropped?.uuid) formInput.value = dropped.uuid;
    });
  }
  function applyMechanic() {
    const value = mechanicSelect.value;
    // Tipo de Alvo só existe pra quem acerta alguém: Dano e Efeito. Descritiva não usa alvo, e
    // Estrutura tira o formato do catálogo.
    // Análise e Predação (7b): alvo único sempre; só o Alcance aparece.
    const fixedTarget = value === "analysis" || value === "predation";
    rangeSection.style.display = value === "damage" || value === "temporary" || fixedTarget ? "flex" : "none";
    const targetTypeField = rangeSection.querySelector(".se-target-type-field");
    if (targetTypeField) targetTypeField.style.display = fixedTarget ? "none" : "";
    structurePanel.style.display = value === "structure" ? "flex" : "none";
    if (formPanel) formPanel.style.display = value === "form" ? "flex" : "none";
    if (predationPanel) predationPanel.style.display = value === "predation" ? "flex" : "none";
    if (rerollPanel) rerollPanel.style.display = value === "reroll" ? "flex" : "none";
    damagePanel.style.display = value === "damage" ? "flex" : "none";
    // Dano que também aplica Efeitos (1.132.0): o painel de Efeitos aparece nos dois; os Golpes são os do painel de Dano.
    tempPanel.style.display = value === "temporary" || value === "damage" ? "flex" : "none";
    const tempStrikes = tempPanel.querySelector(".se-temp-strikes");
    if (tempStrikes) tempStrikes.style.display = value === "damage" ? "none" : "";
    const damageNote = tempPanel.querySelector(".se-damage-effects-note");
    if (damageNote) damageNote.style.display = value === "damage" ? "block" : "none";
  }
  mechanicSelect.addEventListener("change", applyMechanic);
  applyMechanic();
}

/** Tipo de Alvo e formato de Área: o painel de Emissão/Zona, o Alcance e os campos que dependem deles. */
function setupTargetArea(root) {
  const mechanicSelect = root.querySelector('[name="effectType"]');
  const targetTypeSelect = root.querySelector('[name="targetType"]');
  const emissionPanel = root.querySelector(".se-emission-panel");
  const areaShapeSelect = root.querySelector('[name="areaShape"]');
  const angleField = root.querySelector(".se-area-angle-field");

  function applyTargetType() {
    // Análise e Predação (7b): alvo único sempre, com Alcance, sem área.
    const fixedTarget = mechanicSelect.value === "analysis" || mechanicSelect.value === "predation";
    const isArea = !fixedTarget && (targetTypeSelect.value === "emission" || targetTypeSelect.value === "zone");
    emissionPanel.style.display = isArea ? "flex" : "none";
    const reachField = root.querySelector(".se-reach-field");
    if (reachField) reachField.style.display = !fixedTarget && targetTypeSelect.value === "self" ? "none" : "flex";
    const originSelect = root.querySelector('select[name="areaOrigin"]');
    const freeLevel = root.querySelector(".se-free-level-field");
    if (originSelect && freeLevel) freeLevel.style.display = originSelect.value === "caster" ? "flex" : "none";
    root.querySelector(".se-zone-rounds-field").style.display = targetTypeSelect.value === "zone" ? "flex" : "none";
    const darkensField = root.querySelector(".se-zone-darkens-field");
    if (darkensField) darkensField.style.display = targetTypeSelect.value === "zone" ? "flex" : "none";
  }
  function applyAreaShape() {
    angleField.style.display = areaShapeSelect.value === "cone" ? "flex" : "none";
  }
  targetTypeSelect.addEventListener("change", applyTargetType);
  mechanicSelect.addEventListener("change", applyTargetType);
  root.querySelector('select[name="areaOrigin"]')?.addEventListener("change", applyTargetType);
  areaShapeSelect.addEventListener("change", applyAreaShape);
  applyTargetType();
  applyAreaShape();
}

/** Resistência passiva: liga/desliga o painel e o resumo "Redução atual". */
function setupResistance(root) {
  const resistEnable = root.querySelector('[name="resistEnable"]');
  const resistPanel = root.querySelector(".se-resist-panel");
  const levelInput = root.querySelector('[name="level"]');

  function applyResistEnable() {
    resistPanel.style.display = resistEnable.checked ? "flex" : "none";
  }
  // `resistEnable` não existe quando o bloco de Resistências está desligado na campanha (o
  // editor nem renderiza a seção) — sem esta guarda, abrir qualquer Skill quebraria aqui.
  if (resistEnable && resistPanel) {
    resistEnable.addEventListener("change", applyResistEnable);
    applyResistEnable();
  }

  function updateResistInfo() {
    const checked = root.querySelector('[name="resistTarget"]:checked');
    const info = root.querySelector(".se-resist-info");
    if (!checked) return;
    const target = checked.value;
    const level = Number(levelInput.value) || 1;
    const maxLevel = resistanceMaxLevel(target);
    const percent = Math.round(computeResistancePercent(target, level) * 100);
    const nextName = target !== "general" ? computeResistanceName(target, maxLevel) : null;
    info.innerHTML =
      `Redução atual: <b>${percent}%</b> (nível ${level}/${maxLevel}).` +
      (nextName ? ` Ao chegar no teto, o nome muda sozinho pra "${nextName}".` : ` Resistência Geral nunca vira Imunidade (ficaria forte demais).`);
  }
  root.querySelectorAll('[name="resistTarget"]').forEach(radio => {
    radio.addEventListener("change", () => {
      root.querySelectorAll(".resist-chip").forEach(chip => chip.classList.toggle("checked", chip.querySelector("input").checked));
      updateResistInfo();
    });
  });
  levelInput.addEventListener("input", updateResistInfo);
  updateResistInfo();
}

/** "Habilidade Ativa": mostra o Custo por Rodada, a regeneração da Estrutura e o aviso dos Efeitos. */
function setupUpkeep(root) {
  const upkeepEnable = root.querySelector('[name="hasUpkeep"]');
  const upkeepField = root.querySelector(".se-upkeep-field");
  const tempUpkeepNote = root.querySelector(".se-temp-upkeep-note");
  const regenField = root.querySelector(".se-regen-field");
  function applyUpkeepEnable() {
    if (regenField) regenField.style.display = upkeepEnable.checked ? "flex" : "none";
    upkeepField.style.display = upkeepEnable.checked ? "flex" : "none";
    tempUpkeepNote.style.display = upkeepEnable.checked ? "block" : "none";
  }
  upkeepEnable.addEventListener("change", applyUpkeepEnable);
  applyUpkeepEnable();
}

/** Elementos do Dano da Skill. */
function setupDamageElements(root) {
  wireElementPickerField(root.querySelector(".se-damage-elements"));
}

/** Sub-Skills: clicar no nome/linha abre a Descrição rica original daquele componente (só leitura). */
function setupSubSkills(root) {
  root.querySelectorAll(".subskill-mini-row").forEach(row => {
    row.addEventListener("click", () => {
      const desc = row.nextElementSibling;
      const opening = !desc.classList.contains("open");
      desc.classList.toggle("open", opening);
      row.classList.toggle("open", opening);
    });
  });
}

/** Efeitos: o botão "+ Efeito", as linhas já salvas e o "Avançado ▸" de cada linha (que depende de "Habilidade Ativa"). */
function setupEffects(root, data) {
  const effectList = root.querySelector(".se-effect-list");
  // Cada linha de Efeito registra aqui o seu refreshAdv (o Avançado depende de "Habilidade Ativa").
  const rowRefreshers = [];
  root.querySelector('[name="hasUpkeep"]')?.addEventListener("change", () => rowRefreshers.forEach(fn => fn()));

  const addEffectRow = entry => effectList.appendChild(createEffectRow(root, rowRefreshers, entry));
  root.querySelector(".se-add-effect").addEventListener("click", event => {
    event.preventDefault();
    addEffectRow();
  });
  data.effects.forEach(entry => addEffectRow(entry));
}

/** Monta uma linha de Efeito (o `<li>`), ligada, sem pôr na lista — quem chama faz o `appendChild`. */
function createEffectRow(root, rowRefreshers, entry = { target: NIHILITY.EFFECT_TARGETS[0], amount: 1, modifierType: "flat", durationRounds: 1, conditionId: "", periodic: false, tickUnit: "combatRound", damageElements: [] }) {
  const li = document.createElement("li");
  li.className = "effect-row";
  // O id estável do efeito (progressão por chance) atravessa a edição: sem ele a gravação daria um id novo e perderia os pontos.
  li.dataset.effectId = entry.id || "";
  li.innerHTML = buildEffectRowHtml(entry);
  li.querySelector(".se-effect-delete").addEventListener("click", event => {
    event.preventDefault();
    li.remove();
  });
  wireEffectRowTarget(li);
  wireEffectRowAdvanced(root, li, rowRefreshers);
  return li;
}

/** Visibilidade dos campos de uma linha de Efeito conforme o Alvo escolhido (e Periódico). */
function wireEffectRowTarget(li) {
  // Mostra "Periódico" só pra HP/Energia; some (e desliga) sozinho pra qualquer outro alvo —
  // "Unidade de Tick" e o Elemento(s) do tick de dano só aparecem quando Periódico está marcado.
  const targetSelect = li.querySelector(".se-effect-target");
  const periodicLine = li.querySelector(".se-effect-periodic-line");
  const periodicCheckbox = li.querySelector(".se-effect-periodic");
  const tickUnitSelect = li.querySelector(".se-effect-tick-unit");
  const periodicExtra = li.querySelector(".effect-row-periodic-extra");
  const modifierTypeSelect = li.querySelector(".se-effect-modifier-type");

  function applyPeriodicVisibility() {
    const accepts = targetAcceptsPeriodic(targetSelect.value);
    periodicLine.style.display = accepts ? "inline-flex" : "none";
    if (!accepts) periodicCheckbox.checked = false;
    const periodicOn = accepts && periodicCheckbox.checked;
    tickUnitSelect.style.display = periodicOn ? "inline-block" : "none";
    li.querySelector(".se-effect-heal-kind").style.display = periodicOn && targetSelect.value === "hp" ? "inline-block" : "none";
    // A mesma lista de elementos serve de "elemento do escudo" num Efeito de Escudo.
    const isShield = targetSelect.value === "shield";
    const isPush = targetSelect.value === "push";
    periodicExtra.style.display = periodicOn || isShield || isPush ? "flex" : "none";
    periodicExtra.querySelector(".se-elements-label").textContent = isPush ? "Elemento do empurrão (vazio = só a Defesa Mágica):" : isShield ? "Elemento do escudo (vazio = neutro):" : "Elemento do tick (ignorado se o tick for cura):";
    li.querySelector(".effect-row-push-traits").style.display = isPush ? "flex" : "none";
    li.querySelector(".se-effect-push-direction").style.display = isPush ? "inline-block" : "none";
  }
  // Fixo/Multiplicador só existe pros alvos "de Nave" (Dano/Penetração de Arma) — some sozinho
  // (volta pro padrão "flat") pra qualquer outro alvo, mesmo padrão de applyPeriodicVisibility.
  function applyModifierTypeVisibility() {
    const isShipTarget = NIHILITY.SHIP_EFFECT_TARGETS.includes(targetSelect.value);
    modifierTypeSelect.style.display = isShipTarget ? "inline-block" : "none";
    if (!isShipTarget) modifierTypeSelect.value = "flat";
  }
  targetSelect.addEventListener("change", applyPeriodicVisibility);
  // Antimagia não tem quantidade: a força é o nível da Skill; a duração é a da supressão.
  targetSelect.addEventListener("change", () => {
    li.querySelector(".se-effect-amount").style.display = ["antimagic", "emp", "mark", "dispelMagic", "flight", "burrow", "unarmedType", "timeRate", "space"].includes(targetSelect.value) ? "none" : "";
  });
  targetSelect.addEventListener("change", () => {
    const luckBox = li.querySelector(".se-effect-luck");
    luckBox.style.display = targetSelect.value === "luck" ? "inline-flex" : "none";
    // Ao escolher Sorte sem escopo marcado, começa valendo em tudo.
    if (targetSelect.value === "luck" && !luckBox.querySelector(".se-effect-luck-scope:checked")) luckBox.querySelectorAll(".se-effect-luck-scope").forEach(c => (c.checked = true));
  });
  targetSelect.addEventListener("change", () => {
    li.querySelector(".se-effect-dispel-scope").style.display = targetSelect.value === "dispelMagic" ? "inline-block" : "none";
  });
  targetSelect.addEventListener("change", () => {
    li.querySelector(".se-effect-time-factor").style.display = targetSelect.value === "timeRate" ? "inline-block" : "none";
    li.querySelector(".se-effect-time-stop-label").style.display = targetSelect.value === "timeRate" ? "inline-flex" : "none";
    li.querySelector(".se-effect-time-rewind-label").style.display = targetSelect.value === "timeRate" ? "inline-flex" : "none";
  });
  targetSelect.addEventListener("change", () => {
    li.querySelector(".se-effect-space").style.display = targetSelect.value === "space" ? "inline-flex" : "none";
  });
  // Espaço: cada modo mostra só os campos dele.
  const applySpaceModeVisibility = () => {
    const mode = li.querySelector(".se-effect-space-mode")?.value;
    li.querySelectorAll("[data-space-modes]").forEach(el => {
      el.style.display = el.dataset.spaceModes.split(" ").includes(mode) ? "inline-flex" : "none";
    });
  };
  li.querySelector(".se-effect-space-mode")?.addEventListener("change", applySpaceModeVisibility);
  applySpaceModeVisibility();
  targetSelect.addEventListener("change", () => {
    li.querySelector(".se-effect-chance").style.display = targetSelect.value === "magicDampen" ? "inline-block" : "none";
    const drainLine = li.querySelector(".se-effect-drain-line");
    if (drainLine) drainLine.style.display = targetAcceptsDrain(targetSelect.value, li.querySelector(".se-effect-periodic")?.checked) ? "inline-flex" : "none";
    const reflectLine = li.querySelector(".se-effect-reflect-line");
    if (reflectLine) reflectLine.style.display = targetSelect.value === "reflect" ? "inline-flex" : "none";
  });
  targetSelect.addEventListener("change", applyModifierTypeVisibility);
  // "% do máximo / do total": só nos alvos que aceitam; fora deles volta para pontos.
  targetSelect.addEventListener("change", () => {
    const modeSelect = li.querySelector(".se-effect-amount-mode");
    const accepts = PERCENT_AMOUNT_TARGETS.includes(targetSelect.value);
    modeSelect.style.display = accepts ? "inline-block" : "none";
    if (!accepts) modeSelect.value = "flat";
    modeSelect.options[1].textContent = ATTRIBUTE_PERCENT_TARGETS.includes(targetSelect.value) ? "% total" : "% máx.";
  });
  // Luz do Escudo pessoal: só pro alvo Escudo; a luz fica em `data-light` (JSON) até salvar.
  const lightRow = li.querySelector(".effect-row-light");
  const shieldRow = li.querySelector(".effect-row-shield");
  targetSelect.addEventListener("change", () => {
    lightRow.style.display = targetSelect.value === "shield" ? "flex" : "none";
    shieldRow.style.display = targetSelect.value === "shield" ? "flex" : "none";
  });
  li.querySelector(".se-light-edit").addEventListener("click", async event => {
    event.preventDefault();
    let current = null;
    try {
      current = JSON.parse(lightRow.dataset.light || "null");
    } catch (err) {
      current = null;
    }
    const light = await openLightConfigDialog(current, { title: "Luz do Escudo", autoHint: "Raio 0 = automático (2 m em volta do Token)" });
    if (!light) return;
    const stored = light.enabled ? light : null;
    lightRow.dataset.light = JSON.stringify(stored);
    lightRow.querySelector(".se-light-text").textContent = describeLight(stored);
  });
  targetSelect.addEventListener("change", () => {
    li.querySelector(".se-effect-element-id").style.display = ["weaponElement", "bodyElement", "createSurface"].includes(targetSelect.value) ? "inline-block" : "none";
    li.querySelector(".se-effect-weapon-type").style.display = targetSelect.value === "unarmedType" ? "inline-block" : "none";
  });
  periodicCheckbox.addEventListener("change", applyPeriodicVisibility);
  // Maldição: o "sem Mana" aparece só quando a Condição escolhida é uma Maldição.
  li.querySelector(".se-effect-condition")?.addEventListener("change", event => {
    const isCurse = Boolean(getActiveStatusConditions().find(c => c.id === event.target.value)?.curse?.enabled);
    li.querySelector(".se-effect-curse-unpaid").style.display = isCurse ? "inline-block" : "none";
    li.querySelector(".se-effect-pierce-line").style.display = event.target.value ? "inline-flex" : "none";
  });
}

/** "Avançado ▸" da linha de Efeito (K1) e o "Só se…" dela. */
function wireEffectRowAdvanced(root, li, rowRefreshers) {
  const targetSelect = li.querySelector(".se-effect-target");
  const periodicCheckbox = li.querySelector(".se-effect-periodic");
  const lightRow = li.querySelector(".effect-row-light");
  // "Avançado ▸" da linha (K1): lista o que esta linha tem de raro e diz o que está em uso.
  // Abre sozinho só na criação (quando já há valor); depois, quem manda é quem clica.
  const advDetails = li.querySelector(".se-effect-adv");
  let advInitialized = false;
  function refreshAdv() {
    const target = targetSelect.value;
    const periodicOn = targetAcceptsPeriodic(target) && periodicCheckbox.checked;
    const isShield = target === "shield";
    const elements = readPickerField(li.querySelector(".se-effect-elements")).length > 0;
    const curseSelect = li.querySelector(".se-effect-curse-unpaid");
    const healSelect = li.querySelector(".se-effect-heal-kind");
    let light = null;
    try {
      light = JSON.parse(lightRow.dataset.light || "null");
    } catch (err) {
      light = null;
    }
    const shieldRegen = Number(li.querySelector(".se-effect-shield-regen")?.value) || 0;
    const shieldCap = Number(li.querySelector(".se-effect-shield-cap")?.value) || 0;
    // Como na ficha: Tipo de cura só numa cura (valor positivo), Escudo mantido só em Skill Ativa.
    const isHeal = periodicOn && target === "hp" && Number(li.querySelector(".se-effect-amount")?.value) > 0;
    const active = Boolean(root.querySelector('[name="hasUpkeep"]')?.checked);
    healSelect.style.display = isHeal ? "inline-block" : "none";
    // "Só se…" (8.1a): mostra só o campo que o tipo escolhido pede; não vale para Empurrar.
    const onlyIfKind = li.querySelector(".se-effect-onlyif-kind").value;
    const needs = onlyIfNeeds(onlyIfKind);
    li.querySelector(".effect-row-only-if").style.display = target === "push" ? "none" : "flex";
    li.querySelector(".se-effect-onlyif-condition").style.display = needs === "condition" ? "inline-block" : "none";
    li.querySelector(".se-effect-onlyif-trait").style.display = needs === "trait" ? "inline-block" : "none";
    li.querySelector(".se-effect-onlyif-threshold").style.display = needs === "threshold" ? "inline-block" : "none";
    li.querySelector(".effect-row-shield").style.display = isShield && active ? "flex" : "none";
    const fold = advancedFold([
      target !== "push" ? { label: "Só se…", used: Boolean(onlyIfKind) } : null,
      periodicOn ? { label: "Elemento do tick", used: elements } : null,
      isHeal ? { label: "Tipo de cura", used: healSelect.value !== "cura" } : null,
      isShield ? { label: "Elemento do escudo", used: elements } : null,
      target === "push" ? { label: "Elemento do empurrão", used: elements } : null,
      target === "push" ? { label: "Traços que não saem do lugar", used: readPickerField(li.querySelector(".se-effect-immune-traits")).length > 0 } : null,
      isShield && active ? { label: "Escudo mantido", used: Boolean(shieldRegen || shieldCap) } : null,
      isShield ? { label: "Luz", used: Boolean(light?.enabled) } : null,
      curseSelect.style.display !== "none" ? { label: "Sem Mana para pagar", used: Boolean(curseSelect.value) } : null
    ]);
    advDetails.style.display = fold.show ? "" : "none";
    advDetails.querySelector("summary").outerHTML = advSummaryHtml(fold);
    if (!advInitialized) {
      advDetails.open = fold.open;
      advInitialized = true;
    }
  }
  li.addEventListener("change", () => refreshAdv());
  rowRefreshers.push(refreshAdv);
  li.querySelector(".se-light-edit").addEventListener("click", () => setTimeout(refreshAdv, 0));

  wireElementPickerField(li.querySelector(".se-effect-elements"), { onChange: () => refreshAdv() });
  wireTraitPickerField(li.querySelector(".se-effect-immune-traits"), { onChange: () => refreshAdv() });
  refreshAdv();
}

/** Modelo (L7): escolher fecha e reabre já preenchido, pelo botão escondido "template". */
function setupTemplatePicker(root) {
  root.querySelector('[name="templatePick"]')?.addEventListener("change", () => {
    root.querySelector('button[data-action="template"]')?.click();
  });
  root.querySelectorAll(".se-tpl-tile").forEach(tileButton => {
    tileButton.addEventListener("click", event => {
      event.preventDefault();
      const select = root.querySelector('[name="templatePick"]');
      if (select) select.value = tileButton.dataset.template;
      root.querySelector('button[data-action="template"]')?.click();
    });
  });
}

/** "Só se…" da Skill: mostra só o campo que o tipo pede. */
function setupSkillOnlyIf(root) {
  const syncSkillOnlyIf = () => {
    const needs = onlyIfNeeds(root.querySelector('[name="skillOnlyIfKind"]')?.value ?? "");
    const show = (name, on) => {
      const el = root.querySelector(`[name="${name}"]`);
      if (el) el.style.display = on ? "inline-block" : "none";
    };
    show("skillOnlyIfCondition", needs === "condition");
    show("skillOnlyIfTrait", needs === "trait");
    show("skillOnlyIfThreshold", needs === "threshold");
  };
  root.querySelector('[name="skillOnlyIfKind"]')?.addEventListener("change", syncSkillOnlyIf);
}

/** Avisos (L8) e custo sugerido (L9), recalculados a cada mudança. Nunca bloqueiam o Salvar. */
function setupAssist(root, { lockTier, actor }) {
  const assistBox = root.querySelector(".se-assist");
  let timer = null;
  const refreshAssist = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      let mech;
      try {
        mech = readSkillEditorForm(root, lockTier);
      } catch (err) {
        return;
      }
      const assist = skillAssist(mech, { actor });
      if (!assist.enabled) return;
      if (assistBox) assistBox.innerHTML = warningsBoxHtml(assist.warnings);
      const complexitySlot = root.querySelector(".se-complexity");
      if (complexitySlot) complexitySlot.textContent = assist.complexity ? `${assist.complexity.text}${assist.complexity.over ? " — complexa demais para este Tier" : ""}` : "";
      const costSlot = root.querySelector('[data-sug="cost"]');
      if (costSlot) costSlot.innerHTML = costChipHtml(assist.cost, "cost");
      const upkeepSlot = root.querySelector('[data-sug="upkeepCost"]');
      if (upkeepSlot) upkeepSlot.innerHTML = assist.upkeep && assist.cost ? costChipHtml({ ...assist.cost, suggested: assist.upkeep.suggested, close: assist.upkeep.close, rows: [], holder: null }, "upkeepCost") : "";
    }, 150);
  };
  root.addEventListener("change", refreshAssist);
  root.addEventListener("input", refreshAssist);
  root.addEventListener("click", event => {
    const use = event.target.closest?.("[data-sa-use]");
    if (use) {
      event.preventDefault();
      const input = root.querySelector(`[name="${use.dataset.saUse}"]`);
      if (input) input.value = use.dataset.value;
    }
    // Linha de Efeito adicionada/apagada, "usar"…: recalcula depois do clique.
    if (event.target.closest?.(".se-add-effect, .se-effect-delete, [data-sa-use]")) refreshAssist();
  });
  refreshAssist();
}


/**
 * Lê o estado atual do formulário — só devolve os campos do modo de Mecânica/Resistência que
 * estão ativos no momento do Salvar. Sub-Skills/Linhagem de Fusão/"Evoluiu de" não estão aqui
 * porque são só-leitura (o modal nunca os cria/edita — quem chama já os tinha em `initialData`
 * e não precisa deles de volta).
 */
function readSkillEditorForm(root, lockTier) {
  const effectType = root.querySelector('[name="effectType"]').value;
  // Campanha sem Resistências: a seção não foi renderizada, então não há o que ler — a Skill
  // simplesmente não ganha/perde Resistência por aqui (o valor já salvo continua intocado).
  const resistEnabled = Boolean(root.querySelector('[name="resistEnable"]')?.checked);
  const resistChecked = root.querySelector('[name="resistTarget"]:checked');
  const hasRange = effectType === "damage" || effectType === "temporary";
  const chosenTargetType = root.querySelector('[name="targetType"]').value;
  // Descritiva e Estrutura não têm alvo: o Tipo de Alvo volta pro padrão.
  const targetType = hasRange ? chosenTargetType : "targeted";
  const isEmission = hasRange && (targetType === "emission" || targetType === "zone");
  const hasUpkeep = root.querySelector('[name="hasUpkeep"]').checked;
  const weaponMastery = root.querySelector('[name="weaponMastery"]')?.value ?? "";
  const scalingAttribute = root.querySelector('[name="scalingAttribute"]')?.value ?? "";

  return {
    name: root.querySelector('[name="name"]').value.trim() || "Skill Sem Nome",
    tier: lockTier ?? root.querySelector('[name="tier"]').value,
    level: Number(root.querySelector('[name="level"]').value) || 1,
    cost: Number(root.querySelector('[name="cost"]').value) || 0,
    hasUpkeep,
    variableMana: Boolean(root.querySelector('[name="variableMana"]')?.checked),
    // Uma Maestria nasce mundana: Antimagia/PEM nunca a desligam.
    magicTag: weaponMastery ? "mundane" : "auto",
    isMagic: weaponMastery ? false : root.querySelector('[name="isMagic"]')?.checked ?? null,
    isTech: root.querySelector('[name="isTech"]')?.checked ?? null,
    onlyIf: (() => {
      const kind = root.querySelector('[name="skillOnlyIfKind"]')?.value ?? "";
      const needs = onlyIfNeeds(kind);
      const value = needs === "condition" ? root.querySelector('[name="skillOnlyIfCondition"]')?.value ?? "" : needs === "trait" ? root.querySelector('[name="skillOnlyIfTrait"]')?.value ?? "" : "";
      return normalizeOnlyIf({ kind, value, threshold: root.querySelector('[name="skillOnlyIfThreshold"]')?.value }) ?? { kind: "", value: "", threshold: 50 };
    })(),
    ...(() => {
      try {
        const onHit = JSON.parse(root.querySelector('[name="onHitJson"]')?.value || "null");
        return onHit ? { onHit } : {};
      } catch (err) {
        return {};
      }
    })(),
    upkeepCost: hasUpkeep ? Number(root.querySelector('[name="upkeepCost"]').value) || 0 : 0,
    cooldown: Math.max(0, Math.floor(Number(root.querySelector('[name="cooldown"]')?.value)) || 0),
    prepTurns: Math.max(0, Math.floor(Number(root.querySelector('[name="prepTurns"]')?.value)) || 0),
    range: Math.max(0, Number(root.querySelector(effectType === "structure" ? '[name="structureRange"]' : '[name="range"]')?.value) || 0),
    areaOrigin: root.querySelector('[name="areaOrigin"]')?.value === "caster" ? "caster" : "free",
    areaFreeLevel: Math.max(0, Math.floor(Number(root.querySelector('[name="areaFreeLevel"]')?.value)) || 0),
    areaAffects: isEmission ? AREA_AFFECTS_OPTIONS.find(([v]) => v === root.querySelector('[name="areaAffects"]')?.value)?.[0] ?? "all" : "all",
    animationPath: root.querySelector('[name="animationPath"]').value.trim(),
    description: root.querySelector('prose-mirror[name="description"]').value,
    resistanceTarget: resistEnabled ? resistChecked?.value ?? "general" : "",
    weaponMastery,
    masteryRank: weaponMastery ? Math.max(1, Math.floor(Number(root.querySelector('[name="masteryRank"]')?.value)) || 1) : 1,
    effectType,
    targetType,
    structureId: effectType === "structure" ? root.querySelector('[name="structureId"]').value : "",
    structurePlace: effectType === "structure" ? root.querySelector('[name="structurePlace"]')?.value || "click" : "click",
    rerollWho: root.querySelector('[name="rerollWho"]')?.value || "own",
    rerollKeep: root.querySelector('[name="rerollKeep"]')?.value || "new",
    rerollKinds: Object.fromEntries(REROLL_KIND_KEYS.map(k => [k, root.querySelector(`[name="rerollKind_${k}"]`) ? Boolean(root.querySelector(`[name="rerollKind_${k}"]`).checked) : true])),
    ...(() => {
      try {
        const duel = JSON.parse(root.querySelector('[name="duelJson"]')?.value || "null") ?? {};
        return { endsWhenTargetFalls: hasUpkeep && Boolean(duel.endsWhenTargetFalls), intruderRule: hasUpkeep ? duel.intruderRule || "" : "" };
      } catch (err) {
        return { endsWhenTargetFalls: false, intruderRule: "" };
      }
    })(),
    formActorUuid: effectType === "form" ? (root.querySelector('[name="formActorUuid"]')?.value ?? "").trim() : "",
    structureRegen: effectType === "structure" && hasUpkeep ? Math.max(0, Number(root.querySelector('[name="structureRegen"]')?.value) || 0) : 0,
    structureRegenCost: effectType === "structure" && hasUpkeep ? Math.max(0, Number(root.querySelector('[name="structureRegenCost"]')?.value) || 0) : 0,
    areaShape: isEmission ? root.querySelector('[name="areaShape"]').value : "",
    areaDistance: isEmission ? Number(root.querySelector('[name="areaDistance"]').value) || 0 : 0,
    structureSize: effectType === "structure" ? Math.max(0, Number(root.querySelector('[name="structureSize"]')?.value) || 0) : 0,
    areaPerLevel: (isEmission || effectType === "structure") ? Math.max(0, Number(root.querySelector('[name="areaPerLevel"]')?.value) || 0) : 0,
    structureFollows: effectType === "structure" ? Boolean(root.querySelector('[name="structureFollows"]')?.checked) : false,
    zoneDarkens: targetType === "zone" ? Boolean(root.querySelector('[name="zoneDarkens"]')?.checked) : false,
    predationTakes: effectType === "predation" && root.querySelector('[name="predationTakes"]')?.value === "forms" ? "forms" : "all",
    areaAngle: isEmission ? Number(root.querySelector('[name="areaAngle"]').value) || 53 : 53,
    zoneRounds: targetType === "zone" ? Math.max(1, Number(root.querySelector('[name="zoneRounds"]').value) || 3) : 3,
    damageFormula: effectType === "damage" ? root.querySelector('[name="damageFormula"]').value.trim() : "",
    scalingAttribute: effectType === "damage" ? scalingAttribute : "",
    isMagicDamage: effectType === "damage" && root.querySelector('[name="isMagicDamage"]').checked,
    isAbsoluteDamage: effectType === "damage" && Boolean(root.querySelector('[name="isAbsoluteDamage"]')?.checked),
    lifeSteal: effectType === "damage" ? Math.min(100, Math.max(0, Math.round(Number(root.querySelector('[name="lifeSteal"]')?.value) || 0))) : 0,
    ...(() => {
      const suffix = effectType === "damage" ? "" : effectType === "temporary" ? "T" : null;
      if (suffix === null) return { strikes: 1, chainChance: 0, chainRadius: 0, chainRepeat: false };
      const num = name => Number(root.querySelector(`[name="${name}${suffix}"]`)?.value) || 0;
      const strikes = Math.min(10, Math.max(1, Math.round(num("strikes")) || 1));
      const chainChance = strikes > 1 ? Math.min(100, Math.max(0, Math.round(num("chainChance")))) : 0;
      return { strikes, chainChance, chainRadius: chainChance > 0 ? Math.max(0, num("chainRadius")) : 0, chainRepeat: chainChance > 0 && Boolean(root.querySelector(`[name="chainRepeat${suffix}"]`)?.checked) };
    })(),
    damageScale: effectType === "damage" ? root.querySelector('[name="damageScale"]')?.value ?? "" : "",
    weaponStrike: effectType === "damage" ? root.querySelector('[name="weaponStrike"]')?.value ?? "" : "",
    strikeRequiresWeapon: (() => {
      const el = root.querySelector('[name="strikeRequiresWeapon"]');
      if (!el) return true;
      return el.type === "checkbox" ? el.checked : Boolean(el.value);
    })(),
    damageElements:
      effectType === "damage" ? readPickerField(root.querySelector(".se-damage-elements")) : [],
    effects:
      effectType === "temporary" || effectType === "damage"
        ? Array.from(root.querySelectorAll(".se-effect-list .effect-row")).map(row => ({
            target: row.querySelector(".se-effect-target").value,
            elementId: row.querySelector(".se-effect-element-id")?.value ?? "",
            weaponTypeId: row.querySelector(".se-effect-target").value === "unarmedType" ? row.querySelector(".se-effect-weapon-type")?.value ?? "" : "",
            amount: Number(row.querySelector(".se-effect-amount").value) || 0,
            modifierType: row.querySelector(".se-effect-modifier-type").value,
            amountMode: PERCENT_AMOUNT_TARGETS.includes(row.querySelector(".se-effect-target").value) && row.querySelector(".se-effect-amount-mode")?.value === "percentMax" ? "percentMax" : "flat",
            durationRounds: Number(row.querySelector(".se-effect-duration").value) || 0,
            conditionId: row.querySelector(".se-effect-condition").value || "",
            icon: row.querySelector(".se-effect-icon")?.value.trim() || "",
            periodic: row.querySelector(".se-effect-periodic").checked,
            tickUnit: row.querySelector(".se-effect-tick-unit").value,
            healKind: row.querySelector(".se-effect-heal-kind")?.value || "cura",
            curseOnUnpaid: row.querySelector(".se-effect-curse-unpaid")?.value || "",
            piercesCondition: Boolean(row.querySelector(".se-effect-condition")?.value) && Boolean(row.querySelector(".se-effect-pierce")?.checked),
            onlyIf: (() => {
              if (row.querySelector(".se-effect-target").value === "push") return { kind: "", value: "", threshold: 50 };
              const kind = row.querySelector(".se-effect-onlyif-kind")?.value ?? "";
              const needs = onlyIfNeeds(kind);
              const value = needs === "condition" ? row.querySelector(".se-effect-onlyif-condition")?.value ?? "" : needs === "trait" ? row.querySelector(".se-effect-onlyif-trait")?.value ?? "" : "";
              return normalizeOnlyIf({ kind, value, threshold: row.querySelector(".se-effect-onlyif-threshold")?.value }) ?? { kind: "", value: "", threshold: 50 };
            })(),
            damageElements: readPickerField(row.querySelector(".se-effect-elements")),
            pushDirection: row.querySelector(".se-effect-push-direction")?.value || "push",
            dispelScope: row.querySelector(".se-effect-target").value === "dispelMagic" ? row.querySelector(".se-effect-dispel-scope")?.value || "all" : "all",
            luckScopes: Object.fromEntries(["attributes", "damage", "chances"].map(scope => [scope, Boolean(row.querySelector(`.se-effect-luck-scope[data-scope="${scope}"]`)?.checked)])),
            timeRewind: row.querySelector(".se-effect-target").value === "timeRate" && Boolean(row.querySelector(".se-effect-time-rewind")?.checked),
            timeStop: row.querySelector(".se-effect-target").value === "timeRate" && !row.querySelector(".se-effect-time-rewind")?.checked && Boolean(row.querySelector(".se-effect-time-stop")?.checked),
            spaceMode: row.querySelector(".se-effect-target").value === "space" ? normalizeSpaceMode(row.querySelector(".se-effect-space-mode")?.value) : "jump",
            spaceWalls: row.querySelector(".se-effect-target").value === "space" && Boolean(row.querySelector(".se-effect-space-walls")?.checked),
            spaceSwapOther: row.querySelector(".se-effect-target").value === "space" && Boolean(row.querySelector(".se-effect-space-other")?.checked),
            spaceOtherScene: row.querySelector(".se-effect-target").value === "space" && Boolean(row.querySelector(".se-effect-space-scene")?.checked),
            spaceRadius: row.querySelector(".se-effect-target").value === "space" ? Math.max(0, Number(row.querySelector(".se-effect-space-radius")?.value) || 0) : 0,
            spaceTimeRate: row.querySelector(".se-effect-target").value === "space" ? Math.max(1e-10, Number(row.querySelector(".se-effect-space-rate")?.value) || 1) : 1,
            pocketBase: row.querySelector(".se-effect-target").value === "space" ? Math.max(0, Math.floor(Number(row.querySelector(".se-effect-pocket-base")?.value ?? 5)) || 0) : 5,
            pocketPerLevel: row.querySelector(".se-effect-target").value === "space" ? Math.max(0, Math.floor(Number(row.querySelector(".se-effect-pocket-per")?.value ?? 5)) || 0) : 5,
            timeFactor: row.querySelector(".se-effect-target").value === "timeRate" ? clampTimeFactor(row.querySelector(".se-effect-time-factor")?.value) : 2,
            chance: row.querySelector(".se-effect-target").value === "magicDampen" ? Math.min(100, Math.max(0, Number(row.querySelector(".se-effect-chance")?.value))) || (row.querySelector(".se-effect-chance")?.value === "0" ? 0 : 100) : (() => { const c = Math.round(Number(row.querySelector(".se-effect-chance-all")?.value)); return c > 0 && c < 100 ? c : 100; })(),
            id: row.dataset.effectId || "",
            drain: Boolean(row.querySelector(".se-effect-drain")?.checked) && targetAcceptsDrain(row.querySelector(".se-effect-target").value, row.querySelector(".se-effect-periodic").checked),
            reflectShieldOnly: row.querySelector(".se-effect-target").value === "reflect" && Boolean(row.querySelector(".se-effect-reflect-shield")?.checked),
            immuneTraits: row.querySelector(".se-effect-target").value === "push" ? readPickerField(row.querySelector(".se-effect-immune-traits")) : [],
            shieldRegen: row.querySelector(".se-effect-target").value === "shield" ? Math.max(0, Number(row.querySelector(".se-effect-shield-regen")?.value) || 0) : 0,
            shieldCap: row.querySelector(".se-effect-target").value === "shield" ? Math.max(0, Number(row.querySelector(".se-effect-shield-cap")?.value) || 0) : 0,
            light: (() => {
              if (row.querySelector(".se-effect-target").value !== "shield") return null;
              try {
                return JSON.parse(row.querySelector(".effect-row-light")?.dataset.light || "null");
              } catch (err) {
                return null;
              }
            })()
          }))
        : []
  };
}
