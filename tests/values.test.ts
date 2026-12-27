import { describe, expect, it } from 'vitest';
import { nextValue, readValue, splitValue } from '../src/engine/values';

describe('readValue', () => {
  it.each([
    ['4k7', 4700],
    ['4.7k', 4700],
    ['4,7 kΩ', 4700],
    ['470', 470],
    ['470R', 470],
    ['4R7', 4.7],
    ['1M', 1e6],
    ['1m', 1e6],
    ['1 MΩ', 1e6],
    ['2M2', 2.2e6],
    ['10,000', 10000],
    ['330 ohms', 330],
    ['.5k', 500],
  ])('reads %s as a resistance', (text, ohms) => expect(readValue(text, 'ohm')).toBe(ohms));

  it.each([
    ['22n', 22e-9],
    ['22 nF', 22e-9],
    ['2n2', 2.2e-9],
    ['0.1uF', 100e-9],
    ['0,1 µF', 100e-9],
    ['4u7', 4.7e-6],
    ['47P', 47e-12],
  ])('reads %s as a capacitance', (text, farads) => expect(readValue(text, 'farad')).toBeCloseTo(farads, 15));

  it('reads a bare number in the unit picked beside it, and a letter over it', () => {
    expect(readValue('22', 'farad', 1e-9)).toBe(22e-9);
    expect(readValue('22u', 'farad', 1e-9)).toBe(22e-6);
    expect(readValue('4.7', 'ohm', 1e3)).toBe(4700);
    expect(readValue('330Ω', 'ohm', 1e3)).toBe(330);
    expect(readValue('330 ohm', 'ohm', 1e3)).toBe(330);
    expect(readValue('1 H', 'henry', 1e-3)).toBe(1);
    expect(readValue('10', 'henry', 1e-3)).toBe(0.01);
  });

  it.each(['', 'k', 'abc', '4k7k', '4.7k2', '-5', '47x', '4 7 0 q', '1e3', 'Infinity', '0'])(
    'takes %j for nothing at all',
    (text) => expect(readValue(text, 'ohm')).toBeNull(),
  );

  it('turns down what nobody sells', () => {
    expect(readValue('5000M', 'ohm')).toBeNull();
    expect(readValue('22', 'farad')).toBeNull();
  });
});

describe('splitValue', () => {
  it('picks the unit that suits it', () => {
    expect(splitValue(22e-9, 'farad')).toEqual({ n: 22, scale: 1e-9 });
    expect(splitValue(1e-6, 'farad')).toEqual({ n: 1, scale: 1e-6 });
    expect(splitValue(4700, 'ohm')).toEqual({ n: 4.7, scale: 1e3 });
    expect(splitValue(0.1, 'ohm')).toEqual({ n: 0.1, scale: 1 });
  });
  it('comes back the same through the box', () => {
    for (const v of [4.7, 330, 4700, 47500, 1e6, 2.2e6]) {
      const { n, scale } = splitValue(v, 'ohm');
      expect(readValue(String(n), 'ohm', scale)).toBe(v);
    }
  });
});

describe('nextValue', () => {
  it('steps through what is sold', () => {
    expect(nextValue(470, 1, 'ohm')).toBe(560);
    expect(nextValue(1000, -1, 'ohm')).toBe(820);
    expect(nextValue(8200, 1, 'ohm')).toBe(10000);
    expect(nextValue(22e-9, 1, 'farad')).toBe(27e-9);
    expect(nextValue(500, 1, 'ohm')).toBe(560);
  });
  it('stops at the ends', () => {
    expect(nextValue(0.1, -1, 'ohm')).toBe(0.1);
    expect(nextValue(1e8, 1, 'ohm')).toBe(1e8);
  });
});
