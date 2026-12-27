// The LM386 against its datasheet: what it amplifies by with each thing on its gain pins, and how far its output goes.

import { describe, expect, it } from 'vitest';
import type { GeneratorDoc } from '../src/engine/circuit';
import { Bench, h, pinHole, railNear, sameStrip } from './helpers/bench';

const START = 20;

/** One at column 20 on `volts`, a generator on its + input through 1 µF and its − input on ground. */
class Amp extends Bench {
  private readonly used = new Map<string, number>();

  constructor(volts: number, signal: Partial<GeneratorDoc> | null = null) {
    super(false);
    this.doc.parts.pop();
    (this.doc.supplies ??= []).push({ id: 's', x: -80, z: 0, volts, limit: 3 });
    const wire = (board: string, hole: string, to: string): void =>
      void this.doc.wires.push({ id: `x${this.doc.wires.length}`, a: { board, hole }, b: h(to), color: 'red' });
    wire('s', '+', railNear('T+', 2));
    wire('s', '-', railNear('T-', 2));
    this.wire(railNear('T+', 5), railNear('B+', 5)).wire(railNear('T-', 5), railNear('B-', 5));
    this.chip('u', 'LM386', START);
    this.toRail(this.pin(2), pinHole('LM386', START, 2)[0] <= 'e' ? 'T-' : 'B-', 10);
    if (signal) {
      const g = { id: 'g', x: -80, z: 60, wave: 'sine', hz: 1000, volts: 0.1, offset: 0, ...signal } as GeneratorDoc;
      (this.doc.generators ??= []).push(g);
      wire('g', 'GND', railNear('T-', 50));
      wire('g', 'OUT', this.pin(3));
    }
  }

  /** A free hole in the strip of pin `n`. */
  pin(n: number): string {
    const hole = sameStrip(pinHole('LM386', START, n));
    const k = (this.used.get(hole) ?? 0) + 1;
    this.used.set(hole, k);
    const letters = hole[0] === 'a' ? 'abcd' : 'jihg';
    return `${letters[k]}${hole.slice(1)}`;
  }
  start(): this {
    this.run();
    this.sim.advance(0.15);
    return this;
  }
  /** The least and the most at a hole over `seconds`. */
  swing(hole: string, seconds = 2e-3): [number, number] {
    const v = Array.from({ length: 400 }, () => (this.sim.advance(seconds / 400), this.v(hole)));
    return [Math.min(...v), Math.max(...v)];
  }
  /** How many times bigger what comes out is than the generator's `volts`. */
  gain(volts: number, seconds?: number): number {
    const [low, high] = this.swing(sameStrip(pinHole('LM386', START, 5)), seconds);
    return (high - low) / volts;
  }
  says(): string[] {
    return this.sim
      .snapshot()
      .problems.filter((p) => p.partId === 'u')
      .map((p) => p.message);
  }
}
const out = sameStrip(pinHole('LM386', START, 5));

describe('an LM386', () => {
  it('rests with its output at half its supply', () => {
    for (const volts of [5, 9, 12]) {
      const b = new Amp(volts);
      const plus = b.pin(3);
      const open = new Amp(volts).start();
      b.toRail(plus, 'T-', 40);
      expect(b.start().v(out)).toBeCloseTo(volts / 2, 1);
      // An input left open sits at 12.5 mV, by what its transistor lets out, and the output 20 times that further up.
      expect(open.v(plus)).toBeCloseTo(0.0125, 3);
      expect(open.v(out) - b.v(out)).toBeCloseTo(0.25, 1);
      for (const pin of [1, 8]) expect(b.v(sameStrip(pinHole('LM386', START, pin)))).toBeCloseTo(1.2, 1);
      expect(b.says()).toEqual([]);
    }
  });

  // To pin 1 goes the signal itself as well, which makes 21 of 20: 26 dB is what the datasheet says.
  it('amplifies 20 times, 200 with a capacitor from pin 1 to 8, and in between with a resistor', () => {
    const plain = new Amp(9, { volts: 0.1 }).start();
    expect(20 * Math.log10(plain.gain(0.1))).toBeCloseTo(26.4, 1);
    expect(plain.says()).toEqual([]);

    const most = new Amp(9, { volts: 0.02 });
    most.part('c', 'cap-electrolytic', [most.pin(1), most.pin(8)], { value: 10e-6 });
    expect(Math.abs(most.start().gain(0.02) - 200)).toBeLessThan(6);

    const between = new Amp(9, { volts: 0.05 });
    between.part('r', 'resistor', [between.pin(1), 'a45'], { value: 1200 });
    between.part('c', 'cap-electrolytic', ['b45', between.pin(8)], { value: 10e-6 });
    // 30 kΩ over the 150 Ω and what 1.35 kΩ and 1.2 kΩ come to side by side.
    expect(between.start().gain(0.05)).toBeCloseTo(39.2, 0);
  }, 60_000);

  it('gives way with frequency: 3 dB down by about 300 kHz', () => {
    const at = (hz: number): number => new Amp(6, { volts: 0.05, hz }).start().gain(0.05, 4 / hz);
    expect(at(10_000)).toBeCloseTo(21, 0);
    expect(at(300_000)).toBeGreaterThan(12);
    expect(at(300_000)).toBeLessThan(16);
  }, 60_000);

  it('has more bass with a resistor and a capacitor from pin 1 to its output', () => {
    const at = (hz: number): number => {
      const b = new Amp(9, { volts: 0.1, hz });
      b.part('r', 'resistor', [b.pin(1), 'a45'], { value: 10_000 });
      b.part('c', 'cap-ceramic', ['b45', b.pin(5)], { value: 0.033e-6 });
      return b.start().gain(0.1, 2 / hz);
    };
    expect(at(30)).toBeGreaterThan(18.5);
    expect(at(10_000)).toBeCloseTo(9, 0);
  }, 60_000);

  it('drives a speaker as far as its curves go', () => {
    // Peak to peak into 8 Ω: about 4 V on 6 V and 6 V on 9 V, and into nothing 4.8 V on 6.
    const into = (volts: number, ohms: number | null): number => {
      const b = new Amp(volts, { volts: 0.8 });
      if (ohms) {
        b.part('c', 'cap-electrolytic', [b.pin(5), 'f45'], { value: 1000e-6 });
        b.part('r', 'resistor', ['g45', railNear('B-', 45)], { value: ohms });
      }
      const [low, high] = b.start().swing(ohms ? 'h45' : out);
      return high - low;
    };
    expect(into(6, null)).toBeCloseTo(4.8, 0);
    expect(Math.abs(into(6, 8) - 4.1)).toBeLessThan(0.3);
    expect(Math.abs(into(9, 8) - 6)).toBeLessThan(0.4);
    expect(Math.abs(into(9, 4) - 3.5)).toBeLessThan(0.4);
  }, 60_000);

  it('says when an input or its supply is too high', () => {
    const b = new Amp(9);
    b.toRail(b.pin(3), 'T+', 40);
    expect(b.start().says()).toContain('Too much voltage on pin 3: 9.0 V, limit 0.4 V.');
    expect(new Amp(18).start().says()).toContain('Supply too high: 18.0 V, limit 15 V.');
  });
});
