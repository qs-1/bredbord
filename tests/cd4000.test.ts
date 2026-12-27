// The CD4000 chips: two counters, a digit's decoder and six Schmitt inverters, against their datasheets.

import { describe, expect, it } from 'vitest';
import { displayId, SEGMENT_PINS } from '../src/engine/parts';
import { CHIP_MODELS, FAMILIES } from '../src/engine/sim/chips';
import { Bench, h, pinHole, railNear, sameStrip } from './helpers/bench';

/** One of them on a board at `volts`, with its inputs held as they're set. */
class Rig {
  readonly b = new Bench(false);
  private readonly tied = new Map<number, string>();

  constructor(
    readonly id: string,
    volts = 5,
    inputs: Record<number, 0 | 1> = {},
  ) {
    const { b } = this;
    b.doc.supplies = [{ id: 's1', x: 0, z: 200, volts, limit: 1 }];
    for (const [end, rails] of [
      ['+', ['T+2', 'B+2']],
      ['-', ['T-2', 'B-2']],
    ] as const)
      for (const to of rails)
        b.doc.wires.push({
          id: `s${to}`,
          a: { board: 's1', hole: end },
          b: h(to),
          color: end === '+' ? 'red' : 'black',
        });
    b.chip('u', id, 20);
    this.set(inputs);
  }

  strip(pin: number): string {
    return sameStrip(pinHole(this.id, 20, pin));
  }

  /** Ties inputs to + or to ground, and lets it settle. */
  set(inputs: Record<number, 0 | 1>): this {
    const { doc } = this.b;
    for (const [pin, level] of Object.entries(inputs)) {
      const was = this.tied.get(Number(pin));
      doc.wires = doc.wires.filter((w) => w.id !== was);
      const top = this.strip(Number(pin))[0] === 'a';
      this.b.toRail(this.strip(Number(pin)), `${top ? 'T' : 'B'}${level ? '+' : '-'}`, 5);
      this.tied.set(Number(pin), doc.wires.at(-1)!.id);
    }
    this.b.run();
    return this;
  }

  /** One clock pulse on `pin`. */
  pulse(pin: number): this {
    return this.set({ [pin]: 1 }).set({ [pin]: 0 });
  }

  high(pin: number): boolean {
    return this.b.v(this.strip(pin)) > 2;
  }
  which(pins: readonly number[]): number[] {
    return pins.flatMap((pin, i) => (this.high(pin) ? [i] : []));
  }
}

const shape = (rig: Rig, pins: readonly number[]): string =>
  rig
    .which(pins)
    .map((i) => 'abcdefg'[i])
    .join('');

describe('a CD4017', () => {
  const [CARRY, INHIBIT, CLOCK, RESET] = [12, 13, 14, 15];
  const OUTPUTS = [3, 2, 4, 7, 10, 1, 5, 6, 9, 11];

  it('has one output high at a time, and a carry that rises every ten', () => {
    const rig = new Rig('CD4017', 5, { [CLOCK]: 0, [INHIBIT]: 0, [RESET]: 0 });
    for (let n = 0; n < 12; n++) {
      expect(rig.which(OUTPUTS), `after ${n} pulses`).toEqual([n % 10]);
      expect(rig.high(CARRY)).toBe(n % 10 < 5);
      rig.pulse(CLOCK);
    }
  });

  it('stops for its inhibit, counts as that falls with the clock high, and starts over for its reset', () => {
    const rig = new Rig('CD4017', 5, { [CLOCK]: 0, [INHIBIT]: 0, [RESET]: 0 }).pulse(CLOCK).pulse(CLOCK);
    rig
      .set({ [INHIBIT]: 1 })
      .pulse(CLOCK)
      .pulse(CLOCK);
    expect(rig.which(OUTPUTS)).toEqual([2]);
    rig.set({ [CLOCK]: 1 });
    expect(rig.which(OUTPUTS)).toEqual([2]);
    rig.set({ [INHIBIT]: 0 });
    expect(rig.which(OUTPUTS)).toEqual([3]);
    rig.set({ [RESET]: 1 });
    expect(rig.which(OUTPUTS)).toEqual([0]);
  });

  it('starts over by itself when an output is wired to its reset', () => {
    // Q4 to RESET counts to four: the usual way to a shorter light.
    const rig = new Rig('CD4017', 5, { [CLOCK]: 0, [INHIBIT]: 0 });
    rig.b.wire(rig.strip(10).replace('j', 'i').replace('a', 'b'), rig.strip(RESET));
    rig.b.run();
    const seen = Array.from({ length: 6 }, () => {
      const [now] = rig.which(OUTPUTS);
      rig.pulse(CLOCK);
      return now;
    });
    expect(seen).toEqual([0, 1, 2, 3, 0, 1]);
  });

  it('holds an LED with no resistor to what its outputs can give, and works from 9 V', () => {
    const lit = (volts: number): number => {
      const rig = new Rig('CD4017', volts, { [CLOCK]: 0, [INHIBIT]: 0, [RESET]: 0 });
      rig.b.part('led', 'led-red', [rig.strip(3).replace('a', 'b'), railNear('T-', 40)]);
      const r = rig.b.run();
      expect(r.problems).toEqual([]);
      return r.leds.get('led')!.current * 1000;
    };
    // The datasheet's curves: a P-channel output gives about 4 mA with 3 V across it at 5 V, 15 with 7 V at 9.
    expect(lit(5)).toBeCloseTo(4.7, 0);
    expect(lit(9)).toBeGreaterThan(13);
    expect(lit(9)).toBeLessThan(17);
  });
});

