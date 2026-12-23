// Signals through transistors, diodes and op-amps, in circuits built on a board from parts and the signal generator.

import { describe, expect, it } from 'vitest';
import type { GeneratorDoc } from '../src/engine/circuit';
import { Connectivity } from '../src/engine/netlist';
import { Network } from '../src/engine/sim/electrical';
import { Bench, h, pinHole, railNear, sameStrip } from './helpers/bench';
import { tone } from './helpers/reference';
import { Q } from './helpers/stepped-rig';

/** A powered board with a generator's OUT in column 5 and its GND on the top − rail. */
function driven(set: Partial<GeneratorDoc>): Bench {
  const b = new Bench();
  b.doc.generators = [{ id: 'g1', x: -150, z: 0, wave: 'sine', hz: 1000, volts: 1, offset: 0, ...set }];
  b.doc.wires.push({ id: 'g1o', a: { board: 'g1', hole: 'OUT' }, b: h('a5'), color: 'red' });
  b.doc.wires.push({ id: 'g1g', a: { board: 'g1', hole: 'GND' }, b: h('T-1'), color: 'black' });
  return b;
}
const start = (b: Bench): Bench => (b.sim.run(b.doc, new Connectivity(b.doc), new Set(), true), b);
/** The tone at a hole over 5 turns of 1 kHz, once `settle` seconds have gone by. */
function hear(b: Bench, hole: string, settle: number): ReturnType<typeof tone> {
  b.sim.advance(settle);
  return tone(
    Array.from({ length: 1000 }, () => (b.sim.advance(5e-6), b.v(hole))),
    200,
  );
}
/** The one-transistor amplifier of every textbook, base in column 31, collector in 32 and emitter in 30. */
function amplifier(volts: number, bypass: boolean): Bench {
  const b = driven({ volts }).part('q', '2N3904', ['a30', 'a31', 'a32']);
  b.part('r1', 'resistor', ['b31', railNear('T+', 31)], { value: 33_000 });
  b.part('r2', 'resistor', ['c31', railNear('T-', 31)], { value: 10_000 });
  b.part('rc', 'resistor', ['b32', railNear('T+', 37)], { value: 2200 });
  b.part('re', 'resistor', ['b30', railNear('T-', 25)], { value: 470 });
  b.part('cin', 'cap-electrolytic', ['d31', 'b5'], { value: 1e-6 });
  if (bypass) b.part('ce', 'cap-electrolytic', ['c30', railNear('T-', 40)], { value: 100e-6 });
  return start(b);
}

