import { describe, expect, it } from 'vitest';
import { BATTERIES, insideOhms, insideVolts } from '../src/engine/batteries';
import { Checker } from '../src/engine/check';
import { Connectivity } from '../src/engine/netlist';
import { buildNets } from '../src/engine/schematic/nets';
import type { BatteryState } from '../src/engine/sim/modules/battery';
import { canPower } from '../src/engine/sources';
import { Bench } from './helpers/bench';
import { firmware } from './helpers/sketch';

/** A board with nothing on it to power it but the batteries it's given, each by its + and − holes. */
class Cells extends Bench {
  constructor(power = false) {
    super(power);
    if (!power) this.doc.parts.length = 0;
  }
  cell(id: string, def: string, plus: string, minus: string, charge?: number): this {
    this.part(id, def, [plus, minus]);
    if (charge !== undefined) this.doc.parts.at(-1)!.around = { charge };
    return this;
  }
  state(id: string): BatteryState {
    return this.sim.snapshot().modules.get(id) as BatteryState;
  }
  says(): string[] {
    return this.sim.snapshot().problems.map((p) => p.message);
  }
  hints(): string[] {
    return new Checker(this.doc, new Connectivity(this.doc)).hints(this.sim.snapshot()).map((p) => p.message);
  }
}
const nine = BATTERIES['battery-9v'];
const fresh = insideVolts(nine, 1);

describe('a battery', () => {
  it('gives its voltage with nothing on it, and less the more it gives', () => {
    const b = new Cells().cell('bt', 'battery-9v', 'T+1', 'T-1');
    b.run();
    expect(b.v('T+30')).toBeCloseTo(fresh, 6);
    expect(b.v('T-30')).toBe(0);
    expect(b.state('bt').says()).toBe('9.5 V, nothing drawn');
    b.part('r', 'resistor', ['T+10', 'T-10'], { value: 100 }).run();
    const ohms = insideOhms(nine, 1);
    expect(b.v('T+30')).toBeCloseTo((fresh * 100) / (100 + ohms), 6);
    expect(b.state('bt').amps).toBeCloseTo(fresh / (100 + ohms), 6);
    expect(b.says()).toEqual([]);
  });

  it('runs down by what it gives, and says about how long it has', () => {
    const b = new Cells()
      .cell('bt', 'battery-9v', 'T+1', 'T-1')
      .part('r', 'resistor', ['T+10', 'T-10'], { value: 470 });
    b.run();
    expect(b.state('bt').says()).toBe('9.4 V, 20 mA, about 27 h left');
    const before = b.v('T+30');
    for (let k = 0; k < 600; k++) b.sim.advance(10);
    // 20 mA for an hour and forty minutes, of 550 mAh.
    expect(b.state('bt').left).toBeCloseTo(1 - (0.0199 * 1.667) / 0.55, 2);
    expect(b.v('T+30')).toBeLessThan(before - 0.3);
    for (let k = 0; k < 1200; k++) b.sim.advance(100);
    expect(b.state('bt').left).toBe(0);
    expect(b.v('T+30')).toBeLessThan(0.1);
    expect(b.says()).toEqual(['Empty. Set its charge back to 100 %.']);
  });

  it('is as full as its card says when the power comes on, and at once when that’s changed', () => {
    const b = new Cells().cell('bt', 'battery-9v', 'T+1', 'T-1', 40);
    b.run();
    expect(b.v('T+30')).toBeCloseTo(insideVolts(nine, 0.4), 6);
    b.doc.parts[0].around = { charge: 80 };
    b.run();
    expect(b.v('T+30')).toBeCloseTo(insideVolts(nine, 0.8), 6);
  });

  it('keeps what it has used when the circuit is changed', () => {
    const b = new Cells()
      .cell('bt', 'battery-coin', 'T+1', 'T-1')
      .part('r', 'resistor', ['T+10', 'T-10'], { value: 300 });
    b.run();
    for (let k = 0; k < 3600; k++) b.sim.advance(10);
    const { left } = b.state('bt');
    expect(left).toBeLessThan(0.7);
    b.part('r2', 'resistor', ['T+20', 'T-20'], { value: 1000 }).run();
    expect(b.state('bt').left).toBeCloseTo(left, 2);
  });

  it('says when it’s shorted, overloaded or charged by something else', () => {
    const shorted = new Cells().cell('bt', 'battery-9v', 'a10', 'b10').part('r', 'resistor', ['T+10', 'T-10']);
    shorted.run();
    expect(shorted.says()).toEqual(['Its + and − are joined: 5.5 A. It gets hot, and is empty in 6 min.']);
    const heavy = new Cells()
      .cell('bt', 'battery-9v', 'T+1', 'T-1')
      .part('r', 'resistor', ['T+10', 'T-10'], { value: 10 });
    heavy.run();
    expect(heavy.says().some((m) => m.startsWith('Too much current: 808 mA'))).toBe(true);
    const charged = new Cells().cell('bt', 'battery-9v', 'T+1', 'T-1').cell('bt2', 'battery-9v', 'T+2', 'T-2', 20);
    charged.run();
    expect(charged.says().filter((m) => m.startsWith('Something is charging it'))).toHaveLength(1);
  });

  it('is told of nothing it could power, and powers what’s on the board', () => {
    const b = new Cells();
    expect(canPower(b.doc)).toBe(false);
    b.cell('bt', 'battery-coin', 'T+1', 'T-1');
    expect(canPower(b.doc)).toBe(true);
    b.part('led', 'led-red', ['a10', 'a11']).part('r', 'resistor', ['b10', 'T+12'], { value: 100 }).wire('b11', 'T-12');
    b.run();
    expect(b.sim.snapshot().leds.get('led')!.current).toBeGreaterThan(5e-3);
    expect(b.hints()).toEqual([]);
  });
});

