// What a part hears on a wire that's handed over (`BusReader`'s 'wire') is what it hears with a probe on it, whatever
// happens meanwhile; and a Pico's program sees what its own pins bring about.

import { expect, it, vi } from 'vitest';
import { Checker } from '../src/engine/check';
import { Connectivity } from '../src/engine/netlist';
import { TFT_PIN_NAMES } from '../src/engine/parts';
import type { Pixels } from '../src/engine/sim/modules/pixels';
import { h } from './helpers/bench';
import { onNano, onPico, type OnBoard, type Rig } from './helpers/rig';

vi.setConfig({ testTimeout: 60_000 });

const STICK: OnBoard = { def: 'pixels-ws2812-8', id: 'stick', to: { GND: 'GND', DIN: 'D6', VCC: '5V', DOUT: '' } };
const shown = (rig: Rig): string[] => {
  const { colors } = rig.module<Pixels>('stick');
  return Array.from({ length: 8 }, (_, i) => Buffer.from(colors.slice(i * 3, i * 3 + 3)).toString('hex'));
};
const COLORS = Array.from({ length: 8 }, (_, i) => (0x5a3c81 + i * 0x111315).toString(16));
const SEND = `#include <Adafruit_NeoPixel.h>
  Adafruit_NeoPixel strip(8, 6, NEO_GRB + NEO_KHZ800);
  void setup() { strip.begin(); for (int i = 0; i < 8; i++) strip.setPixelColor(i, 0x5A3C81 + i * 0x111315); }`;

it('shows the colours a Nano’s SPI sends, with a probe on the wire or without', async () => {
  // Two bits of colour to a byte at 4 MHz: 1110 is a 1 and 1000 a 0.
  const sketch = `#include <SPI.h>
    void out(byte v) { SPDR = v; while (!(SPSR & 0x80)); }
    void send(byte v) { for (byte i = 0; i < 4; i++, v <<= 2) out((v & 0x80 ? 0xE0 : 0x80) | (v & 0x40 ? 0x0E : 0x08)); }
    void setup() {
      Serial.begin(115200); SPI.begin(); SPI.beginTransaction(SPISettings(4000000, MSBFIRST, SPI_MODE0));
      cli(); for (byte n = 0; n < 8; n++) { send(n); send(0x80); send(0x0F); } out(0); sei();
      delay(1); Serial.println("done");
    }
    void loop() {}`;
  for (const probes of [[], [h('b35')]]) {
    const rig = await onNano(sketch, [{ ...STICK, to: { ...STICK.to, DIN: 'D11' } }]);
    rig.sim.lookAt(probes);
    await rig.until('done');
    expect(shown(rig)).toEqual(Array.from({ length: 8 }, (_, n) => `800${n}0f`));
  }
});

it('keeps its colours when something is put on the wire and taken off in the middle of a frame', async () => {
  const rig = await onNano(`${SEND} void loop() { strip.show(); delayMicroseconds(300); }`, [STICK]);
  rig.run(0.003);
  for (let k = 0; k < 24; k++) {
    if (k % 2) rig.doc.parts.pop();
    else rig.doc.parts.push({ id: 'r', def: 'resistor', value: 10_000, pins: [h('e35'), h('e34')] });
    rig.changed();
    for (let i = 0; i < 40; i++) expect(shown(rig.run(0.000031))).toEqual(COLORS);
  }
});

it('shows the first frame after a reset that came in the middle of one', async () => {
  // Once, a rest, then over and over.
  const rig = await onNano(`${SEND} void loop() { strip.show(); if (millis() < 2) delay(2); }`, [STICK]);
  for (let k = 0; k < 24; k++) {
    rig.run(0.0025 + k * 0.000037);
    rig.sim.restart('mcu');
    rig.changed().run(0.0018);
    expect(shown(rig)).toEqual(COLORS);
  }
});