describe('signals', () => {
  it('are amplified as much as they really would be', () => {
    // gm·Rc at 0.94 mA is 80; it isn't 548, which is what a junction with a corner in it made of this.
    const small = hear(amplifier(0.002, true), 'c32', 0.15);
    expect(small.height / 0.001).toBeGreaterThan(75);
    expect(small.height / 0.001).toBeLessThan(83);
    expect(small.distortion).toBeLessThan(0.02);
    const large = hear(amplifier(0.04, true), 'c32', 0.15);
    expect(large.distortion).toBeGreaterThan(0.12);
    const plain = hear(amplifier(0.1, false), 'c32', 0.03);
    expect(plain.height / 0.05).toBeCloseTo(4.4, 0);
  });

  it('are rounded off by diodes from well under their forward voltage', () => {
    const b = driven({ volts: 1 });
    b.part('r', 'resistor', ['b5', 'b15'], { value: 10_000 });
    b.part('d1', '1N4148', ['a15', railNear('T-', 15)]).part('d2', '1N4148', [railNear('T-', 20), 'c15']);
    const { height, distortion } = hear(start(b), 'd15', 0.003);
    expect(height).toBeCloseTo(0.415, 2);
    expect(distortion).toBeCloseTo(0.084, 2);
  });

  it('light an LED half the time, and charge a capacitor through a diode', () => {
    const b = driven({ volts: 10, hz: 200 });
    b.part('led', 'led-red', ['b5', 'b10']).part('r', 'resistor', ['c10', railNear('T-', 10)], { value: 330 });
    b.part('d', '1N4007', ['c5', 'c20']).part('c', 'cap-electrolytic', ['d20', railNear('T-', 20)], { value: 10e-6 });
    b.part('load', 'resistor', ['e20', railNear('T-', 26)], { value: 47_000 });
    start(b).sim.advance(0.1);
    b.sim.frame();
    b.sim.advance(0.05);
    b.sim.frame();
    const led = b.sim.snapshot().leds.get('led')!;
    expect(led.current).toBeGreaterThan(0.001);
    expect(led.current).toBeLessThan(0.006);
    expect(b.v('d20')).toBeGreaterThan(3.8);
    expect(b.v('d20')).toBeLessThan(4.7);
  });

  it('clock a chip through a transistor, once a turn', () => {
    const b = driven({ volts: 5, offset: 2.5 }).part('q', '2N3904', ['a10', 'a11', 'a12']);
    b.part('rb', 'resistor', ['b5', 'b11'], { value: 10_000 }).toRail('b10', 'T-', 8);
    b.part('rc', 'resistor', ['b12', railNear('T+', 14)], { value: 1000 });
    b.chip('u', '74LS74', 29);
    b.wire('g32', 'c12').wire('g31', 'g35').toRail('g30', 'B+', 20).toRail('g33', 'B+', 24);
    start(b).sim.advance(0.1);
    const { rises } = b.sim.edges(b.sim.netOf(h('h34')));
    expect(rises).toBeGreaterThanOrEqual(49);
    expect(rises).toBeLessThanOrEqual(51);
  });

  it('go through an op-amp with diodes round it, at the speed it has', () => {
    // Half of an LM358 that only follows upwards: the diode is inside its feedback, so its 0.6 V doesn't show.
    const rectifier = (hz: number): Bench => {
      const b = driven({ volts: 4, hz }).chip('u', 'LM358', 29);
      const [out, minus, plus] = [1, 2, 3].map((pin) => sameStrip(pinHole('LM358', 29, pin)));
      const beside = (hole: string): string => `${hole[0] === 'a' ? 'b' : 'i'}${hole.slice(1)}`;
      b.wire('b5', plus);
      b.part('d', '1N4148', [beside(out), 'b45']).wire('c45', beside(minus));
      b.part('r', 'resistor', ['d45', railNear('T-', 45)], { value: 10_000 });
      return start(b);
    };
    const slow = rectifier(100);
    slow.sim.advance(0.0425);
    expect(slow.v('e45')).toBeCloseTo(2, 1);
    slow.sim.advance(0.005);
    expect(slow.v('e45')).toBeLessThan(0.05);
    // At 60 kHz it would take 0.75 V a microsecond, and it has 0.3.
    const fast = rectifier(60_000);
    fast.sim.advance(1e-3);
    const most = Math.max(...Array.from({ length: 200 }, () => (fast.sim.advance(1e-6), fast.v('e45'))));
    expect(most).toBeLessThan(1.7);
  });

  it('are made by a transistor with three capacitors round it, at the rate the equations have it', () => {
    // A phase-shift oscillator: 100 nF and 4.7k three times over. A plain solver at 4 µs a step has it at 8.299 ms, and the
    // collector between 3.406 and 4.654 V. With a corner for a curve it was 9.54 ms, and up against the supply.
    const b = new Bench().part('q', '2N3904', ['a30', 'a31', 'a32']);
    b.part('r1', 'resistor', ['b31', railNear('T+', 31)], { value: 100_000 });
    b.part('r2', 'resistor', ['c31', railNear('T-', 31)], { value: 22_000 });
    b.part('rc', 'resistor', ['b32', railNear('T+', 37)], { value: 2200 });
    b.part('re', 'resistor', ['b30', railNear('T-', 25)], { value: 470 });
    b.part('ce', 'cap-electrolytic', ['c30', railNear('T-', 40)], { value: 100e-6 });
    const [c1, c2, c3] = [
      ['c32', 'a40'],
      ['c40', 'a45'],
      ['c45', 'd31'],
    ];
    [c1, c2, c3].forEach((holes, i) => b.part(`c${i}`, 'cap-ceramic', holes, { value: 1e-7 }));
    b.part('p1', 'resistor', ['b40', railNear('T-', 42)], { value: 4700 });
    b.part('p2', 'resistor', ['b45', railNear('T-', 46)], { value: 4700 });
    start(b).sim.advance(0.25);
    const n = b.sim.netOf(h('d32'));
    const v = Array.from({ length: 5000 }, () => (b.sim.advance(2e-5), b.sim.netVolts(n)));
    const [low, high] = [Math.min(...v), Math.max(...v)];
    const middle = (low + high) / 2;
    const rises = v.flatMap((x, i) =>
      i && v[i - 1] <= middle && x > middle ? [i - (x - middle) / (x - v[i - 1])] : [],
    );
    expect(((rises.at(-1)! - rises[0]) / (rises.length - 1)) * 2e-5).toBeCloseTo(8.299e-3, 4);
    expect(low).toBeCloseTo(3.406, 1);
    expect(high).toBeCloseTo(4.654, 1);
  });

  it('leave nothing to work out once they have died away', () => {
    const b = amplifier(0.01, true);
    delete b.doc.generators;
    b.doc.wires = b.doc.wires.filter(({ a }) => a.board !== 'g1');
    start(b);
    expect(b.sim.active).toBe(true);
    b.sim.advance(20);
    expect(b.sim.active).toBe(false);
    expect(b.sim.nextEventTime).toBe(Infinity);
    // 1.11 V at its base and 0.95 mA: what a real one has.
    expect(b.v('d31')).toBeCloseTo(1.114, 2);
    expect(b.v('d32')).toBeCloseTo(2.906, 2);
  });

  it('are left out of a transistor that is switched faster than they could be followed', () => {
    const net = new Network(4, new Map([[0, 0], [1, 5]])); // prettier-ignore
    const [BASE, OUT] = [2, 3];
    net.addTransistor(OUT, BASE, 0, { ...Q, emitter: { vf: 0.65, ohms: 50 }, collector: { vf: 0.58, ohms: 5 } });
    net.addBranch(1, OUT, 1 / 1000);
    net.addCapacitor(OUT, 0, 1e-6, 0);
    const pin = net.addSlot(BASE);
    net.compile(0);
    let t = 0;
    /** Runs it on, switched every `half` seconds; where the capacitor got to. */
    const go = (seconds: number, half: number): number[] => {
      const seen: number[] = [];
      for (const end = t + seconds; t < end;) {
        net.setSlot(pin, 1 / 100_000, seen.length % 2 ? 5 : 0);
        net.solveDirty(t, () => {});
        for (const to = t + half; t < to;) {
          net.predict(t, () => {});
          t = Math.min(to, net.nextEvent());
          net.advanceTo(t);
          net.fire(t, () => {});
        }
        seen.push(net.volts[OUT]);
      }
      return seen;
    };
    const aside = (): boolean =>
      (net as unknown as { clusters: { pace: { aside: boolean } }[] }).clusters[0].pace.aside;
    go(0.1, 0.005);
    expect(aside()).toBe(false);
    const before = net.volts[OUT];
    const quick = go(0.1, 2e-5);
    expect(aside()).toBe(true);
    // The capacitor doesn't jump as it changes over, and gets to where it should: 5 V through 1k half the time against 6.5 mA the other.
    expect(Math.abs(quick[0] - before)).toBeLessThan(0.2);
    for (let i = 1; i < quick.length; i++) expect(Math.abs(quick[i] - quick[i - 1])).toBeLessThan(0.2);
    go(1, 0.005);
    expect(aside()).toBe(false);
  });

  it('are counted, however fast they turn round between events', () => {
    for (const hz of [200, 3000]) {
      const b = driven({ volts: 6, hz });
      b.part('r', 'resistor', ['b5', 'b15'], { value: 1000 }).part('d', '1N4148', [railNear('T-', 15), 'a15']);
      start(b).sim.advance(0.01);
      const n = b.sim.netOf(h('c15'));
      const { rises } = b.sim.edges(n);
      for (let k = 0; k < 6; k++) b.sim.advance(1 / 60);
      expect(b.sim.edges(n).rises - rises).toBeCloseTo(hz / 10, 0);
      expect((b.sim.time - b.sim.edges(n).lastRise) * hz).toBeLessThan(1);
    }
  });

  it('come out of an amplifier on a regulator as they do on a supply, and cost no more', () => {
    const fed = (part: string | null): { b: Bench; events: number; gain: number } => {
      const b = driven({ volts: 0.002 });
      // The top rails from a bench supply, and the bottom ones, which the amplifier's on, by way of the regulator.
      b.doc.parts = [];
      b.doc.supplies = [{ id: 's', x: -150, z: 100, volts: part ? 9 : 5, limit: 3 }];
      b.doc.wires.push({ id: 's1', a: { board: 's', hole: '+' }, b: h('T+1'), color: 'red' });
      b.doc.wires.push({ id: 's2', a: { board: 's', hole: '-' }, b: h('T-2'), color: 'black' });
      if (part) {
        b.part('u', part, ['a10', 'a11', 'a12']).toRail('b10', 'T+', 8).toRail('b11', 'T-', 8).wire('b12', 'B+4');
        b.part('co', 'cap-electrolytic', ['B+6', 'T-6'], { value: 1e-5 });
      } else b.wire('T+4', 'B+4');
      b.part('q', '2N3904', ['a30', 'a31', 'a32']).part('rc', 'resistor', ['b32', 'B+37'], { value: 2200 });
      b.part('r1', 'resistor', ['b31', 'B+31'], { value: 33_000 });
      b.part('r2', 'resistor', ['c31', railNear('T-', 31)], { value: 10_000 });
      b.part('re', 'resistor', ['b30', railNear('T-', 25)], { value: 470 });
      b.part('cin', 'cap-electrolytic', ['d31', 'b5'], { value: 1e-6 });
      b.part('ce', 'cap-electrolytic', ['c30', railNear('T-', 40)], { value: 100e-6 });
      const gain = hear(start(b), 'c32', 0.15).height / 0.001;
      let events = 0;
      b.sim.watcher = () => events++;
      b.sim.advance(0.1);
      return { b, events, gain };
    };
    const [plain, regulated] = [fed(null), fed('L7805')];
    expect(regulated.b.v('B+37')).toBeCloseTo(5, 3);
    expect(regulated.gain / plain.gain).toBeCloseTo(1, 2);
    // It looked at what it gives ten thousand times a second.
    expect(regulated.events).toBeLessThan(plain.events + 50);
  });

  it('leave a sensor and a regulator beside them giving what they give', () => {
    // A TMP36 with a capacitor on it, straight and by way of a transistor: it read 0 V.
    const t = new Bench().part('t', 'sensor-tmp36', ['a10', 'a11', 'a12']).toRail('b10', 'T+').toRail('b12', 'T-');
    start(t);
    const alone = t.v('c11');
    t.part('c', 'cap-ceramic', ['b11', 'b18'], { value: 1e-7 }).toRail('c18', 'T-');
    expect(alone).toBeGreaterThan(0.6);
    start(t).sim.advance(0.01);
    expect(t.v('c11')).toBeCloseTo(alone, 4);
    t.part('q', '2N3904', ['a30', 'a31', 'a32']).part('rb', 'resistor', ['d11', 'b31'], { value: 100_000 });
    t.toRail('b30', 'T-').part('rc', 'resistor', ['b32', 'b40'], { value: 1000 }).toRail('c40', 'T+', 40);
    start(t).sim.advance(0.01);
    expect(t.v('c11')).toBeCloseTo(alone, 3);

    // A regulator with too little to go on, and one that's shorted, each with a transistor on its output.
    const on = (volts: number, ohms: number): Bench => {
      const b = new Bench(false);
      b.doc.parts = [];
      b.doc.supplies = [{ id: 's', x: -150, z: 0, volts, limit: 3 }];
      b.doc.wires.push({ id: 's1', a: { board: 's', hole: '+' }, b: h('T+1'), color: 'red' });
      b.doc.wires.push({ id: 's2', a: { board: 's', hole: '-' }, b: h('T-1'), color: 'black' });
      b.part('u', 'L7805', ['a10', 'a11', 'a12']).toRail('b10', 'T+').toRail('b11', 'T-');
      b.part('r', 'resistor', ['c12', 'c20'], { value: ohms }).toRail('d20', 'T-');
      b.part('q', '2N3904', ['a30', 'a31', 'a32']).toRail('b30', 'T-');
      b.part('rb', 'resistor', ['d12', 'b31'], { value: 100_000 }).part('rc', 'resistor', ['e12', 'b32'], {
        value: 1000,
      });
      start(b).sim.advance(0.01);
      return b;
    };
    expect(on(5, 1000).v('b12')).toBeCloseTo(3.3, 1);
    const short = on(9, 0.1);
    expect(short.v('b12')).toBeCloseTo(0.15, 2);
    expect(short.sim.snapshot().supplies.get('s')!.amps).toBeCloseTo(1.505, 1);
  });

  it('go on through a change to the circuit, with the capacitors as they were', () => {
    const b = amplifier(0.01, true);
    b.sim.advance(0.06);
    const [base, emitter] = [b.v('d31'), b.v('d30')];
    b.doc.wires[0].color = 'blue';
    b.part('far', 'resistor', ['a50', 'a55'], { value: 1000 });
    b.sim.run(b.doc, new Connectivity(b.doc), new Set(), true);
    expect(b.v('d31')).toBeCloseTo(base, 2);
    expect(b.v('d30')).toBeCloseTo(emitter, 2);
    expect(hear(b, 'c32', 0.005).height / 0.005).toBeCloseTo(79, -1);
  });
});
