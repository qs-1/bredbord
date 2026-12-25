// The panel a lesson is done in, at the left of the desk: the step to do, a tick once it's done and why that
// worked, what's wrong when it's nearly right, and a hint that lights up the holes it's about. Loaded when a
// lesson is opened (lessons.ts).

import type { SceneSync } from '../app/scene-sync';
import type { Simulation } from '../app/simulation';
import type { Store } from '../app/store';
import type { Tools } from '../app/tools/tools';
import { holeKey, type CircuitDoc } from '../engine/circuit';
import type { Connectivity } from '../engine/netlist';
import { Watcher, type Verdict } from '../lessons/check';
import { Facts } from '../lessons/facts';
import type { Lesson } from '../lessons/lesson';
import { LESSONS, type LessonInfo } from '../lessons/list';
import { spotsOf } from '../lessons/spots';
import { el, forFingers, setText } from './dom';
import { icon, type PixelIcon } from './px';
import './lesson-panel.css';

/** Something wrong has to stay wrong this long before it's said, ms: with one leg in, a part is always a bit wrong. */
const SAY_AFTER = 700;

/**
 * The circuit a lesson starts from, its parts named as none on the desk has been. Undo leaves the code in a part it
 * finds again as it is now (Store), so under the same name a Nano's program would be lost to the one it began with.
 */
function afresh(start: CircuitDoc, nextId: number): CircuitDoc {
  const doc = structuredClone(start);
  let next = Math.max(nextId, doc.nextId);
  for (const x of [...doc.parts, ...doc.wires]) x.id = `${x.id[0]}${next++}`;
  return { ...doc, nextId: next };
}

export interface LessonHost {
  store: Store;
  tools: Tools;
  sync: SceneSync;
  sim: Simulation;
  toast(message: string): void;
  /** So many steps are done now. */
  did(steps: number, finished: boolean): void;
  open(id: string): void;
  close(): void;
  /** It takes more or less of the desk than it did. */
  sized(): void;
}

export class LessonPanel {
  readonly root = el('section', 'lesson');
  /** Another circuit is on its way onto the desk, so what's there isn't to be looked at. */
  still = false;
  private watcher: Watcher;
  private readonly count = el('span');
  private readonly tick = icon('check', true);
  private readonly fold = this.button('ib lfold', 'chev', 'Fold', 'U', () => this.toggleFold());
  private readonly body = el('div', 'lbody');
  private readonly back = el('button', 'btn', 'Back');
  private readonly hint = el('button', 'btn', 'Hint');
  private readonly next = el('button', 'primary', 'Next');
  /** The step shown, from 0: one past the last once it's all done. */
  private at: number;
  private hinting = false;
  /** The circuit the hint's lights were last worked out for. */
  private litFor: Connectivity | null = null;
  private said: Pick<Verdict, 'wrong' | 'note'> = {};
  private waiting = '';
  private timer = 0;
  private readonly aside = el('div');

  constructor(
    private readonly host: LessonHost,
    private readonly info: LessonInfo,
    private readonly lesson: Lesson,
    /** Steps done. */
    private done: number,
  ) {
    this.watcher = new Watcher(lesson.steps);
    this.done = Math.min(done, lesson.steps.length);
    this.at = this.done;
    this.root.setAttribute('aria-label', `Lesson: ${info.title}`);
    const title = el('div', 'tt');
    title.append(el('b', '', info.title), this.count, this.tick);
    const head = el('div', 'hd');
    head.append(
      title,
      this.button('ib lagain', 'undo', 'Start again', '', () => this.startAgain()),
      this.fold,
      this.button('ib lclose', 'close', 'Close the lesson', '', () => host.close()),
    );
    head.addEventListener('click', (e) => {
      if (this.folded && !(e.target as Element).closest('button')) this.toggleFold();
    });
    this.body.setAttribute('aria-live', 'polite');
    const foot = el('div', 'lfoot');
    for (const [b, tip, key, act] of [
      [this.back, 'The step before', 'Shift J', () => this.go(this.at - 1)],
      [this.hint, 'Light up where it goes', 'I', () => this.toggleHint()],
      [this.next, 'The next step', 'J', () => this.go(this.at + 1)],
    ] as const) {
      b.dataset.tip = tip;
      b.dataset.key = key;
      b.addEventListener('click', act);
    }
    foot.append(this.back, this.hint, this.next);
    this.root.append(head, this.body, foot);
    this.render();
  }

  destroy(): void {
    window.clearTimeout(this.timer);
    this.root.remove();
    this.host.tools.showWhere([], []);
  }

  get folded(): boolean {
    return this.root.classList.contains('mini');
  }

  /** J, Shift+J, I and U. Whether it was one of them. */
  key(key: string, shift: boolean): boolean {
    if (key === 'j') this.go(this.at + (shift ? -1 : 1));
    else if (key === 'i' && !shift) this.toggleHint();
    else if (key === 'u' && !shift) this.toggleFold();
    else return false;
    return true;
  }

  /** Looks at the circuit: called whenever it changes, and each frame while it runs. */
  look(): void {
    const { sim, sync, store } = this.host;
    if (this.still) return;
    if (this.hinting && this.litFor !== sync.connectivity) this.light(false);
    if (this.at !== this.done || !this.step) return;
    const verdict = this.watcher.look(this.at, {
      doc: store.doc,
      conn: sync.connectivity,
      on: sim.isOn,
      result: sim.result,
      time: sim.time,
      pressed: (id) => sim.isPressed(id) || sim.isHeld(id),
    });
    if (!verdict.done) return this.tell(verdict);
    this.done++;
    this.host.did(this.done, this.done === this.lesson.steps.length);
    this.render();
  }

