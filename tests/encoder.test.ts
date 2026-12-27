// The rotary encoder: which contact closes first as it's turned, and that what people write for one counts its clicks.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Encoder } from '../src/engine/sim/modules/encoder';
import { onNano, onPico, type OnBoard, type Rig } from './helpers/rig';

const ID = 'encoder-ky040';
const example = (path: string): string => readFileSync(`src/code/${path}`, 'utf8');
const wired = (clk: string, dt: string, sw: string, plus = '5V'): OnBoard[] => [
  { def: ID, to: { CLK: clk, DT: dt, SW: sw, '+': plus, GND: 'GND' } },
];
const turn = (rig: Rig, turn: number): Rig => {
  rig.doc.parts.find((p) => p.def === ID)!.around = { turn };
  return rig.changed();
};
const lines = (rig: Rig): string[] => rig.serial.trim().split(/\r?\n/);
const problems = (rig: Rig): string[] => rig.now.problems.map((p) => p.message);
const says = (rig: Rig): string => rig.module<Encoder>(ID).says();

/** Counts with a library, and prints where it is every 100 ms. */
const COUNTS = (header: string, make: string, tick: string, read: string): string => `#include <${header}>
${make}
void setup() { Serial.begin(115200); }
void loop() {
  static unsigned long last = 0;
  ${tick}
  if (millis() - last >= 100) { last = millis(); Serial.println(${read}); }
}`;

describe('a rotary encoder', () => {
  it('has CLK close first one way and DT the other, and both open at every click', async () => {
    const rig = await onNano('void setup() {}\nvoid loop() {}', wired('D2', 'D3', ''));
    rig.run(0.01);
    const [clk, dt] = rig.doc.parts.find((p) => p.def === ID)!.pins;
    const levels = (): string => [clk, dt].map((pin) => (rig.now.volts(pin)! > 2.5 ? 'H' : 'L')).join('');
    const steps = (clicks: number): string[] => {
      turn(rig, clicks);
      const seen = [levels()];
      for (let i = 0; i < 60; i++) {
        rig.run(0.001);
        if (levels() !== seen.at(-1)) seen.push(levels());
      }
      return seen;
    };
    expect(levels()).toBe('HH');
    expect(steps(1).join(' ')).toMatch(/^(HH )?LH LL HL HH$/);
    expect(says(rig)).toBe('1 click on');
    expect(steps(0).join(' ')).toMatch(/^(HH )?HL LL LH HH$/);
    expect(steps(-2).join(' ')).toMatch(/^(HH )?HL LL LH HH HL LL LH HH$/);
    expect(says(rig)).toBe('2 clicks back');
    expect(problems(rig)).toEqual([]);
  }, 60_000);

  it('is counted by the example, and started again by a push', async () => {
    const rig = await onNano(example('arduino/sketches/Rotary encoder.ino'), wired('D2', 'D3', 'D4'));
    rig.run(0.05);
    turn(rig, 5).run(0.15);
    expect(lines(rig)).toEqual(['1', '2', '3', '4', '5']);
    turn(rig, 3).run(0.1);
    expect(lines(rig).slice(5)).toEqual(['4', '3']);
    rig.press(new Set([`${ID}:knob`])).run(0.05);
    expect(says(rig)).toBe('3 clicks on, pressed');
    rig.press(new Set()).run(0.05);
    expect(lines(rig).at(-1)).toBe('Back to 0');
    expect(lines(rig)).toHaveLength(8);
    expect(problems(rig)).toEqual([]);
  }, 60_000);

  it('starts from where it’s left', async () => {
    const rig = await onNano(
      example('arduino/sketches/Rotary encoder.ino'),
      wired('D2', 'D3', 'D4').map((p) => ({ ...p, around: { turn: 40 } })),
    );
    rig.run(0.3);
    expect(rig.serial).toBe('');
    expect(says(rig)).toBe('40 clicks on');
  }, 60_000);

  it('is counted by the libraries, four times a click or once', async () => {
    const at = async (sketch: string, clk: string, dt: string): Promise<number> => {
      const rig = await onNano(sketch, wired(clk, dt, ''));
      rig.run(0.02);
      turn(rig, 6).run(0.3);
      turn(rig, 4).run(0.3);
      return Number(lines(rig).at(-1));
    };
    // As with the real one, its first pin going first counts down.
    const encoder = (a: number, b: number): string =>
      COUNTS('Encoder.h', `Encoder knob(${a}, ${b});`, '', 'knob.read()');
    expect(await at(encoder(3, 2), 'D2', 'D3')).toBe(16);
    expect(await at(encoder(2, 3), 'D2', 'D3')).toBe(-16);
    const rotary = COUNTS(
      'RotaryEncoder.h',
      'RotaryEncoder knob(7, 6, RotaryEncoder::LatchMode::FOUR3);',
      'knob.tick();',
      'knob.getPosition()',
    );
    expect(await at(rotary, 'D6', 'D7')).toBe(4);
  }, 60_000);

  it('is counted on a Pico', async () => {
    const rig = onPico(example('pico/programs/Rotary encoder.py'), wired('GP2', 'GP3', 'GP4', '3V3'));
    await rig.until('0\r\n', 5);
    turn(rig, 7).run(0.4);
    expect(lines(rig).at(-1)).toBe('7');
    turn(rig, 5).run(0.2);
    expect(lines(rig).at(-1)).toBe('5');
    rig.press(new Set([`${ID}:knob`])).run(0.1);
    expect(lines(rig).at(-1)).toBe('0');
    expect(problems(rig)).toEqual([]);
  }, 60_000);
});
