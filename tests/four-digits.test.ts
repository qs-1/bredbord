// The four-digit display: four digits on shared segment pins, lit one at a time.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { dipFootprint, dipPinHoles, PARTS } from '../src/engine/parts';
import { onNano, onPico, type OnBoard, type Rig } from './helpers/rig';

const example = (path: string): string => readFileSync(`src/code/${path}`, 'utf8');
const LETTERS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'dp'];
const DIGITS = ['DIG1', 'DIG2', 'DIG3', 'DIG4'];
const SHAPES = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f, 0];

/** Where resistor `i` of eight goes, between the board and the display: four on each side of the channel. */
const ends = (i: number): string[] => [31, 32].map((col) => `${i % 2 ? 'e' : 'f'}${col + (i >> 1) * 3}`);

/** The display at column 45, each segment through a resistor to one of `segments` and each digit to one of `digits`. */
function wired(def: string, segments: readonly string[], digits: readonly string[], ohms = 1000): OnBoard[] {
  const { pinNames } = PARTS[def] as { pinNames: readonly string[] };
  const holes = dipPinHoles(dipFootprint(PARTS[def])!, 45, false).map(({ row, col }) => `${row}${col}`);
  /** A hole in the strip of the pin called `name`. */
  const by = (name: string): string => {
    const [row, col] = [holes[pinNames.indexOf(name)][0], holes[pinNames.indexOf(name)].slice(1)];
    return `${row <= 'e' ? 'a' : 'j'}${col}`;
  };
  return [
    { def, holes, to: Object.fromEntries(pinNames.map((name) => [name, digits[DIGITS.indexOf(name)] ?? ''])) },
    ...LETTERS.map((name, s) => ({
      id: `r${s}`,
      def: 'resistor',
      value: ohms,
      holes: ends(s),
      to: { 1: segments[s], 2: by(name) },
    })),
  ];
}
const range = (from: number, to: number, of: string): string[] =>
  Array.from({ length: to - from + 1 }, (_, i) => `${of}${from + i}`);

/** What it shows, averaged over `seconds` as the eye does: its characters, with a point after the ones that have one. */
function reads(rig: Rig, id: string, seconds = 0.05): string {
  rig.sim.frame();
  rig.run(seconds);
  rig.sim.frame();
  const lit = rig.now.segments.get(id)!.map((s) => s.brightness > 0.05);
  return [0, 1, 2, 3]
    .map((d) => {
      const bits = lit.slice(d * 8, d * 8 + 7).reduce((sum, on, s) => sum | (on ? 1 << s : 0), 0);
      const n = SHAPES.indexOf(bits);
      return (bits === 0x40 ? '-' : n === 10 ? ' ' : n < 0 ? '?' : String(n)) + (lit[d * 8 + 7] ? '.' : '');
    })
    .join('');
}
const problems = (rig: Rig): string[] => rig.now.problems.map((p) => p.message);
const SKETCH = (kind: string, show: string): string => `#include <SevSeg.h>
SevSeg display;
byte digits[] = {2, 3, 4, 5};
byte segments[] = {6, 7, 8, 9, 10, 11, 12, 13};
void setup() { display.begin(${kind}, 4, digits, segments, true); ${show} }
void loop() { display.refreshDisplay(); }`;
const NANO = [range(6, 13, 'D'), range(2, 5, 'D')] as const;

describe('a four-digit display', () => {
  it('counts tenths of a second with the example, every digit as bright', async () => {
    const rig = await onNano(example('arduino/sketches/4-digit display.ino'), wired('digits-4-cc', ...NANO));
    rig.run(1.21);
    expect(reads(rig, 'digits-4-cc')).toBe('  1.2');
    const lit = rig.now.segments.get('digits-4-cc')!.flatMap((s) => (s.brightness > 0.05 ? [s.current] : []));
    // 3 mA through 1 kΩ, a quarter of the time.
    expect(Math.min(...lit)).toBeGreaterThan(0.0005);
    expect(Math.max(...lit)).toBeLessThan(0.001);
    expect(problems(rig)).toEqual([]);
  }, 60_000);

  it('shows what the library is told to, and a common anode one the same', async () => {
    const shown = async (def: string, kind: string, show: string): Promise<string> => {
      const rig = await onNano(SKETCH(kind, show), wired(def, ...NANO));
      rig.run(0.05);
      expect(problems(rig)).toEqual([]);
      return reads(rig, def);
    };
    const cathode = (show: string): Promise<string> => shown('digits-4-cc', 'COMMON_CATHODE', show);
    expect(await cathode('display.setNumber(3141, 3);')).toBe('3.141');
    expect(await cathode('display.setNumber(-5);')).toBe('-  5');
    expect(await cathode('display.setNumber(5, 2);')).toBe(' 0.05');
    expect(await cathode('display.setNumber(12345);')).toBe('----');
    expect(await cathode('display.setNumberF(2.718, 1);')).toBe('  2.7');
    expect(await cathode('display.setChars("8.0-1");')).toBe('8.0-1');
    expect(await shown('digits-4-ca', 'COMMON_ANODE', 'display.setNumber(1987);')).toBe('1987');
  }, 60_000);

  it('says so when a pin has too much to carry', async () => {
    // Eight segments at once into one digit's pin.
    const rig = await onNano(
      SKETCH('COMMON_CATHODE', 'display.setNumber(8888, 0);'),
      wired('digits-4-cc', ...NANO, 150),
    );
    rig.run(0.05);
    expect(problems(rig).some((m) => m.startsWith('Too much output current'))).toBe(true);
  }, 60_000);

  it('takes its resistors on the digits just as well', async () => {
    const sketch = SKETCH('COMMON_CATHODE', 'display.setNumber(2024);').replace('segments, true', 'segments');
    const [segments, digits] = NANO;
    const parts = wired('digits-4-cc', segments, digits);
    // The resistors move over: straight wires for the segments, and one from each digit to its pin.
    const [display, ...resistors] = parts;
    const to = { ...display.to };
    resistors.forEach((r, s) => (to[LETTERS[s]] = r.to[1]));
    DIGITS.forEach((name, d) => (to[name] = ends(d)[1].replace('e', 'a').replace('f', 'j')));
    const rig = await onNano(sketch, [
      { ...display, to },
      ...digits.map((pin, d) => ({
        id: `r${d}`,
        def: 'resistor',
        value: 330,
        holes: ends(d),
        to: { 1: pin, 2: '' },
      })),
    ]);
    rig.run(0.05);
    expect(reads(rig, 'digits-4-cc')).toBe('2024');
    expect(problems(rig)).toEqual([]);
  }, 60_000);

  it('counts on a Pico', async () => {
    const rig = onPico(
      example('pico/programs/4-digit display.py'),
      wired('digits-4-cc', range(2, 9, 'GP'), range(16, 19, 'GP')),
    );
    await rig.until(() => reads(rig, 'digits-4-cc', 0.02).trim() === '0.1', 5);
    expect(problems(rig)).toEqual([]);
  }, 60_000);
});
