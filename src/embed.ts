// The desk on its own, inside the phone app (embed/index.html). The app draws every bar, sheet and
// screen itself; this page is the 3D view, the tools' touch handling and the simulator, and it
// talks to the app in messages:
//
//   app → desk   window.bredbord.send({ type: 'load', doc }) and the rest of `ToDesk`
//   desk → app   ReactNativeWebView.postMessage(`pass`, then JSON of `FromDesk`)
//
// Opened in a browser on its own it loads an example, which is how it's tried out without the app.
//
// The website's circuit page (/c/<code>) plays a circuit in it too, as /embed/?play inside a frame:
// run only (see Tools.playOnly), told what to show the same way, and answering its page in
// postMessage.
import { logicLevel } from './engine/sim/chips';
import './embed.css';
import { EXAMPLES } from './app/example';
import { SceneSync } from './app/scene-sync';
import { isMuted, setMuted } from './app/pico/host';
import { Simulation } from './app/simulation';
import { Store } from './app/store';
import { Tools } from './app/tools/tools';
import type { BoardType } from './engine/breadboard';
import { burntParts, burntText, isDead } from './engine/burnt';
import { emptyDoc, WIRE_COLORS, type CircuitDoc, type PartDoc, type WireColor } from './engine/circuit';
import { readDoc } from './engine/document';
import { defaultValue, displayId, PARTS, type LedColor } from './engine/parts';
import { readValue, splitValue, VALUE_EXAMPLE } from './engine/values';
import { LED_COLORS, optionsOf, pinsOf, subtitleOf, valueUnit, type DeskOption, type DeskPins } from './embed-options';
import { burntNews, partRef, supplyRef, wireRef } from './ui/refs';
import type { Problem } from './engine/sim/simulator';
import { PROBE_COLORS } from './view/markers';
import { applyBench, benchOf } from './embed-bench';
import { sketchOf } from './engine/sim/nano';
import { cpuOf, fill, memoryOf, type DeskCpu, type DeskMemory } from './embed-chips';
import { programmable } from './code/programs';
import type { CodeRequest, CodeState } from './code/protocol';
import { CodeSession } from './code/session';
import { formatClock } from './app/clock-text';
import { loadFonts } from './fonts';
import { View } from './view/view';
import { DeskDocs } from './embed-docs';
import { GameScreen } from './embed-game';
import { PageWindow, wifiSays } from './ui/page-window';
import { snapPixels } from './ui/px';
import { NoteLayer } from './ui/notes';
import { aboutPart } from './ui/about';
import { READING_MS } from './ui/card';
import type { InstrumentTile } from './ui/catalogue';
import type { Grid } from './app/tools/copies';
import { deskLines, itemsOf, shownLines, type DeskLine } from './shared/on-desk';

