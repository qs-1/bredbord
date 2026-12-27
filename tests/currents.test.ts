import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { BOARDS, isBoard } from '../src/engine/boards';
import type { CircuitDoc } from '../src/engine/circuit';
import { readDoc } from '../src/engine/document';
import { Connectivity } from '../src/engine/netlist';
import { PARTS, pinCount, windingOhms } from '../src/engine/parts';
import { AMP_MODEL } from '../src/engine/sim/amp';
import { CHIP_MODELS } from '../src/engine/sim/chips';
import { Currents } from '../src/engine/sim/currents';
import { LCD_MODEL } from '../src/engine/sim/lcd';
import { MODULE_MODELS } from '../src/engine/sim/modules';
import { Simulator } from '../src/engine/sim/simulator';
import { TFT_MODEL } from '../src/engine/sim/tft';
import { Bench, h, pinHole, sameStrip } from './helpers/bench';

/** Follows the current in every wire of a running circuit. */
function watch(sim: Simulator): Currents {
  const c = new Currents(sim);
  sim.between = (from, to) => c.follow(from, to);
  c.read(true);
  return c;
}

/** What goes through each wire of the bench just now, mA, in the order they were put in. */
function milliamps(b: Bench, pressed: string[] = []): number[] {
  b.run(pressed);
  const c = watch(b.sim);
  expect(c.gap).toBeLessThan(1e-4);
  return b.doc.wires.map((w) => c.ampsOf(w.id) * 1000);
}