describe('batteries together', () => {
  it('add up one on another, the lowest at 0 V', () => {
    const b = new Cells().cell('a', 'battery-2aa', 'T+1', 'a10').cell('b', 'battery-2aa', 'b10', 'T-1');
    b.part('r', 'resistor', ['T+10', 'T-10'], { value: 1000 }).run();
    expect(b.v('T-30')).toBe(0);
    expect(b.v('T+30')).toBeGreaterThan(6.2);
    expect(b.says()).toEqual([]);
    expect(b.hints()).toEqual([]);
  });

  it('give + and − round where they meet, if something is there', () => {
    const b = new Cells().cell('a', 'battery-9v', 'T+1', 'T-1').cell('b', 'battery-9v', 'T-2', 'B-1');
    b.part('r1', 'resistor', ['T+10', 'T-10'], { value: 1000 }).part('r2', 'resistor', ['T-20', 'B-20'], {
      value: 1000,
    });
    b.run();
    expect(b.v('T-30')).toBe(0);
    expect(b.v('T+30')).toBeCloseTo((fresh * 1000) / 1001.87, 1);
    expect(b.v('B-30')).toBeCloseTo((-fresh * 1000) / 1001.87, 1);
    expect(b.hints()).toEqual([]);
    const names = new Set(buildNets(b.doc, (id) => id).nets.map((n) => n.name));
    expect(names).toEqual(new Set(['+9V', 'GND', '−9V']));
  });

  it('come out as Kirchhoff has it when joined through resistors', () => {
    // The two-battery circuit of every textbook: three branches between the same two nodes.
    const b = new Cells().cell('a', 'battery-9v', 'a10', 'a20').cell('b', 'battery-4aa', 'a30', 'a25');
    b.part('r1', 'resistor', ['b10', 'a15'], { value: 1000 })
      .part('r2', 'resistor', ['b30', 'b15'], { value: 2000 })
      .part('r3', 'resistor', ['c15', 'b20'], { value: 3000 })
      .part('r4', 'resistor', ['c20', 'b25'], { value: 500 });
    b.run();
    const [ea, ra] = [fresh, insideOhms(nine, 1) + 1000];
    const four = BATTERIES['battery-4aa'];
    const [eb, rb] = [insideVolts(four, 1), insideOhms(four, 1) + 2500];
    const middle = (ea / ra + eb / rb) / (1 / ra + 1 / rb + 1 / 3000);
    expect(b.v('d15') - b.v('d20')).toBeCloseTo(middle, 5);
  });

  it('each light their own when only a switch joins them', () => {
    const b = new Cells().cell('a', 'battery-9v', 'a10', 'a20').cell('b', 'battery-9v', 'a40', 'a50');
    b.part('la', 'led-red', ['a12', 'b20']).part('ra', 'resistor', ['b10', 'b12'], { value: 470 });
    b.part('lb', 'led-red', ['a42', 'b50']).part('rb', 'resistor', ['b40', 'b42'], { value: 470 });
    b.part('sw', 'slide', ['c20', 'c30', 'c50']);
    b.run();
    const leds = b.sim.snapshot().leds;
    expect(leds.get('la')!.current).toBeCloseTo(leds.get('lb')!.current, 8);
    expect(leds.get('la')!.current).toBeGreaterThan(0.01);
    expect(b.says()).toEqual([]);
  });

  it('stand beside a power module, and share its ground only once they’re wired to it', () => {
    const b = new Cells(true).cell('bt', 'battery-9v', 'a10', 'a20');
    b.part('r', 'resistor', ['b10', 'c15'], { value: 1000 }).part('led', 'led-red', ['b15', 'T-15']);
    b.run();
    expect(b.v('T+30')).toBe(5);
    expect(b.sim.snapshot().leds.get('led')!.current).toBeLessThan(1e-6);
    expect(b.hints()).toContain(
      'The power module and the 9 V battery have no ground in common. Join the 9 V battery’s − to the − rail with a wire.',
    );
    b.wire('b20', 'T-20').run();
    expect(b.v('d20')).toBe(0);
    expect(b.sim.snapshot().leds.get('led')!.current).toBeGreaterThan(5e-3);
    expect(b.hints()).toEqual([]);
  });

  it('are pushed back by a supply on the same rails, which keeps its voltage', () => {
    const b = new Cells(true).cell('bt', 'battery-9v', 'T+5', 'T-5');
    b.run();
    expect(b.v('T+30')).toBe(5);
    expect(b.says().some((m) => m.startsWith('Too much current: 2.6 A'))).toBe(true);
  });
});