export type ToDesk =
  /**
   * A circuit to put on the desk. `key` comes back in 'loaded'. With `after`, it's a newer version of the
   * one already here, to take only if that hasn't changed since: `after` is the `n` of the last 'doc' the
   * app has saved.
   */
  | { type: 'load'; doc: unknown; key?: number; after?: number }
  /** The app is about to leave the desk: anything not sent yet comes now, and then 'finished'. */
  | { type: 'finish' }
  /** A circuit from a file, put on the desk beside this one (the website's Add from file). */
  | { type: 'add'; doc: unknown; name: string }
  /** One of the built-in examples, by its place in the list; the desk answers with its 'doc'. */
  | { type: 'example'; index: number }
  | { type: 'place'; part: string }
  | { type: 'board'; board: BoardType }
  | { type: 'carry'; what: InstrumentTile }
  | { type: 'probe' }
  /** Note mode: the next tap on a hole starts a note there. */
  | { type: 'note' }
  /** Notes shown or hidden (the circuit page's Notes button). */
  | { type: 'notes'; on: boolean }
  | { type: 'wire' }
  | { type: 'color'; color: WireColor }
  | { type: 'rotate' | 'duplicate' | 'delete' | 'deselect' | 'cancel' | 'undo' | 'redo' | 'power' | 'fit' }
  /** What's selected copied and taken off; and what was copied last, put on the finger to put down. */
  | { type: 'cut' | 'paste' }
  /** One of the numbers of `copies` in the last 'state': how many go down, or how far apart. */
  | { type: 'copies'; which: keyof Grid; n: number }
  /** What's on the desk, listed: what fits `query`, or all of it for ''. Kept up to date with 'list' until null. */
  | { type: 'list'; query: string | null }
  /** One of `lines` from the last 'list' tapped: it's selected, and gone to if it's out of sight. */
  | { type: 'pick'; index: number }
  /** Pause or carry on, run on to the next change while paused, and how fast circuit time runs (1 is real time). */
  | { type: 'pause' | 'step' }
  /** Select several: drags on the desk draw a box instead of moving the view. */
  | { type: 'select'; on: boolean }
  /** One of `problems` from the last 'state' tapped: what it's about gets selected. */
  | { type: 'problem'; index: number }
  | { type: 'speed'; scale: number }
  /** Probe traces wanted (the app's Probes panel is open), over the last `span` seconds of circuit time; or not. */
  | { type: 'traces'; on: boolean; span?: number }
  /** Headphones on this probe (a lane's `id`), or off. */
  | { type: 'listen'; id: string | null }
  /** The selected memory chip's hex view from this address. */
  | { type: 'memoryFrom'; from: number }
  /** Fills the selected EEPROM: erased (preset null) or with ready-made contents (an index into `memory.presets`). */
  | { type: 'fill'; preset: number | null }
  /**
   * The Code editor (embed/code.html, shown by the app over the desk) opened on the selected part, or
   * closed. While it's open the desk sends 'code' whenever what it shows changes, and the app hands the
   * editor's requests on.
   */
  | { type: 'codeOpen'; on: boolean }
  | { type: 'code'; request: CodeRequest }
  /** Turns the selected potentiometer's knob, 0–1000. */
  | { type: 'knob'; value: number }
  /** A key (a `KeyboardEvent.code`, "ArrowUp") going down or up, for the selected Pico or its screen. */
  | { type: 'key'; key: string; down: boolean }
  /**
   * The game screen: what the selected Pico (or the one driving the selected screen) draws, as big as
   * fits above the app's `bottom` pixels, over the desk. Off goes back to the desk.
   */
  | { type: 'game'; on: boolean; bottom?: number }
  /** The web page the selected board serves, over the lower part of the desk; or closed. */
  | { type: 'page'; on: boolean }
  | { type: 'top'; on: boolean }
  /** Only the view moves (framing the circuit's picture): taps pan and turn, nothing is picked up. */
  | { type: 'look'; on: boolean }
  /**
   * A picture of the circuit: `top` (the default) from straight above with the boards framed, whatever
   * the camera is looking at; `current` the view as it is now (a picture the person framed themselves).
   */
  | { type: 'picture'; view?: 'top' | 'current' }
  /** A choice made in the sheet, from the `options` of the last 'state'. */
  | { type: 'option'; id: DeskOption['id']; value: string }
  /** A pin of the selected part tapped in the app's diagram (its index, pin 1 is 0): its hole lights up. null lets go. */
  | { type: 'pin'; index: number | null }
  /** A card over the desk is moving (on) or at rest again: the desk isn't drawn while one moves. */
  | { type: 'hush'; on: boolean }
  /** The app's settings that the desk carries out. */
  | {
      type: 'settings';
      graphics: 'high' | 'low';
      magnifier: boolean;
      pinNames: boolean;
      hideWires?: boolean;
      /** Boards and instruments line up with each other when put down. */
      snapping?: boolean;
      /** How wires are laid out: side by side in bundles (tidy, the default) or each on its own (classic). */
      wires?: 'tidy' | 'classic';
      /** Nothing on the desk makes a sound. */
      muted?: boolean;
      /** Whether parts can burn out, in circuits that have it on (`burns`), and whether time stops when one does. */
      burnOut?: boolean;
      pauseOnBurn?: boolean;
    }
  /** Has parts burn out in the circuit on the desk, or not; and in new ones. */
  | { type: 'burns'; on: boolean };

