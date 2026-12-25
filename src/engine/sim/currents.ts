// The volts and amps in every wire of a running circuit, for drawing them. Made only while somebody is looking. In a
// circuit where things switch faster than the eye can follow it's the average that's shown, taken at moments picked at
// random, as many in a tenth of a second whatever goes on in it: a wave looked at on every so many turns would seem to
// stand still.

import { holeKey, type HoleRef, type Id } from '../circuit';
import { WireFlow, type Hub } from '../flow';
import type { Legs, Simulator } from './simulator';

/** Moments looked at from one reading to the next. */
const LOOKS = 48;
/** How far each reading goes from the last towards what has been found since, where something switches fast. */
const FOLLOWS = 0.4;
/** Two readings of a wire this near each other, as a share of what's in it or in amps, are the same. */
const SAME = { share: 1e-3, amps: 1e-7 } as const;
/** So many readings long a net's voltage has to stay within so much to count as not moving, volts. */
const STILL = { readings: 5, volts: 1e-3 } as const;

export class Currents {
  private generation = -1;
  private flow: WireFlow | null = null;
  private legs: Legs[] = [];
  private ids = new Map<Id, number>();
  /** Added up since the last reading, each moment for as long as it stands for: at each place, and on each net. */
  private amps = new Float64Array(0);
  private volts = new Float64Array(0);
  private time = 0;
  private now = new Float64Array(0);
  private looks = 0;
  /** Till the next look, and about how long there is from one to the next, seconds of the circuit's time. */
  private next = 0;
  private every = 2.5e-3;
  private readTime = 0;
  /** The average voltage of each net, as last read. */
  private mean = new Float64Array(0);
  /** What each was at the last look at which it had moved, and for how many readings it hasn't since. */
  private held = new Float64Array(0);
  private calm = new Uint8Array(0);
  /** What each wire is said to carry, what was last found, and how many times over that has been the same, up to 2. */
  private shown = new Float64Array(0);
  private found = new Float64Array(0);
  private alike = new Uint8Array(0);
  private fresh = true;
  private seed = 1;

  constructor(private readonly sim: Simulator) {}

  /** The circuit is about to run from `from` to `to` with nothing switching: for `Simulator.between`. */
  follow(from: number, to: number): void {
    if (this.generation !== this.sim.generation) this.rebuild();
    if (!this.flow) return;
    // After a step or two by hand it can be far too often: all of this is to take no more looks than usual.
    this.every = Math.max(this.every, (to - from) / LOOKS);
    if (this.next < from || this.next > from + 4 * this.every) this.next = from + this.every * this.chance();
    while (this.next <= to) {
      const { volts, amps, now, every, held, calm } = this;
      const at = this.sim.readAll(this.next);
      this.look();
      for (let n = 0; n < amps.length; n++) amps[n] += every * now[n];
      for (let n = 0; n < volts.length; n++) {
        volts[n] += every * at[n];
        if (Math.abs(at[n] - held[n]) <= STILL.volts) continue;
        held[n] = at[n];
        calm[n] = 0;
      }
      this.time += every;
      this.next += every * (0.5 + this.chance());
      // Time goes by faster than it did when that was settled on: there are to be only so many.
      if (++this.looks % (2 * LOOKS) === 0) this.every *= 2;
    }
  }

  /**
   * Works out every wire's current. `still`: nothing in the circuit moves by itself, so it's as it is this moment.
   * `fast`: something in it switches faster than can be seen, so that no two readings come out quite the same.
   */
  read(still: boolean, fast = true): void {
    const { sim } = this;
    if (this.generation !== sim.generation) this.rebuild();
    const { flow, now, amps, volts, mean } = this;
    if (!flow) return;
    const share = this.fresh || still || !fast ? 1 : FOLLOWS;
    const atOnce = still || (!this.time && this.fresh);
    if (atOnce) {
      const at = sim.readAll();
      this.look();
      flow.into.set(now);
      mean.set(at.subarray(0, mean.length));
    } else if (this.time) {
      for (let n = 0; n < amps.length; n++) flow.into[n] = amps[n] / this.time;
      for (let n = 0; n < volts.length; n++) {
        const v = volts[n] / this.time;
        mean[n] = Number.isFinite(mean[n]) ? mean[n] + share * (v - mean[n]) : v;
        this.calm[n] = Math.min(STILL.readings, this.calm[n] + 1);
      }
    }
    // Turned while it goes, a knob has it put together again and again: what was last seen stays till there's more.
    else return;
    flow.solve();
    this.show(flow.amps, share);
    this.fresh = atOnce;
    const gone = sim.time - this.readTime;
    if (gone > 0) this.every = gone / LOOKS;
    this.readTime = sim.time;
    this.forget();
  }

