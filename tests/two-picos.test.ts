// Two microcontrollers on one desk: wired together they hear each other right, and quickly enough to be of use.

import { expect, it, vi } from 'vitest';
import { type Rig, onPico } from './helpers/rig';
import { h } from './helpers/bench';
import { PICO_PIN_NAMES } from '../src/engine/parts';

vi.setConfig({ testTimeout: 90_000 });

const serialOf = (rig: Rig, id: string): string =>
  (rig.sim as unknown as { chips: { part: { id: string }; state?: { board?: { serial: string } } }[] }).chips.find(
    (c) => c.part.id === id,
  )?.state?.board?.serial ?? '';

/** A second Pico beside the rig's, 30 columns along, with a wire from each of its pins to one of the first's. */
async function beside(rig: Rig, program: string, wires: Record<string, string>): Promise<Rig> {
  const place = (name: string, along: number): [string, number] => {
    const i = PICO_PIN_NAMES.findIndex((pin) => pin === name || pin.startsWith(`${name}/`));
    return i < 20 ? ['i', i + 1 + along] : ['b', 40 - i + along];
  };
  rig.doc.parts.push({
    id: 'other',
    def: 'pico',
    pins: PICO_PIN_NAMES.map((_, i) => h(i < 20 ? `h${i + 31}` : `c${70 - i}`)),
    data: btoa(program),
  });
  for (const [there, here] of Object.entries({ ...wires, GND: 'GND' }))
    rig.wire(place(here, 0).join(''), place(there, 30).join(''));
  rig.changed();
  // Their programs load by themselves, in real time.
  for (let i = 0; i < 400 && !(rig.serial && serialOf(rig, 'other')); i++) {
    rig.sim.advance(0.0005);
    await new Promise((r) => setTimeout(r, 5));
  }
  return rig;
}
it.each([115_200, 921_600])('send each other bytes over a UART at %i baud', async (baud) => {
  const rig = await beside(
    onPico(
      `from machine import UART, Pin
import time
u = UART(0, ${baud}, tx=Pin(0), rx=Pin(1))
time.sleep_ms(600)
for n in range(3):
    u.write("ping %d\\n" % n)
    time.sleep_ms(20)
    print("got", u.read())
print("en" + "ded")
`,
      [],
    ),
    `from machine import UART, Pin
u = UART(0, ${baud}, tx=Pin(0), rx=Pin(1), timeout=5)
while True:
    line = u.readline()
    if line:
        u.write(b"pong" + line[4:])
`,
    { GP0: 'GP1', GP1: 'GP0' },
  );
  let events = 0;
  rig.sim.watcher = () => void events++;
  const from = rig.sim.time;
  await rig.until('ended', 3);
  expect(rig.serial.match(/got .*/g)).toEqual(["got b'pong 0\\n'", "got b'pong 1\\n'", "got b'pong 2\\n'"]);
  // Each used to wait for the other at every cycle: 125 000 a millisecond.
  expect(events / ((rig.sim.time - from) * 1000)).toBeLessThan(3000);
});

it('go at their own pace when nothing leads from one to the other', async () => {
  const blink = `from machine import Pin
import time
p = Pin(15, Pin.OUT)
q = Pin(14, Pin.IN, Pin.PULL_UP)
print("on" + "ward")
while True:
    p.toggle()
    q.value()
    time.sleep_ms(1)
`;
  const rig = onPico(blink, [
    { def: 'resistor', id: 'r1', holes: ['a55', 'a59'], value: 1000, to: { a: 'GP14', b: 'GP15' } },
  ]);
  await beside(rig, blink, {});
  rig.doc.parts.push({ id: 'r2', def: 'resistor', value: 1000, pins: [h('j49'), h('j50')] });
  rig.changed();
  await rig.until(() => /onward/.test(rig.serial) && /onward/.test(serialOf(rig, 'other')), 3);
  let events = 0;
  rig.sim.watcher = () => void events++;
  rig.run(0.05);
  expect(events).toBeLessThan(50 * 40);
});
