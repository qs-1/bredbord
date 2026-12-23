// Things that turn and click, on their own: motors, the chips that drive them, a relay and a stepper, on a bench with
// no program running. What sketches and MicroPython make of them is in movers-code.test.ts.

import { describe, expect, it } from 'vitest';
import type { Motor } from '../src/engine/sim/modules/motor';
import type { Relay } from '../src/engine/sim/modules/relay';
import type { Servo } from '../src/engine/sim/modules/servo';
import type { Stepper } from '../src/engine/sim/modules/stepper';
import type { SimResult } from '../src/engine/sim/simulator';
import { Bench, h, pinHole, sameStrip } from './helpers/bench';

const state = <T>(b: Bench, id: string): T => b.sim.snapshot().modules.get(id) as T;
const messages = (r: SimResult): string[] => r.problems.map((p) => p.message);
/** What a supply gives, by a meter's shunt: the current through `id`'s only link. */
const supply = (b: Bench, volts: number, plus: string, minus: string, limit = 3): Bench => {
  b.doc.supplies = [{ id: 'psu', x: 0, z: 0, volts, limit }];
  b.doc.wires.push({ id: 'p1', a: { board: 'psu', hole: '+' }, b: h(plus), color: 'red' });
  b.doc.wires.push({ id: 'p2', a: { board: 'psu', hole: '-' }, b: h(minus), color: 'black' });
  return b;
};
const amps = (b: Bench): number => b.sim.snapshot().supplies.get('psu')!.amps;

describe('a DC motor', () => {
  const motor = (volts: number, around?: Record<string, number>): Bench => {
    const b = new Bench(false).part('m', 'motor-dc', ['a20', 'a21']);
    if (around) b.doc.parts.at(-1)!.around = around;
    supply(b, volts, 'b20', 'b21').run();
    return b;
  };

  it('draws most as it starts, spins up to 9000 rpm at 5 V and then takes 70 mA', () => {
    const b = motor(5);
    expect(amps(b)).toBeCloseTo(5 / 9, 2);
    b.sim.advance(0.05);
    const early = state<Motor>(b, 'm').rpm;
    expect(early).toBeGreaterThan(2000);
    expect(early).toBeLessThan(7000);
    b.sim.advance(1.5);
    expect(state<Motor>(b, 'm').rpm).toBeGreaterThan(8500);
    expect(state<Motor>(b, 'm').rpm).toBeLessThan(9500);
    expect(amps(b)).toBeGreaterThan(0.06);
    expect(amps(b)).toBeLessThan(0.08);
    expect(state<Motor>(b, 'm').says()).toMatch(/^\d+ rpm$/);
  });

  it('turns the other way with its leads swapped, and half as fast on half the voltage', () => {
    const b = new Bench(false).part('m', 'motor-dc', ['a21', 'a20']);
    supply(b, 2.5, 'b20', 'b21').run();
    b.sim.advance(1.5);
    const { rpm } = state<Motor>(b, 'm');
    expect(rpm).toBeLessThan(-3800);
    expect(rpm).toBeGreaterThan(-4800);
  });

  it('coasts to a stop when it’s let go, and stops sooner with its leads joined', () => {
    const stops = (after: (b: Bench) => void): number => {
      const b = motor(5);
      b.sim.advance(1);
      b.doc.wires = b.doc.wires.filter((w) => w.id !== 'p1');
      after(b);
      b.run();
      const from = b.sim.time;
      while (state<Motor>(b, 'm').speed) b.sim.advance(0.01);
      return b.sim.time - from;
    };
    // Something else has to keep the board powered.
    const keep = (b: Bench): void => void (b.doc.parts[0].state = 1);
    const coasting = stops(keep);
    const braked = stops((b) => {
      keep(b);
      b.wire('c20', 'c21').toRail('d21', 'T-');
    });
    expect(coasting).toBeGreaterThan(0.4);
    expect(coasting).toBeLessThan(1.5);
    expect(braked).toBeLessThan(coasting / 2);
  });

  it('stalls when its shaft is held, and says when it’s given too much or too little', () => {
    const held = motor(5, { load: 100 });
    held.sim.advance(0.5);
    expect(state<Motor>(held, 'm').says()).toBe('Held still');
    expect(amps(held)).toBeGreaterThan(0.5);
    const weak = motor(0.6);
    weak.sim.advance(0.2);
    expect(state<Motor>(weak, 'm').says()).toBe('Not enough to turn it');
    expect(messages(motor(12).sim.snapshot())).toContain('Too much voltage: 12.0 V, limit 9 V.');
  });

  it('stands still and costs nothing once nothing drives it', () => {
    const b = new Bench().part('m', 'motor-dc', ['a20', 'a21']);
    b.run();
    b.sim.advance(0.1);
    expect(b.sim.nextEventTime).toBe(Infinity);
  });
});

