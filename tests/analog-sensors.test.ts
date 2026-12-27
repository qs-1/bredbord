// The sensors an analog pin reads: a light sensor, a thermistor, a TMP36 and an LM35.

import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { createDoc } from '../src/engine/circuit';
import { Checker } from '../src/engine/check';
import { Connectivity } from '../src/engine/netlist';
import { setDeskLamp } from '../src/engine/sim/modules/photoresistor';
import { ohmmeterVolts } from '../src/engine/sim/simulator';
import { h } from './helpers/bench';
import { onNano, onPico, type OnBoard, type Rig } from './helpers/rig';

const example = (path: string): string => readFileSync(`src/code/${path}`, 'utf8');
/** `def` from `top` to pin `pin`, or from the pin to `top`, and a 10 kΩ resistor the other side of the pin. */
const divider = (def: string, [above, pin, below]: [string, string, string], around = {}): OnBoard[] => [
  { def, holes: ['a50', 'a51'], to: { 1: above, 2: pin }, around },
  { id: 'r', def: 'resistor', holes: ['b51', 'b55'], to: { 0: '', 1: below }, value: 10_000 },
];
const set = (rig: Rig, def: string, key: string, value: number): Rig => {
  rig.doc.parts.find((p) => p.def === def)!.around = { [key]: value };
  return rig.changed();
};
const at = (rig: Rig, hole: string): number => rig.now.volts(h(hole)) ?? NaN;
const says = (rig: Rig, def: string): string => rig.module<{ says(): string }>(def).says();
const last = (rig: Rig): number => Number.parseFloat(rig.serial.trim().split('\n').at(-1)!);

afterEach(() => setDeskLamp(true));

describe('a light sensor', () => {
  it('is 10 kΩ at 10 lux and follows the light, a little late', async () => {
    const rig = await onNano(
      'void setup() {}\nvoid loop() {}',
      divider('sensor-light', ['5V', 'A0', 'GND'], { light: 10 }),
    );
    rig.run(0.01);
    expect(says(rig, 'sensor-light')).toBe('9.9 kΩ, 10 lux');
    expect(at(rig, 'c51')).toBeCloseTo(2.51, 1);
    set(rig, 'sensor-light', 'light', 1000);
    rig.run(0.01);
    const soon = at(rig, 'c51');
    rig.run(0.2);
    // 398 Ω at a hundred times the light.
    expect(at(rig, 'c51')).toBeCloseTo((5 * 10_000) / 10_398, 1);
    expect(soon).toBeGreaterThan(2.6);
    expect(soon).toBeLessThan(at(rig, 'c51') - 0.1);
    set(rig, 'sensor-light', 'light', 0.1);
    rig.run(0.5);
    expect(at(rig, 'c51')).toBeLessThan(0.3);
  }, 60_000);

  it('sees the desk lamp go off, and the example lights its LED', async () => {
    const rig = await onNano(
      example('arduino/sketches/Light sensor.ino'),
      divider('sensor-light', ['5V', 'A0', 'GND']),
    );
    rig.run(0.25);
    expect(last(rig)).toBeGreaterThan(850);
    setDeskLamp(false);
    rig.changed().run(0.5);
    expect(says(rig, 'sensor-light')).toMatch(/, 2 lux with the lamp off$/);
    expect(last(rig)).toBeLessThan(300);
  }, 60_000);

  it('reads on an ohmmeter with the power off', () => {
    const doc = createDoc();
    doc.parts = [{ id: 's', def: 'sensor-light', pins: [h('a50'), h('a51')], around: { light: 10 } }];
    doc.wires = [
      { id: 'v', a: { board: 'dmm', hole: 'V' }, b: h('b50'), color: 'red' },
      { id: 'c', a: { board: 'dmm', hole: 'COM' }, b: h('b51'), color: 'black' },
    ];
    doc.meters = [{ id: 'dmm', x: 0, z: 200, mode: 'ohm' }];
    // 1 V through 10 kΩ of the meter's own: about half of it across another 10 kΩ.
    const volts = ohmmeterVolts(doc, new Connectivity(doc), 'dmm', { volts: 1, ohms: 10_000 });
    expect(volts).toBeCloseTo(0.4975, 2);
  });
});

describe('a thermistor', () => {
  it('gives the example the temperature it was set to', async () => {
    const parts = divider('sensor-thermistor', ['GND', 'A0', '5V'], { temperature: 25 });
    const rig = await onNano(example('arduino/sketches/Thermistor.ino'), parts);
    rig.run(0.2);
    expect(says(rig, 'sensor-thermistor')).toBe('10 kΩ at 25 °C');
    expect(last(rig)).toBeCloseTo(25, 0);
    for (const celsius of [0, 60]) {
      set(rig, 'sensor-thermistor', 'temperature', celsius);
      rig.run(1.1);
      expect(Math.abs(last(rig) - celsius)).toBeLessThan(0.4);
    }
  }, 60_000);

  it('is said to be too hot straight across the supply', async () => {
    const rig = await onNano('void setup() {}\nvoid loop() {}', [
      { def: 'sensor-thermistor', to: { 1: '5V', 2: 'GND' }, around: { temperature: 100 } },
    ]);
    rig.run(0.01);
    // 25 V² over 700 Ω is 36 mW, which it stands; at 125 °C it's twice that.
    expect(rig.now.problems).toEqual([]);
    set(rig, 'sensor-thermistor', 'temperature', 125).run(0.01);
    expect(rig.now.problems.map((p) => p.message).join()).toMatch(/^Too hot: 0\.07 W, limit 0\.05 W/);
  }, 60_000);
});

