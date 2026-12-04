/**
 * A janela dos minigames da Invasão (lote 1: Sequência; lote 2: Circuito, Senha e Rastreio na MESMA casca). Só desenha
 * e repassa os cliques: as regras de cada jogo e a conferência de cada jogada são puras (invasion/*-rules.js, hospedadas
 * por invasion/minigames.js). Roda NO CLIENTE de quem invade, com relógio real (`performance.now`): acabou o tempo ou as
 * tentativas, ou fechou a janela (Esc), é falha.
 *
 * `onTick(segundosRestantes)` é chamado a cada segundo inteiro (o texto sobre o Token); `onFinish(resultado)` uma vez,
 * com `{success, reason: "ok"|"time"|"attempts"|"gaveUp", timeLeft, attemptsUsed, minigame}`.
 */
import { SYSTEM_ID } from "../core/config.js";
import { clockText, DEFENSE_NAMES } from "../invasion/invasion-rules.js";
import { activeLine } from "../invasion/sequence-rules.js";
import { N, E, S, W, tileMask, flow } from "../invasion/circuit-rules.js";
import { currentZone, signalAt } from "../invasion/trace-rules.js";
import { playMove, gameProgress, resultAttempts, gameCopy } from "../invasion/minigames.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

/** O desenho (SVG) de uma peça do Circuito: um fio do centro até cada abertura. */
function tileSvg(mask, powered, skin = "tech") {
  const parts = [];
  if (mask & N) parts.push("M20 20V0");
  if (mask & E) parts.push("M20 20H40");
  if (mask & S) parts.push("M20 20V40");
  if (mask & W) parts.push("M20 20H0");
  // Pele mágica (Canais de mana): fios dourados, e o canal ligado mais claro (sessão 17).
  const color = skin === "magic" ? (powered ? "#fff1c4" : "var(--nihility-gold)") : (powered ? "var(--nihility-ok)" : "var(--nihility-accent)");
  return `<svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true"><path d="${parts.join("")}" stroke="${color}" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/><circle cx="20" cy="20" r="4" fill="${color}"/></svg>`;
}

export class InvasionMinigameApp extends HandlebarsApplicationMixin(ApplicationV2) {
  #startedAt = 0;
  #timer = null;
  #frame = null;
  #lastTick = -1;
  #finished = false;
  #keys = null;

  /**
   * @param {{plan:object, game:object, onTick?:Function, onFinish:Function}} input `game` vem de `createGame` (minigames.js)
   */
  constructor({ plan, game, onTick = null, onFinish }) {
    super({ id: `nihility-invasion-${foundry.utils.randomID(6)}` });
    this.plan = plan;
    this.game = game;
    this.onTick = onTick;
    this.onFinish = onFinish;
  }

  static DEFAULT_OPTIONS = {
    classes: [SYSTEM_ID, "nihility-config-app", "nihility-invasion-app"],
    window: { title: "Invasão", resizable: false, minimizable: false },
    position: { width: 520, height: "auto" },
    actions: {
      pick: InvasionMinigameApp.#onPick,
      restart: InvasionMinigameApp.#onRestart,
      rotate: InvasionMinigameApp.#onRotate,
      guess: InvasionMinigameApp.#onGuess,
      bracket: InvasionMinigameApp.#onBracket,
      lock: InvasionMinigameApp.#onLock,
      giveUp: InvasionMinigameApp.#onGiveUp
    }
  };

  static PARTS = {
    body: { template: `systems/${SYSTEM_ID}/templates/apps/invasion-minigame.hbs` }
  };

  get title() {
    return `${this.plan.version === "magic" ? "Quebrando" : "Invadindo"}: ${this.plan.targetName}`;
  }