describe('an L293D', () => {
  /** A motor between 1Y and 2Y, driven by levels on EN1,2, 1A and 2A, and its own supply on VCC2. */
  const bridge = (en: 0 | 1, a1: 0 | 1, a2: 0 | 1, volts = 6): Bench => {
    const b = new Bench().chip('u', 'L293D', 20);
    const pin = (n: number): string => sameStrip(pinHole('L293D', 20, n));
    b.part('m', 'motor-dc', ['a50', 'a51']);
    b.wire('b50', pin(3)).wire('b51', pin(6));
    supply(b, volts, pin(8), 'a60').toRail('b60', 'T-', 60);
    for (const [n, level] of [
      [1, en],
      [2, a1],
      [7, a2],
    ] as const)
      b.toRail(pin(n), level ? 'B+' : 'B-', 40);
    b.run();
    return b;
  };

  it('turns a motor either way from its own supply, less what its outputs lose', () => {
    for (const [a1, a2, way] of [
      [1, 0, 1],
      [0, 1, -1],
    ] as const) {
      const b = bridge(1, a1, a2);
      b.sim.advance(1.5);
      const m = state<Motor>(b, 'm');
      expect(Math.sign(m.speed)).toBe(way);
      expect(Math.abs(m.volts)).toBeGreaterThan(3.9);
      expect(Math.abs(m.volts)).toBeLessThan(4.3);
      expect(amps(b)).toBeGreaterThan(0.05);
    }
  });

  it('loses 1.4 V pushing and 1.2 V pulling 600 mA', () => {
    const b = bridge(1, 1, 0);
    b.doc.parts = b.doc.parts.filter((p) => p.id !== 'm');
    b.part('r', 'resistor', ['a50', 'a51'], { value: 5.67 });
    b.run();
    const [high, low] = [b.v('c50'), b.v('c51')];
    expect(6 - high).toBeCloseTo(1.4, 1);
    expect(low).toBeCloseTo(1.2, 1);
  });

  it('brakes with both inputs the same, and lets go with its enable low', () => {
    const slowing = (en: 0 | 1): number => {
      const b = bridge(1, 1, 0);
      b.sim.advance(1);
      const from = state<Motor>(b, 'm').rpm;
      const [to] = b.doc.wires.filter(
        (w) => w.b.hole.startsWith('B+') && w.a.hole === sameStrip(pinHole('L293D', 20, en ? 2 : 1)),
      );
      to.b = h('B-45');
      b.run();
      b.sim.advance(0.1);
      return state<Motor>(b, 'm').rpm / from;
    };
    expect(slowing(1)).toBeLessThan(slowing(0) - 0.2);
    expect(slowing(0)).toBeGreaterThan(0.7);
  });

  it('shows where its outputs are with nothing on them, and says when its motors have no supply', () => {
    const b = bridge(1, 1, 0);
    b.doc.parts = b.doc.parts.filter((p) => p.id !== 'm');
    b.run();
    expect(b.v('c50')).toBeGreaterThan(5);
    expect(b.v('c51')).toBeLessThan(0.2);
    expect(messages(b.sim.snapshot())).toEqual([]);
    b.doc.supplies = [];
    b.doc.wires = b.doc.wires.filter((w) => !w.id.startsWith('p'));
    b.run();
    expect(messages(b.sim.snapshot())).toContain('No power for its outputs: VCC2 (pin 8) goes to the motors’ supply.');
  });
});

