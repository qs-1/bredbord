// The DHT22 and DHT11: what they put on their wire and when, and that what people read them with comes to the
// temperature and humidity that are set.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Dht, DHT11, DHT22, type DhtKind } from '../src/engine/sim/modules/dht';
import { Bench, h } from './helpers/bench';
import { onNano, onPico, type OnBoard } from './helpers/rig';

type Air = { temperature: number; humidity: number };

/** One that has been on for `on` seconds. */
function awake(kind: DhtKind, air: Air, on = 1): Dht {
  const s = new Dht(kind);
  s.run(0, 0, air);
  if (on >= s.wake) s.run(s.wake, 0, air);
  return s;
}
/** Holds the wire low for `held` seconds from `at`; how long each stretch then lasts, µs, the first one high. */
function ask(s: Dht, at: number, held: number, air: Air): number[] {
  s.run(at, -1, air);
  let now = at + held;
  s.run(now, 1, air);
  const stretches: number[] = [];
  let low = s.low;
  for (let from = now; s.wake < Infinity && stretches.length < 100;) {
    now = s.wake;
    s.run(now, 0, air);
    expect(s.low).toBe(!low);
    low = s.low;
    stretches.push(Math.round((now - from) * 1e6));
    from = now;
  }
  expect(s.low).toBe(false);
  return stretches;
}
/** The bytes in an answer, checking that it's put together as the datasheet has it. */
function bytesOf(stretches: number[]): number[] {
  expect(stretches).toHaveLength(3 + 80 + 1);
  expect(stretches.slice(0, 3)).toEqual([30, 80, 80]);
  expect(stretches[83]).toBe(50);
  const bits = Array.from({ length: 40 }, (_, i) => {
    expect(stretches[3 + 2 * i]).toBe(50);
    return { 26: 0, 70: 1 }[stretches[4 + 2 * i]]!;
  });
  return [0, 1, 2, 3, 4].map((k) => bits.slice(k * 8, k * 8 + 8).reduce((sum, bit) => sum * 2 + bit, 0));
}
const sum = (bytes: number[]): number => bytes.slice(0, 4).reduce((a, b) => a + b, 0) & 0xff;

describe('a DHT22’s wire', () => {
  it('sends tenths and their sum, and says when it’s below zero', () => {
    const air = { temperature: -10.1, humidity: 65.2 };
    const bytes = bytesOf(ask(awake(DHT22, air), 1.5, 1e-3, air));
    expect(bytes[4]).toBe(sum(bytes));
    expect(Math.abs(((bytes[0] << 8) | bytes[1]) - 652)).toBeLessThanOrEqual(4);
    expect(bytes[2]).toBe(0x80);
    expect(Math.abs(bytes[3] - 101)).toBeLessThanOrEqual(2);
  });

  it('answers a low of a millisecond, not a shorter one, and not in its first second', () => {
    const air = { temperature: 20, humidity: 50 };
    const s = awake(DHT22, air);
    expect(ask(s, 1.5, 0.5e-3, air)).toEqual([]);
    expect(s.says()).toBe('Didn’t answer: OUT was held low for 0.50 ms, and it needs 1 ms');
    expect(ask(s, 1.6, 1e-3, air)).toHaveLength(84);
    // A pin on its way to being an output that's high is low for a moment, which asks for nothing.
    expect(ask(s, 1.8, 4e-6, air)).toEqual([]);
    expect(s.says()).toMatch(/^Sent/);
    const early = awake(DHT22, air, 0);
    expect(early.wake).toBe(1);
    early.run(0.5, -1, air);
    early.run(0.51, 1, air);
    expect(early.low).toBe(false);
    expect(early.wake).toBe(1);
    expect(early.says()).toContain('needs a second');
  });

  it('is asked for longer on a DHT11, which sends whole numbers', () => {
    const air = { temperature: 24, humidity: 61 };
    const s = awake(DHT11, air);
    expect(ask(s, 1.5, 1.1e-3, air)).toEqual([]);
    expect(s.says()).toBe('Didn’t answer: OUT was held low for 1.1 ms, and it needs 18 ms');
    expect(bytesOf(ask(s, 1.6, 18e-3, air))).toEqual([61, 0, 24, 0, 85]);
    expect(s.says()).toBe('Sent 24 °C and 61 %');
  });

  it('sends what it measured the time before, and doesn’t measure again within two seconds', () => {
    const [cold, warm] = [
      { temperature: 10, humidity: 30 },
      { temperature: 20, humidity: 60 },
    ];
    const s = awake(DHT22, cold);
    const degrees = (at: number, air: Air): number => Math.round(bytesOf(ask(s, at, 1e-3, air))[3] / 10);
    expect(degrees(2, warm)).toBe(10);
    expect(s.says()).toMatch(/^Sent [\d.]+ °C and [\d.]+ %$/);
    expect(degrees(3.1, warm)).toBe(10);
    expect(s.says()).toMatch(/^Sent (9.9|10.\d) °C and .* Next time: (19.9|20.\d) °C and/);
    expect(degrees(4, warm)).toBe(20);
    // It never comes to quite the same twice, which isn't worth saying.
    for (let at = 6; at < 40; at += 2) {
      degrees(at, warm);
      expect(s.says()).not.toContain('Next time');
    }
  });
});

