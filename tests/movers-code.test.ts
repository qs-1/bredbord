// Servos, motors, buzzers, a relay and a stepper run by what people write for them: sketches with Arduino's own
// libraries and the ones Bredbord has, on the emulated Nano, and MicroPython on the emulated Pico.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { ActiveBuzzer, PassiveBuzzer } from '../src/engine/sim/modules/buzzer';
import type { Motor } from '../src/engine/sim/modules/motor';
import type { Relay } from '../src/engine/sim/modules/relay';
import type { Servo } from '../src/engine/sim/modules/servo';
import type { Stepper } from '../src/engine/sim/modules/stepper';
import type { Sounding } from '../src/engine/sim/sound';
import { onNano, onPico, type OnBoard, type Rig } from './helpers/rig';

/** The program people find in the menu. */
const program = (title: string): string => readFileSync(`src/code/pico/programs/${title}.py`, 'utf8');
const sketch = (title: string): string => readFileSync(`src/code/arduino/sketches/${title}.ino`, 'utf8');
const said = (rig: Rig): string[] => rig.now.problems.map((p) => p.message);

/** How much of a tone there is in the last `n` samples of a sound: its share of all that's there. */
function toneIn({ ring, written, hz }: Sounding, tone: number, n = 4096): { share: number; loud: number } {
  let [re, im, all] = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const v = ring[(written - n + i) & (ring.length - 1)];
    const window = 1 - Math.cos((2 * Math.PI * i) / n);
    re += v * window * Math.cos((2 * Math.PI * tone * i) / hz);
    im += v * window * Math.sin((2 * Math.PI * tone * i) / hz);
    all += v * v;
  }
  const amplitude = (2 * Math.hypot(re, im)) / n;
  return { share: amplitude ** 2 / 2 / (all / n || 1), loud: amplitude };
}

describe('a servo', () => {
  const SERVO: OnBoard = { def: 'servo-sg90', to: { GND: 'GND', VCC: '5V', SIG: 'D9' } };

  it('goes where Servo.h sends it, at its own speed, and stays there without pulses', async () => {
    const rig = await onNano(
      `#include <Servo.h>
      Servo arm;
      void setup() { Serial.begin(115200); arm.attach(9); arm.write(0); delay(500); Serial.println("a");
        arm.write(120); delay(400); Serial.println("b"); arm.write(45); delay(400); Serial.println("c");
        arm.detach(); delay(300); Serial.println("d"); }
      void loop() {}`,
      [SERVO],
    );
    const servo = (): Servo => rig.module<Servo>('servo-sg90');
    await rig.until('a\r\n');
    expect(servo().angle).toBeCloseTo(0, 0);
    const from = rig.sim.time;
    const supply = (): number => servo().draws * 5;
    let most = 0;
    while (servo().angle < 119 && rig.sim.time < from + 0.5) {
      rig.run(0.002);
      most = Math.max(most, supply());
    }
    // 60° takes 0.1 s, once the pulse has come round and it has started.
    expect(rig.sim.time - from).toBeGreaterThan(0.18);
    expect(rig.sim.time - from).toBeLessThan(0.28);
    expect(most).toBeGreaterThan(0.4);
    await rig.until('b\r\n');
    expect(servo().angle).toBeCloseTo(120, 0);
    expect(servo().says()).toBe('Turned to 120°');
    expect(supply()).toBeLessThan(0.01);
    await rig.until('c\r\n');
    expect(servo().says()).toBe('Turned to 45°');
    await rig.until('d\r\n');
    expect(servo().says()).toBe('At 45°, no pulses coming');
    expect(said(rig)).toEqual([]);
  }, 60_000);

  it('is slow and says why on 3.3 V', async () => {
    const rig = await onNano(
      `void setup() { pinMode(9, OUTPUT); }
      void loop() { digitalWrite(9, HIGH); delayMicroseconds(544); digitalWrite(9, LOW); delay(19); }`,
      [{ ...SERVO, to: { ...SERVO.to, VCC: '3V3' } }],
    );
    rig.run(0.1);
    const { angle } = rig.module<Servo>('servo-sg90');
    expect(angle).toBeGreaterThan(60);
    expect(angle).toBeLessThan(85);
    expect(said(rig).join()).toMatch(/Supply low: 3.3 V/);
    rig.run(0.6);
    expect(rig.module<Servo>('servo-sg90').angle).toBeLessThan(2);
  }, 60_000);

  it('turns with a Pico’s PWM', async () => {
    const rig = onPico(program('Servo'), [{ ...SERVO, to: { GND: 'GND', VCC: 'VBUS', SIG: 'GP15' } }]);
    const servo = (): Servo => rig.module<Servo>('servo-sg90');
    await rig.until(() => servo()?.angle < 1, 4);
    await rig.until(() => servo().angle > 170, 3);
    expect(said(rig)).toEqual([]);
  }, 60_000);
});

