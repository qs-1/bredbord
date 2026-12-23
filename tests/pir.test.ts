// The HC-SR501: when OUT goes high and low, with its jumper either way, what it does while it settles, and that it's
// read on both boards.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Checker } from '../src/engine/check';
import { Connectivity } from '../src/engine/netlist';
import type { ChipIO } from '../src/engine/sim/chips';
import { Pir } from '../src/engine/sim/modules/pir';
import { Bench, h } from './helpers/bench';
import { onNano, onPico, type OnBoard } from './helpers/rig';

/** One by itself, set as `around` says, and when its OUT changes. */
class Alone {
  now = 0;
  readonly pir = new Pir();
  readonly changes: [at: number, high: boolean][] = [];
  private around: Record<string, number> = {};
  constructor(around: Record<string, number> = {}) {
    this.set(around);
  }
  set(around: Record<string, number>): this {
    this.around = { ...this.around, ...around };
    return this.look();
  }
  private look(): this {
    const { now, around } = this;
    const clock = { get: () => this.now };
    const io = Object.defineProperty({ part: { id: 'p', def: 'sensor-pir', pins: [], around } }, 'now', clock);
    this.pir.run(io as unknown as ChipIO);
    const high = this.pir.state === 'high';
    if (high !== (this.changes.at(-1)?.[1] ?? false)) this.changes.push([now, high]);
    return this;
  }
  until(end: number): this {
    while (this.pir.wake <= end) {
      expect(this.pir.wake).toBeGreaterThan(this.now);
      this.now = this.pir.wake;
      this.look();
    }
    this.now = end;
    return this;
  }
  /** Runs past its first minute and forgets what it did in it. */
  settled(): this {
    this.until(100);
    this.changes.length = 0;
    return this;
  }
}

describe('its timing', () => {
  it('goes off by itself while it settles, and says so', () => {
    const a = new Alone().until(100);
    expect(a.changes).toEqual([
      [2, true],
      [5, false],
      [21, true],
      [24, false],
    ]);
    const b = new Alone().until(10);
    expect(b.pir.says()).toBe('Nobody moving within 5 m. Still settling: for another 50 s it can go off by itself');
    expect(new Alone().settled().pir.says()).toBe('Nobody moving within 5 m');
  });

  it('stays high while there’s movement and for its delay after, with the jumper at H', () => {
    const a = new Alone({ delay: 10 }).settled().set({ motion: 2 });
    expect(a.pir.says()).toBe('OUT is high');
    a.until(134.5).set({ motion: 0 });
    expect(a.pir.says()).toBe('OUT is high for another 10 s');
    a.until(200);
    expect(a.changes).toEqual([
      [100, true],
      [144.5, false],
    ]);
    // Somebody moving again meanwhile starts the time over.
    a.set({ motion: 2 }).set({ motion: 0 }).until(206).set({ motion: 2 }).set({ motion: 0 }).until(300);
    expect(a.changes.slice(2)).toEqual([
      [200, true],
      [216, false],
    ]);
  });

  it('goes low after its delay whatever happens at L, blind for two and a half seconds, then high again', () => {
    const a = new Alone({ delay: 5, repeats: 0 }).settled().set({ motion: 2 });
    // Moving about in front of it doesn't keep it on.
    expect(a.until(102).pir.says()).toBe('OUT is high for another 3 s');
    a.until(114);
    expect(a.changes).toEqual([
      [100, true],
      [105, false],
      [107.5, true],
      [112.5, false],
    ]);
    expect(a.pir.says()).toMatch(/^OUT has just gone low/);
  });

  it('sees no further than it’s set to', () => {
    const a = new Alone({ motion: 6 }).settled();
    expect(a.until(150).changes).toEqual([]);
    expect(a.set({ range: 6 }).changes).toEqual([[150, true]]);
  });
});

it('gives 3.3 V through a resistor, whatever it runs on', () => {
  const b = new Bench().part('p', 'sensor-pir', ['a20', 'a21', 'a22']).toRail('b20', 'T+').toRail('b22', 'T-');
  b.doc.parts[1].around = { motion: 2 };
  expect(b.run().volts(h('d21'))).toBeCloseTo(3.3, 6);
  b.part('r', 'resistor', ['b21', 'b30'], { value: 1000 }).toRail('c30', 'T-');
  expect(b.run().volts(h('d21'))).toBeCloseTo(1.65, 6);
  b.doc.parts[1].around = {};
  b.run();
  // Its first false alarm, two seconds after the power came on, starts the time over.
  b.sim.advance(5.01);
  expect(b.v('d21')).toBeCloseTo(0, 6);
});

const SENSOR: OnBoard = { def: 'sensor-pir', to: { VCC: '5V', OUT: 'D2', GND: 'GND' } };

it('is read by the example on a Nano', async () => {
  const rig = await onNano(readFileSync('src/code/arduino/sketches/Motion sensor.ino', 'utf8'), [SENSOR]);
  await rig.until('Watching');
  rig.doc.parts[1].around = { motion: 2 };
  await rig.changed().until('Somebody moved', 0.1);
  expect(rig.now.mcus.get('mcu')!.led).toBe(true);
  rig.doc.parts[1].around = { motion: 0 };
  await rig.changed().until('All quiet', 5.1);
  expect(rig.now.problems).toEqual([]);
}, 60_000);

it('is read by the example on a Pico, straight into a pin', async () => {
  const rig = onPico(readFileSync('src/code/pico/programs/Motion sensor.py', 'utf8'), [
    { ...SENSOR, to: { VCC: 'VBUS', OUT: 'GP2', GND: 'GND' } },
  ]);
  await rig.until('Watching');
  rig.doc.parts[1].around = { motion: 2 };
  await rig.changed().until('Somebody moved', 0.2);
  expect(rig.now.problems).toEqual([]);
}, 60_000);

it('says so on 3.3 V, which isn’t enough for it', async () => {
  const rig = await onNano('void setup() {} void loop() {}', [{ ...SENSOR, to: { ...SENSOR.to, VCC: '3V3' } }]);
  expect(rig.now.problems.map((p) => p.message)).toEqual(['Supply too low: 3.3 V, needs 4.5 V.']);
}, 60_000);

it('isn’t taken for a way to ground: an LED between it and a pin isn’t said to be in backwards', async () => {
  const rig = await onNano('void setup() { pinMode(5, OUTPUT); } void loop() {}', [
    { ...SENSOR, to: { ...SENSOR.to, OUT: '' }, around: { motion: 2 } },
    { def: 'led-red', holes: ['a50', 'a51'], to: { anode: 'c35', cathode: '' } },
    { def: 'resistor', value: 330, holes: ['c51', 'c56'], to: { '1': '', '2': 'D5' } },
  ]);
  rig.run(0.05);
  expect(rig.now.leds.get('led-red')!.current).toBeGreaterThan(5e-4);
  expect(new Checker(rig.doc, new Connectivity(rig.doc)).hints(rig.now)).toEqual([]);
}, 60_000);
