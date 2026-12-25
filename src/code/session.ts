// The circuit's side of the Code editor: what to show for a programmable part, and what's typed, written,
// chosen or loaded there carried into the circuit. The desktop's Code panel and the phone app's desk each
// have one; the view it talks to is view.ts.

import type { Simulation } from '../app/simulation';
import type { Store } from '../app/store';
import { SOURCE_MAX, type Id, type PartDoc } from '../engine/circuit';
import { PARTS, speedOf, type ModuleDef } from '../engine/parts';
import type { Terminal } from '../engine/terminal';
import { partRef } from '../ui/refs';
import { programmable, sourceOf, type Bench, type Build, type Programmable } from './programs';
import type { CodeRequest, CodeState } from './protocol';

/** How long after the last key the code is checked and kept in the circuit. */
const SETTLE_MS = 500;

/** What can be asked for where the code is only read. */
const READING: ReadonlySet<CodeRequest['do']> = new Set(['open', 'serial', 'keys', 'clear']);

/** The bytes in base64 text. */
export const fromBase64 = (data: string): Uint8Array => Uint8Array.from(atob(data), (c) => c.charCodeAt(0));

/** Chips go by their number, as on their cards. */
const nameOf = (part: PartDoc): string => {
  const def = PARTS[part.def];
  return def.kind === 'dip' ? def.id : def.title;
};

export class CodeSession {
  private on = false;
  private target: Id | null = null;
  /** Typed and not in the circuit yet. */
  private pending: { circuit: number; part: Id; source: string } | null = null;
  private seq = 0;
  private note = { n: 0, text: '' };
  private timer = 0;
  /** The last thing built, as the same code is asked about many times a second while the circuit runs. */
  private built: { source: string; part: Id; build: Build | null; doing: string } | null = null;
  /** Write was asked for while the code was still being built. */
  private writing = false;
  private sent = '';
  private sentSource = '';
  /** What the terminal had shown when it was last looked at, and the frame it's looked at again. */
  private seen: Terminal | null = null;
  private seenChanges = 0;
  private watching = 0;

  constructor(
    private readonly store: Store,
    private readonly sim: Simulation,
    private readonly send: (state: CodeState) => void,
    /** Shows what runs and takes what's typed to it, and never writes, builds or loads anything (src/play). */
    private readonly readOnly = false,
  ) {
    // Leaving the page mustn't lose the last word: kept now, before anything saves the circuit.
    window.addEventListener('pagehide', () => this.keep(), true);
    document.addEventListener('visibilitychange', () => document.hidden && this.keep(), true);
  }

  get isOpen(): boolean {
    return this.on;
  }

  open(part?: Id): void {
    this.keep();
    this.on = true;
    if (part) this.target = part;
    this.sent = '';
    this.refresh();
  }

  close(): void {
    this.keep();
    this.on = false;
    if (this.watching) cancelAnimationFrame(this.watching);
    this.watching = 0;
    this.seen = null;
  }

  /** The terminal that's shown: the part's own, or that of the computer it's the program of. */
  private terminalPart(bench: Bench): PartDoc | null {
    const program = programmable(bench.part);
    if (program?.terminal) return bench.part;
    if (program?.code?.on !== 'chip') return null;
    return this.store.doc.parts.find((p) => programmable(p)?.terminal) ?? null;
  }

  /** A terminal answers what's typed at once, not when the panel's readings are next brought up to date. */
  private watch(terminal: Terminal | null): void {
    this.seen = terminal;
    this.seenChanges = terminal?.changes ?? 0;
    if (!terminal || this.watching) return;
    const look = (): void => {
      this.watching = this.seen ? requestAnimationFrame(look) : 0;
      if (this.seen && this.seen.changes !== this.seenChanges) this.refresh();
    };
    this.watching = requestAnimationFrame(look);
  }

  /** Sends the view what to show, if it has changed. */
  refresh(): void {
    if (!this.on) return;
    const state = this.state();
    const source = state.editor?.source ?? '';
    // The code itself can be long, so it's compared apart from the rest.
    const rest = JSON.stringify(state.editor ? { ...state, editor: { ...state.editor, source: '' } } : state);
    if (rest === this.sent && source === this.sentSource) return;
    this.sent = rest;
    this.sentSource = source;
    this.send(state);
  }

