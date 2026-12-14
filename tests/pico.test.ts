import { describe, expect, it } from 'vitest';
import { readProgram, type PicoProgram } from '../src/engine/sim/pico/program';
import { ampPins, AMP_SIGNALS, screenPins, TFT_SIGNALS, wiringFaults } from '../src/engine/sim/pico/wiring';
import { AMP_PIN_NAMES, PICO_PIN_NAMES, TFT_PIN_NAMES } from '../src/engine/parts';
import { Bench } from './helpers/bench';

/** A Pico in rows h and c from column 1 (pin 1 at h1, pin 40 at c1) and a TFT's header in j40–j47. */
function bench(wired: boolean, amp: Record<string, string> = {}, to: Record<string, string> = {}): Bench {
  const b = new Bench(false)
    .part('pico', 'pico', [
      ...Array.from({ length: 20 }, (_, i) => `h${i + 1}`),
      ...Array.from({ length: 20 }, (_, i) => `c${20 - i}`),
    ])
    .part(
      'tft',
      'tft-st7735',
      Array.from({ length: 8 }, (_, i) => `j${40 + i}`),
    )
    .part(
      'amp',
      'i2s-amp',
      Array.from({ length: 7 }, (_, i) => `j${50 + i}`),
    );
  // The Pico's pin by name, as the hole one row out from it on its strip.
  const at = (name: string): string => {
    const pin = PICO_PIN_NAMES.indexOf(name) + 1;
    return pin <= 20 ? `i${pin}` : `d${41 - pin}`;
  };
  const tft = (name: string): string => `i${40 + TFT_PIN_NAMES.indexOf(name)}`;
  b.wire(tft('GND'), at('GND')).wire(tft('VCC'), at('3V3')).wire(tft('BL'), at('3V3').replace('d', 'a'));
  if (wired)
    for (const [pin, gp] of Object.entries({ SCL: 'GP18', SDA: 'GP19', DC: 'GP16', CS: 'GP17', RES: 'GP20', ...to }))
      b.wire(tft(pin), at(gp));
  for (const [pin, to] of Object.entries(amp)) b.wire(`i${50 + AMP_PIN_NAMES.indexOf(pin)}`, at(to));
  return b;
}

/** A program that names its pins as Doom's does. */
const PROGRAM: PicoProgram = {
  name: 'Test',
  pins: Object.entries({ DC: 16, CS: 17, SCL: 18, SDA: 19, RES: 20, DIN: 26, BCLK: 27, LRC: 28 }).map(
    ([name, gpio]) => ({ gpio, label: `${gpio < 26 ? 'TFT' : 'I2S'} ${name}` }),
  ),
  keys: [],
};

describe('Pico and its modules', () => {
  it('names the TFT pins as the module is marked', () => {
    expect(TFT_PIN_NAMES).toEqual(['GND', 'VCC', 'SCL', 'SDA', 'RES', 'DC', 'CS', 'BL']);
  });

  it('powers the screen from the Pico and finds the GPIOs driving it', () => {
    const reading = bench(true).run().modules.get('tft')!;
    expect(reading.powered).toBe(true);
    expect(reading.wiring.pico).toBe('pico');
    expect(screenPins(reading.wiring)).toEqual([18, 19, 16, 17, 20]);
    expect(wiringFaults(TFT_SIGNALS, reading.wiring, null)).toEqual([]);
    expect(wiringFaults(TFT_SIGNALS, reading.wiring, PROGRAM)).toEqual([]);
  });

  it('shows nothing of a Pico its SPI pins are not wired to', () => {
    const reading = bench(false).run().modules.get('tft')!;
    expect(reading.powered).toBe(true);
    expect(reading.wiring.pico).toBeNull();
    expect(screenPins(reading.wiring)).toBeNull();
    expect(wiringFaults(TFT_SIGNALS, reading.wiring, PROGRAM)).toContain('Wire SCL to GP18');
  });

  it('takes other pins the RP2040 has SPI on, and CS on ground', () => {
    const { wiring } = bench(true, {}, { SCL: 'GP10', SDA: 'GP11', CS: 'GND' }).run().modules.get('tft')!;
    expect(screenPins(wiring)).toEqual([10, 11, 16, -1, 20]);
    expect(wiringFaults(TFT_SIGNALS, wiring, null)).toEqual([]);
    expect(wiringFaults(TFT_SIGNALS, wiring, PROGRAM)).toEqual([
      'Wire SCL to GP18, not GP10',
      'Wire SDA to GP19, not GP11',
    ]);
  });

  it('says which wires are swapped', () => {
    const { wiring } = bench(true, {}, { SCL: 'GP19', SDA: 'GP18' }).run().modules.get('tft')!;
    expect(screenPins(wiring)).toBeNull();
    expect(wiringFaults(TFT_SIGNALS, wiring, null)).toEqual([
      "SCL is on GP19, which can't be an SPI clock",
      "SDA is on GP18, which can't send SPI data",
    ]);
  });

  it('finds the GPIOs an I2S amplifier listens to', () => {
    const wires = { LRC: 'GP28', BCLK: 'GP27', DIN: 'GP26', GND: 'GND', VIN: '3V3' };
    const reading = bench(true, wires).run().modules.get('amp')!;
    expect(reading.powered).toBe(true);
    expect(ampPins(reading.wiring)).toEqual([26, 27, 28]);
    expect(reading.wiring.pins.SD).toBeNull();
    expect(wiringFaults(AMP_SIGNALS, reading.wiring, PROGRAM)).toEqual([]);
  });
});

