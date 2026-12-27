import { describe, expect, it } from 'vitest';
import {
  capacitorCode,
  dipPinHoles,
  formatOhms,
  ohmsCode,
  PARTS,
  resistorBands,
  type DipDef,
} from '../src/engine/parts';

const nand = PARTS['74LS00'] as DipDef;
const eeprom = PARTS['28C16'] as DipDef;
const name = (p: { row: string; col: number }) => `${p.row}${p.col + 1}`;

describe('DIP placement', () => {
  it('puts pin 1 bottom-left and counts anticlockwise', () => {
    const pins = dipPinHoles(nand, 9, false).map(name);
    expect(pins[0]).toBe('f10');
    expect(pins[6]).toBe('f16');
    expect(pins[7]).toBe('e16');
    expect(pins[13]).toBe('e10');
  });

  it('flips the chip end for end', () => {
    const pins = dipPinHoles(nand, 9, true).map(name);
    expect(pins[0]).toBe('e16');
    expect(pins[6]).toBe('e10');
    expect(pins[7]).toBe('f10');
    expect(pins[13]).toBe('f16');
  });

  it('seats wide chips six holes apart', () => {
    const pins = dipPinHoles(eeprom, 0, false).map(name);
    expect(pins).toHaveLength(24);
    expect(pins[0]).toBe('h1');
    expect(pins[23]).toBe('d1');
  });

  it('has a name for every pin', () => {
    for (const def of Object.values(PARTS)) {
      if (def.kind === 'dip') expect(def.pinNames).toHaveLength(def.pins);
    }
  });
});

describe('resistor colour code', () => {
  it.each([
    [220, ['red', 'red', 'brown', 'gold']],
    [470, ['yellow', 'violet', 'brown', 'gold']],
    [1000, ['brown', 'black', 'red', 'gold']],
    [4700, ['yellow', 'violet', 'red', 'gold']],
    [10, ['brown', 'black', 'black', 'gold']],
    [1000000, ['brown', 'black', 'green', 'gold']],
  ])('%i Ω', (ohms, bands) => {
    expect(resistorBands(ohms)).toEqual(bands);
  });

  it('formats values the way they are written', () => {
    expect(formatOhms(470)).toBe('470 Ω');
    expect(formatOhms(4700)).toBe('4.7 kΩ');
    expect(formatOhms(1000000)).toBe('1 MΩ');
  });
});

describe('resistor network codes', () => {
  it('prints two figures and a count of zeros', () => {
    expect([220, 330, 470, 1000, 4700, 10000].map(ohmsCode)).toEqual(['221', '331', '471', '102', '472', '103']);
    expect([4.7, 9.96, 995].map(ohmsCode)).toEqual(['4R7', '100', '102']);
  });
});

describe('capacitorCode', () => {
  it.each([
    [100e-9, '104'],
    [22e-9, '223'],
    [2.2e-6, '225'],
    [470e-12, '471'],
    [22e-12, '220'],
    [4.7e-12, '4R7'],
    [995e-12, '102'],
    [9.96e-12, '100'],
    [1e-12, '1'],
  ])('prints %d F as %s', (farads, code) => expect(capacitorCode(farads)).toBe(code));
});