it('a Pico sees a capacitor on its pin run down in its own time', async () => {
  const rig = onPico(
    `from machine import Pin
import time
p = Pin(15, Pin.OUT, value=1)
time.sleep_ms(8)
t = time.ticks_us()
p.init(Pin.IN, pull=None)
while p.value(): pass
print("fell in", time.ticks_diff(time.ticks_us(), t))
`,
    [
      { def: 'cap-ceramic', holes: ['b50', 'b52'], value: 10e-9, to: { a: 'GP15', b: 'GND' } },
      { def: 'resistor', holes: ['c50', 'c55'], value: 10_000, to: { a: '', b: 'GND' } },
    ],
  );
  await rig.until(() => /fell in \d+\r/.test(rig.serial), 3);
  // 100 µs to run down, and a little for the program.
  const took = Number(/fell in (\d+)/.exec(rig.serial)![1]);
  expect(took).toBeGreaterThan(60);
  expect(took).toBeLessThan(160);
});

it('hands a Pico’s screen its bytes whole beside four sticks of LEDs', async () => {
  const rig = onPico(
    `from machine import Pin, SPI
s = SPI(0, baudrate=20000000, sck=Pin(18), mosi=Pin(19))
cs = Pin(17, Pin.OUT, value=0)
print("go")
s.write(bytes(4000))
print("sent")
`,
    [],
  );
  [28, 33, 48, 53].forEach((col, k, cols) => {
    rig.doc.parts.push({ id: `s${k}`, def: 'pixels-ws2812-8', pins: [0, 1, 2, 3].map((i) => h(`a${col + i}`)) });
    rig.wire(`b${col}`, k ? `c${cols[k - 1]}` : 'a3').wire(`b${col + 2}`, k ? `c${cols[k - 1] + 2}` : 'a1');
    rig.wire(`b${col + 1}`, `i${rig.column(`GP${k + 2}`)}`);
  });
  const tft = (name: string): string => `i${40 + TFT_PIN_NAMES.indexOf(name)}`;
  rig.doc.parts.push({ id: 'tft', def: 'tft-st7735', pins: TFT_PIN_NAMES.map((_, i) => h(`j${40 + i}`)) });
  rig.wire(tft('GND'), 'j3').wire(tft('VCC'), 'a5').wire(tft('BL'), 'b5');
  for (const [pin, gp] of Object.entries({ SCL: 'GP18', SDA: 'GP19', DC: 'GP16', CS: 'GP17', RES: 'GP20' }))
    rig.wire(tft(pin), `a${rig.column(gp)}`);
  rig.changed();
  await rig.until('go', 3);
  let n = 0;
  rig.sim.watcher = () => void n++;
  await rig.until('sent');
  // Followed edge by edge it would be tens of thousands.
  expect(n).toBeLessThan(500);
});

it('says nothing about an RGB LED that lights when its shared leg’s pin goes low', async () => {
  // Common cathode, its − leg on D3: green lights when D3 is low, and blue is held off.
  const rig = await onNano('void setup() { pinMode(3, OUTPUT); } void loop() {}', [
    { def: 'rgb-led', id: 'rgb', to: { R: '', '−': 'D3', G: 'c46', B: 'c52' } },
    { def: 'resistor', id: 'g', holes: ['b46', 'b50'], value: 330, to: { a: '', b: '5V' } },
    { def: 'resistor', id: 'b', holes: ['b52', 'b56'], value: 330, to: { a: '', b: 'GND' } },
  ]);
  rig.run(0.01);
  expect(rig.now.segments.get('rgb')![1].current).toBeGreaterThan(0.004);
  expect(new Checker(rig.doc, new Connectivity(rig.doc)).hints(rig.now)).toEqual([]);
});

it('shows somebody with a probe what’s on a pin nothing else is on', async () => {
  const pico = onPico(
    `from machine import Pin
import time
p = Pin(15, Pin.OUT)
print("on" + "ward")
while True:
    p.toggle()
    time.sleep_ms(2)
`,
    [],
  );
  const pin = h(`i${pico.column('GP15')}`);
  pico.sim.lookAt([pin]);
  await pico.until('onward', 3);
  const levels = new Set<number>();
  for (let i = 0; i < 12; i++) levels.add(Math.round(pico.run(0.0013).now.volts(pin)! * 10) / 10);
  expect([...levels].sort()).toEqual([0, 3.3]);
});

