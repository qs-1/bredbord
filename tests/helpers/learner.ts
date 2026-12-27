// Somebody doing a lesson: puts parts in and wires them up, presses buttons, turns knobs and lets time go by, with
// the lesson watching as it does on the desk.

import type { CircuitDoc, HoleRef, PartDoc } from '../../src/engine/circuit';
import { Connectivity } from '../../src/engine/netlist';
import { Simulator, type SimResult } from '../../src/engine/sim/simulator';
import { Watcher, type Verdict, type World } from '../../src/lessons/check';
import { isKind } from '../../src/lessons/facts';
import type { Lesson } from '../../src/lessons/lesson';
import { loadLesson } from '../../src/lessons/load';

const FRAME = 1 / 60;

export class Learner {
  readonly doc: CircuitDoc;
  /** The step being done, from 0. */
  at = 0;
  verdict: Verdict = { done: false };
  private readonly sim = new Simulator();
  private readonly watcher: Watcher;
  private readonly pressed = new Set<string>();
  private conn: Connectivity;
  private on: boolean;
  private n = 100;

  constructor(readonly lesson: Lesson) {
    this.doc = lesson.start;
    this.on = !lesson.off;
    this.watcher = new Watcher(lesson.steps);
    this.conn = new Connectivity(this.doc);
    this.changed();
  }

  static async of(id: string): Promise<Learner> {
    return new Learner((await loadLesson(id))!);
  }

  get result(): SimResult {
    return this.sim.snapshot();
  }

  /** Goes on to the next step if this one's done, and says whether it was. */
  next(): boolean {
    const { done } = this.verdict;
    if (done) {
      this.at++;
      this.verdict = { done: false };
      this.look();
    }
    return done;
  }

  power(on: boolean): this {
    this.on = on;
    return this.changed();
  }

  put(def: string, holes: string, more: Partial<PartDoc> = {}): this {
    this.doc.parts.push({ id: `n${this.n++}`, def, pins: holes.split(' ').map((hole) => this.ref(hole)), ...more });
    return this.changed();
  }

  /** Wires, each as "a12 T-11". */
  wire(...ends: string[]): this {
    for (const pair of ends) {
      const [a, b] = pair.split(' ').map((hole) => this.ref(hole));
      this.doc.wires.push({ id: `n${this.n++}`, a, b, color: 'red' });
    }
    return this.changed();
  }

  set(part: string, change: Partial<PartDoc>, which = 0): this {
    Object.assign(this.find(part, which), change);
    return this.changed();
  }

  take(part: string, which = 0): this {
    this.doc.parts.splice(this.doc.parts.indexOf(this.find(part, which)), 1);
    return this.changed();
  }

  press(seconds = 0.3): this {
    const { id } = this.find('button', 0);
    this.pressed.add(id);
    this.changed().wait(seconds);
    this.pressed.delete(id);
    return this.changed();
  }

  /** Turns the knob all the way one way and then the other. */
  turn(): this {
    for (const state of [400, 200, 0, 300, 600, 900, 1000]) this.set('pot', { state }).wait(0.05);
    return this;
  }

  /** Sets two switches all four ways. */
  trySwitches(): this {
    for (const [a, b] of [
      [0, 1],
      [1, 1],
      [1, 0],
      [0, 0],
    ])
      this.set('slide', { state: a }).set('slide', { state: b }, 1).wait(0.2);
    return this;
  }

  /** Lets time go by, and stops when the step's done. */
  wait(seconds: number): this {
    for (let t = 0; t < seconds && !this.verdict.done; t += FRAME) {
      this.sim.advance(FRAME);
      this.sim.frame();
      this.look();
    }
    return this;
  }

  private find(part: string, which: number): PartDoc {
    return this.doc.parts.filter((p) => isKind(p, part))[which];
  }

  private ref(hole: string): HoleRef {
    return { board: 'b1', hole };
  }

  private changed(): this {
    this.conn = new Connectivity(this.doc);
    this.sim.update(this.doc, this.conn, this.pressed, this.on);
    return this.look();
  }

  private look(): this {
    const world: World = {
      doc: this.doc,
      conn: this.conn,
      on: this.on,
      result: this.sim.snapshot(),
      time: this.sim.time,
      pressed: (id) => this.pressed.has(id),
    };
    const verdict = this.watcher.look(this.at, world);
    // What's done stays done, as in the panel.
    if (!this.verdict.done) this.verdict = verdict;
    return this;
  }
}
