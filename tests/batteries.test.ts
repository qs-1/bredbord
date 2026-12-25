import { describe, expect, it } from 'vitest';
import { BATTERIES, insideOhms, insideVolts } from '../src/engine/batteries';
import { Checker } from '../src/engine/check';
import { Connectivity } from '../src/engine/netlist';
import { windingOhms } from '../src/engine/parts';
import { buildNets } from '../src/engine/schematic/nets';
import type { BatteryState } from '../src/engine/sim/modules/battery';
import type { Motor } from '../src/engine/sim/modules/motor';
import { canPower } from '../src/engine/sources';
import { Bench, h } from './helpers/bench';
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
  /** A signal generator's 0 to 5 V square wave on `hole`, high first. */
  square(hz: number, hole: string): this {
    this.doc.generators = [{ id: 'g1', x: 0, z: 0, wave: 'square', hz, volts: 5, offset: 2.5 }];
    this.doc.wires.push(
      { id: 'g1o', a: { board: 'g1', hole: 'OUT' }, b: h(hole), color: 'red' },
      { id: 'g1g', a: { board: 'g1', hole: 'GND' }, b: h('T-1'), color: 'black' },
    );
    return this;
  }
  /** Runs it `times` × `seconds`, looking at it each time as the desk does. */
  frames(times: number, seconds: number): string[] {
    return Array.from({ length: times }, () => {
      this.sim.advance(seconds);
      return this.state('bt').says();
    });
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

describe('what a battery has given', () => {
  /** Coulombs it gives while `during` goes on. */
  const given = (b: Cells, during: () => void): number => {
    const before = b.state('bt').left;
    during();
    return (before - b.state('bt').left) * 3.6 * b.state('bt').of.mAh;
  };
  const within = (a: number, b: number, share: number): void =>
    expect(Math.abs(a / b - 1), `${a} for ${b}`).toBeLessThan(share);

  it.each([10, 100, 1000, 10_000])('is right with a coil switched at %i Hz', (hz) => {
    // 100 Ω and 10 mH to a MOSFET, and a diode back to + that the coil's current goes round by while that's off.
    const b = new Cells().cell('bt', 'battery-9v', 'T+1', 'T-1', 80);
    b.part('r', 'resistor', ['T+10', 'a10'], { value: 100 }).part('l', 'inductor', ['b10', 'a30'], { value: 10e-3 });
    b.part('d', '1N4007', ['c30', 'T+20']).part('q', 'IRLZ44N', ['a31', 'b30', 'a32']).wire('b32', 'T-30');
    b.square(hz, 'b31').run();
    // By hand: on, the current heads for `most`; off, for as far below nothing as the diode's 0.7 V is worth.
    const round = 100 + windingOhms(10e-3);
    const all = round + insideOhms(nine, 0.8) + 0.025;
    const [most, below] = [insideVolts(nine, 0.8) / all, 0.7 / round];
    const [on, off] = [10e-3 / all, 10e-3 / round];
    const half = 0.5 / hz;
    let low = 0;
    for (let k = 0; k < 100; k++) {
      const high = most - (most - low) * Math.exp(-half / on);
      low = Math.max(0, (high + below) * Math.exp(-half / off) - below);
    }
    const each = most * half - on * (most - low) * (1 - Math.exp(-half / on));
    b.sim.advance(10 / hz);
    // In one go, and stopping now and then at no moment in particular.
    within(
      given(b, () => b.sim.advance(5 / hz)),
      5 * each,
      0.03,
    );
    within(
      given(b, () => b.frames(17, 5 / hz / 17)),
      5 * each,
      0.03,
    );
  });

  it('is right for a boost converter, and its card says how long that lasts', () => {
    const b = new Cells().cell('bt', 'battery-2aa', 'T+1', 'T-1');
    b.part('l', 'inductor', ['T+10', 'a10'], { value: 1e-3 }).part('d', '1N4007', ['b10', 'a15']);
    b.part('c', 'cap-electrolytic', ['b15', 'T-15'], { value: 10e-6 });
    b.part('rl', 'resistor', ['c15', 'T-20'], { value: 2200 });
    b.part('q', 'IRLZ44N', ['a30', 'a31', 'a32']).wire('b31', 'c10').wire('b32', 'T-30');
    b.square(1000, 'b30').run();
    b.sim.advance(0.15);
    const used = given(b, () => b.sim.advance(0.02)) / 20;
    // By hand: half a millisecond of filling the coil, then what it gives on its way back down to nothing.
    const two = BATTERIES['battery-2aa'];
    const ohms = windingOhms(1e-3) + insideOhms(two, 1) + 0.025;
    const [most, tau] = [insideVolts(two, 1) / ohms, 1e-3 / ohms];
    const peak = most * (1 - Math.exp(-0.5e-3 / tau));
    const filling = most * 0.5e-3 - tau * peak;
    const over = b.v('d15') + 0.8 + (peak * ohms) / 2 - insideVolts(two, 1);
    expect(over).toBeGreaterThan(10);
    const each = filling + (peak * ((1e-3 * peak) / over)) / 2;
    within(used, each, 0.03);
    // 2500 mAh at about 250 mA.
    const hours = 2.5 / (each * 1000);
    expect(hours).toBeLessThan(24);
    for (const said of b.frames(10, 1 / 60)) {
      const [, amps, left] = /^\d\.\d V, (\d+) mA, about (\d+) h left$/.exec(said) ?? [];
      within(Number(amps) / 1000, each * 1000, 0.1);
      expect(Math.abs(Number(left) - hours), said).toBeLessThan(1.6);
    }
  });

  it('is right for a motor that gets up to speed', () => {
    const b = new Cells().cell('bt', 'battery-9v', 'T+1', 'T-1', 80).part('m', 'motor-dc', ['T+10', 'T-10']);
    b.run();
    const used = given(b, () => b.frames(60, 1 / 60));
    // By hand: 4.64 mN·m for each amp is what turned its 2e-7 kg·m² that fast, and what its brushes took: 45 mA, and
    // 25 mA more at 942 radians a second.
    const { speed, turns } = b.sim.snapshot().modules.get('m') as Motor;
    expect(speed).toBeGreaterThan(1000);
    within(used, (2e-7 * speed) / 4.64e-3 + 0.045 * b.sim.time + (0.025 / 942) * turns * 2 * Math.PI, 0.05);
  });

  it('is all of what’s in a capacitor once that’s full, looked at or not', () => {
    for (const pieces of [1, 60]) {
      const b = new Cells().cell('bt', 'battery-9v', 'T+1', 'T-1', 80);
      b.part('r', 'resistor', ['T+10', 'a10'], { value: 100 });
      b.part('c', 'cap-electrolytic', ['b10', 'T-10'], { value: 1e-3 });
      b.run();
      const used = given(b, () => b.frames(pieces, 2 / pieces));
      within(used, 1e-3 * insideVolts(nine, 0.8), 0.005);
    }
  });

  it('goes on being counted when the circuit is changed', () => {
    const b = new Cells().cell('bt', 'battery-9v', 'T+1', 'T-1', 80);
    b.part('r', 'resistor', ['T+10', 'T-10'], { value: 1000 }).run();
    const used = given(b, () => {
      for (let k = 0; k < 10; k++) {
        b.sim.advance(1);
        b.wire(`a${40 + k}`, `b${40 + k}`).run();
      }
    });
    within(used, (10 * insideVolts(nine, 0.8)) / (1000 + insideOhms(nine, 0.8)), 0.005);
  });
});

describe('a battery’s card', () => {
  const NOTHING = '9.5 V, nothing drawn';
  const milliamps = (said: string): number => Number(/, (\d+) mA,/.exec(said)?.[1]);
  /** 100 Ω that a MOSFET switches. */
  const switched = (hz: number): Cells => {
    const b = new Cells().cell('bt', 'battery-9v', 'T+1', 'T-1').part('r', 'resistor', ['T+10', 'a10'], { value: 100 });
    b.part('q', 'IRLZ44N', ['a30', 'a31', 'a32']).wire('b31', 'b10').wire('b32', 'T-30').square(hz, 'b30').run();
    return b;
  };
  const on = (fresh / (100 + insideOhms(nine, 1))) * 1000;

  it('follows a steady load put on and taken off at once', () => {
    const b = new Cells().cell('bt', 'battery-9v', 'T+1', 'T-1');
    b.run();
    expect(b.state('bt').says()).toBe(NOTHING);
    expect(new Set(b.frames(5, 0.1))).toEqual(new Set([NOTHING]));
    for (let k = 0; k < 2; k++) {
      b.part('r', 'resistor', ['T+10', 'T-10'], { value: 470 }).run();
      const steady = '9.4 V, 20 mA, about 27 h left';
      expect(b.state('bt').says()).toBe(steady);
      expect(new Set(b.frames(5, 1 / 60))).toEqual(new Set([steady]));
      b.doc.parts.pop();
      b.run();
      expect(b.state('bt').says()).toBe(NOTHING);
      expect(new Set(b.frames(5, 1 / 60))).toEqual(new Set([NOTHING]));
    }
  });

  it('follows one that something in the circuit puts on and takes off for a while', () => {
    // On for 1.25 s, then off for as long.
    const b = switched(0.4);
    expect(milliamps(b.state('bt').says())).toBeCloseTo(on, 0);
    b.sim.advance(1.27);
    expect(b.state('bt').says()).toBe(NOTHING);
    b.sim.advance(1.25);
    expect(milliamps(b.state('bt').says())).toBeCloseTo(on, 0);
  });

  it.each([10, 100, 1000])('goes by the average of what’s switched at %i Hz', (hz) => {
    const b = switched(hz);
    b.sim.advance(1.003);
    for (const said of b.frames(12, 1 / 60)) expect(Math.abs(milliamps(said) / (on / 2) - 1), said).toBeLessThan(0.08);
  });
});

describe('a capacitor filling up from a battery', () => {
  it('is no short circuit, and what goes on is', () => {
    const b = new Cells().cell('bt', 'battery-9v', 'T+1', 'T-1');
    b.part('c', 'cap-ceramic', ['T+10', 'T-10'], { value: 330e-9 });
    b.part('r', 'resistor', ['T+15', 'T-15'], { value: 1000 }).run();
    expect(b.state('bt').amps).toBeGreaterThan(5);
    expect(b.says()).toEqual([]);
    b.sim.advance(0.5);
    expect(b.says()).toEqual([]);
    b.part('short', 'resistor', ['T+20', 'T-20'], { value: 0.1 }).run();
    b.sim.advance(0.01);
    expect(b.says().some((m) => m.startsWith('Its + and − are joined: 5.2 A.'))).toBe(true);
  });

  it('by way of a regulator with a coil behind it settles, and there’s nothing to say about it', () => {
    const b = new Cells().cell('bt', 'battery-9v', 'T+1', 'T-1').part('u', 'L7805', ['a10', 'a11', 'a12']);
    b.wire('b10', 'T+10').wire('b11', 'T-10');
    b.part('ci', 'cap-ceramic', ['c10', 'T-13'], { value: 330e-9 });
    b.part('co', 'cap-electrolytic', ['c12', 'T-14'], { value: 10e-6 });
    b.part('r', 'resistor', ['d12', 'a20'], { value: 100 }).part('l', 'inductor', ['b20', 'T-22'], { value: 10e-3 });
    b.run();
    expect(b.says()).toEqual([]);
    for (let k = 0; k < 60; k++) {
      b.sim.advance(1e-3);
      expect(b.says()).toEqual([]);
    }
    expect(b.sim.snapshot().settled).toBe(true);
    expect(b.v('e12')).toBeCloseTo(5, 2);
    expect(b.sim.snapshot().inductors.get('l')).toBeCloseTo(5 / (100 + windingOhms(10e-3)), 4);
  });
});