export type FromDesk =
  | { type: 'ready' }
  /** The circuit as it is now, a moment after it changed, the `n`th one sent. */
  | { type: 'doc'; doc: CircuitDoc; n: number }
  | {
      type: 'state';
      /** What's selected: its title, reference ("U3") and a line about it ("Timer"), or how many things. */
      selection: { title: string; count: number; ref?: string; sub?: string; rotate: boolean } | null;
      /** What's being put down, in the desk's words ('' when nothing is). */
      task: string;
      wire: boolean;
      color: WireColor;
      on: boolean;
      canUndo: boolean;
      canRedo: boolean;
      top: boolean;
      /** Paused while on; how fast circuit time is asked to run; and whether it can't keep up. */
      paused: boolean;
      scale: number;
      behind: boolean;
      /** A live line about the one selected part (an LED's current, a capacitor's voltage, a pot's knob); '' for none. */
      reading: string;
      /** How many probes are on the desk. */
      probes: number;
      /** How many notes are on the board, whether they're showing, and whether Note is waiting for a hole. */
      notes: number;
      notesShown: boolean;
      note: boolean;
      /** The one selected memory chip's hex view, and a 6502's registers. */
      memory: DeskMemory | null;
      cpu: DeskCpu | null;
      /** What the one selected part runs ("6502 assembly"), if it can be programmed: it gets a Code button. */
      code: string | null;
      /** What `code` opens is a terminal, with no code to it. */
      terminal: boolean;
      /** The one selected potentiometer's knob, 0–1000; null for anything else. */
      knob: number | null;
      /** Settings of the one selected part, to choose from; empty for anything else. */
      options: DeskOption[];
      /** The one selected part's pins, for a diagram; null for anything else. */
      pins: DeskPins | null;
      /** What the one selected part is for, in a few sentences, and its datasheet; null for anything else. */
      about: { text: string; datasheet?: string } | null;
      /** What's wrong with the one selected thing, while the power's on ('' when nothing is). */
      warning: string;
      /** Everything wrong while the power's on: what, and whose it is ("U2, 74LS173"). `burnt`: it needs replacing. */
      problems: { text: string; owner: string; burnt?: true }[];
      /** Whether parts burn out on this desk: with nothing on it yet, whether they will. */
      burns: boolean;
      /** Select several is on. */
      selecting: boolean;
      /** There's something to paste. */
      canPaste: boolean;
      /** How many copies go down with the next tap and how far apart, and how far each number goes; null for none. */
      copies: { grid: Grid; most: Grid } | null;
      /**
       * Set when the one selected part is a Pico that draws on a screen, or that screen, so there's something
       * to show big (game): what its program is called, and the keys it says it takes, for `key`.
       */
      play: { name: string; keys: { code: string; does: string }[] } | null;
      /** Set when the one selected part is a board with WiFi: how it's doing on it, for a card with a button for `page`. */
      wifi: { text: string } | null;
      /** The page is open. */
      page: boolean;
    }
  /**
   * A circuit was opened: its document as it now stands (how the app learns an example's parts). When
   * it's not `whole`, something in it couldn't be read here, and mustn't be lost by saving over it.
   */
  | { type: 'loaded'; doc: CircuitDoc; key?: number; whole: boolean }
  /** The circuit with this key couldn't be opened at all, and why. The desk still has what it had. */
  | { type: 'unopened'; key: number; error: string }
  /** The answer to 'finish'. */
  | { type: 'finished' }
  /** Circuit time since the power went on, as the website's clock shows it, a few times a second while it's on. */
  | { type: 'clock'; text: string }
  /** What the Code editor is to show, while it's open. */
  | { type: 'code'; state: CodeState }
  /**
   * The probes' traces over the last `span` seconds, while the app asks for them. Each lane is `cols`
   * columns, a letter each: h high, l low, m in between, z floating, x both high and low (it switched
   * within the column), '.' nothing yet. `heard` is whether it's being listened to, and what's in the way
   * if it can't be heard.
   */
  | {
      type: 'traces';
      span: number;
      lanes: {
        id: string;
        ref: string;
        color: string;
        reading: string;
        cols: string;
        heard: 'no' | 'yes' | 'slow' | 'muted';
      }[];
    }
  /** What's on the desk, while the app asks for it: a line each, in the order they're shown. */
  | { type: 'list'; lines: Pick<DeskLine, 'section' | 'ref' | 'name' | 'value' | 'problems'>[] }
  /** The circuit just changed by the user's hand; the app may give a light vibration. */
  | { type: 'bump' }
  /** The picture asked for, with which kind it is. */
  | { type: 'picture'; jpeg: string; view: 'top' | 'current' }
  | { type: 'toast'; text: string }
  /** This phone can't keep up with High graphics. Said once. */
  | { type: 'slow' }
  /** Esc pressed in a frame: the page around it may be showing it full window. */
  | { type: 'escape' };

const host = (window as unknown as { ReactNativeWebView?: { postMessage(data: string): void } }).ReactNativeWebView;
/** Played on a circuit's page, in a frame: run only, and the page is who it talks to. */
const playing = new URLSearchParams(location.search).has('play');
const framed = !host && window.parent !== window;
/**
 * Said before every message to the app, which holds the page to the first one it hears: Android gives every frame in
 * the app's web view a line to it, the page a board serves among them, and that page can't know this.
 */
const pass = `~${[...crypto.getRandomValues(new Uint32Array(4))].map((n) => n.toString(36)).join('')}~`;
const send = (json: string): void => {
  if (host) host.postMessage(pass + json);
  else if (framed) window.parent.postMessage(json, location.origin);
};
/** A probe's colour, as its head on the desk. */
const probeColor = (i: number): string => `#${PROBE_COLORS[i % PROBE_COLORS.length].toString(16).padStart(6, '0')}`;

const post = (message: FromDesk): void => send(JSON.stringify(message));