describe('a passive buzzer', () => {
  const BUZZER: OnBoard = { def: 'buzzer-passive', to: { '+': 'D8', '−': 'GND' } };

  it('plays tone(), as loud as is comfortable, and is quiet after it', async () => {
    const rig = await onNano('void setup() { tone(8, 880, 400); } void loop() {}', [BUZZER]);
    rig.run(0.35);
    const buzzer = (): PassiveBuzzer => rig.module<PassiveBuzzer>('buzzer-passive');
    expect(buzzer().says()).toBe('Playing 880 Hz');
    const { sound } = buzzer();
    // A square wave's own tone is most of it, and nothing in it that isn't one of its overtones.
    expect(toneIn(sound, 880).share).toBeGreaterThan(0.6);
    const overtones = [1, 3, 5, 7, 9, 11, 13].reduce((sum, k) => sum + toneIn(sound, 880 * k).share, 0);
    expect(overtones).toBeGreaterThan(0.99);
    expect(Math.max(...sound.ring)).toBeLessThan(0.25);
    expect(toneIn(sound, 880).loud).toBeGreaterThan(0.08);
    // Sound comes as fast as time does.
    const { written } = sound;
    rig.run(0.02);
    expect(sound.written - written).toBeGreaterThan(0.02 * sound.hz - 150);
    expect(sound.written - written).toBeLessThan(0.02 * sound.hz + 150);
    rig.run(0.8);
    expect(buzzer().says()).toBe('Quiet');
    const still = sound.written;
    rig.run(0.1);
    expect(sound.written).toBe(still);
    expect(said(rig)).toEqual([]);
  }, 60_000);

  it('hums at the pace of analogWrite', async () => {
    const rig = await onNano('void setup() { analogWrite(9, 128); } void loop() {}', [
      { ...BUZZER, to: { '+': 'D9', '−': 'GND' } },
    ]);
    rig.run(0.3);
    expect(rig.module<PassiveBuzzer>('buzzer-passive').says()).toBe('Playing 490 Hz');
  }, 60_000);

  it('plays a Pico’s PWM', async () => {
    const rig = onPico(program('Passive buzzer'), [{ ...BUZZER, to: { '+': 'GP15', '−': 'GND' } }]);
    const buzzer = (): PassiveBuzzer => rig.module<PassiveBuzzer>('buzzer-passive');
    await rig.until(() => buzzer()?.tone > 0, 5);
    rig.run(0.22);
    expect(buzzer().says()).toBe('Playing 523 Hz');
    expect(toneIn(buzzer().sound, 523).share).toBeGreaterThan(0.4);
    expect(said(rig)).toEqual([]);
  }, 60_000);
});

describe('an active buzzer', () => {
  it('beeps by itself while its pin is high', async () => {
    const rig = await onNano(
      'void setup() { pinMode(8, OUTPUT); digitalWrite(8, HIGH); delay(300); digitalWrite(8, LOW); } void loop() {}',
      [{ def: 'buzzer-active', to: { '+': 'D8', '−': 'GND' } }],
    );
    rig.run(0.25);
    const buzzer = rig.module<ActiveBuzzer>('buzzer-active');
    expect(buzzer.says()).toBe('Beeping');
    expect(toneIn(buzzer.sound, 2300).share).toBeGreaterThan(0.8);
    expect(Math.max(...buzzer.sound.ring)).toBeLessThan(0.25);
    expect(said(rig)).toEqual([]);
    rig.run(0.2);
    expect(buzzer.says()).toBe('Quiet');
    expect(Math.abs(buzzer.sound.ring[(buzzer.sound.written - 1) & (buzzer.sound.ring.length - 1)])).toBeLessThan(1e-3);
  }, 60_000);
});

