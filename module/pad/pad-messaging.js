/**
 * PAD (Fase 4) — Mensagens (estilo WhatsApp) entre Personagens, diretas e em grupo. Guarda cada
 * mensagem como uma `ChatMessage` nativa (`whisper` + dados estruturados em `flags`), o mesmo
 * mecanismo já usado por `voice-of-the-world.js` pra "Voz do Mundo" — sem precisar de nenhum
 * socket customizado, a replicação entre clientes já vem de graça do próprio `ChatMessage.create`.
 * O card fica escondido do log de chat padrão por `renderChatMessage` em nihility-rpg-system.js;
 * o PAD lê direto de `game.messages`, independente do DOM do log.
 *
 * Grupos precisam de uma entidade PERSISTIDA separada das mensagens (uma conversa vazia recém-
 * criada, ou a lista de membros, não dá pra derivar só olhando mensagens já enviadas) — mesmo
 * padrão de `pad-library.js`: um `JournalEntry` por grupo num Compêndio de Mundo oculto, dados só
 * em `flags`, `ownership` sincronizada com os membros atuais.
 *
 * Mestre é sempre incluído no whisper de toda mensagem, direta ou de grupo, independente de sua
 * persona atual constar como membro — "membro invisível" de qualquer conversa (mesma convenção de
 * privacidade já estabelecida em `voice-of-the-world.js`, ver docs/claude/pad.md).
 */
import { SYSTEM_ID, NIHILITY, sceneActorCandidates } from "../core/config.js";
import { findCrewedShipsForActor } from "./pad-crew.js";
import { announceVoiceOfTheWorld } from "../core/voice-of-the-world.js";
import { escapeHtml } from "../helpers/html.js";

const GROUPS_PACK_COLLECTION = `world.${NIHILITY.COMPENDIUM.padGroups.key}`;

function getGroupsPack() {
  return game.packs.get(GROUPS_PACK_COLLECTION) ?? null;
}

function gmUserIds() {
  return game.users.filter(u => u.isGM).map(u => u.id);
}

function owningUserIds(actor) {
  return game.users.filter(u => !u.isGM && actor.testUserPermission(u, "OWNER")).map(u => u.id);
}

/** Chave de thread determinística pra uma conversa direta — os dois lados chegam na mesma sem tabela de lookup. */
export function directThreadId(uuidA, uuidB) {
  return [uuidA, uuidB].sort().join("::");
}

/* ---------- Envio ---------- */

async function createPadMessage({ threadId, senderActorUuid, senderName, recipientActorUuids, groupId, conversationType, body, whisper }) {
  await ChatMessage.create({
    content: `<div class="pad-chat-card"><strong>${escapeHtml(senderName)}</strong>: ${escapeHtml(body)}</div>`,
    whisper,
    speaker: ChatMessage.getSpeaker({ actor: fromUuidSync(senderActorUuid) }),
    flags: {
      [SYSTEM_ID]: {
        padMessage: {
          id: foundry.utils.randomID(),
          threadId,
          senderActorUuid,
          senderName,
          recipientActorUuids,
          groupId,
          conversationType,
          body,
          createdAt: Date.now()
        }
      }
    }
  });
}

export async function sendDirectMessage(senderActor, recipientActor, body) {
  const whisper = Array.from(new Set([...gmUserIds(), ...owningUserIds(senderActor), ...owningUserIds(recipientActor)]));
  await createPadMessage({
    threadId: directThreadId(senderActor.uuid, recipientActor.uuid),
    senderActorUuid: senderActor.uuid,
    senderName: senderActor.name,
    recipientActorUuids: [recipientActor.uuid],
    groupId: null,
    conversationType: "direct",
    body,
    whisper
  });
}

export async function sendGroupMessage(senderActor, groupId, body) {
  const group = await getGroup(groupId);
  if (!group) return false;
  const memberActors = group.memberActorUuids.map(uuid => fromUuidSync(uuid)).filter(Boolean);
  const whisper = Array.from(new Set([...gmUserIds(), ...memberActors.flatMap(owningUserIds)]));
  await createPadMessage({
    threadId: groupId,
    senderActorUuid: senderActor.uuid,
    senderName: senderActor.name,
    recipientActorUuids: group.memberActorUuids,
    groupId,
    conversationType: "group",
    body,
    whisper
  });
}