const wired = (def: string, to: string): OnBoard => ({ def, to: { '+': '5V', OUT: to, '−': 'GND' } });
const numbers = (text: string): number[] => (text.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);
const near = (got: number, wanted: number, by: number): void => expect(Math.abs(got - wanted)).toBeLessThan(by);

it('takes 50 µA while it waits, and says so past the volts it stands', () => {
  for (const [def, volts, most] of [
    ['sensor-dht22', 6.5, 6],
    ['sensor-dht11', 6, 5.5],
  ] as const) {
    const b = new Bench(false).part('s', def, ['a20', 'a21', 'a22']);
    b.doc.supplies = [{ id: 'psu', x: 0, z: 0, volts: 5, limit: 1 }];
    b.doc.wires.push({ id: 'p1', a: { board: 'psu', hole: '+' }, b: h('b20'), color: 'red' });
    b.doc.wires.push({ id: 'p2', a: { board: 'psu', hole: '-' }, b: h('b22'), color: 'black' });
    expect(b.run().supplies.get('psu')!.amps).toBeCloseTo(50e-6, 6);
    b.doc.supplies[0].volts = volts;
    expect(b.run().problems.map((p) => p.message)).toEqual([
      `Supply too high: ${volts.toFixed(1)} V, limit ${most} V.`,
    ]);
  }
});

it('is read by the example on a Nano', async () => {
  const rig = await onNano(readFileSync('src/code/arduino/sketches/Humidity sensor.ino', 'utf8'), [
    { ...wired('sensor-dht22', 'D2'), around: { temperature: -7.5, humidity: 81 } },
  ]);
  await rig.until('humidity\r\n', 3);
  const [c, h] = numbers(rig.serial);
  near(c, -7.5, 0.25);
  near(h, 81, 0.6);
  expect(rig.now.problems).toEqual([]);
}, 60_000);

it('is read by the DHT11’s examples on both boards', async () => {
  const around = { temperature: 31, humidity: 72 };
  const nano = await onNano(readFileSync('src/code/arduino/sketches/DHT11 sensor.ino', 'utf8'), [
    { ...wired('sensor-dht11', 'D2'), around },
  ]);
  await nano.until('C\r\n', 3);
  expect(nano.serial).toBe('31 C, 72 % humidity, feels like 38 C\r\n');
  const pico = onPico(readFileSync('src/code/pico/programs/DHT11 sensor.py', 'utf8'), [
    { def: 'sensor-dht11', to: { '+': '3V3', OUT: 'GP2', '−': 'GND' }, around },
  ]);
  await pico.until('humidity\r\n', 3);
  expect(pico.serial).toContain('31 C, 72 % humidity');
  expect([...nano.now.problems, ...pico.now.problems]).toEqual([]);
}, 60_000);

