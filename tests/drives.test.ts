import { describe, expect, it } from 'vitest';
import { Network } from '../src/engine/sim/electrical';
import type { Wave } from '../src/engine/sim/wave';

const sine = (hz: number, amp: number, dc = 0): Wave => ({ dc, amp, omega: 2 * Math.PI * hz, lambda: 0, from: 0 });
/** A straight line from `from` to `to` volts in `seconds`, as an exponential too slow to see bend. */
const ramp = (from: number, to: number, seconds: number, at = 0): Wave => {
  const lambda = 1e-5 / seconds;
  const amp = (from - to) / 1e-5;
  return { dc: from - amp, amp, omega: 0, lambda, from: at };
};

/** Net 0 is 0 V and net 1 is 5 V; the drive is on net 2. */
function rig(build: (net: Network) => void, wave: Wave, ohms = 50) {
  const net = new Network(
    6,
    new Map([
      [0, 0],
      [1, 5],
    ]),
  );
  build(net);
  const drive = net.addDrive(2, 1 / ohms, wave);
  net.compile(0);
  let t = 0;
  let events = 0;
  const thresholds = new Map<number, number[]>();
  const crossed: number[] = [];
  return {
    net,
    drive,
    thresholds,
    crossed,
    get events() {
      return events;
    },
    to(end: number) {
      for (;;) {
        net.predict(t, (n, out) => out.push(...(thresholds.get(n) ?? [])));
        const next = net.nextEvent();
        if (next > end) break;
        t = next;
        net.advanceTo(t);
        crossed.push(t);
        net.fire(t, () => {});
        net.solveDirty(t, () => {});
        if (++events > 50_000) throw new Error(`stuck at ${t}`);
      }
      t = end;
      net.advanceTo(t);
      return this;
    },
    v: (n: number) => net.volts[n],
  };
}

describe('something driving a circuit with a voltage that moves', () => {
  it('goes through a filter as theory has it, from the first moment on', () => {
    const [R, C, hz] = [1000, 1e-6, 200];
    const r = rig(
      (net) => {
        net.addBranch(2, 3, 1 / (R - 50));
        net.addCapacitor(3, 0, C, 0);
      },
      sine(hz, 2, 1),
    );
    const w = 2 * Math.PI * hz;
    const [k, tau] = [w * R * C, R * C];
    for (let t = 0.0002; t < 0.02; t += 0.0002) {
      const settled = (2 / (1 + k * k)) * (Math.sin(w * t) - k * Math.cos(w * t)) + 1;
      const start = (2 / (1 + k * k)) * k - 1;
      expect(r.to(t).v(3)).toBeCloseTo(settled + start * Math.exp(-t / tau), 3);
    }
    expect(r.events).toBeLessThan(5);
  });

  it('is followed at once where nothing remembers', () => {
    const r = rig((net) => net.addBranch(2, 0, 1 / 50), sine(1000, 4));
    for (const t of [0.0001, 0.00025, 0.0006]) expect(r.to(t).v(2)).toBeCloseTo(2 * Math.sin(2000 * Math.PI * t), 9);
  });

  it('lights an LED for the part of each cycle that gets past it', () => {
    const [vf, g, amp, ohms] = [2, 1 / 12, 5, 220];
    const r = rig((net) => net.addDiode(2, 0, vf, g), sine(1000, amp), ohms);
    r.to(0.1);
    // Its real curve: `vf` at 10 mA, and twice the thermal voltage for e times the current, besides its 12 ohms.
    const through = (volts: number): number => {
      let [low, high] = [-60, 0];
      for (let k = 0; k < 60; k++) {
        const mid = (low + high) / 2;
        const i = Math.exp(mid);
        if (vf + 2 * 0.02585 * Math.log(i / 0.01) + i * (ohms + 12) > volts) high = mid;
        else low = mid;
      }
      return Math.exp(low);
    };
    let sum = 0;
    for (let i = 0; i < 10_000; i++) sum += through(amp * Math.sin((2 * Math.PI * i) / 10_000));
    const average = sum / 10_000;
    expect(r.net.dQ[0] / 0.1 / average).toBeCloseTo(1, 3);
    // Twice a cycle, as it comes on and goes off.
    expect(r.events).toBeLessThan(210);
  });

  it('is seen crossing a level when it does, and not when it can’t', () => {
    const r = rig(() => {}, sine(50, 3, 1));
    r.thresholds.set(2, [2.5]);
    r.to(0.1);
    const first = Math.asin(0.5) / (100 * Math.PI);
    expect(r.crossed).toHaveLength(10);
    expect(r.crossed[0]).toBeCloseTo(first, 9);
    expect(r.crossed[1]).toBeCloseTo(0.01 - first, 9);
    expect(r.crossed[8]).toBeCloseTo(0.08 + first, 9);
    const out = rig(() => {}, sine(50, 3, 1));
    out.thresholds.set(2, [4.5]);
    expect(out.to(0.1).crossed).toEqual([]);
  });

  it('goes up in a straight line, and a filter lags behind it', () => {
    const [R, C] = [1000, 1e-6];
    const r = rig(
      (net) => {
        net.addBranch(2, 3, 1 / (R - 50));
        net.addCapacitor(3, 0, C, 0);
      },
      ramp(0, 5, 0.01),
    );
    for (const t of [0.001, 0.004, 0.009]) {
      const slope = 500;
      expect(r.to(t).v(3)).toBeCloseTo(slope * (t - R * C * (1 - Math.exp(-t / (R * C)))), 3);
    }
    // Turned round at the top, it goes back down from where it is.
    const top = r.to(0.01).v(3);
    r.net.setDrive(r.drive, ramp(5, 0, 0.01, 0.01));
    r.net.solveDirty(0.01, () => {});
    expect(r.v(3)).toBeCloseTo(top, 6);
    expect(r.to(0.0199).v(3)).toBeCloseTo(0.05 + 0.5, 1);
  });

  it('is amplified and filtered by an op-amp', () => {
    // Inverting, a gain of 10 with a corner at 159 Hz: at 1590 Hz it's down to 1.
    const r = rig(
      (net) => {
        net.addBranch(2, 3, 1 / 950);
        net.addBranch(3, 4, 1 / 10_000);
        net.addCapacitor(3, 4, 1e-7, 0);
        const k = net.addAmp(0, 3, 4, 1e5, 1 / 50);
        net.setAmp(k, { high: 10, low: -10, mid: 0, source: 0.02, sink: 0.02 });
      },
      sine(1591.5, 0.5),
    );
    let peak = 0;
    for (let t = 0.05; t < 0.052; t += 1e-6) peak = Math.max(peak, r.to(t).v(4));
    expect(peak).toBeCloseTo(0.5 * (10 / Math.hypot(1, 10)), 2);
  });
});