/* ---------- Não lidas ---------- */

/**
 * Marca de leitura por conversa, guardada no próprio Ator (`{threadId: timestamp}`).
 *
 * Fica no Ator e não numa setting de usuário porque a leitura é do PERSONAGEM: o Mestre trocando
 * de persona no PAD vê o estado de não-lidas daquela persona, não o dele. E como o jogador é dono
 * do próprio Ator, a escrita nunca esbarra em permissão.
 */
function lastReadMap(actor) {
  return actor.getFlag(SYSTEM_ID, "padLastRead") ?? {};
}

/**
 * O threadId tem pontos ("Actor.X::Actor.Y") e o Foundry expande chave com ponto em objeto aninhado:
 * a leitura nunca achava o valor e cada render regravava o flag, num loop de renderização do PAD.
 */
function readKey(threadId) {
  return String(threadId).replaceAll(".", "~");
}

/** Quantas mensagens desta conversa chegaram depois da última leitura — as próprias nunca contam. */
export function getUnreadCount(actor, threadId) {
  const since = Number(lastReadMap(actor)[readKey(threadId)]) || 0;
  return getThreadMessages(threadId).filter(m => m.createdAt > since && m.senderActorUuid !== actor.uuid).length;
}

/** Total de não lidas em todas as conversas deste Ator — é o número do badge no botão do PAD. */
export async function getTotalUnread(actor) {
  const threads = await getRecentThreadsFor(actor);
  return threads.reduce((sum, thread) => sum + getUnreadCount(actor, thread.threadId), 0);
}

/** Zera a contagem de uma conversa. Chamado ao abrir a conversa no PAD. */
export async function markThreadRead(actor, threadId) {
  if (!threadId) return;
  const current = lastReadMap(actor);
  // Não grava se nada mudaria — abrir a mesma conversa duas vezes não deve gerar update.
  if (getUnreadCount(actor, threadId) === 0 && current[readKey(threadId)]) return;
  await actor.setFlag(SYSTEM_ID, "padLastRead", { ...current, [readKey(threadId)]: Date.now() });
}

/**
 * Uma janela do PAD deste usuário está com ESTA conversa aberta agora?
 *
 * Lê as instâncias de aplicação abertas pelo id (`nihility-pad-<actorId>`, ver o construtor em
 * apps/nihility-pad.js) em vez de importar a classe — importar criaria um ciclo, já que o PAD
 * importa este módulo. O acoplamento é pelo formato do id, e está documentado dos dois lados.
 */
function isThreadOpenFor(actorUuid, threadId) {
  for (const [id, app] of foundry.applications.instances ?? []) {
    if (!id.startsWith("nihility-pad-") || !app.rendered) continue;
    if (app.actor?.uuid !== actorUuid) continue;

    const open = app.activeThread;
    if (!open) continue;
    const openId = open.type === "group" ? open.groupId : directThreadId(actorUuid, open.actorUuid);
    if (openId === threadId) return true;
  }
  return false;
}

/**
 * Avisa pela Voz do Mundo que chegou mensagem — **só se a conversa não estiver aberta na tela**.
 *
 * Roda no cliente de QUEM RECEBE, não de quem envia: só o destinatário sabe o que está olhando.
 * Por isso o aviso não é criado junto com a mensagem; ele nasce aqui, no hook `createChatMessage`,
 * e é sussurrado apenas pra este usuário (cada cliente cria o próprio, então ninguém recebe o
 * aviso de outra pessoa).
 *
 * O card da mensagem em si fica fora do log de chat (ver o hook de render em
 * nihility-rpg-system.js), então sem este aviso um jogador só descobriria a mensagem abrindo o
 * PAD por conta própria.
 * @param {ChatMessage} message
 */
