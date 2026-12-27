import { describe, expect, it } from 'vitest';
import { CATALOGUE, SAME_TILE } from '../src/ui/catalogue';
import { colorIn, searchParts } from '../src/ui/part-search';

const find = (q: string): string[] => searchParts(CATALOGUE, q).map((t) => t.id);

describe('searching the parts panel', () => {
  it('finds a part by its words in any order', () => {
    expect(find('red led')).toEqual(['led']);
    expect(find('led green')).toEqual(['led']);
    expect(find('555 timer')).toEqual(['NE555']);
    expect(find('timer 555')).toEqual(['NE555']);
    expect(find('nand gate')).toContain('74LS00');
    expect(find('nand gate')).not.toContain('74LS08');
  });

  it('takes a logic chip in any family for the one there is', () => {
    for (const q of ['7400', '74hc00', '74HCT00', 'SN74LS00N', '74ls00']) expect(find(q)).toEqual(['74LS00']);
    expect(find('7404')).toEqual(['74LS04']);
    expect(find('6502')).toContain('W65C02S');
  });

  it('knows the other names for things', () => {
    expect(find('seven segment')).toContain('7seg-cc');
    expect(find('battery')).toContain('supply');
    expect(find('knob')).toContain('pot');
    expect(find('buzzer')).toContain('amp-max98357');
    expect(find('mux')).toContain('74LS157');
    expect(find('arduino')).toContain('nano');
    expect(find('leds')).toContain('led');
    expect(find('proximity')).toEqual(['sensor-hcsr04']);
    for (const q of ['fft', 'spectrum analyzer', 'dso', 'frequencies']) expect(find(q)).toEqual(['scope', 'scope4']);
    for (const q of ['four channel scope', '4 channel oscilloscope', 'fft 4']) expect(find(q)).toEqual(['scope4']);
    for (const q of ['pixels', 'sk6812'])
      expect(find(q)).toEqual(['pixels-ws2812-8', 'pixels-ws2812-16', 'pixels-ws2812-64', 'pixels-ws2812-30']);
    expect(find('tilt')).toEqual(expect.arrayContaining(['tilt-switch', 'sensor-mpu6050']));
    for (const [q, id] of [
      ['soil moisture', 'sensor-soil'],
      ['water', 'sensor-water'],
      ['ky-038', 'sensor-sound'],
      ['rc522', 'rfid-rc522'],
      ['nfc', 'rfid-rc522'],
      ['microphone', 'sensor-sound'],
      ['sw-520d', 'tilt-switch'],
    ])
      expect(find(q)[0]).toBe(id);
    for (const q of ['arduino uno', 'uno r3']) expect(find(q)).toEqual(['uno']);
    for (const q of ['8x8', 'led display']) expect(find(q)).toContain('matrix-max7219');
    for (const q of ['5461as', '4 digit', 'four digit display']) expect(find(q)[0]).toBe('digits-4-cc');
  });

  it('finds a part that shares its tile with another by the name printed on it', () => {
    const printed = Object.entries(SAME_TILE).filter(([id]) => /^[\dA-Z]+$/.test(id));
    expect(printed.length).toBeGreaterThan(4);
    for (const [id, tile] of printed) expect(find(id), id).toContain(tile);
  });

  it('shows what fits best when not every word does', () => {
    expect(find('10k resistor')).toContain('resistor');
    expect(find('arduino mega')).toEqual(expect.arrayContaining(['nano', 'uno']));
  });

  it('forgives one slip, but not in a part number', () => {
    expect(find('resitor')).toContain('resistor');
    expect(find('capcitor')).toContain('cap-ceramic');
    expect(find('swtich')).toContain('slide-switch');
    expect(find('74999')).toEqual([]);
    expect(find('zzzz')).toEqual([]);
  });

  it('shows everything with nothing typed', () => {
    expect(find('')).toHaveLength(CATALOGUE.length);
  });

  it('every tile is found by its own name', () => {
    for (const t of CATALOGUE) expect(find(t.name), t.name).toContain(t.id);
  });

  it('reads an LED colour out of what was typed', () => {
    expect(colorIn('blue led')).toBe('blue');
    expect(colorIn('reduce')).toBeUndefined();
  });
});