  /** Segundos que faltam, pelo relógio real. */
  #secondsLeft() {
    if (!this.#startedAt) return this.plan.difficulty.seconds;
    return Math.max(0, this.plan.difficulty.seconds - (performance.now() - this.#startedAt) / 1000);
  }

  /** Segundos desde que a janela abriu (o relógio do Rastreio). */
  #elapsed() {
    return this.#startedAt ? (performance.now() - this.#startedAt) / 1000 : 0;
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const { game, plan } = this;
    const { puzzle, state } = game;
    const progress = gameProgress(game);
    const copy = gameCopy(game.id, game.skin);
    context.gameId = game.id;
    context.isSequence = game.id === "sequence";
    context.isCircuit = game.id === "circuit";
    context.isPassword = game.id === "password";
    context.isTrace = game.id === "trace";
    context.skin = game.skin;
    context.gameName = copy.name;
    context.timeText = clockText(this.#secondsLeft());
    context.attemptsText = `${copy.counter} ${progress.left}/${progress.max}`;
    context.attemptsTitle = {
      sequence: "Cada erro, beco sem saída ou recomeço gasta uma tentativa",
      circuit: "Cada giro de peça gasta um giro",
      password: "Cada chute errado gasta um chute (o que acerta não gasta)",
      trace: "Cada trava fora da faixa gasta uma tentativa"
    }[game.id];
    context.canRestart = false;
    context.lastNote = "";
    const notes = {
      sequence: { wrong: "Código errado: tentativa perdida.", deadend: "Beco sem saída: tentativa perdida.", restart: "Recomeçou: tentativa perdida." },
      password: {
        wrong: "Chute errado: veja a semelhança no histórico. Nada some sozinho.",
        removed: "O par apagou uma palavra errada.",
        restored: "O par devolveu um chute.",
        empty: "O par não tinha mais nenhuma palavra errada para apagar."
      },
      trace: { miss: "Fora da faixa: a sequência zerou e uma tentativa foi perdida.", hit: "Dentro da faixa!" }
    };
    context.lastNote = notes[game.id]?.[state.last] ?? "";

    if (game.id === "sequence") {
      const line = activeLine(state.picks);
      const used = new Set(state.picks.map(p => `${p.r},${p.c}`));
      const lastPick = state.picks.at(-1);
      context.size = puzzle.size;
      context.sequence = puzzle.sequence.map((code, i) => ({ code, done: i < state.picks.length, next: i === state.picks.length }));
      context.rows = puzzle.grid.map((row, r) => ({
        cells: row.map((code, c) => ({
          r,
          c,
          code,
          used: used.has(`${r},${c}`),
          pick: lastPick?.r === r && lastPick?.c === c,
          line: line.axis === "row" ? r === line.index : c === line.index
        }))
      }));
      context.sequenceLabel = puzzle.skin === "magic" ? "Runas do selo" : "Sequência pedida";
      context.lineHint = line.axis === "row" ? `linha ${line.index + 1}` : `coluna ${line.index + 1}`;
      context.canRestart = state.picks.length > 0 && state.status === "playing";
    } else if (game.id === "circuit") {
      const { powered } = flow(puzzle, state.rots);
      context.cols = puzzle.cols;
      context.circuitRows = puzzle.tiles.map((row, r) => ({
        source: r === puzzle.source,
        sink: r === puzzle.sink,
        cells: row.map((tile, c) => {
          const lit = powered.has(`${r},${c}`);
          return { r, c, lit, svg: tileSvg(tileMask(tile, state.rots[r][c]), lit, puzzle.skin) };
        })
      }));
      context.sourceLabel = puzzle.skin === "magic" ? "Fonte" : "Entrada";
      context.sinkLabel = puzzle.skin === "magic" ? "selo" : "saída";
    } else if (game.id === "password") {
      const playing = state.status === "playing";
      const guessedAt = new Map(state.guesses.map(g => [g.index, g.hits]));
      const len = puzzle.length;
      context.guessed = state.guesses.map(g => ({ code: puzzle.shown[g.index], hits: g.hits, text: `${g.hits} de ${len} letras certas` }));
      context.blank = "·".repeat(len);
      context.termLines = puzzle.lines.map(parts => parts.map(part => {
        if (part.k === "word") {
          const removed = state.removed.includes(part.w);
          const hits = guessedAt.get(part.w);
          return {
            word: true,
            index: part.w,
            text: removed ? ".".repeat(len) : puzzle.shown[part.w],
            removed,
            guessed: hits !== undefined,
            title: hits !== undefined ? `Chutada: ${hits} de ${len} letras certas` : removed ? "Apagada por um par de colchetes" : "Chutar esta palavra",
            live: playing && !removed && hits === undefined
          };
        }
        if (part.k === "pair") {
          const used = state.used.includes(part.id);
          return { pair: true, id: part.id, text: `${part.open}${part.text}${part.close}`, used, live: playing && !used, title: used ? "Par já usado" : "Par de colchetes: um bônus (uma vez)" };
        }
        return { junk: true, text: part.text };
      }));
      context.pairsLeft = puzzle.pairs.filter(p => !state.used.includes(p.id)).length;
    } else if (game.id === "trace") {
      const zone = currentZone(puzzle, state);
      context.zoneLeft = (zone.lo * 100).toFixed(1);
      context.zoneWidth = (puzzle.zoneWidth * 100).toFixed(1);
      context.cursorLeft = (signalAt(this.#elapsed(), puzzle.speed) * 100).toFixed(1);
      context.hitsText = `acertos ${state.streak}/${puzzle.hits}`;
      context.traceLabel = puzzle.skin === "magic" ? "Fio de mana" : "Sinal";
    }

    const d = plan.difficulty;
    const parts = [
      `${DEFENSE_NAMES[plan.version]} ${d.defense} contra Skill Nv ${d.level}: ${d.seconds} s, ${d.attempts} tentativa(s) (${d.label}).`
    ];
    if (plan.version === "magic" && d.bonusSeconds > 0) parts.push(`Manipulação de Mana: +${d.bonusSeconds} s.`);
    context.hint = parts.join(" ");
    context.help = copy.help;
    return context;
  }

  _onFirstRender(context, options) {
    super._onFirstRender?.(context, options);
    this.#startedAt = performance.now();
    this.#timer = setInterval(() => this.#tick(), 250);
    this.#tick();
    if (this.game.id === "trace") {
      // Espaço trava o sinal (o clique no botão também); o keyup é barrado para o botão focado não travar duas vezes
      this.#keys = {
        down: event => {
          if (event.code !== "Space" || this.#finished) return;
          event.preventDefault();
          if (!event.repeat) this.#lock();
        },
        up: event => {
          if (event.code === "Space" && !this.#finished) event.preventDefault();
        }
      };
      document.addEventListener("keydown", this.#keys.down, true);
      document.addEventListener("keyup", this.#keys.up, true);
      const loop = () => {
        if (this.#finished) return;
        const cursor = this.element?.querySelector(".inv-cursor");
        if (cursor) cursor.style.left = `${(signalAt(this.#elapsed(), this.game.puzzle.speed) * 100).toFixed(1)}%`;
        this.#frame = requestAnimationFrame(loop);
      };
      this.#frame = requestAnimationFrame(loop);
    }
  }

  /** Atualiza o relógio sem redesenhar o jogo; acaba sozinho quando o tempo zera. */
  #tick() {
    if (this.#finished) return;
    const left = this.#secondsLeft();
    const whole = Math.ceil(left);
    const el = this.element?.querySelector(".inv-time");
    if (el) {
      el.textContent = clockText(left);
      el.classList.toggle("is-low", left <= 8);
    }
    if (whole !== this.#lastTick) {
      this.#lastTick = whole;
      try {
        this.onTick?.(whole);
      } catch (err) {
        console.warn(`${SYSTEM_ID} | Invasão: o aviso do relógio falhou.`, err);
      }
    }
    if (left <= 0) this.#finish(false, "time");
  }

  #stopLoops() {
    clearInterval(this.#timer);
    this.#timer = null;
    if (this.#frame) cancelAnimationFrame(this.#frame);
    this.#frame = null;
    if (this.#keys) {
      document.removeEventListener("keydown", this.#keys.down, true);
      document.removeEventListener("keyup", this.#keys.up, true);
      this.#keys = null;
    }
  }

  /** Fecha a partida uma vez só: guarda o resultado, para o relógio e fecha a janela. */
  #finish(success, reason) {
    if (this.#finished) return;
    this.#finished = true;
    this.#stopLoops();
    const result = {
      success,
      reason: success ? "ok" : reason,
      timeLeft: success ? Math.round(this.#secondsLeft()) : 0,
      attemptsUsed: resultAttempts(this.game, this.plan.difficulty.attempts),
      minigame: this.game.id
    };
    try {
      this.onFinish(result);
    } finally {
      this.close({ animate: false });
    }
  }

  /** Fechar a janela (Esc, X) sem terminar é desistir. */
  async close(options = {}) {
    if (!this.#finished) this.#finish(false, "gaveUp");
    return super.close(options);
  }

  _onClose(options) {
    super._onClose?.(options);
    this.#stopLoops();
  }

  /** Aplica uma jogada e fecha ou redesenha. */
  #move(move) {
    if (this.#finished) return;
    this.game = playMove(this.game, move);
    const { status } = gameProgress(this.game);
    if (status === "won") return this.#finish(true, "ok");
    if (status === "lost") return this.#finish(false, "attempts");
    this.render();
  }

  #lock() {
    this.#move({ type: "lock", t: this.#elapsed() });
  }

  static #onPick(event, target) {
    event.preventDefault();
    this.#move({ type: "pick", r: Number(target.dataset.r), c: Number(target.dataset.c) });
  }

  static #onRestart(event) {
    event.preventDefault();
    this.#move({ type: "restart" });
  }

  static #onRotate(event, target) {
    event.preventDefault();
    this.#move({ type: "rotate", r: Number(target.dataset.r), c: Number(target.dataset.c) });
  }

  static #onGuess(event, target) {
    event.preventDefault();
    this.#move({ type: "guess", index: Number(target.dataset.index) });
  }

  static #onBracket(event, target) {
    event.preventDefault();
    this.#move({ type: "bracket", id: Number(target.dataset.id) });
  }

  static #onLock(event) {
    event.preventDefault();
    this.#lock();
  }

  static #onGiveUp(event) {
    event.preventDefault();
    this.#finish(false, "gaveUp");
  }
}
