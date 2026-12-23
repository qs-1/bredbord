// The HC-SR04: when it answers and for how long, and that what people read it with comes to the distance set.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { HcSr04 } from '../src/engine/sim/modules/hcsr04';
import { Bench, h } from './helpers/bench';
import { onNano, onPico, type OnBoard } from './helpers/rig';

describe('its timing', () => {
  /** Asks at `at` with a pulse of `width` µs; when ECHO goes up and how long it stays, µs, or null. */
  const ask = (s: HcSr04, at: number, width: number, cm: number): [number, number] | null => {
    s.trig(true, at);
    s.trig(false, at + width * 1e-6);
    if (s.wake === Infinity) return null;
    const up = s.wake;
    s.run(up, cm);
    expect(s.echo).toBe(true);
    const down = s.wake;
    s.run(down, cm);
    expect(s.echo).toBe(false);
    return [(up - at) * 1e6 - width, (down - up) * 1e6];
  };

  it('is 58 µs a centimetre, after eight clicks, and scatters a little', () => {
    const s = new HcSr04();
    const all = Array.from({ length: 200 }, (_, i) => ask(s, i, 10, 100)!);
    for (const [wait] of all) expect(wait).toBeCloseTo(450, 3);
    const mean = all.reduce((sum, [, us]) => sum + us, 0) / all.length;
    expect(Math.abs(mean - 5800)).toBeLessThan(3);
    const off = all.map(([, us]) => Math.abs(us - 5800));
    expect(Math.max(...off)).toBeGreaterThan(10);
    expect(Math.max(...off)).toBeLessThan(55);
  });

  it('is 38 ms with nothing in range, and takes no notice of a pulse that’s too short', () => {
    const s = new HcSr04();
    expect(ask(s, 0, 2, 50)).toBeNull();
    expect(s.says()).toBe('Didn’t answer: the pulse on TRIG was 2 µs, and it needs 10 µs');
    expect(ask(s, 1, 10, 401)![1]).toBeCloseTo(38_000, 3);
    expect(ask(s, 2, 10, 2)![1]).toBeLessThan(150);
    expect(s.says()).toBe('Heard an echo from 2 cm');
  });

  it('isn’t started again till it has finished', () => {
    const s = new HcSr04();
    s.trig(true, 0);
    s.trig(false, 1e-5);
    s.run(s.wake, 100);
    const down = s.wake;
    s.trig(true, 1e-3);
    s.trig(false, 1.1e-3);
    expect(s.wake).toBe(down);
  });
});

it('takes 2 mA while it waits, and 15 mA while it listens', () => {
  const s = new HcSr04();
  expect(s.amps).toBe(0.002);
  s.trig(true, 0);
  s.trig(false, 1e-5);
  expect(s.amps).toBe(0.015);
  const b = new Bench(false).part('s', 'sensor-hcsr04', ['a20', 'a21', 'a22', 'a23']);
  b.doc.supplies = [{ id: 'psu', x: 0, z: 0, volts: 5, limit: 1 }];
  b.doc.wires.push({ id: 'p1', a: { board: 'psu', hole: '+' }, b: h('b20'), color: 'red' });
  b.doc.wires.push({ id: 'p2', a: { board: 'psu', hole: '-' }, b: h('b23'), color: 'black' });
  expect(b.run().supplies.get('psu')!.amps).toBeCloseTo(0.00205, 5);
});

const SONAR: OnBoard = { def: 'sensor-hcsr04', to: { VCC: '5V', TRIG: 'D9', ECHO: 'D10', GND: 'GND' } };
const numbers = (text: string): number[] => (text.match(/-?\d+(\.\d+)?/g) ?? []).map(Number);

