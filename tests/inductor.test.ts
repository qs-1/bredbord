import { describe, expect, it } from 'vitest';
import { Checker } from '../src/engine/check';
import { readDoc } from '../src/engine/document';
import { Connectivity } from '../src/engine/netlist';
import { formatHenries, inductorCode, windingOhms } from '../src/engine/parts';
import { ohmmeterVolts } from '../src/engine/sim/simulator';
import { Bench, pinHole, sameStrip } from './helpers/bench';

/** What goes through the inductor `l` right now, amps. */
const amps = (b: Bench): number => b.sim.snapshot().inductors.get('l') ?? NaN;
const says = (b: Bench): string[] => b.sim.snapshot().problems.map((p) => p.message);

/** 5 V through a resistor, then the coil, to ground. */
const inLine = (ohms: number, henries: number): Bench =>
  new Bench().part('r', 'resistor', ['T+10', 'a10'], { value: ohms }).part('l', 'inductor', ['b10', 'T-12'], {
    value: henries,
  });

describe('an inductor', () => {
  it('lets its current in slowly, to what the resistance leaves', () => {
    const henries = 0.1;
    const total = 100 + windingOhms(henries);
    const b = inLine(100, henries);
    b.run();
    expect(amps(b)).toBeCloseTo(0, 5);
    const tau = henries / total;
    b.sim.advance(tau);
    expect(amps(b)).toBeCloseTo((5 / total) * (1 - Math.exp(-1)), 3);
    b.sim.advance(20 * tau);
    expect(amps(b)).toBeCloseTo(5 / total, 4);
    expect(b.v('b10')).toBeCloseTo((5 * windingOhms(henries)) / total, 2);
  });

  it('goes the other way with its legs swapped', () => {
    const b = new Bench()
      .part('r', 'resistor', ['T+10', 'a10'], { value: 100 })
      .part('l', 'inductor', ['T-12', 'b10'], { value: 1e-3 });
    b.run();
    b.sim.advance(0.01);
    expect(amps(b)).toBeCloseTo(-5 / (100 + windingOhms(1e-3)), 4);
  });

  it('rings with a capacitor at the note the two of them make', () => {
    const [henries, farads] = [10e-3, 1e-6];
    // The button charges the capacitor; let go, it rings with the coil.
    const b = new Bench()
      .part('sw', 'button', ['e10', 'e12', 'f10', 'f12'])
      .part('r', 'resistor', ['T+10', 'a10'], { value: 10 })
      .part('c', 'cap-ceramic', ['a12', 'T-12'], { value: farads })
      .part('l', 'inductor', ['b12', 'T-14'], { value: henries });
    b.run(['sw']);
    b.sim.advance(0.02);
    b.run();
    const [step, volts] = [2e-6, [] as number[]];
    for (let i = 0; i < 2000; i++) {
      b.sim.advance(step);
      volts.push(b.v('b12'));
    }
    const rises: number[] = [];
    for (let i = 1; i < volts.length; i++)
      if (volts[i - 1] < 0 && volts[i] >= 0) rises.push((i + volts[i] / (volts[i - 1] - volts[i])) * step);
    expect(rises.length).toBeGreaterThan(3);
    const hertz = (rises.length - 1) / (rises.at(-1)! - rises[0]);
    expect(hertz / (1 / (2 * Math.PI * Math.sqrt(henries * farads)))).toBeCloseTo(1, 1);
    // That's what it's for, not a coil being cut off.
    expect(says(b).filter((s) => s.includes('cut off'))).toEqual([]);
  });

  const switched = (diode: boolean, after = true): Bench => {
    const b = new Bench()
      .part('sw', 'button', ['e10', 'e12', 'f10', 'f12'])
      .part('r', 'resistor', ['T+10', 'a10'], { value: 100 })
      .part('l', 'inductor', ['a12', 'T-12'], { value: 10e-3 });
    if (diode) b.part('d', '1N4007', ['T-14', 'b12']);
    b.run(['sw']);
    b.sim.advance(0.05);
    b.run();
    if (after) b.sim.advance(0.002);
    return b;
  };

  it('kicks when its current is cut off, and says what to do', () => {
    const b = switched(false);
    const [said] = says(b).filter((s) => s.includes('cut off'));
    expect(said).toMatch(/made [\d,]+ V\. Put a diode across it/);
    expect(Number(/made ([\d,]+) V/.exec(said)![1].replace(',', ''))).toBeGreaterThan(200);
    expect(amps(b)).toBeCloseTo(0, 3);
  });

  it('has its kick listed once, at its worst, however often it’s looked at', () => {
    const b = switched(false, false);
    let worst = 0;
    for (let i = 0; i < 8; i++) {
      const said = says(b).filter((s) => s.includes('cut off'));
      expect(said.length).toBeLessThan(2);
      const volts = said.length ? Number(/made ([\d,]+) V/.exec(said[0])![1].replace(',', '')) : 0;
      expect(volts).toBeGreaterThanOrEqual(worst);
      worst = volts;
      b.sim.advance(2e-7);
    }
    expect(worst).toBeGreaterThan(500);
  });

  it('is held by a diode across it', () => {
    const b = switched(true);
    expect(says(b).filter((s) => s.includes('cut off'))).toEqual([]);
    expect(b.v('b12')).toBeGreaterThan(-1.2);
  });

  it('keeps its current when something else on the board changes', () => {
    const b = inLine(100, 0.1);
    b.run();
    b.sim.advance(0.05);
    const before = amps(b);
    expect(before).toBeGreaterThan(0.01);
    b.part('r2', 'resistor', ['a40', 'a45'], { value: 1000 }).run();
    expect(amps(b)).toBeCloseTo(before, 6);
  });

  it('straight across the power passes what its wire lets through, and gets too hot', () => {
    const b = new Bench().part('l', 'inductor', ['T+10', 'T-10'], { value: 1e-3 });
    b.run();
    expect(b.sim.snapshot().volts({ board: 'b1', hole: 'T+20' })).toBeCloseTo(5, 6);
    b.sim.advance(0.1);
    expect(amps(b)).toBeCloseTo(5 / windingOhms(1e-3), 2);
    expect(says(b).some((s) => s.startsWith('Too hot'))).toBe(false);
    b.sim.advance(2);
    expect(says(b).some((s) => s.startsWith('Too hot'))).toBe(true);
  });

  it('with both legs in one strip does nothing', () => {
    const b = new Bench().part('l', 'inductor', ['a10', 'b10']).part('r', 'resistor', ['T+10', 'c10']);
    b.run();
    b.sim.advance(0.01);
    expect(amps(b)).toBeCloseTo(0, 9);
    expect(b.v('a10')).toBeCloseTo(5, 3);
  });

  it('with only one leg in anything leaves the rest as it was', () => {
    const b = new Bench()
      .part('r1', 'resistor', ['T+10', 'a10'], { value: 1000 })
      .part('r2', 'resistor', ['b10', 'T-10'], { value: 1000 })
      .part('l', 'inductor', ['c10', 'c12']);
    b.run();
    b.sim.advance(0.01);
    expect(b.v('a10')).toBeCloseTo(2.5, 4);
    expect(b.v('c12')).toBeCloseTo(2.5, 3);
  });

  it('is driven by a chip', () => {
    // An inverter's output into a coil and a resistor to ground.
    const b = new Bench().chip('u', '74LS04', 20);
    const [input, output] = [1, 2].map((pin) => sameStrip(pinHole('74LS04', 20, pin)));
    b.toRail(input, 'B-', 21).part('l', 'inductor', [output, 'j40'], { value: 10e-3 });
    b.part('r', 'resistor', ['i40', 'B-40'], { value: 10_000 });
    b.run();
    b.sim.advance(0.01);
    expect(b.v('j40')).toBeGreaterThan(3);
  });

  it('is its wire to an ohmmeter', () => {
    const b = new Bench(false).part('l', 'inductor', ['a10', 'a14'], { value: 1e-3 });
    b.doc.meters = [{ id: 'm', x: 0, z: 0, mode: 'ohms' } as never];
    b.doc.wires.push({ id: 'x', a: { board: 'm', hole: 'V' }, b: { board: 'b1', hole: 'b10' }, color: 'red' });
    b.doc.wires.push({ id: 'y', a: { board: 'm', hole: 'COM' }, b: { board: 'b1', hole: 'b14' }, color: 'black' });
    const volts = ohmmeterVolts(b.doc, new Connectivity(b.doc), 'm', { volts: 1, ohms: 100 });
    expect((100 * volts) / (1 - volts)).toBeCloseTo(windingOhms(1e-3), 3);
  });

  it('is told about when both legs are joined or one is loose', () => {
    const b = new Bench().part('l', 'inductor', ['a10', 'b10']).part('r', 'resistor', ['T+10', 'c10']);
    b.run();
    const hints = new Checker(b.doc, new Connectivity(b.doc)).hints(b.sim.snapshot()).map((p) => p.message);
    expect(hints.some((m) => m.startsWith('Both legs of the inductor are in column 10'))).toBe(true);
  });

  it('is saved with its value, and one with a senseless value is put right', () => {
    const b = new Bench().part('l', 'inductor', ['a10', 'a11'], { value: 3.3e-3 });
    const back = (value: number): number | undefined => {
      b.doc.parts.at(-1)!.value = value;
      const read = readDoc(JSON.parse(JSON.stringify(b.doc)));
      return 'doc' in read ? read.doc.parts.at(-1)!.value : NaN;
    };
    expect(back(3.3e-3)).toBe(3.3e-3);
    expect(back(0)).toBeUndefined();
    expect(back(1e30)).toBe(1e4);
  });

  it('has its value written the usual ways', () => {
    expect([10e-6, 1e-3, 47e-3, 2.5].map(formatHenries)).toEqual(['10 µH', '1 mH', '47 mH', '2.5 H']);
    expect([10e-3, 100e-6, 4.7e-6, 0.47e-6].map(inductorCode)).toEqual(['103', '101', '4R7', 'R47']);
  });
});