describe('a CD4026', () => {
  const [CLOCK, INHIBIT, ENABLE, ENABLED, CARRY, C_ALWAYS, RESET] = [1, 2, 3, 4, 5, 14, 15];
  const SEGMENTS = [10, 12, 13, 9, 11, 6, 7];
  const start = { [CLOCK]: 0, [INHIBIT]: 0, [ENABLE]: 1, [RESET]: 0 } as const;

  it('counts through the digits, with tails on the 6 and the 9', () => {
    const rig = new Rig('CD4026', 5, start);
    const shapes = Array.from({ length: 10 }, () => {
      const now = [shape(rig, SEGMENTS), rig.high(CARRY), rig.high(C_ALWAYS)];
      rig.pulse(CLOCK);
      return now;
    });
    expect(shapes.map(([s]) => s)).toEqual('abcdef bc abdeg abcdg bcfg acdfg acdefg abc abcdefg abcdfg'.split(' '));
    expect(shapes.map(([, carry]) => carry)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => n < 5));
    expect(shapes.map(([, , c]) => c)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => n !== 2));
  });

  it('goes dark with its display enable low, and counts on', () => {
    const rig = new Rig('CD4026', 5, start).set({ [ENABLE]: 0 });
    expect([shape(rig, SEGMENTS), rig.high(ENABLED), rig.high(C_ALWAYS)]).toEqual(['', false, true]);
    rig.pulse(CLOCK).set({ [ENABLE]: 1 });
    expect([shape(rig, SEGMENTS), rig.high(ENABLED)]).toEqual(['bc', true]);
  });

  it('clocks the next digit from its carry', () => {
    const rig = new Rig('CD4026', 5, start);
    rig.b.chip('v', 'CD4026', 40);
    const next = (pin: number): string => sameStrip(pinHole('CD4026', 40, pin));
    rig.b.wire(rig.strip(CARRY).replace('a', 'b'), next(CLOCK));
    rig.b.toRail(next(INHIBIT), 'T-', 45).toRail(next(ENABLE), 'T+', 45).toRail(next(RESET), 'B-', 45);
    for (let n = 0; n < 12; n++) rig.pulse(CLOCK);
    const tens = SEGMENTS.flatMap((pin, i) => (rig.b.v(next(pin)) > 2 ? ['abcdefg'[i]] : [])).join('');
    expect([tens, shape(rig, SEGMENTS)]).toEqual(['bc', 'abdeg']);
  });
});

