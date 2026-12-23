import { expect, it } from 'vitest';
import { onNano, type Rig } from './helpers/rig';

/** Counts D2 going low, with a button from it to ground, pressed `times` times; `wait` is the sketch's debounce, ms. */
async function presses(bouncing: boolean, times: number, wait: number): Promise<number> {
  const rig: Rig = await onNano(
    `int n; bool was = HIGH; unsigned long at;
    void setup() { Serial.begin(115200); pinMode(2, INPUT_PULLUP); }
    void loop() {
      bool now = digitalRead(2);
      if (now != was && millis() - at >= ${wait}) { was = now; at = millis(); if (!now) { n++; Serial.println(n); } }
    }`,
    [
      {
        def: 'button',
        id: 'b',
        holes: ['e40', 'e42', 'f40', 'f42'],
        state: bouncing ? 1 : undefined,
        to: { a: 'D2', b: 'GND', c: '', d: '' },
      },
    ],
  );
  rig.run(0.02);
  for (let i = 0; i < times; i++) {
    for (const pressed of [new Set(['b']), new Set<string>()]) {
      rig.press(pressed);
      rig.run(0.05);
    }
  }
  return Number(rig.serial.trim().split(/\s+/).at(-1));
}

it('counts one press as several when a button bounces and the sketch doesn’t wait it out', async () => {
  expect(await presses(false, 4, 0)).toBe(4);
  expect(await presses(true, 4, 0)).toBeGreaterThan(8);
  expect(await presses(true, 4, 20)).toBe(4);
}, 60_000);