describe('what an L293D stands', () => {
  // Its second half pushes, into `ohms` or into the 100 nF everybody solders across a motor.
  const loaded = (def: string, value: number): string[] => {
    const b = new Bench().chip('u', 'L293D', 20);
    const pin = (n: number): string => sameStrip(pinHole('L293D', 20, n));
    for (const n of [1, 2, 7, 8]) b.toRail(pin(n), 'T+', 40);
    b.toRail(pin(4), 'T-');
    b.part('load', def, [pin(6).replace(/^./, pin(6)[0] === 'a' ? 'c' : 'h'), 'a50'], { value }).toRail(
      'b50',
      'T-',
      50,
    );
    b.run();
    const said = messages(b.sim.snapshot());
    b.sim.advance(0.5);
    return [...said, ...messages(b.sim.snapshot())];
  };

  it('is no less for a capacitor on its output, but is for what goes on', () => {
    expect(loaded('cap-ceramic', 1e-7)).toEqual([]);
    expect(loaded('resistor', 100)).toEqual([]);
    expect(loaded('resistor', 4).join()).toMatch(/Too much output current: \d{3} mA on pin 6, limit 600 mA/);
  });
});

describe('a ULN2003A', () => {
  const sink = (input: 'B+' | 'B-' | null, ohms: number): Bench => {
    const b = new Bench();
    b.chip('u', 'ULN2003A', 20, false);
    const pin = (n: number): string => sameStrip(pinHole('ULN2003A', 20, n));
    b.toRail(pin(8), 'B-')
      .part('r', 'resistor', [pin(16), 'a50'], { value: ohms })
      .toRail('b50', 'T+', 45);
    if (input) b.toRail(pin(1), input, 40);
    b.run();
    return b;
  };
  const out = (b: Bench): number => b.v(`c${pinHole('ULN2003A', 20, 16).slice(1)}`);

  it('pulls its output down to 0.9 V at 100 mA, and lets go with its input low or open', () => {
    expect(out(sink('B+', 41))).toBeCloseTo(0.9, 1);
    expect(out(sink('B-', 41))).toBeCloseTo(5, 3);
    expect(out(sink(null, 41))).toBeCloseTo(5, 3);
  });

  it('takes a couple of mA to drive, and says when an output carries too much', () => {
    expect(messages(sink('B+', 41).sim.snapshot())).toEqual([]);
    const b = sink('B+', 6);
    b.sim.snapshot();
    b.sim.advance(0.5);
    expect(messages(b.sim.snapshot()).join()).toMatch(/Too much output current: 5\d\d mA on pin 16, limit 500 mA/);
  });

  it('gives what a coil kicks back a way to COM', () => {
    const b = sink('B-', 1000);
    b.toRail(sameStrip(pinHole('ULN2003A', 20, 9)), 'T+', 35);
    supply(b, 9, 'd50', 'a60', 0.05).toRail('b60', 'T-', 60);
    b.doc.wires = b.doc.wires.filter((w) => w.a.hole !== 'b50');
    b.run();
    // 9 V through 1 kΩ is held a diode's drop over COM.
    expect(out(b)).toBeCloseTo(5.9, 1);
  });
});