it('is read through Adafruit’s sensors, in Fahrenheit, and is NAN when it isn’t there', async () => {
  const rig = await onNano(
    `#include <Adafruit_Sensor.h>
    #include <DHT.h>
    #include <DHT_U.h>
    DHT_Unified both(3, DHT22); DHT dht(3, DHT22), nothing(4, DHT22);
    void setup() { Serial.begin(115200); both.begin(); dht.begin(); nothing.begin();
      sensor_t s; both.humidity().getSensor(&s); Serial.print(s.name); Serial.print(s.min_delay / 1000);
      delay(1100); sensors_event_t e; both.temperature().getEvent(&e); Serial.print(' '); Serial.print(e.temperature);
      both.humidity().getEvent(&e); Serial.print(' '); Serial.print(e.relative_humidity);
      Serial.print(' '); Serial.print(dht.readTemperature(true)); Serial.print(' ');
      Serial.print(dht.computeHeatIndex(95.0, 60.0)); Serial.print(' '); Serial.print(dht.computeHeatIndex(35.0, 60.0, false));
      Serial.print(isnan(nothing.readHumidity()) ? " none" : " some"); Serial.println(); }
    void loop() {}`,
    [{ ...wired('sensor-dht22', 'D3'), around: { temperature: 35, humidity: 60 } }],
  );
  await rig.until('\n');
  const [name, c, h, f, feels, feelsC, none] = rig.serial.trim().split(' ');
  expect([name, none]).toEqual(['DHT222000', 'none']);
  near(Number(c), 35, 0.25);
  near(Number(h), 60, 0.6);
  near(Number(f), 95, 0.5);
  // The weather service's own table has 113 °F for these.
  near(Number(feels), 113, 0.6);
  near(Number(feelsC), 45, 0.4);
}, 60_000);

it('is read through the other libraries tutorials use, which say when it isn’t there', async () => {
  const on = (def: string, pin: string, temperature: number, humidity: number): OnBoard => ({
    ...wired(def, pin),
    around: { temperature, humidity },
  });
  const [whole, simple, old] = [
    `#include <DHT11.h>
    DHT11 dht11(2), none(4);
    void setup() { Serial.begin(115200); delay(1100); int t = 0, h = 0; Serial.print(dht11.readTemperatureHumidity(t, h));
      int all[] = {t, h, dht11.readTemperature(), none.readHumidity()}; for (int n : all) { Serial.print(' '); Serial.print(n); }
      Serial.print(' '); Serial.println(DHT11::getErrorString(DHT11::ERROR_TIMEOUT)); }
    void loop() {}`,
    `#include <SimpleDHT.h>
    SimpleDHT11 dht11(2); SimpleDHT22 dht22;
    void setup() { Serial.begin(115200); delay(1100); byte t = 0, h = 0, bits[40] = {0}; float f, g;
      Serial.print(dht11.read(&t, &h, bits)); Serial.print(' '); Serial.print(t); Serial.print(' '); Serial.print(h);
      Serial.print(' '); Serial.print(bits[2] * 32 + bits[3] * 16 + bits[7]);
      Serial.print(' '); Serial.print(dht22.read2(3, &f, &g, NULL)); Serial.print(' '); Serial.print(f, 1); Serial.print(' '); Serial.print(g, 1);
      int none = dht22.read2(4, &f, &g, NULL); Serial.print(' '); Serial.println(SimpleDHTErrCode(none)); }
    void loop() {}`,
    `#include <dht.h>
    dht DHT;
    #define DHT11_PIN 2
    void setup() { Serial.begin(115200); delay(1100);
      Serial.print(DHT.read11(DHT11_PIN)); Serial.print(' '); Serial.print(DHT.temperature); Serial.print(' '); Serial.print(DHT.humidity);
      Serial.print(' '); Serial.print(DHT.read22(3)); Serial.print(' '); Serial.print(DHT.temperature, 1); Serial.print(' '); Serial.print(DHT.humidity, 1);
      Serial.print(' '); Serial.println(DHT.read11(4) == DHTLIB_ERROR_CONNECT); }
    void loop() {}`,
  ];
  const parts = (): OnBoard[] => [on('sensor-dht11', 'D2', 23, 45), on('sensor-dht22', 'D3', -4.5, 66)];
  const said = async (sketch: string): Promise<string> => {
    const rig = await onNano(sketch, parts());
    await rig.until('\n', 6);
    return rig.serial.trim();
  };
  expect(await said(whole)).toBe('0 23 45 23 253 Error 253 Reading from DHT11 timed out.');
  const near22 = (text: string, start: string, end: string): void => {
    const [, t, h] = new RegExp(`^${start} (-?[\\d.]+) ([\\d.]+) ${end}$`).exec(text)!;
    near(Number(t), -4.5, 0.25);
    near(Number(h), 66, 0.6);
  };
  near22(await said(simple), '0 23 45 33 0', '16');
  near22(await said(old), '0 23.00 45.00 0', '1');
}, 60_000);

