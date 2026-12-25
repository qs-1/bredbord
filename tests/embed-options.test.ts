import { describe, expect, it } from 'vitest';
import { optionsOf } from '../src/embed-options';
import type { PartDoc } from '../src/engine/circuit';

const part = (def: string, value?: number): PartDoc => ({ id: 'p1', def, pins: [], value }) as PartDoc;

describe('optionsOf', () => {
  it('gives an LED a colour and a size', () => {
    const o = optionsOf(part('led-red'));
    expect(o.map((x) => x.id)).toEqual(['color', 'size']);
    expect(o[0].current).toBe('red');
    expect(o[1].current).toBe('5');
  });
  it('gives a resistor its value, adding one that is not on the list, and its size', () => {
    const o = optionsOf(part('resistor', 330.5));
    expect(o.map((x) => x.id)).toEqual(['value', 'def']);
    expect(o[1].current).toBe('resistor');
    expect(o[1].choices.map((c) => c.label)).toEqual(['¼ W', '½ W', '1 W', '2 W', '5 W']);
    expect(o[0].current).toBe('330.5');
    expect(o[0].choices[0].value).toBe('330.5');
    expect(o[0].choices.some((c) => c.value === '470')).toBe(true);
  });
  it('has a new one put in for a burnt-out part, and for all of them when there are more', () => {
    const burnt = { ...part('led-red'), burnt: [{ by: 'amps', at: 1, made: 0.02 }] } as PartDoc;
    expect(optionsOf(burnt, false, 1)[0]).toMatchObject({ id: 'renew', look: 'buttons' });
    expect(optionsOf(burnt, false, 1)[0].choices.map((c) => c.value)).toEqual(['one']);
    expect(optionsOf(burnt, false, 2)[0].choices.map((c) => c.value)).toEqual(['one', 'all']);
  });
  it('resets a board that has a button for it on the real one', () => {
    const resets = (def: string): boolean => optionsOf(part(def)).some((o) => o.id === 'reset');
    expect(['nano', 'esp32', 'pico'].map(resets)).toEqual([true, true, false]);
  });
  it('gives a capacitor its value', () => {
    expect(optionsOf(part('cap-ceramic'))[0].current).toBe(String(100e-9));
  });
  it('takes any other value, in the unit of the one it has', () => {
    expect(optionsOf(part('cap-ceramic', 22e-9))[0].other).toEqual({ now: '22', unit: 'nF', example: '22n' });
    expect(optionsOf(part('resistor', 4700))[0].other).toEqual({ now: '4.7', unit: 'kΩ', example: '4k7' });
    expect(optionsOf(part('led-red'))[0].other).toBeUndefined();
  });
  it('gives nothing for other parts or no part', () => {
    expect(optionsOf(undefined)).toEqual([]);
    expect(optionsOf(part('nothing-like-this'))).toEqual([]);
  });
});