describe('chips on batteries', () => {
  it('work, and make the batteries sag', () => {
    // A 555 blinking an LED from a 9 V battery.
    const b = new Cells().cell('bt', 'battery-9v', 'T+1', 'T-1').wire('T+2', 'B+2').wire('T-2', 'B-2');
    b.part('u', 'NE555', ['f10', 'f11', 'f12', 'f13', 'e13', 'e12', 'e11', 'e10']);
    b.wire('j10', 'B-10').wire('j13', 'B+13').wire('a10', 'T+10').wire('g11', 'd12');
    b.part('ra', 'resistor', ['T+15', 'a11'], { value: 10_000 }).part('rb', 'resistor', ['b11', 'b12'], {
      value: 10_000,
    });
    b.part('c', 'cap-electrolytic', ['j11', 'B-11'], { value: 10e-6 });
    b.part('r', 'resistor', ['j12', 'j20'], { value: 470 }).part('led', 'led-red', ['i20', 'i22']).wire('j22', 'B-22');
    b.run();
    const seen = new Set<string>();
    let [low, high] = [99, 0];
    for (let k = 0; k < 400; k++) {
      b.sim.advance(1e-3);
      const { leds } = b.sim.snapshot();
      seen.add(leds.get('led')!.current > 5e-3 ? 'on' : 'off');
      [low, high] = [Math.min(low, b.v('T+30')), Math.max(high, b.v('T+30'))];
    }
    expect(seen).toEqual(new Set(['on', 'off']));
    // Down by its resistance times what the LED takes.
    expect(high - low).toBeGreaterThan(0.015);
    expect(high - low).toBeLessThan(0.1);
    expect(b.says()).toEqual([]);
  });

  it('runs an Arduino from its VIN pin', async () => {
    const b = new Cells().cell('bt', 'battery-9v', 'd30', 'd29');
    b.part(
      'nano',
      'nano',
      Array.from({ length: 30 }, (_, i) => `a${i + 1}`),
    );
    Object.assign(b.doc.parts.at(-1)!, {
      unplugged: true,
      firmware: await firmware('void setup() { pinMode(2, OUTPUT); digitalWrite(2, HIGH); } void loop() {}'),
    });
    b.run();
    b.sim.advance(0.2);
    expect(b.v('e27')).toBeCloseTo(5, 1);
    expect(b.v('e5')).toBeGreaterThan(4.5);
    expect(b.state('bt').amps * 1000).toBeGreaterThan(20);
    expect(b.says()).toEqual([]);
  });
});