export async function notifyIncomingPadMessage(message) {
  const pm = message.getFlag(SYSTEM_ID, "padMessage");
  if (!pm) return;

  const sender = fromUuidSync(pm.senderActorUuid);
  if (!sender) return;

  // Personas deste usuário que são destinatárias desta mensagem. O Mestre só entra pela persona
  // que ele tem aberta no PAD — senão receberia aviso de toda mensagem do mundo, já que é dono
  // de tudo.
  const mine = (pm.recipientActorUuids ?? [])
    .filter(uuid => uuid !== pm.senderActorUuid)
    .map(uuid => fromUuidSync(uuid))
    .filter(actor => {
      if (!actor) return false;
      if (game.user.isGM) {
        return Array.from(foundry.applications.instances ?? [])
          .some(([id, app]) => id.startsWith("nihility-pad-") && app.rendered && app.actor?.uuid === actor.uuid);
      }
      return actor.testUserPermission(game.user, "OWNER");
    });

  // Conversa aberta = o usuário já está vendo a mensagem chegar. Nada a avisar.
  const unread = mine.filter(actor => !isThreadOpenFor(actor.uuid, pm.threadId));
  if (!unread.length) return;

  const escopo = pm.conversationType === "group" ? " em um grupo" : "";
  await announceVoiceOfTheWorld(sender, {
    kind: "pad-message",
    title: "PAD — Mensagem nova",
    body: `${pm.senderName} mandou uma mensagem${escopo} para ${unread.map(a => a.name).join(", ")}.`,
    whisper: [game.user.id]
  });
}

/* ---------- Leitura ---------- */

export function getThreadMessages(threadId) {
  return game.messages.contents
    .map(m => m.getFlag(SYSTEM_ID, "padMessage"))
    .filter(pm => pm?.threadId === threadId)
    .sort((a, b) => a.createdAt - b.createdAt);
}

/** Conversas diretas (a partir de mensagens já trocadas) + Grupos (mesmo sem mensagem ainda) que envolvem este Ator, mais recente primeiro. */
export async function getRecentThreadsFor(actor) {
  const directByThread = new Map();
  for (const m of game.messages.contents) {
    const pm = m.getFlag(SYSTEM_ID, "padMessage");
    if (!pm || pm.conversationType !== "direct") continue;
    const isSender = pm.senderActorUuid === actor.uuid;
    if (!isSender && !pm.recipientActorUuids.includes(actor.uuid)) continue;
    const existing = directByThread.get(pm.threadId);
    if (existing && existing.lastMessage.createdAt >= pm.createdAt) continue;
    directByThread.set(pm.threadId, {
      threadId: pm.threadId,
      conversationType: "direct",
      otherActorUuid: isSender ? pm.recipientActorUuids[0] : pm.senderActorUuid,
      lastMessage: pm
    });
  }

  const groups = await getGroupsFor(actor);
  const groupThreads = groups.map(group => {
    const lastMessage = getThreadMessages(group.groupId).at(-1) ?? null;
    return { threadId: group.groupId, conversationType: "group", groupId: group.groupId, groupName: group.groupName, lastMessage };
  });

  return [...directByThread.values(), ...groupThreads]
    .sort((a, b) => (b.lastMessage?.createdAt ?? 0) - (a.lastMessage?.createdAt ?? 0));
}

/**
 * Contatos disponíveis pro Ator iniciar uma conversa direta ou compor um grupo: todo PJ visível
 * (`LIMITED`+) mais sempre os tripulantes das Naves atuais (mesmo que a visibilidade padrão não
 * cubra — tripulante deveria sempre ser alcançável), mais NPCs só quando quem está operando o
 * PAD é o Mestre (`includeNpcs`, ver seletor de persona em nihility-pad.js) — jogador comum nunca
 * vê NPC "de graça" na lista. `getSavedContacts` entra por cima de tudo isso: um contato salvo
 * (via `shareContactWithScene`/`addSavedContact`) sempre aparece, mesmo um NPC que um jogador
 * comum não veria pela regra padrão — é assim que o "compartilhar contato" fura essa regra de
 * propósito.
 */