describe("a program's own description", () => {
  /** A UF2 holding `words` and `strings` from the start of the binary info header on. */
  function uf2(flash: Uint8Array): Uint8Array {
    const out = new Uint8Array(Math.ceil(flash.length / 256) * 512);
    const view = new DataView(out.buffer);
    for (let i = 0; i * 256 < flash.length; i++) {
      view.setUint32(i * 512, 0x0a324655, true);
      view.setUint32(i * 512 + 4, 0x9e5d5157, true);
      view.setUint32(i * 512 + 12, 0x10000000 + i * 256, true);
      view.setUint32(i * 512 + 16, 256, true);
      out.set(flash.subarray(i * 256, (i + 1) * 256), i * 512 + 32);
    }
    return out;
  }

  it('reads its name, pins and keys out of the UF2', () => {
    const flash = new Uint8Array(0x500);
    const view = new DataView(flash.buffer);
    const BASE = 0x10000000;
    let free = 0x300;
    const string = (s: string): number => {
      const at = free;
      flash.set(new TextEncoder().encode(s), at);
      free += s.length + 1;
      return BASE + at;
    };
    const entries: number[][] = [
      [(0x5052 << 16) | 6, 0x02031c86, string('Pong')],
      [9, (1 << 3) | (1 << 5), string('Left|Right')],
      [6 | (0x4242 << 16), 7, string('KeyW=Up')],
      [10 | (0x5052 << 16), 0, 0x4242 << 16, 7, string('Keys')],
      [6 | (0x4242 << 16), 7, string('KeyS=Down')],
      [6 | (0x4242 << 16), 8, string('KeyX=Not in the group')],
    ];
    let at = 0x240;
    entries.forEach((words, i) => {
      view.setUint32(0x200 + 4 * i, BASE + at, true);
      for (const w of words) {
        view.setUint32(at, w >>> 0, true);
        at += 4;
      }
    });
    [0x7188ebf2, BASE + 0x200, BASE + 0x200 + 4 * entries.length, 0, 0xe71aa390].forEach((w, i) =>
      view.setUint32(0x1d4 + 4 * i, w, true),
    );
    expect(readProgram(uf2(flash))).toEqual({
      name: 'Pong',
      pins: [
        { gpio: 3, label: 'Left' },
        { gpio: 5, label: 'Right' },
      ],
      keys: [
        { code: 'KeyW', does: 'Up' },
        { code: 'KeyS', does: 'Down' },
      ],
    });
  });

  it('makes nothing of a file that is no UF2, or says nothing', () => {
    const none = { name: '', pins: [], keys: [] };
    expect(readProgram(new TextEncoder().encode('<!doctype html>'.repeat(100)))).toEqual(none);
    expect(readProgram(uf2(new Uint8Array(0x400)))).toEqual(none);
  });
});
