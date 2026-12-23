import { describe, expect, it } from 'vitest';
import { Bench, h, pinHole } from './helpers/bench';

/** A double op-amp or comparator at column 20, and holes in the strip of each of its pins. */
class Amp extends Bench {
  private used = new Map<number, number>();
  constructor(readonly def: string) {
    super();
    this.chip('u', def, 20);
    this.used.set(4, 1).set(8, 1);
  }
  pin(n: number): string {
    const hole = pinHole(this.def, 20, n);
    const k = this.used.get(n) ?? 0;
    this.used.set(n, k + 1);
    return `${(hole[0] <= 'e' ? 'abcd' : 'jihg')[k]}${hole.slice(1)}`;
  }
  /** `volts` on a strip of its own, from a divider of 1 kΩ and what that takes. */
  divider(col: number, volts: number): string {
    this.part(`t${col}`, 'resistor', [`a${col}`, `a${col + 4}`], { value: 1000 * (5 / volts - 1) });
    this.part(`b${col}`, 'resistor', [`b${col}`, `b${col - 4}`], { value: 1000 });
    this.toRail(`c${col + 4}`, 'T+', col).toRail(`c${col - 4}`, 'T-', col);
    return `d${col}`;
  }
  says(): string[] {
    return this.sim
      .snapshot()
      .problems.filter((p) => p.partId === 'u')
      .map((p) => p.message);
  }
}

describe('an op-amp on a breadboard', () => {
  it('follows a voltage, as near its supply as its kind gets', () => {
    for (const [def, input, output] of [
      ['LM358', 2, 2],
      ['LM358', 4.5, 3.6],
      ['MCP6002', 4.5, 4.5],
      ['MCP6002', 0.3, 0.3],
    ] as const) {
      const b = new Amp(def);
      b.wire(b.pin(3), b.divider(40, input)).wire(b.pin(1), b.pin(2));
      b.run();
      expect(b.v(b.pin(1)), `${def} at ${input} V`).toBeCloseTo(output, 1);
    }
  });

  it('amplifies by its resistors, and leaves what it isn’t wired to alone', () => {
    const b = new Amp('LM358');
    b.wire(b.pin(3), b.divider(40, 0.3));
    b.part('f', 'resistor', [b.pin(1), 'f30'], { value: 9000 }).part('g', 'resistor', ['g30', 'g35'], { value: 1000 });
    b.wire('h30', b.pin(2)).toRail('h35', 'B-', 35);
    b.run();
    expect(b.v('j30')).toBeCloseTo(0.3, 2);
    expect(b.says()).toEqual([]);
    expect(b.sim.snapshot().volts(h(pinHole('LM358', 20, 1)))).toBeCloseTo(3, 1);
  });

  it('says when an input is open, out of its reach, or its output has no more to give', () => {
    const open = new Amp('LM358');
    open.wire(open.pin(3), open.divider(40, 2)).toRail(open.pin(1), 'B-', 30);
    open.run();
    expect(open.says()[0]).toMatch(/^Input not connected: pin 2/);

    const high = new Amp('LM358');
    high.wire(high.pin(1), high.pin(2)).toRail(high.pin(3), 'B+', 30);
    high.run();
    expect(high.says()).toEqual([]);
    const both = new Amp('LM358');
    both.toRail(both.pin(2), 'B+', 30).toRail(both.pin(3), 'B+', 40);
    both.part('r', 'resistor', [both.pin(1), 'f35'], { value: 1000 });
    both.run();
    expect(both.says()).toEqual(['Inputs too high: pins 2 and 3 are both over 3.5 V, the most it works up to here.']);

    const hard = new Amp('LM358');
    hard.wire(hard.pin(3), hard.divider(40, 3)).wire(hard.pin(1), hard.pin(2));
    hard.part('r', 'resistor', [hard.pin(1), 'f35'], { value: 10 }).toRail('g35', 'B-', 35);
    hard.run();
    expect(hard.says()).toEqual(['At its limit: pin 1 gives 40 mA, all it can.']);
    expect(hard.v('h35') + 0.4).toBeCloseTo(0.4, 5);
  });

  it('stops at its highest while it charges a capacitor with nothing on its + input', () => {
    const b = new Amp('LM358');
    b.wire(b.pin(2), b.divider(40, 1));
    b.part('c', 'cap-electrolytic', [b.pin(1), 'f35'], { value: 1e-5 }).toRail('g35', 'B-', 35);
    b.part('r', 'resistor', [b.pin(1), 'f30'], { value: 10_000 }).toRail('g30', 'B-', 30);
    b.run();
    b.sim.advance(0.5);
    // It went on up at 40 mA, to 400 V.
    expect(b.v(pinHole('LM358', 20, 1))).toBeCloseTo(3.6, 1);
  });

  it('needs its supply', () => {
    const b = new Amp('LM741');
    b.run();
    expect(b.says()).toEqual(['Supply too low: 5.0 V, needs 10 V.']);
  });
});

describe('a comparator on a breadboard', () => {
  it('pulls its output down or lets a resistor pull it up', () => {
    for (const [input, output] of [
      [2, 0],
      [3, 5],
    ]) {
      const b = new Amp('LM393');
      b.wire(b.pin(3), b.divider(40, input)).wire(b.pin(2), b.divider(52, 2.5));
      b.part('r', 'resistor', [b.pin(1), 'f35'], { value: 10_000 }).toRail('g35', 'B+', 35);
      b.run();
      expect(b.v(b.pin(1))).toBeCloseTo(output, 1);
      expect(b.says()).toEqual([]);
    }
  });

  it('blinks with a capacitor, and goes on from where it was after an edit', () => {
    // Thresholds of a third and two thirds of what it swings between, by three equal resistors.
    const b = new Amp('MCP6002');
    const [plus, minus, out] = [b.pin(3), b.pin(2), b.pin(1)];
    b.part('r1', 'resistor', [plus, 'j40'], { value: 10_000 }).toRail('i40', 'B+', 40);
    b.part('r2', 'resistor', [b.pin(3), 'j45'], { value: 10_000 }).toRail('i45', 'B-', 45);
    b.part('r3', 'resistor', [b.pin(3), b.pin(1)], { value: 10_000 });
    b.part('rt', 'resistor', [minus, out], { value: 47_000 });
    b.part('c', 'cap-ceramic', [b.pin(2), 'j50'], { value: 1e-6 }).toRail('i50', 'B-', 50);
    b.run();
    let turns = 0;
    let was = 0;
    b.sim.watcher = () => {
      const now = b.sim.netVolts(b.sim.netOf(h(out))) > 2.5 ? 1 : -1;
      if (now !== was) turns++;
      was = now;
    };
    b.sim.advance(1);
    // Each half is RC·ln 2.
    const half = 0.047 * Math.log(2);
    expect(turns).toBeGreaterThan(1 / half - 3);
    expect(turns).toBeLessThan(1 / half + 3);
    const before = b.v(out);
    b.part('led', 'led-red', ['a5', 'a8']);
    b.run();
    expect(Math.abs(b.v(out) - before)).toBeLessThan(0.1);
  });
});