describe('a relay', () => {
  const HOLES = [20, 23, 25, 27].map((c) => `f${c}`).concat([27, 25, 23, 20].map((c) => `e${c}`));
  const relay = (volts: number): Bench => {
    const b = new Bench().part('k', 'relay-5v', HOLES);
    // COM1 to +, and both its contacts to ground through resistors.
    b.toRail('h23', 'B+').part('no', 'resistor', ['h27', 'h40'], { value: 1000 }).toRail('i40', 'B-', 40);
    b.part('nc', 'resistor', ['h25', 'h42'], { value: 1000 }).toRail('i42', 'B-', 42);
    supply(b, volts, 'h20', 'c20').run();
    return b;
  };
  const contacts = (b: Bench): string => `${b.v('i25') > 2 ? 'NC' : ''}${b.v('i27') > 2 ? 'NO' : ''}`;
  const set = (b: Bench, volts: number): void => {
    b.doc.supplies![0].volts = volts;
    b.run();
  };

  it('moves its contacts over a few milliseconds after its coil comes on, by way of neither', () => {
    const b = relay(5);
    const seen: string[] = [];
    let took = 0;
    for (let i = 0; i < 100; i++, b.sim.advance(1e-4)) {
      const now = contacts(b);
      if (now !== seen.at(-1)) seen.push(now);
      if (now === 'NO' && !took) took = b.sim.time;
    }
    expect(seen).toEqual(['NC', '', 'NO']);
    expect(took).toBeGreaterThan(0.003);
    expect(took).toBeLessThan(0.007);
    expect(state<Relay>(b, 'k').says()).toBe('Pulled in: COM to NO');
    expect(amps(b)).toBeCloseTo(0.1, 3);
    expect(b.sim.nextEventTime).toBe(Infinity);
  });

  it('pulls in over 3.5 V and holds down to under 1 V', () => {
    const at = (b: Bench, volts: number): string => {
      set(b, volts);
      b.sim.advance(0.05);
      return contacts(b);
    };
    const b = relay(3.3);
    expect([3.3, 4, 2, 1, 0.5].map((v) => at(b, v))).toEqual(['NC', 'NO', 'NO', 'NO', 'NC']);
    expect(messages(b.sim.snapshot())).toEqual([]);
    at(b, 9);
    expect(messages(b.sim.snapshot())).toContain('Too much voltage on its coil: 9.0 V, limit 7.5 V.');
  });

  it('clicks when it moves', () => {
    const b = relay(5);
    const { sound } = state<Relay>(b, 'k');
    expect(sound.written).toBe(0);
    b.sim.advance(0.02);
    expect(sound.written).toBeGreaterThan(300);
    expect(Math.max(...sound.ring)).toBeLessThan(0.3);
    expect(Math.max(...sound.ring)).toBeGreaterThan(0.03);
  });
});

describe('a servo with nothing sent to it', () => {
  it('stays where it is, and says it’s waiting', () => {
    const b = new Bench().part('s', 'servo-sg90', ['a20', 'a21', 'a22']).toRail('b20', 'T-').toRail('b21', 'T+');
    b.run();
    b.sim.advance(0.2);
    expect(state<Servo>(b, 's').says()).toBe('At 90°, waiting for pulses');
    expect(messages(b.sim.snapshot())).toEqual([]);
    expect(b.sim.nextEventTime).toBe(Infinity);
  });
});

describe('a stepper with its coils switched by hand', () => {
  const FULL = [0b0011, 0b0110, 0b1100, 0b1001];
  const WAVE = [1, 2, 4, 8];
  const HALF = [1, 3, 2, 6, 4, 12, 8, 9];
  /** Its inputs on slide switches of a DIP switch would be slow to build: its state is worked straight. */
  const drive = async (seq: readonly number[], rate: number, steps: number, volts = 5): Promise<Stepper> => {
    const { Stepper } = await import('../src/engine/sim/modules/stepper');
    const m = new Stepper();
    m.volts = volts;
    let t = 0.01;
    for (let n = 0; n < steps; n++, t += 1 / rate) {
      m.run(t);
      m.switch(seq[n % seq.length], t);
    }
    m.run(t + 0.05);
    return m;
  };

  it('turns a step for each change of its coils, whichever of the three ways they’re switched', async () => {
    // The first pattern only pulls it in line.
    expect((await drive(FULL, 500, 1025)).degrees).toBeCloseTo(180, 0);
    expect((await drive(WAVE, 500, 1025)).degrees).toBeCloseTo(180, 0);
    expect((await drive(HALF, 1000, 2049)).degrees).toBeCloseTo(180, 0);
    expect((await drive([...HALF].reverse(), 1000, 2049)).degrees).toBeCloseTo(-180, 0);
  });

  it('falls behind when it’s started too fast or has too little voltage, and says so', async () => {
    const fast = await drive(FULL, 800, 1025);
    expect(fast.degrees).toBeLessThan(120);
    expect(fast.trouble()?.message).toMatch(/^Missing steps/);
    const weak = await drive(FULL, 340, 1025, 3.3);
    expect(weak.degrees).toBeLessThan(20);
    expect(weak.trouble()?.message).toMatch(/^Supply low: 3.3 V/);
    expect((await drive(FULL, 340, 1025)).trouble()).toBeNull();
  });
});