describe('a TMP36', () => {
  const wired = (supply: string, pin: string, temperature: number): OnBoard[] => [
    { def: 'sensor-tmp36', to: { '+VS': supply, VOUT: pin, GND: 'GND' }, around: { temperature } },
  ];

  it('gives 750 mV at 25 °C, from 5 V or 3.3, and the example reads it', async () => {
    const rig = await onNano(example('arduino/sketches/Temperature sensor.ino'), wired('5V', 'A0', 25));
    rig.run(0.2);
    expect(says(rig, 'sensor-tmp36')).toBe('Giving 0.750 V');
    expect(Math.abs(last(rig) - 25)).toBeLessThan(0.6);
    set(rig, 'sensor-tmp36', 'temperature', -10);
    rig.run(1.1);
    expect(Math.abs(last(rig) + 10)).toBeLessThan(0.6);
  }, 60_000);

  it('holds its output up but not down', async () => {
    const rig = await onNano('void setup() {}\nvoid loop() {}', [
      ...wired('5V', '', 25),
      { id: 'r', def: 'resistor', holes: ['b35', 'b45'], to: { 0: '', 1: '5V' }, value: 10_000 },
    ]);
    rig.run(0.01);
    expect(at(rig, 'c35')).toBeCloseTo(5, 1);
  }, 60_000);
});

describe('an LM35', () => {
  const wired = (supply: string, temperature: number): OnBoard[] => [
    { def: 'sensor-lm35', to: { '+VS': supply, VOUT: 'A0', GND: 'GND' }, around: { temperature } },
  ];
  const DEGREES =
    'void setup() { Serial.begin(9600); }\n' +
    'void loop() { Serial.println(analogRead(A0) * 500.0 / 1023); delay(100); }';

  it('gives 10 mV for each degree', async () => {
    const rig = await onNano(DEGREES, wired('5V', 25));
    rig.run(0.2);
    expect(says(rig, 'sensor-lm35')).toBe('Giving 0.250 V');
    for (const celsius of [0, 25, 100]) {
      set(rig, 'sensor-lm35', 'temperature', celsius).run(0.25);
      expect(Math.abs(last(rig) - celsius), `${celsius} °C`).toBeLessThan(0.6);
    }
  }, 60_000);

  it('does nothing on 3.3 V, which is too little for it', async () => {
    const rig = await onNano(DEGREES, wired('3V3', 25));
    rig.run(0.2);
    expect(rig.now.chips.get([...rig.doc.parts].find((p) => p.def === 'sensor-lm35')!.id)!.powered).toBe(false);
  }, 60_000);
});

describe('their programs for a Pico', () => {
  it.each([
    ['Temperature sensor', [{ def: 'sensor-tmp36', to: { '+VS': '3V3', VOUT: 'GP26', GND: 'GND' } }], 'temperature'],
    ['Thermistor', divider('sensor-thermistor', ['GND', 'GP26', '3V3']), 'temperature'],
  ] as const)(
    '%s reads 40 °C',
    async (title, parts, key) => {
      const rig = onPico(
        example(`pico/programs/${title}.py`),
        parts.map((p) => (p.def === 'resistor' ? p : { ...p, around: { [key]: 40 } })),
      );
      await rig.until(() => rig.serial.includes(' C\r\n'), 4);
      expect(Math.abs(last(rig) - 40)).toBeLessThan(0.6);
    },
    60_000,
  );

  it('Light sensor lights the LED in the dark', async () => {
    const rig = onPico(example('pico/programs/Light sensor.py'), divider('sensor-light', ['3V3', 'GP26', 'GND']));
    await rig.until(() => /^\d+\r\n/m.test(rig.serial), 4);
    expect(last(rig)).toBeGreaterThan(50_000);
    setDeskLamp(false);
    rig.changed().run(0.3);
    expect(last(rig)).toBeLessThan(20_000);
  }, 60_000);
});

describe('a sensor straight to an analog pin', () => {
  const READ = 'void setup() {}\nvoid loop() { analogRead(A0); }';
  const hints = (rig: Rig): string[] =>
    new Checker(rig.doc, new Connectivity(rig.doc)).hints(rig.run(0.05).now).map((p) => p.message);
  const alone = (def: string, top: string, pin: string): OnBoard[] => [
    { def, holes: ['a50', 'a51'], to: { 1: top, 2: pin } },
  ];

  it('is told it needs a resistor beside it, whichever way round it is', async () => {
    expect(hints(await onNano(READ, alone('sensor-light', '5V', 'A0')))).toEqual([
      'A0 has only the light sensor on it, so it reads the same whatever happens. Add a 10 kΩ resistor from A0 to GND.',
    ]);
    expect(hints(await onNano(READ, alone('sensor-thermistor', 'GND', 'A0')))).toEqual([
      'A0 has only the thermistor on it, so it reads the same whatever happens. Add a 10 kΩ resistor from A0 to 5V.',
    ]);
  }, 60_000);

  it('and isn’t with one there, the pin’s own pull-up, or a pin that isn’t analog', async () => {
    expect(hints(await onNano(READ, divider('sensor-light', ['5V', 'A0', 'GND'])))).toEqual([]);
    const pulled = 'void setup() { pinMode(A0, INPUT_PULLUP); }\nvoid loop() { analogRead(A0); }';
    expect(hints(await onNano(pulled, alone('sensor-light', 'GND', 'A0')))).toEqual([]);
    expect(hints(await onNano(READ, alone('sensor-light', '5V', 'D7')))).toEqual([]);
  }, 60_000);
});