describe('the current in the wires', () => {
  it('goes from + through a light to −, the same all the way round and whichever end was put in first', () => {
    const b = new Bench()
      .wire('T+10', 'a10')
      .part('r', 'resistor', ['b10', 'b14'], { value: 220 })
      .wire('c18', 'c14')
      .part('led', 'led-red', ['b18', 'b19'])
      .wire('a19', 'T-20');
    const [first, second, third] = milliamps(b);
    const light = b.sim.snapshot().leds.get('led')!.current * 1000;
    expect(light).toBeGreaterThan(5);
    expect(first).toBeCloseTo(light, 6);
    expect(second).toBeCloseTo(-light, 6);
    expect(third).toBeCloseTo(light, 6);
  });

  it('is nothing with the switch open', () => {
    const b = new Bench()
      .wire('T+10', 'a10')
      .part('sw', 'button', ['e10', 'e12', 'f10', 'f12'])
      .part('r', 'resistor', ['a12', 'a16'], { value: 220 })
      .wire('b16', 'T-16');
    for (const amps of milliamps(b)) expect(amps).toBeCloseTo(0, 6);
    expect(milliamps(b, ['sw'])[1]).toBeCloseTo((1000 * 5) / 220, 1);
  });

  it('takes what a chip’s outputs give from its supply, and what it uses itself, and gives it back at its ground', () => {
    const b = new Bench().chip('u', '74LS04', 20);
    const [input, output] = [1, 2].map((n) => sameStrip(pinHole('74LS04', 20, n)));
    b.wire(input, 'T-40')
      .wire(output, 'a50')
      .part('r', 'resistor', ['b50', 'b55'], { value: 330 })
      .part('led', 'led-red', ['c55', 'c56'])
      .wire('a56', 'T-50');
    const [vcc, gnd, held, out, back] = milliamps(b);
    const light = b.sim.snapshot().leds.get('led')!.current * 1000;
    expect(out).toBeCloseTo(light, 4);
    expect(back).toBeCloseTo(light, 4);
    expect(light).toBeGreaterThan(1);
    // An input held low gives a little too. Its supply's wires were put in from the chip to the rail.
    expect(held).toBeGreaterThan(0.1);
    expect(gnd).toBeCloseTo(8, 4);
    expect(-vcc).toBeCloseTo(8 + light + held, 4);
  });

  it('goes the way it does through a transistor, NPN or PNP', () => {
    const npn = new Bench()
      .part('q', '2N3904', ['a30', 'a31', 'a32'])
      .wire('b30', 'T-30')
      .part('rb', 'resistor', ['b31', 'b36'], { value: 10000 })
      .wire('T+36', 'a36')
      .part('rc', 'resistor', ['b32', 'b40'], { value: 1000 })
      .wire('T+40', 'a40');
    const [emitter, base, collector] = milliamps(npn);
    expect(base).toBeGreaterThan(0.3);
    expect(collector).toBeGreaterThan(4);
    expect(emitter).toBeCloseTo(base + collector, 6);
    const pnp = new Bench()
      .part('q', '2N3906', ['a30', 'a31', 'a32'])
      .wire('b30', 'T+30')
      .part('rb', 'resistor', ['b31', 'b36'], { value: 10000 })
      .wire('T-36', 'a36')
      .part('rc', 'resistor', ['b32', 'b40'], { value: 1000 })
      .wire('T-40', 'a40');
    const [e, b, c] = milliamps(pnp);
    expect(c).toBeLessThan(-4);
    expect(e).toBeCloseTo(b + c, 6);
  });

  it('is what charges a capacitor, less and less of it', () => {
    const b = new Bench()
      .wire('T+10', 'a10')
      .part('r', 'resistor', ['b10', 'b14'], { value: 1000 })
      .part('c', 'cap-electrolytic', ['c14', 'c15'], { value: 100e-6 })
      .wire('a15', 'T-15');
    b.run();
    const c = watch(b.sim);
    const now = (): number => {
      c.read(true);
      expect(c.ampsOf('w1')).toBeCloseTo(c.ampsOf('w0'), 9);
      return c.ampsOf('w0') * 1000;
    };
    expect(now()).toBeCloseTo(5, 1);
    b.sim.advance(0.1);
    expect(now()).toBeCloseTo(5 * Math.exp(-1), 1);
    b.sim.advance(2);
    expect(now()).toBeCloseTo(0, 3);
  });

  it('swings to and fro between a coil and a capacitor, both of them agreeing on it', () => {
    const [henries, farads] = [10e-3, 1e-6];
    const b = new Bench()
      .part('sw', 'button', ['e10', 'e12', 'f10', 'f12'])
      .part('r', 'resistor', ['T+10', 'a10'], { value: 10 })
      .part('c', 'cap-ceramic', ['a12', 'a13'], { value: farads })
      .wire('b13', 'T-13')
      .part('l', 'inductor', ['b12', 'a16'], { value: henries })
      .wire('b16', 'T-16');
    b.run(['sw']);
    b.sim.advance(0.02);
    b.run();
    const c = watch(b.sim);
    const most = [0, 0];
    const start = 5 / (10 + windingOhms(henries));
    for (let i = 0; i < 100; i++) {
      b.sim.advance(1e-5);
      c.read(true);
      const [cap, coil] = [c.ampsOf('w0'), c.ampsOf('w1')];
      expect(Math.abs(coil - b.sim.snapshot().inductors.get('l')!)).toBeLessThan(0.01 * start);
      expect(Math.abs(cap + coil)).toBeLessThan(0.01 * start);
      most[0] = Math.min(most[0], coil);
      most[1] = Math.max(most[1], coil);
    }
    expect(most[1]).toBeGreaterThan(start / 3);
    expect(most[0]).toBeLessThan(-start / 3);
  });

  it('is the average of one that’s switched faster than can be seen', () => {
    const b = new Bench().part('osc', 'oscillator', ['e20', 'e26', 'f26', 'f20'], { value: 1e6 });
    b.toRail('j20', 'B+', 20)
      .toRail('a26', 'T-', 26)
      .wire('j26', 'a40')
      .part('r', 'resistor', ['b40', 'b45'], { value: 1000 })
      .wire('a45', 'T-45');
    b.run();
    const c = watch(b.sim);
    for (let k = 0; k < 20; k++) {
      b.sim.advance(1e-4);
      c.read(false);
    }
    const [out, back] = ['w2', 'w3'].map((id) => c.ampsOf(id) * 1000);
    expect(back).toBeCloseTo(out, 6);
    // High half the time, with 5 V or a bit less across 1 kΩ then.
    expect(out).toBeGreaterThan(1.5);
    expect(out).toBeLessThan(3);
    expect(c.meanOf(b.sim.netOf(h('a40')))).toBeCloseTo(out, 1);
  });

  it('is gone at once from a light that goes out, and soon with something fast beside it too', () => {
    const lit = (): Bench =>
      new Bench()
        .wire('T+10', 'a10')
        .part('sw', 'button', ['e10', 'e12', 'f10', 'f12'])
        .part('r', 'resistor', ['a12', 'a16'], { value: 220 })
        .part('led', 'led-red', ['b16', 'b17'])
        .wire('a17', 'T-17');
    const beside = (b: Bench): Bench =>
      b
        .part('osc', 'oscillator', ['e40', 'e46', 'f46', 'f40'], { value: 1e4 })
        .toRail('j40', 'B+', 40)
        .toRail('a46', 'T-', 46)
        .wire('j46', 'a50')
        .part('r2', 'resistor', ['b50', 'b55'], { value: 1000 })
        .wire('a55', 'T-55');
    for (const [b, fast, readings] of [
      [lit(), false, 2],
      [beside(lit()), true, 6],
    ] as const) {
      b.run(['sw']);
      const c = watch(b.sim);
      const read = (times: number): void => {
        for (let k = 0; k < times; k++) {
          b.sim.advance(0.02);
          c.read(false, fast);
        }
      };
      read(6);
      expect(c.ampsOf('w1')).toBeGreaterThan(5e-3);
      b.run();
      read(readings);
      // A tenth of what still moves a mark.
      expect(Math.abs(c.ampsOf('w1'))).toBeLessThan(5e-7);
    }
  });

  it('isn’t looked at any more often than usual once the circuit goes on after a tiny step', () => {
    const b = new Bench().part('osc', 'oscillator', ['e20', 'e26', 'f26', 'f20'], { value: 1e6 });
    b.toRail('j20', 'B+', 20).toRail('a26', 'T-', 26);
    b.run();
    const c = watch(b.sim);
    b.sim.advance(1e-9);
    c.read(true);
    const looks = vi.spyOn(b.sim, 'readAll');
    c.follow(b.sim.time, b.sim.time + 0.016);
    expect(looks.mock.calls.length).toBeGreaterThan(20);
    expect(looks.mock.calls.length).toBeLessThan(150);
  });

  it('isn’t told of a wire where two supplies share what’s asked of them', () => {
    const b = new Bench();
    b.doc.supplies = [{ id: 's', x: 0, z: 0, volts: 5, limit: 1 }];
    b.doc.wires.push(
      { id: 'plus', a: { board: 's', hole: '+' }, b: h('T+20'), color: 'red' },
      { id: 'minus', a: { board: 's', hole: '-' }, b: h('T-20'), color: 'black' },
    );
    b.wire('T+10', 'a10').part('r', 'resistor', ['b10', 'b14'], { value: 100 }).wire('a14', 'T-14');
    b.run();
    const c = watch(b.sim);
    expect(c.ampsOf('plus')).toBeNaN();
    expect(c.ampsOf('w0') * 1000).toBeCloseTo(50, 6);
  });

  it('is none with the power off, and asks nothing of a circuit nobody looks at', () => {
    const b = new Bench(false).wire('T+10', 'T-10');
    b.run();
    const c = watch(b.sim);
    expect(c.ampsOf('w0')).toBeNaN();
  });
});

