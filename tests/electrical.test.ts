import { describe, expect, it } from 'vitest';
import { Network } from '../src/engine/sim/electrical';

describe('Electrical network', () => {
  const network = (count: number, fixed: [number, number][], build: (n: Network) => void): Network => {
    const n = new Network(count, new Map(fixed));
    build(n);
    n.compile(0);
    return n;
  };

  it('splits a voltage across a divider', () => {
    const n = network(
      3,
      [
        [0, 5],
        [2, 0],
      ],
      (n) => {
        n.addBranch(0, 1, 1 / 1000);
        n.addBranch(1, 2, 1 / 1000);
      },
    );
    expect(n.volts[1]).toBeCloseTo(2.5, 6);
  });

  it('drops the forward voltage across a conducting LED', () => {
    const n = network(
      3,
      [
        [0, 5],
        [2, 0],
      ],
      (n) => {
        n.addBranch(1, 2, 1 / 470);
        n.addDiode(0, 1, 2, 1 / 10);
      },
    );
    expect(n.diodeCurrent(0)).toBeCloseTo(3 / 480, 5);
  });

  it('sees two things that happen at the very same voltage', () => {
    // An amplifier that gives all it can till its output is at 2 V, where a diode from 5 V to it stops carrying.
    const n = new Network(
      3,
      new Map([
        [0, 0],
        [1, 5],
      ]),
    );
    n.addBranch(2, 0, 1 / 10_000);
    n.addCapacitor(2, 0, 2e-8, 0);
    n.addDiode(1, 2, 3, 1 / 15);
    n.setAmp(n.addAmp(1, 0, 2, 1e5, 1 / 40), { high: 3.6, low: 0, mid: 2.5, source: 0.04, sink: 0.02 });
    n.compile(0);
    const none = (): void => {};
    n.predict(0, none);
    while (n.nextEvent() < 0.01) {
      const t = n.nextEvent();
      n.advanceTo(t);
      n.fire(t, none);
      n.solveDirty(t, none);
      n.predict(t, none);
    }
    n.advanceTo(0.01);
    expect(n.volts[2]).toBeCloseTo((3.6 * 10_000) / 10_040, 3);
  });

  it('keeps a reverse-biased LED dark', () => {
    const n = network(
      3,
      [
        [0, 0],
        [2, 5],
      ],
      (n) => {
        n.addBranch(1, 2, 1 / 470);
        n.addDiode(0, 1, 2, 1 / 10);
      },
    );
    expect(n.diodeCurrent(0)).toBe(0);
  });

  it('reports nets with nothing driving them as floating', () => {
    const n = network(2, [[0, 5]], () => {});
    expect(Number.isNaN(n.volts[1])).toBe(true);
  });

  it('charges a capacitor along the exact RC curve', () => {
    // 1 kΩ into 1 µF: one time constant is 1 ms.
    const n = network(
      3,
      [
        [0, 5],
        [2, 0],
      ],
      (n) => {
        n.addBranch(0, 1, 1 / 1000);
        n.addCapacitor(1, 2, 1e-6, 0);
      },
    );
    expect(n.volts[1]).toBeCloseTo(0, 3);
    n.advanceTo(1e-3);
    expect(n.volts[1]).toBeCloseTo(5 * (1 - Math.exp(-1)), 3);
    n.advanceTo(10e-3);
    expect(n.volts[1]).toBeCloseTo(5, 3);
    expect(n.capacitorVolts(0)).toBeCloseTo(5, 3);
  });

  it('predicts exactly when a capacitor reaches a threshold', () => {
    const n = network(
      3,
      [
        [0, 5],
        [2, 0],
      ],
      (n) => {
        n.addBranch(0, 1, 1 / 1000);
        n.addCapacitor(1, 2, 1e-6, 0);
      },
    );
    n.predict(0, (net, out) => {
      if (net === 1) out.push(2.5);
    });
    // Off by a hundred-thousandth: the capacitor's 10 mΩ series resistance.
    expect(n.nextEvent() / (Math.log(2) * 1e-3)).toBeCloseTo(1, 4);
  });

  it('handles two capacitors coupled through resistors', () => {
    // Two RC stages in a row: the second lags the first but both end at the supply.
    const n = network(
      4,
      [
        [0, 5],
        [3, 0],
      ],
      (n) => {
        n.addBranch(0, 1, 1 / 1000);
        n.addCapacitor(1, 3, 1e-6, 0);
        n.addBranch(1, 2, 1 / 1000);
        n.addCapacitor(2, 3, 1e-6, 0);
      },
    );
    n.advanceTo(0.5e-3);
    expect(n.volts[1]).toBeGreaterThan(n.volts[2]);
    n.advanceTo(30e-3);
    expect(n.volts[1]).toBeCloseTo(5, 3);
    expect(n.volts[2]).toBeCloseTo(5, 3);
  });

  it('switches a one-way link off without upsetting what remembers its state beside it', () => {
    const npn = {
      pnp: false,
      betaF: 150,
      betaR: 2,
      emitter: { vf: 0.65, ohms: 2 },
      collector: { vf: 0.6, ohms: 2 },
    };
    const [VCC, GND, C1, B1, C2, B2, OUT] = [0, 1, 2, 3, 4, 5, 6];
    let [link, push] = [0, 0];
    // Two transistors that each hold the other off, and a driver's output joined to one of them.
    const n = network(
      7,
      [
        [VCC, 5],
        [GND, 0],
      ],
      (n) => {
        for (const c of [C1, C2]) n.addBranch(VCC, c, 1 / 1000);
        n.addBranch(C1, B2, 1 / 10_000);
        n.addBranch(C2, B1, 1 / 10_000);
        n.addTransistor(C1, B1, GND, npn);
        n.addTransistor(C2, B2, GND, npn);
        link = n.addDiode(VCC, OUT, Infinity, 0);
        n.addBranch(OUT, C1, 1 / 100_000);
        n.addBranch(OUT, C2, 1 / 100_000);
        push = n.addSlot(B1);
      },
    );
    const settle = (): boolean[] => {
      n.solveDirty(0, () => {});
      expect([...n.volts].every(Number.isFinite)).toBe(true);
      return [n.volts[C1] < 1, n.volts[C2] < 1];
    };
    for (const [volts, held] of [
      [5, [true, false]],
      [0, [false, true]],
    ] as const) {
      n.setSlot(push, 1 / 100, volts);
      settle();
      n.setSlot(push, 0, 0);
      expect(settle()).toEqual(held);
      for (let i = 0; i < 3; i++) {
        n.setDiode(link, 1, 0.5);
        expect(settle()).toEqual(held);
        n.setDiode(link, 0, 0);
        expect(settle()).toEqual(held);
      }
    }
  });
});
