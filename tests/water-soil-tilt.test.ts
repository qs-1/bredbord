// The water level sensor, the soil sensor and the tilt switch.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { h } from './helpers/bench';
import { onNano, onPico, type OnBoard, type Rig } from './helpers/rig';

const example = (path: string): string => readFileSync(`src/code/${path}`, 'utf8');
const IDLE = 'void setup() {}\nvoid loop() {}';
const set = (rig: Rig, def: string, key: string, value: number): Rig => {
  rig.doc.parts.find((p) => p.def === def)!.around = { [key]: value };
  return rig.changed();
};
const says = (rig: Rig, def: string): string => rig.module<{ says(): string }>(def).says();
const volts = (rig: Rig, def: string): number => Number(/[\d.]+/.exec(says(rig, def))![0]);
const lines = (rig: Rig): string[] => rig.serial.trim().split(/\r?\n/);
const problems = (rig: Rig): string[] => rig.now.problems.map((p) => p.message);

describe('a water level sensor', () => {
  const wired = (plus: string, out: string, water = 0): OnBoard[] => [
    { def: 'sensor-water', to: { S: out, '+': plus, '−': 'GND' }, around: { water } },
  ];

  it('gives nothing dry, about half its supply full, and rises most at first', async () => {
    const rig = await onNano(IDLE, wired('5V', 'A0'));
    const at = (mm: number): number => {
      set(rig, 'sensor-water', 'water', mm).run(0.01);
      return volts(rig, 'sensor-water');
    };
    expect(at(0)).toBe(0);
    const [five, ten, twenty, all] = [5, 10, 20, 40].map(at);
    expect(five).toBeCloseTo(0.62, 1);
    expect(twenty).toBeCloseTo(1.72, 1);
    expect(all).toBeGreaterThan(2.3);
    expect(all).toBeLessThan(2.6);
    expect(ten / 10).toBeGreaterThan((all - twenty) / 20);
    // What it says is what's there.
    const s = rig.doc.parts.find((p) => p.def === 'sensor-water')!.pins[0];
    expect(rig.now.volts(s)).toBeCloseTo(all, 1);
    expect(problems(rig)).toEqual([]);
  }, 60_000);

  it('is read by the example, on only while it is', async () => {
    const rig = await onNano(example('arduino/sketches/Water level sensor.ino'), wired('D7', 'A0'));
    rig.run(0.6);
    expect(lines(rig).map(Number)).toEqual([0, 0]);
    set(rig, 'sensor-water', 'water', 20).run(0.6);
    expect(Number(lines(rig).at(-1))).toBeGreaterThan(300);
    expect(problems(rig)).toEqual([]);
    // Fed by nothing at all, it says so.
    const alone = await onNano(IDLE, wired('', 'A0'));
    expect(problems(alone.run(0.05))).toEqual(['No power. + is pin 2, − is pin 3.']);
    const pico = onPico(example('pico/programs/Water level sensor.py'), wired('3V3', 'GP26', 40));
    await pico.until(' V');
    expect(Number.parseFloat(lines(pico).at(-1)!)).toBeCloseTo(1.48, 1);
  }, 60_000);
});

describe('a soil sensor', () => {
  const wired = (vcc: string, out: string, moisture: number): OnBoard[] => [
    { def: 'sensor-soil', to: { VCC: vcc, GND: 'GND', AOUT: out }, around: { moisture } },
  ];

  it('falls from what its maker reads in air to what it reads in water', async () => {
    const rig = await onNano(
      'void setup() { Serial.begin(115200); }\nvoid loop() { Serial.println(analogRead(A0)); delay(10); }',
      wired('5V', 'A0', 0),
    );
    rig.run(0.1);
    expect(Math.abs(Number(lines(rig).at(-1)) - 520)).toBeLessThan(6);
    set(rig, 'sensor-soil', 'moisture', 100).run(0.1);
    expect(Math.abs(Number(lines(rig).at(-1)) - 260)).toBeLessThan(6);
    expect(problems(rig)).toEqual([]);
  }, 60_000);

  it('gives the same from 3.3 V, and the examples turn it into per cent', async () => {
    const rig = await onNano(example('arduino/sketches/Soil sensor.ino'), wired('5V', 'A0', 60));
    rig.run(0.6);
    expect(Math.abs(Number.parseInt(lines(rig).at(-1)!, 10) - 60)).toBeLessThan(4);
    const pico = onPico(example('pico/programs/Soil sensor.py'), wired('3V3', 'GP26', 60));
    await pico.until('%');
    expect(Math.abs(Number.parseInt(lines(pico).at(-1)!, 10) - 60)).toBeLessThan(4);
    expect(volts(pico, 'sensor-soil')).toBeCloseTo(volts(rig, 'sensor-soil'), 2);
  }, 60_000);
});

describe('a tilt switch', () => {
  const wired = (pin: string): OnBoard[] => [{ def: 'tilt-switch', holes: ['a50', 'a51'], to: { 1: pin, 2: 'GND' } }];

  it('joins its legs upright, opens past 45°, and closes again a little under it', async () => {
    const rig = await onNano(example('arduino/sketches/Tilt switch.ino'), wired('D2'));
    const lean = (degrees: number): string => {
      set(rig, 'tilt-switch', 'lean', degrees).run(0.2);
      return says(rig, 'tilt-switch');
    };
    expect(lean(0)).toBe('Closed');
    expect(rig.now.volts(h('b50'))).toBeLessThan(0.01);
    expect(lean(45)).toBe('Closed');
    expect(lean(46)).toBe('Open');
    expect(rig.now.volts(h('b50'))).toBeGreaterThan(4.9);
    expect(lean(43)).toBe('Open');
    expect(lean(40)).toBe('Closed');
    expect(lines(rig)).toEqual(['Tilted', 'Upright']);
  }, 60_000);

  it('works beside a Pico, and says so when it carries too much', async () => {
    const pico = onPico(example('pico/programs/Tilt switch.py'), wired('GP2'));
    set(pico, 'tilt-switch', 'lean', 90);
    await pico.until('Tilted');
    set(pico, 'tilt-switch', 'lean', 0);
    await pico.until('Upright');
    const rig = await onNano(IDLE, [
      { def: 'tilt-switch', holes: ['a50', 'a51'], to: { 1: '5V', 2: '' } },
      { id: 'r', def: 'resistor', holes: ['b51', 'b55'], to: { 0: '', 1: 'GND' }, value: 100 },
    ]);
    rig.run(0.05);
    expect(problems(rig)).toEqual(['Too much current through it: 50 mA, limit 20 mA.']);
  }, 60_000);
});