/** The pins a kind of part takes its power by, if it does; a board has it from its USB. */
function supplyOf(id: string): { vcc: number; gnd: readonly number[] } {
  const { kind } = PARTS[id];
  if (isBoard(kind)) return { vcc: 0, gnd: BOARDS[kind].gnd };
  const model = kind === 'lcd' ? LCD_MODEL : kind === 'tft' ? TFT_MODEL : kind === 'amp' ? AMP_MODEL : undefined;
  const chip = model ?? CHIP_MODELS[id] ?? MODULE_MODELS[id];
  if (!chip || chip.passive) return { vcc: 0, gnd: [] };
  return { vcc: id === 'usb-serial' ? 0 : chip.vcc, gnd: [chip.gnd] };
}

describe('the current through every kind of part', () => {
  it.each(Object.keys(PARTS))('goes out of it as much as in: %s', (id) => {
    for (const odd of [0, 1]) {
      const b = new Bench();
      const n = pinCount(PARTS[id]);
      const pins = Array.from({ length: n }, (_, k) => k + 1);
      b.part(
        'it',
        id,
        pins.map((k) => `a${k}`),
        { state: 1 },
      );
      // Its supply straight from the rails, and each other pin to + or −, turn about, through a resistor of its own.
      const { vcc, gnd } = supplyOf(id);
      for (const k of pins) {
        if (k === vcc || gnd.includes(k)) {
          b.toRail(`b${k}`, k === vcc ? 'T+' : 'T-', 1);
          continue;
        }
        b.part(`r${k}`, 'resistor', [`b${k}`, `g${k}`], { value: 1000 });
        b.toRail(`j${k}`, (k + odd) % 2 ? 'B+' : 'B-', 1);
      }
      b.run();
      const c = watch(b.sim);
      if (!b.sim.wired) continue;
      for (let k = 0; k < 4; k++) {
        b.sim.advance(0.01);
        c.read(true);
        const amps = b.doc.wires.map((w) => c.ampsOf(w.id));
        expect(amps.filter(Number.isNaN)).toEqual([]);
        expect(c.gap).toBeLessThan(Math.max(1e-4, 0.02 * Math.max(...amps.map(Math.abs))));
      }
    }
  });
});

describe('the current in every example', () => {
  const folder = new URL('../src/app/examples/', import.meta.url);
  const files = readdirSync(folder).filter((f) => f.endsWith('.json'));
  it.each(files)('all comes back to where it came from, and is known in every wire: %s', (file) => {
    const read = readDoc(JSON.parse(readFileSync(new URL(file, folder), 'utf8')));
    if ('error' in read) throw new Error(read.error);
    const doc: CircuitDoc = read.doc;
    const sim = new Simulator();
    sim.update(doc, new Connectivity(doc), new Set(), true);
    const c = watch(sim);
    for (let k = 0; k < 5; k++) {
      sim.advance(0.02);
      c.read(!sim.active);
    }
    const amps = doc.wires.map((w) => c.ampsOf(w.id));
    const most = Math.max(...amps.filter(Number.isFinite).map(Math.abs));
    expect({
      unknown: doc.wires.filter((_, k) => Number.isNaN(amps[k])).map((w) => `${w.a.hole} ${w.b.hole}`),
      gap: c.gap > Math.max(1e-4, 0.02 * most) ? c.gap : 0,
    }).toEqual({ unknown: [], gap: 0 });
    expect(most).toBeGreaterThan(1e-5);
  });
});
