// Microcontrollers talking to each other after a silence, what a Nano's own hardware makes of its pins and its serial
// port, and wires past tall parts that stand close together.

import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { BOARD_HEIGHT, boardSpec } from '../src/engine/breadboard';
import { Checker } from '../src/engine/check';
import { Connectivity } from '../src/engine/netlist';
import { NANO_PIN_NAMES, PARTS, PICO_PIN_NAMES } from '../src/engine/parts';
import { partObstacles } from '../src/view/components';
import { Router, WIRE_RADIUS } from '../src/view/routing';
import { h } from './helpers/bench';
import { onNano, onPico, type Rig } from './helpers/rig';
import { firmware } from './helpers/sketch';

vi.setConfig({ testTimeout: 90_000 });

const serialOf = (rig: Rig, id: string): string => rig.now.mcus.get(id)?.serial ?? '';

it('two Picos hear each other’s first byte after a silence, however quick the bits', async () => {
  const rig = onPico(
    `from machine import UART, Pin
import time
u = UART(0, 460800, tx=Pin(0), rx=Pin(1))
time.sleep_ms(400)
for n in range(5):
    u.write("ping %d\\n" % n)
    time.sleep_us(6000 + 37 * n)
    print("got", u.read())
print("en" + "ded")
`,
    [],
  );
  rig.doc.parts.push({
    id: 'other',
    def: 'pico',
    pins: PICO_PIN_NAMES.map((_, i) => h(i < 20 ? `h${i + 31}` : `c${70 - i}`)),
    data: btoa(`from machine import UART, Pin
import time
u = UART(0, 460800, tx=Pin(0), rx=Pin(1), timeout=5)
print("up")
while True:
    line = u.readline()
    if line:
        time.sleep_us(2500)
        u.write(b"pong" + line[4:])
`),
  });
  rig.changed();
  for (let i = 0; i < 400 && !(rig.serial && /up/.test(serialOf(rig, 'other'))); i++) {
    rig.sim.advance(0.0005);
    await new Promise((r) => setTimeout(r, 5));
  }
  // GP0 to GP1 each way, and the grounds.
  rig.wire('j1', 'i32').wire('j2', 'i31').wire('j3', 'i33').changed();
  await rig.until('ended', 3);
  expect(rig.serial.match(/got .*/g)).toEqual([0, 1, 2, 3, 4].map((n) => `got b'pong ${n}\\n'`));
});

it('a Nano gets every byte another chip sends it, at the usual speeds', async () => {
  const rig = await onNano(
    `void setup() { Serial.begin(115200); }
    void loop() { if (Serial.available()) { char c = Serial.read(); Serial.write(c >= 'a' ? c - 32 : c); } }`,
    [],
  );
  rig.doc.parts.push({
    id: 'other',
    def: 'nano',
    pins: NANO_PIN_NAMES.map((_, i) => h(`j${i + 1}`)),
    firmware: await firmware(
      'void setup() { Serial.begin(115200); delay(3); Serial.print("hello there"); } void loop() {}',
    ),
  });
  // Its TX to the first one's RX, and the grounds.
  rig.wire('i1', 'b2').wire('i4', 'b4').changed().run(0.008);
  expect(rig.serial).toBe('HELLO THERE');
});

it('a sketch can start its serial port over', async () => {
  const rig = await onNano(
    'void setup() { Serial.begin(9600); Serial.print("a"); Serial.flush(); Serial.begin(115200); Serial.print("b"); } void loop() {}',
    [],
  );
  expect(rig.run(0.01).serial).toBe('ab');
});

it('timer 1 says it caught D8 going up with nothing on it, however often the sketch does that', async () => {
  const rig = await onNano(
    `void setup() { Serial.begin(115200); pinMode(8, OUTPUT); TCCR1A = 0; TCCR1B = 0x41; int missed = 0; cli();
      for (int i = 0; i < 400; i++) { PORTB &= ~1; TIFR1 = 0x20; PORTB |= 1; __asm__("nop\\nnop\\nnop\\nnop\\nnop\\nnop"); if (!(TIFR1 & 0x20)) missed++; }
      sei(); Serial.print(missed); } void loop() {}`,
    [],
  );
  expect(rig.run(0.01).serial).toBe('0');
});

it('says nothing against a Pico’s analog pin for having only a probe on it', async () => {
  const rig = onPico('from machine import ADC\na = ADC(26)\na.read_u16()\nprint("re" + "ad")\n', []);
  rig.sim.lookAt([h(`c${rig.column('GP26')}`)]);
  await rig.until('read', 3);
  expect(new Checker(rig.doc, new Connectivity(rig.doc)).hints(rig.run(0.005).now)).toEqual([]);
});

it('takes a wire over the Nano and a sensor beyond it without going through either', () => {
  const { hole } = boardSpec('bb830');
  const at = (name: string): THREE.Vector3 => new THREE.Vector3(hole(name)!.x, BOARD_HEIGHT, hole(name)!.z);
  const nano = NANO_PIN_NAMES.map((_, i) => at(i < 15 ? `h${i + 23}` : `d${52 - i}`));
  const solids = [
    ...partObstacles(PARTS.nano, nano),
    ...partObstacles(PARTS['sensor-hcsr04'], ['b43', 'b44', 'b45', 'b46'].map(at)),
  ];
  const [{ plan, heights }] = new Router().route([{ path: [at('d60'), at('B+20'), at('B+50')] }], solids);
  const inside = [...heights].filter(
    (y, i) =>
      i > 3 &&
      i < heights.length - 4 &&
      solids.some(
        (o) =>
          !o.post &&
          !o.distance(plan.x[i], plan.z[i]) &&
          y + WIRE_RADIUS > o.bottom + 0.01 &&
          y - WIRE_RADIUS < o.top - 0.01,
      ),
  );
  expect(inside).toEqual([]);
});