  private get step(): Lesson['steps'][number] | undefined {
    return this.lesson.steps[this.at];
  }

  private button(look: string, pic: PixelIcon, tip: string, key: string, act: () => void): HTMLButtonElement {
    const b = el('button', look);
    b.append(icon(pic, true));
    b.dataset.tip = tip;
    if (key) b.dataset.key = key;
    b.setAttribute('aria-label', tip);
    b.addEventListener('click', act);
    return b;
  }

  /** To another step: one that's done, or the first that isn't. */
  private go(to: number): void {
    if (to < 0 || to > this.done) return;
    this.at = to;
    this.render();
    this.look();
  }

  private toggleFold(): void {
    const mini = this.root.classList.toggle('mini');
    this.fold.dataset.tip = mini ? 'Unfold' : 'Fold';
    this.fold.setAttribute('aria-label', this.fold.dataset.tip);
    this.host.sized();
  }

  private toggleHint(): void {
    if (!this.step || this.at < this.done) return;
    this.hinting = !this.hinting;
    if (this.hinting && this.folded) this.toggleFold();
    this.showAside();
    this.light(true);
  }

  /** Lights what the hint is about, as the circuit is now, and with `go` moves the view to it if it's out of sight. */
  private light(go: boolean): void {
    const { store, sync, tools } = this.host;
    this.litFor = sync.connectivity;
    if (!this.hinting || !this.step) return tools.showWhere([], []);
    const free = (key: string): boolean => !sync.occupancy.has(key) && !sync.covered.has(key);
    const facts = new Facts(store.doc, sync.connectivity);
    const { holes, parts } = spotsOf(this.step.at, facts, (ref) => free(holeKey(ref)));
    tools.showWhere(holes, parts, go);
  }

  /** What's wrong is said once it has stayed so for a moment, and what there is to know straight away. */
  private tell({ wrong, note }: Verdict): void {
    if (wrong === this.said.wrong && note === this.said.note) {
      this.waiting = '';
      return;
    }
    const key = `${wrong ?? ''}|${note ?? ''}`;
    if (!wrong) {
      this.said = { note };
      this.waiting = '';
      return this.showAside();
    }
    if (this.waiting === key) return;
    this.waiting = key;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      if (this.waiting !== key) return;
      this.waiting = '';
      this.said = { wrong };
      this.showAside();
    }, SAY_AFTER);
  }

  /** Under the step: what's wrong or how far it is, and the hint. */
  private showAside(): void {
    const { wrong, note } = this.said;
    const lines: HTMLElement[] = [];
    if (wrong) lines.push(this.line('lwrong', 'warn', wrong));
    else if (note) lines.push(el('p', 'lnote', forFingers(note)));
    if (this.hinting && this.step) lines.push(el('p', 'lhint', forFingers(this.step.hint)));
    this.aside.replaceChildren(...lines);
    this.hint.classList.toggle('on', this.hinting);
    this.hint.setAttribute('aria-pressed', String(this.hinting));
  }

  private line(look: string, pic: PixelIcon, text: string): HTMLElement {
    const line = el('div', look);
    line.append(icon(pic, true), el('span', '', forFingers(text)));
    return line;
  }

  private render(): void {
    const { steps } = this.lesson;
    const { step } = this;
    const isDone = this.at < this.done;
    if (this.hinting) {
      this.hinting = false;
      this.light(false);
    }
    this.said = {};
    this.waiting = '';
    setText(this.count, step ? `${this.at + 1} of ${steps.length}` : '');
    this.tick.hidden = !!step && !isDone;
    this.back.disabled = this.at === 0;
    this.hint.hidden = !step || isDone;
    this.next.hidden = !step;
    this.next.disabled = !isDone;
    if (!step) this.body.replaceChildren(...this.ending());
    else {
      // The lines of a program are on lines of their own.
      const lines = step.say.split('\n').map((text) => el(text.endsWith(';') ? 'code' : 'p', '', forFingers(text)));
      this.body.replaceChildren(...lines, ...(isDone ? [this.line('lwhy', 'check', step.why)] : [this.aside]));
    }
    this.showAside();
    this.body.scrollTop = 0;
    this.host.sized();
  }

  /** After the last step. */
  private ending(): HTMLElement[] {
    const after = LESSONS[LESSONS.indexOf(this.info) + 1];
    const out: HTMLElement[] = [
      el('p', '', after ? 'That’s this lesson done.' : 'That was the last lesson.'),
      el('p', '', 'The circuit is yours now, in My circuits. Change it and see what happens.'),
    ];
    const ways = el('div', 'lways');
    if (after) {
      const b = el('button', 'primary', `Next: ${after.title}`);
      b.addEventListener('click', () => this.host.open(after.id));
      ways.append(b);
    }
    const all = el('a', 'btn', 'All lessons');
    all.href = '/lessons';
    ways.append(all);
    out.push(ways);
    return out;
  }

  /** The circuit it started from again, as an edit like any other, so Undo brings back what was there. */
  private startAgain(): void {
    const { store, tools, sim, toast } = this.host;
    tools.cancel();
    tools.deselect();
    // What's there on the way isn't a step done, and what was seen before doesn't count.
    this.still = true;
    store.update((doc) => {
      const { name, nextId } = doc;
      for (const key of Object.keys(doc)) delete (doc as unknown as Record<string, unknown>)[key];
      Object.assign(doc, afresh(this.lesson.start, nextId), name ? { name } : {});
    });
    if (sim.isOn === !!this.lesson.off) tools.toggleRunning();
    this.still = false;
    this.watcher = new Watcher(this.lesson.steps);
    this.done = 0;
    this.at = 0;
    this.host.did(0, false);
    this.render();
    toast('Started again. Undo brings back what you had');
  }
}
