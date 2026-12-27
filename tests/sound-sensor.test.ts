// The sound sensor against what somebody measured on a real one (https://github.com/paulvha/KY-038), and its programs.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { onNano, onPico, type OnBoard, type Rig } from './helpers/rig';

const ID = 'sensor-sound';
const example = (path: string): string => readFileSync(`src/code/${path}`, 'utf8');
const wired = (out: string, ao: string, plus: string, around: Record<string, number> = {}): OnBoard[] => [
  { def: ID, to: { DO: out, AO: ao, '+': plus, G: 'GND' }, around },
];
const part = (rig: Rig): Rig['doc']['parts'][number] => rig.doc.parts.find((p) => p.def === ID)!;
const volts = (rig: Rig, pin: 'DO' | 'AO'): number => rig.now.volts(part(rig).pins[pin === 'DO' ? 0 : 3])!;
const clap = (rig: Rig): Rig => rig.press(new Set([`${ID}:clap`]));
const lines = (rig: Rig): string[] => rig.serial.trim().split(/\r?\n/);
const NOTHING = 'void setup() {}\nvoid loop() { delay(1000); }';

/** AO every 0.1 ms after a clap, and how many of those milliseconds DO was high. */
function traced(rig: Rig): { ao: number[]; high: number } {
  clap(rig);
  let high = 0;
  const ao = Array.from({ length: 400 }, () => {
    rig.run(1e-4);
    if (volts(rig, 'DO') > 2.5) high += 0.1;
    return volts(rig, 'AO');
  });
  rig.press(new Set());
  return { ao, high };
}

describe('a sound sensor', () => {
  it('rests with AO where the trimmer has it, and DO high under half the supply', async () => {
    const rig = await onNano(NOTHING, wired('D2', 'A0', '5V'));
    const at = (trimmer: number): string => {
      part(rig).around = { trimmer };
      rig.changed().run(0.01);
      return `${volts(rig, 'AO').toFixed(1)} ${volts(rig, 'DO') > 2.5 ? 'high' : 'low'}`;
    };
    expect(at(9.8)).toBe('2.5 low');
    expect(at(10.1)).toBe('2.5 high');
    expect(at(8.7)).toBe('2.8 low');
    expect(at(4)).toBe('3.9 low');
    // The microphone runs out of volts, and AO stays by it.
    expect(at(16)).toMatch(/^1\.\d high$/);
    expect(rig.now.problems).toEqual([]);
  }, 60_000);

  it('gives a clap as it was measured: up by 2 V, under by 0.9, and DO high for less the further off AO rests', async () => {
    const rig = await onNano(NOTHING, wired('D2', 'A0', '5V', { trimmer: 9.75 }));
    rig.run(0.05);
    const rest = volts(rig, 'AO');
    expect(rest).toBeCloseTo(2.56, 1);
    const near = traced(rig);
    expect(Math.max(...near.ao) - rest).toBeGreaterThan(1.4);
    expect(rest - Math.min(...near.ao)).toBeCloseTo(0.8, 0);
    expect(near.high).toBeGreaterThan(14);
    expect(near.high).toBeLessThan(21);
    part(rig).around = { trimmer: 8.65 };
    rig.changed().run(0.05);
    const far = traced(rig);
    expect(far.high).toBeGreaterThan(3);
    expect(far.high).toBeLessThan(7);
  }, 60_000);

  it('has a voice hardly move AO, and a loud noise by its microphone set off DO', async () => {
    const rig = await onNano(NOTHING, wired('D2', 'A0', '5V'));
    const heard = (sound: number): { moves: number; high: boolean } => {
      part(rig).around = { sound };
      rig.changed().run(0.01);
      let high = false;
      const ao = Array.from({ length: 300 }, () => {
        rig.run(1e-4);
        high ||= volts(rig, 'DO') > 2.5;
        return volts(rig, 'AO');
      });
      return { moves: Math.max(...ao) - Math.min(...ao), high };
    };
    expect(heard(40)).toEqual({ moves: 0, high: false });
    const voice = heard(65);
    expect(voice.moves).toBeGreaterThan(5e-4);
    expect(voice.moves).toBeLessThan(5e-3);
    expect(voice.high).toBe(false);
    const horn = heard(115);
    expect(horn.moves).toBeGreaterThan(0.3);
    expect(horn.high).toBe(true);
  }, 60_000);

  it('turns a light on and off by claps, on a Nano', async () => {
    const rig = await onNano(example('arduino/sketches/Sound sensor.ino'), wired('D2', 'A0', '5V'));
    rig.run(0.05);
    expect(Number(lines(rig)[0])).toBeGreaterThan(512);
    for (let i = 0; i < 3; i++) clap(rig).run(0.05).press(new Set()).run(0.25);
    expect(lines(rig).slice(1)).toEqual(['On', 'Off', 'On']);
    expect(rig.now.problems).toEqual([]);
  }, 60_000);

  it('does on a Pico, with its trimmer turned for 3.3 V', async () => {
    const rig = onPico(example('pico/programs/Sound sensor.py'), wired('GP15', 'GP26', '3V3', { trimmer: 6.7 }));
    await rig.until(' V', 6);
    expect(parseFloat(rig.serial.slice(rig.serial.lastIndexOf('\n', rig.serial.length - 3)))).toBeCloseTo(1.7, 1);
    rig.run(0.1);
    for (let i = 0; i < 2; i++) clap(rig).run(0.05).press(new Set()).run(0.3);
    expect(lines(rig).slice(-2)).toEqual(['On', 'Off']);
  }, 60_000);
});