  handle(m: CodeRequest): void {
    if (this.readOnly && !READING.has(m.do)) return;
    if (m.do === 'source') return this.typed(m);
    if (m.do === 'open') return this.open(m.part);
    // Letters come one at a time, and have nothing to do with the code.
    if (m.do !== 'keys') this.keep();
    const bench = this.bench();
    const program = bench && programmable(bench.part);
    if (!bench || !program) return;
    if (m.do === 'keys' || m.do === 'baud' || m.do === 'clear') {
      const part = this.terminalPart(bench);
      if (!part) return;
      if (m.do === 'keys') return this.sim.typeSerial(part.id, m.text);
      if (m.do === 'clear') this.sim.serialAdapter(part.id)?.terminal.clear();
      else
        this.store.update((doc) => {
          const p = doc.parts.find((x) => x.id === part.id);
          if (p) p.value = m.baud;
        });
      return this.refresh();
    }
    if (m.do === 'write') this.write(bench);
    else if (m.do === 'pick') program.choices?.pick(bench, m.id);
    else if (m.do === 'serial') program.type?.(bench, m.text);
    else {
      try {
        program.file?.load(bench, fromBase64(m.data), m.name);
      } catch (err) {
        const text = err instanceof Error ? err.message : 'Couldn’t read that file';
        this.note = { n: this.note.n + 1, text };
      }
    }
    this.refresh();
  }

