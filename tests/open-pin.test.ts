import { expect, it } from 'vitest';
import { onPico } from './helpers/rig';
import { openVolts, setRun } from '../src/engine/sim/open-pin';

it('wanders within the supply, the same for the same run and another for the next', () => {
  const read = (): number[] => Array.from({ length: 400 }, (_, i) => openVolts(i % 8, i * 1.7e-3, 5));
  const first = read();
  expect(read()).toEqual(first);
  expect(Math.min(...first)).toBeGreaterThan(0);
  expect(Math.max(...first)).toBeLessThan(5);
  expect(Math.max(...first) - Math.min(...first)).toBeGreaterThan(0.5);
  setRun(5);
  expect(read()).not.toEqual(first);
  setRun(0);
});

it('is what a Pico reads on an analog pin with nothing on it, but not on one that’s held or pulled down', async () => {
  const rig = onPico(
    `from machine import ADC, Pin
import time
open, held, loose = ADC(26), ADC(27), ADC(28)
print(*[(time.sleep_ms(3), open.read_u16())[1] for _ in range(8)])
print(held.read_u16() < 700)
print(loose.read_u16() > 700)
Pin(28, Pin.IN, Pin.PULL_DOWN)
time.sleep_ms(2)
print(loose.read_u16() < 700, 'end')`,
    [
      { def: 'resistor', id: 'r', holes: ['a40', 'a45'], value: 1000, to: { a: 'GP27', b: 'GND' } },
      // A wire that goes nowhere: only a pin with something on it is asked what its pulls are.
      { def: 'resistor', id: 'q', holes: ['a50', 'a55'], value: 1000, to: { a: 'GP28', b: '' } },
    ],
  );
  await rig.until('end', 3);
  const lines = rig.serial.split(/\r?\n/);
  const [values, ...rest] = lines.slice(lines.findIndex((line) => line.endsWith('end')) - 3);
  expect(new Set(values.split(' ')).size).toBeGreaterThan(5);
  expect(rest.slice(0, 3)).toEqual(['True', 'True', 'True end']);
}, 60_000);