describe('a DC motor', () => {
  it('straight on a pin is too much for the pin', async () => {
    const rig = await onNano('void setup() { pinMode(8, OUTPUT); digitalWrite(8, HIGH); } void loop() {}', [
      { def: 'motor-dc', to: { '+': 'D8', '−': 'GND' } },
    ]);
    rig.run(0.1);
    expect(said(rig).join()).toMatch(/Too much output current: 1\d\d mA on pin \d+, limit 40 mA/);
  }, 60_000);

  it('goes at the speed PWM on a transistor gives it', async () => {
    const speeds: number[] = [];
    for (const duty of [60, 120, 255]) {
      const rig = await onNano(`void setup() { analogWrite(9, ${duty}); } void loop() {}`, [
        { def: 'motor-dc', to: { '+': '5V', '−': 'c50' } },
        // Emitter, base and collector: the base on D9 through a resistor.
        { def: 'resistor', holes: ['a55', 'a51'], to: { 1: 'D9', 2: '' }, value: 220 },
        { def: '2N2222', holes: ['b49', 'b51', 'b50'], to: { 1: 'GND', 2: '', 3: '' } },
      ]);
      rig.run(1.2);
      speeds.push(rig.module<Motor>('motor-dc').rpm);
      expect(said(rig)).toEqual([]);
    }
    expect(speeds[0]).toBeGreaterThan(1500);
    expect(speeds[0]).toBeLessThan(6000);
    expect(speeds[1]).toBeGreaterThan(speeds[0] * 1.05);
    expect(speeds[2]).toBeGreaterThan(speeds[1] * 1.05);
  }, 60_000);
});

describe('an L293D', () => {
  /** The chip across the channel from column 40, and a motor between its first two outputs. */
  const parts = (to: Record<string, string>): OnBoard[] => [
    {
      def: 'L293D',
      holes: [...'01234567'].map((n) => `f4${n}`).concat([...'76543210'].map((n) => `e4${n}`)),
      to: { '1Y': '', '2Y': '', 'EN3,4': '', '3A': '', '3Y': '', '4Y': '', '4A': '', GND: 'GND', ...to },
    },
    { def: 'motor-dc', to: { '+': 'h42', '−': 'h45' } },
  ];
  const motor = (rig: Rig): Motor => rig.module<Motor>('motor-dc');

  it('turns a motor one way, stops it, and turns it the other from a sketch', async () => {
    const rig = await onNano(
      sketch('Motor driver'),
      parts({ 'EN1,2': 'D9', '1A': 'D8', '2A': 'D7', VCC1: '5V', VCC2: '5V' }),
    );
    rig.run(1.9);
    const fast = motor(rig).rpm;
    expect(fast).toBeGreaterThan(4000);
    rig.run(1);
    expect(motor(rig).says()).toBe('Still');
    rig.run(1.9);
    expect(motor(rig).rpm).toBeLessThan(-500);
    expect(motor(rig).rpm).toBeGreaterThan(-fast);
    expect(said(rig)).toEqual([]);
  }, 60_000);

  it('does from MicroPython too', async () => {
    const rig = onPico(
      program('Motor driver'),
      parts({ 'EN1,2': 'GP15', '1A': 'GP14', '2A': 'GP13', VCC1: 'VBUS', VCC2: 'VBUS' }),
    );
    await rig.until(() => motor(rig)?.rpm > 4000, 6);
    expect(said(rig)).toEqual([]);
  }, 60_000);
});