  private typed(m: Extract<CodeRequest, { do: 'source' }>): void {
    // Typed for a circuit that has since left the desk, or a part that's no longer shown.
    if (m.circuit !== this.store.opened || m.part !== this.target || m.source.length > SOURCE_MAX) return;
    this.pending = { circuit: m.circuit, part: m.part, source: m.source };
    this.seq = m.seq;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.keep(), SETTLE_MS);
  }

  /** Puts what's been typed into the circuit. */
  private keep(): void {
    window.clearTimeout(this.timer);
    const typed = this.pending;
    this.pending = null;
    if (!typed || typed.circuit !== this.store.opened) return;
    this.store.update(
      (doc) => {
        const p = doc.parts.find((x) => x.id === typed.part);
        if (p) p.source = typed.source;
      },
      { history: false, work: true },
    );
    this.refresh();
  }

  private write(bench: Bench): void {
    const code = programmable(bench.part)?.code;
    if (!code) return;
    const source = bench.part.source ?? code.starter(bench.part);
    if (this.built?.build?.unavailable) this.built = null;
    const build = this.build(bench.part, source);
    this.writing = !build;
    if (!build || build.image === null) return;
    const { image } = build;
    this.store.update(
      (doc) => {
        const p = doc.parts.find((x) => x.id === bench.part.id);
        if (!p) return;
        p.source = source;
        code.write(p, image);
      },
      { history: false, work: true },
    );
  }

  /** What the code makes, or null while that's being worked out. */
  private build(part: PartDoc, source: string): Build | null {
    if (this.built?.source === source && this.built.part === part.id) return this.built.build;
    const built: NonNullable<typeof this.built> = { source, part: part.id, build: null, doing: '' };
    this.built = built;
    this.writing = false;
    /** Nothing newer has been asked for. */
    const wanted = (): boolean => this.built === built;
    const result = programmable(part)!.code!.build(source, part, (doing) => {
      if (built.doing === doing) return;
      built.doing = doing;
      if (wanted()) queueMicrotask(() => this.refresh());
    });
    if (!(result instanceof Promise)) return (built.build = result);
    result
      .catch((): Build => {
        const text = 'The compiler didn’t load. Check your connection';
        return { problems: [{ line: 0, text }], image: null, about: '', unavailable: true };
      })
      .then((build) => {
        if (!wanted()) return;
        built.build = build;
        const bench = this.writing ? this.bench() : null;
        this.writing = false;
        if (bench && !build?.unavailable) this.write(bench);
        this.refresh();
      });
    return null;
  }

  private bench(): Bench | null {
    const part = this.store.doc.parts.find((p) => p.id === this.target);
    return part ? { store: this.store, sim: this.sim, part } : null;
  }

  private state(): CodeState {
    const { doc, opened } = this.store;
    const parts = doc.parts.filter((p) => programmable(p));
    if (!parts.some((p) => p.id === this.target)) {
      this.target = parts[0]?.id ?? null;
      this.pending = null;
    }
    const state: CodeState = {
      circuit: opened,
      parts: parts.map((p) => ({ id: p.id, label: `${nameOf(p)} (${partRef(doc, p.id)})` })),
      part: this.target,
      editor: null,
      choices: null,
      file: null,
      facts: [],
      note: this.note,
    };
    const bench = this.bench();
    const program = bench && programmable(bench.part);
    if (!bench || !program) return state;
    const { code, choices, file, facts, serial } = program;
    if (this.readOnly) this.reads(state, bench, program);
    else if (code && (code.runsCode?.(bench.part) ?? true)) {
      const kept = bench.part.source ?? code.starter(bench.part);
      const build = this.build(bench.part, kept);
      const { problems, image, about } = build ?? { problems: [], image: null, about: '' };
      const written = image !== null && code.holds(bench.part, image);
      state.editor = {
        language: code.language.id,
        source: this.pending?.source ?? kept,
        action: code.action,
        seq: this.seq,
        checked: this.pending || !build ? -1 : this.seq,
        problems,
        status: problems.length
          ? ''
          : !build
            ? this.built!.doing
            : image === null
              ? 'Nothing to write yet'
              : `${written ? 'On' : 'Not on'} the ${code.on}${written ? '' : ' yet'}: ${about}`,
        written,
        stopped: written ? (code.stopped?.(bench) ?? null) : null,
      };
    }
    if (choices && !this.readOnly) state.choices = { label: choices.label, list: choices.list(bench) };
    if (file && !this.readOnly) state.file = { label: file.label, accept: file.accept };
    if (facts) state.facts.push(...facts(bench).filter((f) => f.rows.length));
    if (serial) state.serial = serial(bench);
    const terminal = this.terminalPart(bench);
    const adapter = terminal && this.sim.isOn ? this.sim.serialAdapter(terminal.id) : null;
    this.watch(adapter?.terminal ?? null);
    if (terminal)
      state.terminal = {
        baud: speedOf(terminal),
        bauds: this.readOnly ? [] : ((PARTS[terminal.def] as ModuleDef).speed?.choices ?? []),
        screen: adapter && adapter.terminal.screen,
        trouble: adapter?.trouble()?.message ?? '',
      };
    return state;
  }

  /** What `sourceOf` said of a part, and what of the part it went by: it's asked many times a second. */
  private runs: { by: readonly unknown[]; is: ReturnType<typeof sourceOf> } | null = null;

  private runsNow(part: PartDoc): ReturnType<typeof sourceOf> {
    const by = [part.id, part.source, part.data, part.firmware, part.state, part.value];
    if (!this.runs || by.some((v, i) => v !== this.runs!.by[i])) this.runs = { by, is: sourceOf(part) };
    return this.runs.is;
  }

  /** The code a part runs, as it's read: no compiler is fetched for that. */
  private reads(state: CodeState, bench: Bench, { code, choices }: Programmable): void {
    state.readOnly = true;
    const runs = this.runsNow(bench.part);
    if (runs && 'missing' in runs) state.missing = runs.missing;
    else if (runs && code)
      state.editor = {
        language: code.language.id,
        source: runs.source,
        action: '',
        seq: 0,
        checked: 0,
        problems: [],
        status: runs.unlike ?? '',
        written: !runs.unlike,
        stopped: code.stopped?.(bench) ?? null,
      };
    const on = runs ? null : choices?.list(bench).find((c) => c.on);
    if (on) state.facts.push({ title: 'Runs', rows: [[on.title, on.note]] });
  }
}