export function getContactsFor(actor, { includeNpcs = game.user.isGM } = {}) {
  const pcs = game.actors.filter(a =>
    a.type === "character" && a.system.isPlayerCharacter === true &&
    a.id !== actor.id && a.testUserPermission(game.user, "LIMITED")
  );
  // PJ de outro jogador que está na cena atual (Token visível) também conta como "visível",
  // mesmo sem a permissão de Limitado na ficha dele.
  const onScene = new Set((canvas?.scene?.tokens ?? []).filter(t => !t.hidden).map(t => t.actorId));
  const scenePcs = game.actors.filter(a =>
    a.type === "character" && a.system.isPlayerCharacter === true && a.id !== actor.id && onScene.has(a.id)
  );
  const crewmates = findCrewedShipsForActor(actor)
    .flatMap(ship => ship.system.crewActors.map(entry => entry.actor))
    .filter(a => a.id !== actor.id);
  const npcs = includeNpcs
    ? game.actors.filter(a => a.type === "character" && a.system.isPlayerCharacter === false && a.id !== actor.id)
    : [];
  const saved = getSavedContacts(actor).map(uuid => fromUuidSync(uuid)).filter(a => a && a.id !== actor.id);

  const seen = new Set();
  return [...pcs, ...scenePcs, ...crewmates, ...npcs, ...saved].filter(a => {
    if (seen.has(a.id)) return false;
    seen.add(a.id);
    return true;
  });
}

/* ---------- Contatos salvos (flag no Actor, mesmo padrão da Biblioteca Pessoal) ---------- */

export function getSavedContacts(actor) {
  return actor.getFlag(SYSTEM_ID, "padContacts") ?? [];
}

export async function addSavedContact(actor, contactActorUuid) {
  const current = getSavedContacts(actor);
  if (current.includes(contactActorUuid)) return;
  await actor.setFlag(SYSTEM_ID, "padContacts", [...current, contactActorUuid]);
}

export async function removeSavedContact(actor, contactActorUuid) {
  await actor.setFlag(SYSTEM_ID, "padContacts", getSavedContacts(actor).filter(uuid => uuid !== contactActorUuid));
}

/* ---------- Compartilhar contato com a cena atual ---------- */

/**
 * Compartilha o contato da persona atual com todo Personagem (PJ ou NPC) que tiver Token na cena
 * atual — `permission:"NONE"` em `sceneActorCandidates` de propósito: quem compartilha não
 * precisa ter permissão de OBSERVER sobre quem recebe, só precisa que ambos estejam na mesma
 * cena. Cada destinatário decide se adiciona (ver `getPendingContactShares`/`addSavedContact`) —
 * não é automático, senão um jogador não teria como recusar um contato indesejado.
 */
export async function shareContactWithScene(senderActor) {
  const recipients = sceneActorCandidates({ types: ["character"], exclude: senderActor, permission: "NONE" });
  if (!recipients.length) {
    ui.notifications.warn("Nenhum outro Personagem na cena atual pra compartilhar o contato.");
    return false;
  }

  const whisper = Array.from(new Set([...gmUserIds(), ...owningUserIds(senderActor), ...recipients.flatMap(owningUserIds)]));
  await ChatMessage.create({
    content: `<div class="pad-chat-card">${escapeHtml(senderActor.name)} compartilhou o contato com a cena.</div>`,
    whisper,
    speaker: ChatMessage.getSpeaker({ actor: senderActor }),
    flags: {
      [SYSTEM_ID]: {
        padContactShare: {
          id: foundry.utils.randomID(),
          senderActorUuid: senderActor.uuid,
          senderName: senderActor.name,
          senderImg: senderActor.img,
          recipientActorUuids: recipients.map(a => a.uuid),
          createdAt: Date.now()
        }
      }
    }
  });
  return true;
}