it('is read by code that drives OUT high for a moment before it listens, as the oldest sketches do', async () => {
  const rig = await onNano(
    `const int DHTPIN = 7; byte dat[5];
    void wait(int level) { for (unsigned int loops = 10000; digitalRead(DHTPIN) == level && loops; loops--) {} }
    void setup() { Serial.begin(115200); pinMode(DHTPIN, OUTPUT); digitalWrite(DHTPIN, HIGH); delay(1100);
      digitalWrite(DHTPIN, LOW); delay(18); digitalWrite(DHTPIN, HIGH); delayMicroseconds(40); pinMode(DHTPIN, INPUT);
      wait(LOW); wait(HIGH);
      for (int i = 0; i < 40; i++) {
        wait(LOW);
        unsigned long t = micros();
        wait(HIGH);
        if (micros() - t > 40) dat[i / 8] |= 1 << (7 - i % 8);
      }
      for (byte b : dat) { Serial.print(b); Serial.print(' '); } Serial.println(); }
    void loop() {}`,
    [{ ...wired('sensor-dht11', 'D7'), around: { temperature: 26, humidity: 55 } }],
  );
  await rig.until('\n');
  expect(rig.serial).toBe('55 0 26 0 81 \r\n');
}, 60_000);

it('is read by code that times the bits with pulseIn, on another pin', async () => {
  const rig = await onNano(
    `void setup() { Serial.begin(115200); delay(1200);
      pinMode(7, OUTPUT); digitalWrite(7, LOW); delay(1); pinMode(7, INPUT);
      pulseIn(7, HIGH, 1000); byte b[5];
      for (byte i = 0; i < 40; i++) b[i / 8] = b[i / 8] << 1 | (pulseIn(7, HIGH, 1000) > 45);
      Serial.print((b[0] << 8 | b[1]) / 10.0); Serial.print(' '); Serial.print((b[2] << 8 | b[3]) / 10.0);
      Serial.println((byte)(b[0] + b[1] + b[2] + b[3]) == b[4] ? " good" : " bad"); }
    void loop() {}`,
    [{ ...wired('sensor-dht22', 'D7'), around: { temperature: 21, humidity: 40 } }],
  );
  await rig.until('\n');
  expect(rig.serial).toContain('good');
  const [h, c] = numbers(rig.serial);
  near(h, 40, 0.6);
  near(c, 21, 0.25);
}, 60_000);

it('is read by MicroPython’s own dht on a Pico', async () => {
  const code = readFileSync('src/code/pico/programs/Humidity sensor.py', 'utf8');
  const rig = onPico(code, [
    { def: 'sensor-dht22', to: { '+': '3V3', OUT: 'GP2', '−': 'GND' }, around: { temperature: 27.5, humidity: 38 } },
  ]);
  await rig.until('humidity\r\n', 4);
  const [c, h] = numbers(rig.serial.slice(rig.serial.indexOf('reboot')));
  near(c, 27.5, 0.25);
  near(h, 38, 0.6);
  expect(rig.now.problems).toEqual([]);
}, 60_000);