it('is read with pulseIn on a Nano, and follows what’s set', async () => {
  const rig = await onNano(readFileSync('src/code/arduino/sketches/Distance sensor.ino', 'utf8'), [
    { ...SONAR, around: { distance: 123 } },
  ]);
  await rig.until('cm\r\n');
  expect(Math.abs(numbers(rig.serial)[0] - 123)).toBeLessThan(1);
  expect(rig.module<HcSr04>('sensor-hcsr04').says()).toBe('Heard an echo from 123 cm');
  rig.doc.parts[1].around = { distance: 450 };
  await rig.changed().until('Nothing in range');
  expect(rig.module<HcSr04>('sensor-hcsr04').says()).toBe('Nothing close enough to send the sound back');
  expect(rig.now.problems).toEqual([]);
}, 60_000);

it('is read with NewPing, waiting and not, beside tone()', async () => {
  const rig = await onNano(
    `#include <NewPing.h>
    NewPing sonar(9, 10, 200);
    volatile unsigned long us = 0;
    void heard() { if (sonar.check_timer()) us = sonar.ping_result; }
    void setup() { Serial.begin(115200); Serial.print(sonar.ping_cm()); Serial.print(' '); delay(30);
      Serial.print(sonar.ping_in()); Serial.print(' '); delay(30);
      Serial.print(sonar.convert_cm(sonar.ping_median(3))); Serial.print(' '); delay(30);
      sonar.ping_timer(heard); while (!us) {} Serial.print(us); Serial.print(' '); delay(30);
      Serial.println(sonar.ping_cm(40)); }
    void loop() {}`,
    [{ ...SONAR, around: { distance: 76 } }],
  );
  await rig.until('\n');
  const [cm, inches, median, us, beyond] = numbers(rig.serial);
  expect([cm, inches, median, beyond]).toEqual([77, 30, 77, 0]);
  expect(Math.abs(us - 76 * 58)).toBeLessThan(60);
  // The timer is there for tone() if a sketch wants it.
  await onNano('#include <NewPing.h>\nNewPing s(9, 10);\nvoid setup() { tone(3, 440); s.ping(); }\nvoid loop() {}', [
    SONAR,
  ]);
}, 60_000);

it('is read by the other libraries people use', async () => {
  const rig = await onNano(
    `#include <Ultrasonic.h>
    #include <HCSR04.h>
    Ultrasonic a(9, 10); UltraSonicDistanceSensor b(9, 10); HCSR04 c(9, 10);
    void setup() { Serial.begin(115200); Serial.print(a.read()); Serial.print(' '); delay(20);
      Serial.print(b.measureDistanceCm()); Serial.print(' '); delay(20); Serial.println(c.dist()); }
    void loop() {}`,
    [{ ...SONAR, around: { distance: 40 } }],
  );
  await rig.until('\n');
  for (const cm of numbers(rig.serial)) expect(Math.abs(cm - 40)).toBeLessThan(1.6);
}, 60_000);

it('says so on 3.3 V, which isn’t enough for it', async () => {
  const rig = await onNano('void setup() {} void loop() {}', [{ ...SONAR, to: { ...SONAR.to, VCC: '3V3' } }]);
  expect(rig.now.problems.map((p) => p.message)).toEqual(['Supply too low: 3.3 V, needs 4.5 V.']);
}, 60_000);

it('is read by a Pico with hcsr04.py, its ECHO through a divider', async () => {
  const code = readFileSync('src/code/pico/programs/Distance sensor.py', 'utf8');
  const rig = onPico(code, [
    { def: 'sensor-hcsr04', to: { VCC: 'VBUS', TRIG: 'GP2', ECHO: 'e50', GND: 'GND' }, around: { distance: 64 } },
    { def: 'resistor', value: 1000, holes: ['a50', 'a55'], to: { '1': '', '2': 'GP3' } },
    { def: 'resistor', value: 1000, holes: ['c55', 'c60'], to: { '1': '', '2': 'GND' } },
  ]);
  await rig.until('cm\r\n');
  expect(Math.abs(numbers(rig.serial)[0] - 64)).toBeLessThan(1);
  expect(rig.now.problems).toEqual([]);
}, 60_000);