it('sends colours to a pin with nothing on it without the circuit being shown each edge, and still counts them', async () => {
  const count = async (probed: boolean): Promise<{ events: number; rises: number; high: number }> => {
    const rig = await onNano(`${SEND.replace('(8, 6,', '(8, 5,')} void loop() { strip.show(); }`, []);
    const pin = h(`b${rig.column('D5')}`);
    if (probed) rig.sim.lookAt([pin]);
    rig.run(0.005);
    let events = 0;
    rig.sim.watcher = () => void events++;
    const net = rig.sim.netOf(pin);
    const before = rig.sim.edges(net);
    rig.run(0.03);
    const after = rig.sim.edges(net);
    return { events, rises: after.rises - before.rises, high: after.high - before.high };
  };
  const [bare, probed] = [await count(false), await count(true)];
  expect(probed.rises).toBeGreaterThan(8000);
  expect(Math.abs(bare.rises / probed.rises - 1)).toBeLessThan(0.05);
  expect(Math.abs(bare.high / probed.high - 1)).toBeLessThan(0.05);
  expect(bare.events).toBeLessThan(probed.events / 8);
});

it('says which wires’ edges it only counts, a strip of LEDs’ and an I2C bus’s, and not once there’s a probe on them', async () => {
  const LCD: OnBoard = { def: 'lcd-1602-i2c', to: { GND: 'GND', VCC: '5V', SDA: 'A4', SCL: 'A5' } };
  const say = `#include <Wire.h>
    void setup() { Wire.begin(); }
    void loop() { Wire.beginTransmission(0x27); Wire.write(8); Wire.endTransmission(); }`;
  for (const [sketch, part, hole] of [
    [`${SEND} void loop() { strip.show(); }`, STICK, 'b35'],
    [say, LCD, 'b37'],
  ] as const)
    for (const probed of [false, true]) {
      const rig = await onNano(sketch, [part]);
      const { sim } = rig;
      if (probed) sim.lookAt([h(hole)]);
      rig.run(0.05);
      const [net, ground] = [hole, 'b34'].map((at) => sim.netOf(h(at)));
      expect(sim.edges(net).rises).toBeGreaterThan(100);
      expect(sim.onlyCounted(net)).toBe(!probed);
      expect(sim.onlyCounted(ground)).toBe(false);
    }
});

it('shows a slow signal on a pin with nothing on it at its own times', async () => {
  const rig = await onNano('void setup() { analogWrite(5, 64); tone(8, 1000); } void loop() {}', []);
  rig.run(0.02);
  for (const [name, hz, duty] of [
    ['D5', 976.6, 0.25],
    ['D8', 1000, 0.5],
  ] as const) {
    const n = rig.sim.netOf(h(`b${rig.column(name)}`));
    const before = rig.sim.edges(n);
    rig.run(0.1);
    const after = rig.sim.edges(n);
    expect((after.rises - before.rises) / (after.lastRise - before.lastRise)).toBeCloseTo(hz, 0);
    expect((after.high - before.high) / 0.1).toBeCloseTo(duty, 1);
  }
});

it('gives every byte of a Nano’s fastest SPI its time on the wire', async () => {
  const rig = await onNano(
    `void setup() { DDRB |= 0x2c; SPCR = 0x50; SPSR = 1;
      for (byte n = 0; n < 6; n++) { SPDR = 0xF0; while (!(SPSR & 0x80)); } SPCR = 0; }
    void loop() {}`,
    [],
  );
  const [data, clock] = ['D11', 'D13'].map((name) => h(`b${rig.column(name)}`));
  rig.sim.lookAt([data, clock]);
  const highs: number[] = [];
  let rose = NaN;
  let clocks = 0;
  let was = [0, 0];
  rig.sim.watcher = () => {
    const now = [data, clock].map((at) => (rig.now.volts(at)! > 2.5 ? 1 : 0));
    if (now[0] > was[0]) rose = rig.sim.time;
    if (now[0] < was[0]) highs.push(Math.round((rig.sim.time - rose) * 16e6));
    if (now[1] > was[1]) clocks++;
    was = now;
  };
  rig.run(0.001);
  // Four bits of two cycles each.
  expect(highs).toEqual([8, 8, 8, 8, 8, 8]);
  expect(clocks).toBe(48);
});
