// The RGB LEDs: three LEDs on one shared leg, dimmed by a pin's PWM and mixed.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { onNano, onPico, type OnBoard, type Rig } from './helpers/rig';

/** The current through its red, its green and its blue, mA, averaged since the last time this was asked. */
const milliamps = (rig: Rig, id = 'rgb-led'): number[] => {
  rig.sim.frame();
  return rig.now.segments.get(id)!.map((r) => r.current * 1000);
};
const resistor = (id: string, from: string, to: string, value: number): OnBoard => ({
  id,
  def: 'resistor',
  to: { 0: from, 1: to },
  value,
});

/** One with a resistor to each of three pins, and its shared leg on `shared`. */
const wired = (def: string, leg: string, shared: string, pins: readonly string[], ohms: number): OnBoard[] => [
  { def, holes: ['a50', 'a51', 'a52', 'a53'], to: { R: '', [leg]: shared, G: '', B: '' } },
  ...pins.map((pin, i) => resistor(`r${i}`, pin, ['c50', 'c52', 'c53'][i], ohms)),
];

describe('an RGB LED', () => {
  it('has each colour go by itself, at the volts it takes', async () => {
    const rig = await onNano(
      `void setup() { for (int p = 9; p < 12; p++) pinMode(p, OUTPUT); digitalWrite(9, HIGH); digitalWrite(11, HIGH); }
void loop() {}`,
      wired('rgb-led', '−', 'GND', ['D9', 'D10', 'D11'], 220),
    );
    rig.run(0.02);
    milliamps(rig);
    rig.run(0.02);
    const [r, g, b] = milliamps(rig);
    // 5 V less what the pin loses, 2 V for the red one and 3.1 V for the blue one, over 220 Ω.
    expect(r).toBeGreaterThan(12);
    expect(r).toBeLessThan(14.5);
    expect(g).toBeCloseTo(0, 3);
    expect(b).toBeGreaterThan(7.5);
    expect(b).toBeLessThan(9.5);
  }, 60_000);

  it('mixes by PWM, upside down with a common anode', async () => {
    const sketch = `void setup() { analogWrite(9, 64); analogWrite(10, 255); analogWrite(11, 192); }
void loop() {}`;
    for (const [def, leg, shared, want] of [
      ['rgb-led', '−', 'GND', [0.25, 1, 0.75]],
      ['rgb-led-ca', '+', '5V', [0.75, 0, 0.25]],
    ] as const) {
      const rig = await onNano(sketch, wired(def, leg, shared, ['D9', 'D10', 'D11'], 330));
      rig.run(0.02);
      milliamps(rig, def);
      rig.run(0.1);
      const got = milliamps(rig, def);
      const full = [8.9, 5.6, 5.6];
      want.forEach((w, i) => expect(Math.abs(got[i] / full[i] - w), `${def} ${i}`).toBeLessThan(0.08));
      expect(rig.now.problems).toEqual([]);
    }
  }, 60_000);

  it('is said to get too much with no resistors', async () => {
    const rig = await onNano(`void setup() {}\nvoid loop() {}`, [
      { def: 'rgb-led', to: { R: '5V', '−': 'GND', G: '', B: '' } },
    ]);
    rig.run(0.01);
    expect(rig.now.problems.map((p) => p.message).join()).toMatch(/^Too much current in one of its LEDs/);
  }, 60_000);

  it('fades from colour to colour, by the example sketch and the program', async () => {
    const [sketch, program] = ['arduino/sketches/RGB LED.ino', 'pico/programs/RGB LED.py'].map((f) =>
      readFileSync(`src/code/${f}`, 'utf8'),
    );
    for (const rig of [
      await onNano(sketch, wired('rgb-led', '−', 'GND', ['D9', 'D10', 'D11'], 220)),
      onPico(program, wired('rgb-led', '−', 'GND', ['GP13', 'GP14', 'GP15'], 100)),
    ]) {
      const now = (): number[] => {
        milliamps(rig);
        rig.run(0.02);
        return milliamps(rig);
      };
      // It starts red, and is green when it has gone a third of the way round.
      await rig.until(() => milliamps(rig)[0] > 2, 5);
      const [r, g, b] = now();
      expect(r).toBeGreaterThan(10 * g);
      expect(b).toBeCloseTo(0, 3);
      rig.run(2);
      const later = now();
      expect(later[1]).toBeGreaterThan(4 * later[0]);
      expect(later[1]).toBeGreaterThan(4 * later[2]);
      expect(rig.now.problems.map((p) => p.message)).toEqual([]);
    }
  }, 60_000);
});