async function start(): Promise<void> {
  snapPixels();
  await loadFonts();
  const canvas = document.querySelector<HTMLCanvasElement>('#viewport')!;
  const view = new View(canvas);
  // A document of its own: the app keeps the circuits, so nothing is saved in this page.
  const store = new Store(emptyDoc());
  const sync = new SceneSync(view, store);
  const sim = new Simulation(store, sync, view);
  const tools = new Tools(view, store, sync, sim, canvas);
  const game = new GameScreen(sim);
  const page = new PageWindow(document.body, sim, true, () => {
    // The circuit stays in view above it.
    view.fit(sync.boardsBox());
    state();
  });
  view.coveredBottom = () => page.height;
  // In the app every press is a finger's, from the first one. Played on a page, it's whatever it is.
  if (playing) tools.playOnly = true;
  else tools.touching = true;
  tools.toast = (text) => post({ type: 'toast', text });
  view.onSlow = () => post({ type: 'slow' });
  sim.onBurn((dead) => tools.toast(burntNews(store.doc, dead, sim.pauseOnBurn)));
  // Notes on the board: read only in the circuit page's player; in the app, typed into on the desk.
  const notes = new NoteLayer(document.body, view, store, sync, playing);
  notes.toast = tools.toast;
  tools.onNoteAdded = (at) => notes.start(at);
  tools.onToggleNotes = () => notes.toggle();
  notes.onHiddenChange = () => state();

  const playOf = (id: string): { name: string; keys: { code: string; does: string }[] } | null => {
    const pico = sim.picoOf(id);
    if (!pico || sim.screenFault(id)) return null;
    const program = sim.picoProgram(pico);
    return { name: program?.name ?? '', keys: program?.keys ?? [] };
  };

  /** The live line for a part: what the website's card shows as its reading. */
  const readingOf = (id: string, kind: string | undefined): string => {
    if (kind === 'pot') return `${Math.round((store.doc.parts.find((p) => p.id === id)?.state ?? 500) / 10)} %`;
    if (!sim.isOn) return '';
    if (kind === 'led') {
      const current = sim.result.leds.get(id)?.current ?? 0;
      return current > 1e-5 ? `${(current * 1000).toFixed(1)} mA` : 'Off';
    }
    if (kind === 'inductor') return `${(Math.abs(sim.result.inductors.get(id) ?? 0) * 1000).toFixed(1)} mA`;
    if (kind === 'capacitor') return `${(sim.result.capacitors.get(id) ?? 0).toFixed(2)} V`;
    if (kind === 'pico' || kind === 'esp32') return sim.boardStatus(id) || 'Starting';
    if (kind === 'tft' || kind === 'amp') {
      const pico = sim.picoOf(id);
      return sim.moduleFaults(id).join('. ') || (pico ? sim.boardStatus(pico) : 'On');
    }
    if (kind === 'module') return sim.moduleSays(id);
    if (kind === 'nano') {
      const mcu = sim.result.mcus.get(id);
      const part = store.doc.parts.find((p) => p.id === id);
      if (part && isDead(part)) return 'Nothing, it’s burnt out';
      if (!mcu) return 'Starting';
      if (mcu.progress === undefined) return 'Running';
      if (mcu.progress >= 1) return 'Done';
      const doing = part && sketchOf(part).usesImage ? 'Programming' : 'Reading';
      return `${doing}, ${Math.floor(mcu.progress * 100)} %`;
    }
    return '';
  };

  // Where each memory chip's hex view starts.
  const memFrom = new Map<string, number>();
  const bench = { store, sim, sync, tools };

  /** What's wrong, while the power's on, as the website's problems button lists it. */
  const problemsNow = () => (sim.isOn ? sim.result.problems : []);
  const ownerOf = ({ partId, wireId }: Problem): string => {
    const doc = store.doc;
    if (wireId && doc.wires.some((x) => x.id === wireId)) return wireRef(doc, wireId);
    const part = partId ? doc.parts.find((x) => x.id === partId) : undefined;
    if (part) {
      const def = PARTS[part.def];
      const what = def?.kind === 'dip' ? def.id : def?.kind === 'led' ? 'LED' : (def?.title ?? part.def);
      return `${partRef(doc, part.id)}, ${what}`;
    }
    if (partId && doc.supplies?.some((x) => x.id === partId)) return `${supplyRef(doc, partId)}, bench supply`;
    return 'The whole circuit';
  };

  /** What's wrong with one thing. What has burnt out in it is so with the power off too. */
  const warningOf = (id: string, part: PartDoc | undefined, problems: readonly Problem[]): string =>
    [
      ...(part?.burnt?.map((b) => burntText(part, b)) ?? []),
      ...problems.filter((p) => p.partId === id && p.gone !== 'burnt').map((p) => p.message),
    ].join('. ');

  let last = '';
  /** A card is moving over the desk in the app (its message hush): nothing is sent till it rests. */
  let hushed = false;
  let hushEnds = 0;
  const hush = (on: boolean): void => {
    hushed = on;
    view.hush(on || game.open);
    sim.setHeld(on);
    if (!on) state();
  };
  // Numbers that change all the time (a reading, a chip's bytes, a CPU's registers) change a few times a
  // second while it runs, as on the site's card: sent with every state, they flicker too fast to read.
  let readings: { key: string; at: number; reading: string; memory: DeskMemory | null; cpu: DeskCpu | null } | null =
    null;
  const state = (): void => {
    if (hushed) return;
    const many = tools.selectionCount;
    const sel = tools.selection;
    const part = sel?.kind === 'part' ? store.doc.parts.find((p) => p.id === sel.id) : undefined;
    // A selected wire's own colour shows on the Colour tool, as on the site.
    const wire = many === 1 && sel?.kind === 'wire' ? store.doc.wires.find((w) => w.id === sel.id) : undefined;
    const other = many === 1 && sel && sel.kind !== 'part' ? benchOf(sel.kind, sel.id, bench) : null;
    const readKey = `${many}|${sel?.kind}|${sel?.id}|${part ? (memFrom.get(part.id) ?? 0) : ''}|${sim.isOn}`;
    const now = performance.now();
    // Sent every 200 ms: a little under the gap, so it changes every other time rather than every third.
    if (!readings || readings.key !== readKey || !sim.isOn || sim.isPaused || now - readings.at >= READING_MS - 30)
      readings = {
        key: readKey,
        at: now,
        reading: many === 1 && part ? readingOf(part.id, PARTS[part.def]?.kind) : (other?.reading ?? ''),
        memory: many === 1 && part ? memoryOf(sim, part, memFrom.get(part.id) ?? 0) : null,
        cpu: many === 1 && part ? cpuOf(sim, part) : null,
      };
    const problems = problemsNow();
    const title =
      many > 1
        ? `${many} things`
        : part
          ? (PARTS[part.def]?.title ?? part.def)
          : sel
            ? sel.kind[0].toUpperCase() + sel.kind.slice(1)
            : '';
    const message: FromDesk = {
      type: 'state',
      selection: many
        ? {
            title,
            count: many,
            rotate: tools.canRotate,
            ...(many === 1 && part ? { ref: partRef(store.doc, part.id), sub: subtitleOf(PARTS[part.def]) } : {}),
            ...(other ? { title: other.title, ref: other.ref || undefined, rotate: other.rotate } : {}),
          }
        : null,
      task: tools.task.replace(/\bClick\b/g, 'Tap').replace(/\bclick\b/g, 'tap'),
      wire: tools.mode === 'wire',
      color: wire?.color ?? tools.wireColor,
      on: sim.isOn,
      canUndo: tools.canUndo,
      canRedo: store.canRedo,
      top: view.is2D,
      paused: sim.isOn && sim.isPaused,
      scale: sim.timeScale,
      behind: sim.behind,
      reading: readings.reading,
      probes: store.doc.probes?.length ?? 0,
      notes: notes.count,
      notesShown: !notes.isHidden,
      note: tools.mode === 'note',
      memory: readings.memory,
      cpu: readings.cpu,
      code: many === 1 && part ? (programmable(part)?.runs({ store, sim, part }) ?? null) : null,
      terminal: many === 1 && !!part && !!programmable(part)?.terminal,
      knob: many === 1 && part && PARTS[part.def]?.kind === 'pot' ? (part.state ?? 500) : null,
      options:
        many === 1
          ? (other?.options ?? optionsOf(part, !!part && sim.isHeld(part.id), burntParts(store.doc).length))
          : [],
      pins: many === 1 && part ? pinsOf(PARTS[part.def]) : null,
      about: many === 1 && part && PARTS[part.def] ? aboutPart(PARTS[part.def]) : null,
      warning: many === 1 && sel ? warningOf(sel.id, part, problems) : '',
      problems: problems.map((p) => ({
        text: p.message,
        owner: ownerOf(p),
        ...(p.gone === 'burnt' ? { burnt: true as const } : {}),
      })),
      burns: sim.canBurn && (sim.burning || !store.doc.parts.length),
      selecting: tools.selecting,
      canPaste: tools.canPaste,
      copies: tools.puttingCopies ? { grid: tools.copying.grid, most: tools.copying.most } : null,
      play: many === 1 && part ? playOf(part.id) : null,
      wifi: many === 1 && part && PARTS[part.def]?.kind === 'esp32' ? { text: wifiSays(sim, part.id) } : null,
      page: page.isOpen,
    };
    const json = JSON.stringify(message);
    if (json === last) return;
    last = json;
    send(json);
  };
  tools.onChange(state);
  // What's on the desk, for the app's list of it.
  let listed: { query: string; lines: DeskLine[]; sent: string } | null = null;
  const list = (): void => {
    if (!listed || hushed) return;
    listed.lines = shownLines(store.doc, deskLines(store.doc), listed.query, problemsNow());
    const lines = listed.lines.map(({ section, ref, name, value, problems }) => ({
      section,
      ref,
      name,
      value,
      problems,
    }));
    const json = JSON.stringify({ type: 'list', lines } satisfies FromDesk);
    if (json !== listed.sent) send((listed.sent = json));
  };
  const code = new CodeSession(store, sim, (shown) => post({ type: 'code', state: shown }));
  // Power, pause and the speed change in the simulation, not only through the tools.
  sim.onChange(state);
  // Probe traces for the app's Probes panel, boiled down to a letter a column so they travel light.
  let tracesOn = false;
  let traceSpan = 1;
  const COLUMNS = 240;
  const letter = (v: number): string => ({ floating: 'z', high: 'h', low: 'l', between: 'm' })[logicLevel(v)];
  const sendTraces = (): void => {
    const now = sim.time;
    const from = now - traceSpan;
    const lanes = (store.doc.probes ?? []).map((p, i) => {
      const trace = sim.traces.get(p.id);
      let cols = '';
      let k = 0;
      const t = trace?.t ?? [];
      const v = trace?.v ?? [];
      // The value going into each column, then every change inside it.
      for (let c = 0; c < COLUMNS; c++) {
        const a = from + (c / COLUMNS) * traceSpan;
        const b = from + ((c + 1) / COLUMNS) * traceSpan;
        while (k < t.length && t[k] <= a) k++;
        if (k === 0 && (!t.length || t[0] > b)) {
          cols += '.';
          continue;
        }
        const seen = new Set<string>();
        if (k > 0) seen.add(letter(v[k - 1]));
        let j = k;
        while (j < t.length && t[j] <= b) seen.add(letter(v[j++]));
        cols += seen.has('h') && seen.has('l') ? 'x' : [...seen][seen.size - 1];
      }
      const last = v.length ? v[v.length - 1] : NaN;
      const reading = !v.length
        ? sim.isOn
          ? 'No voltage'
          : 'Nothing yet'
        : Number.isFinite(last)
          ? `${last.toFixed(2)} V`
          : 'Floating';
      return { id: p.id, ref: `P${i + 1}`, color: probeColor(i), reading, cols, heard: sim.heard(p.id) };
    });
    post({ type: 'traces', span: traceSpan, lanes });
  };
  window.setInterval(() => {
    if (tracesOn && sim.isOn && !sim.isPaused && !hushed) sendTraces();
  }, 150);

  window.setInterval(() => {
    // Readings (a meter's, a supply's, an LED's current) and problems change as it runs; only a change is sent.
    if (tools.selection || sim.isOn) state();
    if (sim.isOn) list();
    code.refresh();
    page.refresh();
  }, 200);
  // The clock's last digits tick by quickly, so it's sent more often: twenty times a second, only when it changed.
  let clock = '';
  window.setInterval(() => {
    if (!sim.isOn || document.hidden || hushed) return;
    const text = formatClock(sim.sincePowerOn);
    if (text === clock) return;
    clock = text;
    post({ type: 'clock', text });
  }, 50);
  view.onCameraChange(state);

  // The app saves what it's sent: the whole circuit, a moment after it last changed.
  const docs = new DeskDocs((n) => post({ type: 'doc', doc: store.doc, n }));
  let loading = false;
  store.subscribe(() => {
    // Loading swaps the whole circuit in as one change that's then wiped from the history: saying so
    // midway would light Undo for a moment. load() sends the state once it's done.
    if (loading) return;
    state();
    list();
    code.refresh();
    // Not for every word typed.
    if (!code.isOpen) post({ type: 'bump' });
    docs.changed();
  });
  document.addEventListener('visibilitychange', () => document.hidden && docs.sendNow());

  /** In the app a circuit opens in 2D, the easiest to work in on a phone. Played on a page, in 3D. */
  const look = (): void => {
    view.set2D(!playing, false);
    view.fit(sync.boardsBox(), false);
  };

  const load = (raw: unknown, key?: number, after?: number): void => {
    // The last words typed in the Code editor go in the circuit first: they're a change too.
    if (code.isOpen) code.open();
    if (after !== undefined && docs.changedSince(after)) return;
    const read = readDoc(raw);
    if ('error' in read) {
      // In the app there's no page to reload.
      const error = host ? read.error.replace('Reload the page to update', 'Update the app to open it') : read.error;
      if (key !== undefined) return post({ type: 'unopened', key, error });
      return post({ type: 'toast', text: `This circuit couldn't be opened (${error})` });
    }
    docs.drop();
    loading = true;
    tools.powerOff();
    tools.dropUnfinished();
    store.replace(read.doc);
    loading = false;
    look();
    state();
    post({ type: 'loaded', doc: store.doc, key, whole: read.whole });
  };

  /** A setting chosen in the app's card, for the one selected part. */
  const applyOption = (id: DeskOption['id'], value: string): void => {
    const sel = tools.selection;
    if (sel && sel.kind !== 'part') return applyBench(sel.kind, sel.id, id, value, bench);
    const part = sel?.kind === 'part' ? store.doc.parts.find((p) => p.id === sel.id) : undefined;
    const def = part && PARTS[part.def];
    if (!part || !def) return;
    const n = Number(value);
    if (id.startsWith('around:')) return sim.setAround(part.id, { [id.slice(7)]: n });
    switch (id) {
      case 'color': {
        const color = LED_COLORS.find((c) => c === value) as LedColor | undefined;
        if (!color) return;
        if (def.kind === 'display') return tools.setDef(displayId(def.common, color));
        return tools.setLedColor(color);
      }
      case 'def':
        return tools.setDef(value);
      case 'size':
      case 'value':
        if (Number.isFinite(n) && n > 0) tools.setValue(n);
        return;
      case 'typed': {
        const unit = valueUnit(def);
        if (!unit) return;
        const now = part.value ?? defaultValue(def) ?? 1;
        const typed = readValue(value, unit, splitValue(now, unit).scale);
        if (typed !== null) return tools.setValue(typed);
        return post({ type: 'toast', text: `Couldn’t read that. Type it like ${VALUE_EXAMPLE[unit]}` });
      }
      case 'held':
        if (value === '1') sim.hold(part.id);
        else sim.unhold(part.id);
        // Held isn't kept in the circuit, so nothing else tells the app it changed.
        return state();
      case 'switch':
        if (def.kind === 'dipswitch') sim.toggleSwitch(part.id, n);
        else if (((part.state ?? 0) & 1) !== n) sim.toggleSwitch(part.id, 0);
        return;
      case 'renew':
        return tools.replaceBurnt(value === 'all' ? undefined : part.id);
      case 'reset':
        return sim.restart(part.id);
      case 'jumper0':
      case 'jumper1':
        return sim.setPowerJumper(part.id, id === 'jumper0' ? 0 : 1, n);
      case 'image':
        if (!Number.isInteger(n) || n < 0) return;
        store.update((doc) => {
          const p = doc.parts.find((x) => x.id === part.id);
          if (p) p.value = n;
        });
        return;
    }
  };

  const handle = (m: ToDesk): void => {
    switch (m.type) {
      case 'load':
        return load(m.doc, m.key, m.after);
      case 'finish':
        if (code.isOpen) code.open();
        docs.sendNow();
        return post({ type: 'finished' });
      case 'add': {
        const read = readDoc(m.doc);
        if ('error' in read) return post({ type: 'toast', text: read.error });
        tools.powerOff();
        tools.dropUnfinished();
        const before = store.doc;
        tools.addCircuit(read.doc, 'right');
        // An empty file says so itself.
        if (store.doc !== before) post({ type: 'toast', text: `Added ${m.name}. Drag it into place` });
        return;
      }
      case 'example': {
        const example = EXAMPLES[m.index];
        if (!example) return;
        // Only looked at, an example isn't the user's circuit yet: the app hears of its document when
        // it's first changed, like any other edit.
        void Promise.resolve(example.make()).then((doc) => load(doc));
        return;
      }
      case 'place': {
        const def = PARTS[m.part];
        if (def) tools.startPlacing(def);
        return;
      }
      case 'board':
        tools.boardType = m.board;
        return tools.carry('board');
      case 'carry':
        return tools.carry(m.what);
      case 'probe':
        return tools.setMode('probe');
      case 'note':
        return tools.setMode('note');
      case 'notes':
        notes.setHidden(!m.on, false);
        return state();
      case 'wire':
        return tools.toggleWireTool();
      case 'color':
        if (WIRE_COLORS.includes(m.color)) tools.setWireColor(m.color);
        return;
      case 'rotate':
        return tools.rotate();
      case 'duplicate':
        return tools.duplicate();
      case 'cut':
        return tools.cut();
      case 'paste':
        return tools.paste();
      case 'copies':
        return tools.setCopies(m.which, m.n);
      case 'list':
        listed = m.query === null ? null : { query: m.query, lines: [], sent: '' };
        return list();
      case 'pick': {
        const line = listed?.lines[m.index];
        if (line) tools.pick(itemsOf(store.doc, line));
        return;
      }
      case 'delete':
        return tools.deleteSelection();
      case 'deselect':
        return tools.deselect();
      case 'cancel':
        return tools.cancel();
      case 'undo':
        return tools.undo();
      case 'redo':
        store.redo();
        return;
      case 'power':
        return tools.toggleRunning();
      case 'pause':
        return tools.togglePause();
      case 'step':
        return tools.step();
      case 'select':
        tools.selecting = m.on;
        return state();
      case 'problem': {
        const p = problemsNow()[m.index];
        if (p?.wireId && store.doc.wires.some((x) => x.id === p.wireId))
          return tools.select({ kind: 'wire', id: p.wireId });
        const id = p?.partId;
        if (!id) return;
        if (store.doc.parts.some((x) => x.id === id)) tools.select({ kind: 'part', id });
        else if (store.doc.supplies?.some((x) => x.id === id)) tools.select({ kind: 'supply', id });
        return;
      }
      case 'traces':
        traceSpan = m.span ?? traceSpan;
        tracesOn = m.on;
        if (m.on) sendTraces();
        return;
      case 'listen':
        sim.listen(m.id);
        if (tracesOn) sendTraces();
        return;
      case 'codeOpen':
        if (m.on) code.open(tools.selection?.kind === 'part' ? tools.selection.id : undefined);
        else {
          code.close();
          docs.sendNow();
        }
        return;
      case 'code':
        return code.handle(m.request);
      case 'memoryFrom':
      case 'fill': {
        const sel = tools.selection;
        const part = sel?.kind === 'part' ? store.doc.parts.find((p) => p.id === sel.id) : undefined;
        if (!part) return;
        if (m.type === 'memoryFrom') {
          memFrom.set(part.id, Math.max(0, m.from));
          return state();
        }
        const said = fill(store, part, m.preset);
        if (said) post({ type: 'toast', text: said });
        return;
      }
      case 'game': {
        const sel = tools.selection;
        game.show(m.on && sel?.kind === 'part' ? sel.id : null, m.bottom);
        view.hush(game.open || hushed);
        return;
      }
      case 'page': {
        const sel = tools.selection;
        if (!m.on) page.close();
        else if (sel?.kind === 'part') page.open(sel.id);
        return;
      }
      case 'key': {
        const sel = tools.selection;
        if (sel?.kind === 'part') sim.picoKey(sel.id, m.key, m.down, true);
        return;
      }
      case 'knob': {
        const sel = tools.selection;
        if (sel?.kind === 'part') sim.setKnob(sel.id, m.value);
        return;
      }
      case 'speed':
        sim.timeScale = m.scale;
        return state();
      case 'fit':
        return view.fit(sync.boardsBox());
      case 'top':
        return view.set2D(m.on);
      case 'look':
        tools.playOnly = m.on || playing;
        if (m.on) tools.deselect();
        return state();
      case 'hush':
        // While a card moves over the desk, nothing is drawn, worked out or sent (see View.hush,
        // Simulation.setHeld): each took the phone away from moving the card. It all carries on after.
        // Let go by itself after a few seconds, should the app not say the card has come to rest.
        clearTimeout(hushEnds);
        if (m.on) hushEnds = window.setTimeout(() => hush(false), 3000);
        hush(!!m.on);
        return;
      case 'settings':
        tools.magnifier = m.magnifier;
        tools.pinNames = m.pinNames;
        tools.setWiresHidden(!!m.hideWires);
        if (m.snapping !== undefined) tools.snapping = m.snapping;
        sync.wires.setQuality(m.graphics === 'low' ? 'fast' : 'smooth');
        sync.wires.setStyle(m.wires ?? 'tidy');
        if (!!m.muted !== isMuted()) {
          setMuted(!!m.muted);
          if (tracesOn) sendTraces();
        }
        // Played on a page nothing burns out: there'd be no putting in a new one.
        sim.canBurn = !!m.burnOut && !playing;
        sim.pauseOnBurn = !!m.pauseOnBurn;
        view.setLow(m.graphics === 'low');
        view.invalidateShadows();
        return;
      case 'burns':
        if (!playing) sim.setBurning(m.on);
        return state();
      case 'option':
        return applyOption(m.id, m.value);
      case 'pin': {
        const sel = tools.selection;
        tools.pointCardPins(
          sel?.kind === 'part' && m.index !== null ? sel.id : null,
          m.index === null ? [] : [m.index],
        );
        return;
      }
      case 'picture': {
        const from = m.view ?? 'top';
        const jpeg = from === 'current' ? view.picture() : view.pictureAbove(() => sync.boardsBox());
        return post({ type: 'picture', jpeg, view: from });
      }
    }
  };

  Object.assign(window, { bredbord: { send: handle }, bb: { view, store, sync, sim, tools } });
  // The page around a frame can send too, in postMessage.
  if (framed)
    window.addEventListener('message', (e) => {
      if (e.origin !== location.origin || e.source !== window.parent) return;
      try {
        handle((typeof e.data === 'string' ? JSON.parse(e.data) : e.data) as ToDesk);
      } catch {
        // Not one of ours.
      }
    });
  if (framed)
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') post({ type: 'escape' });
    });
  // A new circuit is never sent: there's nothing in it yet.
  look();
  post({ type: 'ready' });
  // On its own in a browser, with no app to send it a circuit: show an example.
  if (!host && !framed) load(await EXAMPLES[0].make());
}

void start();