describe('a CD4511', () => {
  const [LAMP, BLANK, LATCH] = [3, 4, 5];
  const SEGMENTS = [13, 12, 11, 10, 9, 15, 14];
  const number = (n: number): Record<number, 0 | 1> =>
    Object.fromEntries([7, 1, 2, 6].map((pin, i) => [pin, ((n >> i) & 1) as 0 | 1]));
  const start = { [LAMP]: 1, [BLANK]: 1, [LATCH]: 0 } as const;

  it('makes 0 to 9 of its inputs, and nothing of more', () => {
    const rig = new Rig('CD4511', 5, { ...start, ...number(0) });
    const shapes = Array.from({ length: 16 }, (_, n) => shape(rig.set(number(n)), SEGMENTS));
    expect(shapes).toEqual([
      ...'abcdef bc abdeg abcdg bcfg acdfg cdefg abc abcdefg abcfg'.split(' '),
      ...Array<string>(6).fill(''),
    ]);
  });

  it('holds its number while LE is high, and lights or blanks everything', () => {
    const rig = new Rig('CD4511', 5, { ...start, ...number(4) });
    rig.set({ [LATCH]: 1 }).set(number(1));
    expect(shape(rig, SEGMENTS)).toBe('bcfg');
    expect(shape(rig.set({ [BLANK]: 0 }), SEGMENTS)).toBe('');
    // The lamp test wins over blanking.
    expect(shape(rig.set({ [LAMP]: 0 }), SEGMENTS)).toBe('abcdefg');
    expect(shape(rig.set({ [LAMP]: 1, [BLANK]: 1, [LATCH]: 0 }), SEGMENTS)).toBe('bc');
  });

  it('lights a common cathode digit', () => {
    const rig = new Rig('CD4511', 5, { ...start, ...number(3) });
    // Straight to the segment lets too much through: the chip says so.
    rig.b.part('d', displayId('cathode', 'red'), DIGIT);
    rig.b.toRail('a42', 'T-', 42);
    const drive = (ohms: number): string[] => {
      rig.b.doc.parts = rig.b.doc.parts.filter((p) => !/^r\d/.test(p.id));
      rig.b.doc.wires = rig.b.doc.wires.filter((w) => !/^r\d/.test(w.id));
      SEGMENTS.forEach((pin, i) => {
        const from = rig.strip(pin).replace('j', 'h').replace('a', 'b');
        const to = DIGIT[SEGMENT_PINS[i] - 1];
        const end = `${to[0] === 'd' ? 'b' : 'i'}${to.slice(1)}`;
        rig.b.part(`r${i}`, 'resistor', [from, end], { value: ohms });
      });
      return rig.b.run().problems.map((p) => p.message);
    };
    expect(drive(330)).toEqual([]);
    const segments = rig.b.sim.snapshot().segments.get('d')!;
    expect(segments.map((s) => s.current > 0.005).slice(0, 7)).toEqual([true, true, true, true, false, false, true]);
    expect(drive(1).join()).toMatch(/limit 25 mA/);
  });
});

/** The holes of a digit across the channel, pin 1 at d40. */
const DIGIT = [40, 41, 42, 43, 44].map((c) => `d${c}`).concat([44, 43, 42, 41, 40].map((c) => `g${c}`));

describe('a CD40106', () => {
  it('switches where its datasheet says, at 5 V and at 15', () => {
    const { rise, fall } = CHIP_MODELS.CD40106.schmitt!;
    for (const [volts, up, down] of [
      [5, 2.9, 1.9],
      [10, 5.9, 3.9],
      [15, 8.8, 5.8],
    ]) {
      expect(rise * volts).toBeCloseTo(up, 1);
      expect(fall * volts).toBeCloseTo(down, 1);
    }
  });

  it('makes a clock with a resistor and a capacitor, as fast at 5 V as at 12', () => {
    const period = (volts: number): number => {
      const rig = new Rig('CD40106', volts, { 3: 0, 5: 0, 9: 0, 11: 0, 13: 0 });
      const [input, out] = [rig.strip(1), rig.strip(2)];
      const [f, g] = input[0] === 'j' ? ['h', 'i'] : ['b', 'c'];
      rig.b.part('r', 'resistor', [`${f}${input.slice(1)}`, `${f}${out.slice(1)}`], { value: 47_000 });
      rig.b.part('c', 'cap-ceramic', [`${g}${input.slice(1)}`, railNear(input[0] === 'j' ? 'B-' : 'T-', 50)], {
        value: 100e-9,
      });
      rig.b.run();
      const edges: number[] = [];
      let was = true;
      for (let t = 0; t < 0.05; t += 5e-5) {
        rig.b.sim.advance(5e-5);
        const now = rig.b.v(out) > volts / 2;
        if (now && !was) edges.push(rig.b.sim.time);
        was = now;
      }
      return (edges.at(-1)! - edges[1]) / (edges.length - 2);
    };
    // R·C·ln of how far it goes each way: ln((1 − .388)/(1 − .587) · .587/.388).
    const wanted = 47_000 * 100e-9 * Math.log(((1 - 0.388) / (1 - 0.587)) * (0.587 / 0.388));
    for (const volts of [5, 12]) expect(period(volts) / wanted).toBeCloseTo(1, 1);
  });
});

describe('their outputs', () => {
  it('give and take what the datasheet says, about', () => {
    const { roh, rol } = FAMILIES.CD4000;
    // Typical, with half the supply across a P-channel output at 5 V: 3.2 mA. Curves at 10 V: 19 mA with 8 V across it.
    expect((2.5 / roh(5)) * 1000).toBeCloseTo(3.7, 1);
    expect((8 / roh(10)) * 1000).toBeCloseTo(18, 0);
    expect((3 / rol(5)) * 1000).toBeCloseTo(3.75, 1);
    // A CD4511's, high: 4.55 V with nothing on it and 3.55 giving 25 mA.
    const { voh, roh: strong } = FAMILIES.CD4511;
    expect(voh(5) - 0.025 * strong(5)).toBeCloseTo(3.55, 2);
    expect(voh(5) - 0.01 * strong(5)).toBeCloseTo(4.1, 1);
  });
});