describe('a relay', () => {
  it('is switched by a transistor on a pin', async () => {
    const rig = await onNano(sketch('Relay').replaceAll('delay(1000)', 'delay(50)'), [
      {
        def: 'relay-5v',
        holes: ['f40', 'f43', 'f45', 'f47', 'e47', 'e45', 'e43', 'e40'],
        to: { 'COIL A': '5V', COM1: '', NC1: '', NO1: '', NO2: '', NC2: '', COM2: '', 'COIL B': 'c50' },
      },
      { def: 'resistor', holes: ['a55', 'a51'], value: 470, to: { 1: 'D8', 2: '' } },
      { def: '2N2222', holes: ['b49', 'b51', 'b50'], to: { 1: 'GND', 2: '', 3: '' } },
    ]);
    const relay = (): Relay => rig.module<Relay>('relay-5v');
    await rig.until(() => relay().on, 0.2);
    await rig.until(() => !relay().on, 0.2);
    await rig.until(() => relay().on, 0.2);
    expect(said(rig)).toEqual([]);
  }, 60_000);
});

describe('a stepper', () => {
  const STEPPER: OnBoard = {
    def: 'stepper-28byj48',
    to: { IN1: 'D8', IN2: 'D9', IN3: 'D10', IN4: 'D11', '−': 'GND', '+': '5V' },
  };
  const stepper = (rig: Rig): Stepper => rig.module<Stepper>('stepper-28byj48');

  it('turns with Stepper.h, as far as it’s told and back', async () => {
    const rig = await onNano(
      `#include <Stepper.h>
      Stepper motor(2048, 8, 10, 9, 11);
      void setup() { Serial.begin(115200); motor.setSpeed(14); motor.step(512); Serial.println("a"); delay(20);
        motor.step(-1024); Serial.println("b"); delay(20); Serial.println("c"); }
      void loop() {}`,
      [STEPPER],
    );
    await rig.until('a\r\n', 3);
    rig.run(0.015);
    expect(stepper(rig).degrees).toBeCloseTo(90, -0.5);
    await rig.until('c\r\n', 4);
    expect(stepper(rig).degrees).toBeCloseTo(-90, -0.5);
    expect(stepper(rig).says()).toBe('Turned 90° anticlockwise');
    expect(said(rig)).toEqual([]);
  }, 60_000);

  it('says so when Stepper.h has its pins in the wrong order', async () => {
    const rig = await onNano(
      `#include <Stepper.h>
      Stepper motor(2048, 8, 9, 10, 11);
      void setup() { motor.setSpeed(10); }
      void loop() { motor.step(100); }`,
      [STEPPER],
    );
    rig.run(0.3);
    expect(Math.abs(stepper(rig).degrees)).toBeLessThan(2);
    expect(said(rig).join()).toMatch(/IN1, IN3, IN2, IN4/);
  }, 60_000);

  it('speeds up and slows down with AccelStepper, past what it could start at', async () => {
    const rig = await onNano(
      `#include <AccelStepper.h>
      AccelStepper motor(AccelStepper::HALF4WIRE, 8, 10, 9, 11);
      float most = 0;
      void setup() { Serial.begin(115200); motor.setMaxSpeed(1000); motor.setAcceleration(4000); motor.moveTo(1024); }
      void loop() { most = max(most, motor.speed()); if (motor.run()) return;
        Serial.print(most); Serial.print(' '); Serial.println(motor.currentPosition());
        motor.runToNewPosition(512); Serial.print(motor.distanceToGo()); Serial.println(" back"); while (true) {} }`,
      [STEPPER],
    );
    await rig.until(' 1024', 3);
    expect(rig.serial).toContain('1000.00 1024');
    expect(stepper(rig).degrees).toBeCloseTo(90, -0.5);
    await rig.until('0 back', 3);
    rig.run(0.02);
    expect(stepper(rig).degrees).toBeCloseTo(45, -0.5);
    expect(said(rig)).toEqual([]);
  }, 60_000);

  it('turns with plain pins on a Pico', async () => {
    const rig = onPico(program('Stepper motor'), [
      { ...STEPPER, to: { IN1: 'GP2', IN2: 'GP3', IN3: 'GP4', IN4: 'GP5', '−': 'GND', '+': 'VBUS' } },
    ]);
    await rig.until(() => stepper(rig)?.degrees > 88, 6);
    expect(said(rig)).toEqual([]);
    await rig.until(() => stepper(rig).degrees < 45, 3);
  }, 60_000);
});