/** Compartilhamentos de contato recebidos por este Ator que ainda não foram adicionados aos contatos salvos. */
export function getPendingContactShares(actor) {
  const saved = new Set(getSavedContacts(actor));
  const seenSenders = new Set();
  const pending = [];
  for (const m of game.messages.contents) {
    const share = m.getFlag(SYSTEM_ID, "padContactShare");
    if (!share || share.senderActorUuid === actor.uuid) continue;
    if (!share.recipientActorUuids.includes(actor.uuid)) continue;
    if (saved.has(share.senderActorUuid) || seenSenders.has(share.senderActorUuid)) continue;
    seenSenders.add(share.senderActorUuid);
    pending.push(share);
  }
  return pending.sort((a, b) => b.createdAt - a.createdAt);
}

/* ---------- Grupos (JournalEntry num Compêndio de Mundo oculto + ownership por documento) ---------- */

function groupOwnershipMap(memberActorUuids) {
  const ownership = { default: CONST.DOCUMENT_OWNERSHIP_LEVELS.NONE };
  for (const uuid of memberActorUuids) {
    const actor = fromUuidSync(uuid);
    if (!actor) continue;
    for (const userId of owningUserIds(actor)) ownership[userId] = CONST.DOCUMENT_OWNERSHIP_LEVELS.OWNER;
  }
  return ownership;
}

async function findGroupDocument(groupId) {
  const pack = getGroupsPack();
  if (!pack) return null;
  const index = await pack.getIndex({ fields: ["flags"] });
  const entry = index.find(e => e.flags?.[SYSTEM_ID]?.group?.groupId === groupId);
  return entry ? pack.getDocument(entry._id) : null;
}

export async function getGroup(groupId) {
  const doc = await findGroupDocument(groupId);
  return doc?.getFlag(SYSTEM_ID, "group") ?? null;
}

/** Nave/Veículo NÃO participa de grupo — grupos são só entre Personagens (PJ ou NPC). */
export async function createGroup({ name, memberActorUuids, creatorActor }) {
  const pack = getGroupsPack();
  if (!pack) return null;

  const groupId = foundry.utils.randomID();
  const memberSet = Array.from(new Set([...memberActorUuids, creatorActor.uuid]));
  const [doc] = await pack.documentClass.createDocuments([{
    name: `Grupo — ${name}`,
    ownership: groupOwnershipMap(memberSet),
    flags: {
      [SYSTEM_ID]: {
        group: { groupId, groupName: name, memberActorUuids: memberSet, createdByActorUuid: creatorActor.uuid, createdAt: Date.now() }
      }
    }
  }], { pack: pack.collection });

  return doc?.getFlag(SYSTEM_ID, "group") ?? null;
}

export async function addGroupMember(groupId, actorUuid) {
  const doc = await findGroupDocument(groupId);
  if (!doc) return;
  const group = doc.getFlag(SYSTEM_ID, "group");
  if (group.memberActorUuids.includes(actorUuid)) return;
  const memberActorUuids = [...group.memberActorUuids, actorUuid];
  await doc.update({ [`flags.${SYSTEM_ID}.group.memberActorUuids`]: memberActorUuids, ownership: groupOwnershipMap(memberActorUuids) });
}

export async function removeGroupMember(groupId, actorUuid) {
  const doc = await findGroupDocument(groupId);
  if (!doc) return;
  const group = doc.getFlag(SYSTEM_ID, "group");
  const memberActorUuids = group.memberActorUuids.filter(uuid => uuid !== actorUuid);
  await doc.update({ [`flags.${SYSTEM_ID}.group.memberActorUuids`]: memberActorUuids, ownership: groupOwnershipMap(memberActorUuids) });
}

export async function renameGroup(groupId, name) {
  const doc = await findGroupDocument(groupId);
  if (!doc) return;
  await doc.update({ name: `Grupo — ${name}`, [`flags.${SYSTEM_ID}.group.groupName`]: name });
}

export async function getGroupsFor(actor) {
  const pack = getGroupsPack();
  if (!pack) return [];
  const index = await pack.getIndex({ fields: ["flags"] });
  return index
    .map(e => e.flags?.[SYSTEM_ID]?.group)
    .filter(group => group && group.memberActorUuids.includes(actor.uuid));
}