  /** What goes through a wire, amps from its first end to its second: NaN if that can't be told, or it isn't there. */
  ampsOf(wire: Id): number {
    return this.flow ? (this.shown[this.ids.get(wire) ?? -1] ?? NaN) : NaN;
  }

  /** The average voltage of a net over the last readings. */
  meanOf(net: number): number {
    return this.mean[net] ?? NaN;
  }

  /** Whether a net's voltage hasn't been seen to move for a while. */
  isStill(net: number): boolean {
    return this.calm[net] === STILL.readings;
  }

  /** How much of what the sources give isn't found going back into them, amps, for tests: none of it. */
  get gap(): number {
    return this.flow?.gap ?? 0;
  }

  /**
   * Goes `share` of the way to what was found in each wire. One where that has been the same for a while is all the way
   * there: with a light that has gone out beside something fast, the marks would go on for seconds.
   */
  private show(amps: Float64Array, share: number): void {
    const { shown, found, alike } = this;
    amps.forEach((i, k) => {
      const same = Math.abs(i - found[k]) <= SAME.amps + SAME.share * Math.abs(i);
      alike[k] = same ? Math.min(2, alike[k] + 1) : 0;
      found[k] = i;
      shown[k] = share === 1 || alike[k] === 2 || Number.isNaN(shown[k]) ? i : shown[k] + share * (i - shown[k]);
    });
  }

  private look(): void {
    this.now.fill(0);
    for (const leg of this.legs) leg(this.now);
  }

  private forget(): void {
    this.amps.fill(0);
    this.volts.fill(0);
    this.time = this.looks = 0;
  }

  /** Anywhere from 0 to 1, the same ones each time a circuit is run. */
  private chance(): number {
    this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0;
    return this.seed / 2 ** 32;
  }

  private rebuild(): void {
    const { sim } = this;
    this.generation = sim.generation;
    const wired = sim.wired;
    if (!wired) {
      this.flow = null;
      this.legs = [];
      return;
    }
    const { doc, conn, sources } = wired;
    this.ids = new Map(doc.wires.map((w, k) => [w.id, k]));
    const wires = doc.wires.map((w) => [conn.stripOf(w.a), conn.stripOf(w.b)] as const);
    // The legs a source has at each voltage are joined inside it: a board's grounds, say.
    const hubs: Hub[] = [];
    const inside = new Map<string, number>();
    sources.forEach(({ id, holds }, source) => {
      for (const volts of new Set(holds.map((h) => h.volts))) {
        const legs = holds.filter((h) => h.volts === volts);
        for (const { at } of legs) inside.set(`${id} ${holeKey(at)}`, hubs.length);
        hubs.push({ source, strips: legs.map(({ at }) => conn.stripOf(at)) });
      }
    });
    const same = this.flow?.isFor(wires, hubs);
    const flow = same ? this.flow! : new WireFlow(wires, hubs);
    this.flow = flow;
    this.legs = sim.legs((hole: HoleRef, of: Id) => {
      const hub = inside.get(`${of} ${holeKey(hole)}`);
      return hub === undefined ? flow.at(conn.stripOf(hole)) : flow.hubAt(hub);
    });
    const nets = sim.readAll().length;
    if (!same || this.mean.length !== nets) {
      this.fresh = true;
      this.now = new Float64Array(flow.into.length);
      this.amps = new Float64Array(flow.into.length);
      this.shown = new Float64Array(wires.length).fill(NaN);
      this.found = new Float64Array(wires.length).fill(NaN);
      this.alike = new Uint8Array(wires.length);
      this.volts = new Float64Array(nets);
      this.mean = new Float64Array(nets).fill(NaN);
      this.held = new Float64Array(nets).fill(NaN);
      this.calm = new Uint8Array(nets);
    }
    this.forget();
  }
}
