// The keypad, the joystick and the infrared remote: parts with something on them to press.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { KEYS } from '../src/engine/sim/modules/keypad';
import { REMOTE_KEYS } from '../src/engine/sim/modules/ir';
import { MODULE_VIEWS } from '../src/view/modules';
import { h } from './helpers/bench';
import { onNano, onPico, type OnBoard, type Rig } from './helpers/rig';

const example = (path: string): string => readFileSync(`src/code/${path}`, 'utf8');
const says = (rig: Rig, def: string): string => rig.module<{ says(): string }>(def).says();
/** Holds `key` of a module down for a while, and gives it a moment to come up again. */
const tap = (rig: Rig, def: string, key: string, seconds = 0.05): Rig =>
  rig
    .press(new Set([`${def}:${key}`]))
    .run(seconds)
    .press(new Set())
    .run(0.03);
const lines = (rig: Rig): string[] => rig.serial.split(/\r?\n/).filter(Boolean);

describe('a 4 × 4 keypad', () => {
  const wired = (pins: readonly string[]): OnBoard => ({
    def: 'keypad-4x4',
    to: Object.fromEntries(['R1', 'R2', 'R3', 'R4', 'C1', 'C2', 'C3', 'C4'].map((name, i) => [name, pins[i]])),
  });
  const nano = ['D9', 'D8', 'D7', 'D6', 'D5', 'D4', 'D3', 'D2'];

  it('has every key read by the example sketch, once each', async () => {
    const rig = await onNano(example('arduino/sketches/Keypad.ino'), [wired(nano)]);
    rig.run(0.03);
    for (const key of KEYS) tap(rig, 'keypad-4x4', key);
    expect(lines(rig)).toEqual([...KEYS]);
    rig.press(new Set(['keypad-4x4:5', 'keypad-4x4:D']));
    expect(says(rig, 'keypad-4x4')).toBe('Pressed: 5 D');
  }, 60_000);

  it('tells a listener of a key going down, being held and coming up, and waits for one', async () => {
    const rig = await onNano(
      `${example('arduino/sketches/Keypad.ino').replace(/void setup[\s\S]*/, '')}
void heard(KeypadEvent key) {
  if (keypad.getState() == IDLE) return;
  Serial.print(key);
  Serial.println(keypad.getState() == PRESSED ? " down" : keypad.getState() == HOLD ? " held" : " up");
}
void setup() {
  Serial.begin(115200);
  Serial.println(keypad.waitForKey());
  keypad.addEventListener(heard);
  keypad.setHoldTime(60);
}
void loop() { keypad.getKey(); }`,
      [wired(nano)],
    );
    rig.run(0.05);
    tap(rig, 'keypad-4x4', '7');
    tap(rig, 'keypad-4x4', '#', 0.12);
    expect(lines(rig)).toEqual(['7', '7 up', '# down', '# held', '# up']);
  }, 60_000);

  it('is read by a Pico too', async () => {
    const rig = onPico(example('pico/programs/Keypad.py'), [
      wired(['GP2', 'GP3', 'GP4', 'GP5', 'GP6', 'GP7', 'GP8', 'GP9']),
    ]);
    // Nothing is printed till a key goes down.
    for (let i = 0; i < 200 && !lines(rig).includes('0'); i++) {
      tap(rig, 'keypad-4x4', '0', 0.03);
      await new Promise((r) => setTimeout(r, 5));
    }
    tap(rig, 'keypad-4x4', 'A').run(0.05);
    expect([...new Set(lines(rig))].slice(-2)).toEqual(['0', 'A']);
  }, 60_000);
});

describe('a joystick', () => {
  const wired = (x: string, y: string, sw: string, vcc: string): OnBoard[] => [
    { def: 'joystick-ky023', to: { GND: 'GND', '+5V': vcc, VRx: x, VRy: y, SW: sw } },
  ];
  const lean = (rig: Rig, x: number, y: number): Rig => {
    rig.doc.parts.find((p) => p.def === 'joystick-ky023')!.around = { x, y };
    return rig.changed().run(0.25);
  };

  it('gives the example where it is, and whether it’s pressed', async () => {
    const rig = await onNano(example('arduino/sketches/Joystick.ino'), wired('A0', 'A1', 'D2', '5V'));
    const last = (): number[] => lines(rig).at(-1)!.match(/\d+/g)!.map(Number);
    rig.run(0.25);
    for (const v of last()) expect(Math.abs(v - 512)).toBeLessThan(12);
    expect(says(rig, 'joystick-ky023')).toBe('In the middle');
    lean(rig, -100, 100);
    expect(says(rig, 'joystick-ky023')).toBe('Pushed down and left');
    expect(last()[0]).toBeLessThan(10);
    expect(last()[1]).toBeGreaterThan(1012);
    expect(lines(rig).at(-1)).not.toMatch(/pressed/);
    rig.press(new Set(['joystick-ky023:stick'])).run(0.25);
    expect(lines(rig).at(-1)).toMatch(/pressed$/);
    expect(rig.now.problems).toEqual([]);
  }, 60_000);

  it('and a Pico', async () => {
    const rig = onPico(example('pico/programs/Joystick.py'), wired('GP26', 'GP27', 'GP22', '3V3'));
    await rig.until(() => /x \d+ {2}y \d+/.test(rig.serial), 4);
    lean(rig, 50, 0);
    const [, x, y] = /x (\d+) {2}y (\d+)/.exec(lines(rig).at(-1)!)!.map(Number);
    expect(Math.abs(x / 65535 - 0.753)).toBeLessThan(0.02);
    expect(Math.abs(y / 65535 - 0.495)).toBeLessThan(0.02);
  }, 60_000);
});

describe('an infrared remote and its receiver', () => {
  const wired = (out: string, vcc: string): OnBoard[] => [{ def: 'sensor-ir', to: { OUT: out, GND: 'GND', VCC: vcc } }];
  const hex = (n: number): string => n.toString(16).toUpperCase();

  it('has every key read by IRremote as it’s used now', async () => {
    const rig = await onNano(example('arduino/sketches/Remote control.ino'), wired('D2', '5V'));
    rig.run(0.05);
    const names = Object.keys(REMOTE_KEYS);
    for (const name of names) tap(rig, 'sensor-ir', name, 0.03).run(0.09);
    expect(lines(rig)).toEqual(names.map((name) => `Key 0x${hex(REMOTE_KEYS[name])}`));
    expect(says(rig, 'sensor-ir')).toBe('Last got down, number 0x52');
    expect(rig.now.problems).toEqual([]);
  }, 60_000);

  it('and as it used to be, with FFFFFFFF while a key is held', async () => {
    const rig = await onNano(
      `#include <IRremote.h>
IRrecv irrecv(11);
decode_results results;
void setup() { Serial.begin(115200); irrecv.enableIRIn(); }
void loop() {
  if (irrecv.decode(&results)) { Serial.println(results.value, HEX); irrecv.resume(); }
}`,
      wired('D11', '5V'),
    );
    rig.run(0.05);
    tap(rig, 'sensor-ir', '1', 0.3);
    tap(rig, 'sensor-ir', 'OK', 0.02).run(0.1);
    expect(lines(rig)).toEqual(['FFA25D', 'FFFFFFFF', 'FFFFFFFF', 'FF38C7']);
  }, 60_000);

  it('sends a quick second key after the first, whole', async () => {
    const rig = await onNano(
      `#include <IRremote.hpp>
void setup() { Serial.begin(115200); IrReceiver.begin(2, ENABLE_LED_FEEDBACK); }
void loop() { if (IrReceiver.decode()) { IrReceiver.printIRResultShort(&Serial); IrReceiver.resume(); } }`,
      wired('D2', '5V'),
    );
    rig.run(0.05);
    tap(rig, 'sensor-ir', '3', 0.01);
    tap(rig, 'sensor-ir', '9', 0.01).run(0.2);
    expect(lines(rig)).toEqual([
      'Protocol=NEC Address=0x0 Command=0x47 Raw-Data=0xB847FF00 32 bits LSB first',
      'Protocol=NEC Address=0x0 Command=0x9 Raw-Data=0xF609FF00 32 bits LSB first',
    ]);
  }, 60_000);

  it('has everything the library’s own examples print of a key that’s held', async () => {
    const rig = await onNano(
      `#include <IRremote.hpp>
volatile bool came;
void heard() { came = true; }
void setup() {
  Serial.begin(115200);
  IrReceiver.begin(2, ENABLE_LED_FEEDBACK, USE_DEFAULT_FEEDBACK_LED_PIN);
  printActiveIRProtocols(&Serial);
  Serial.println();
  IrReceiver.registerReceiveCompleteCallback(heard);
}
void loop() {
  if (!came) return;
  came = false;
  if (!IrReceiver.decode()) return;
  IrReceiver.printIRResultShort(&Serial);
  if (!(IrReceiver.decodedIRData.flags & IRDATA_FLAGS_IS_REPEAT)) {
    Serial.println(getProtocolString(IrReceiver.decodedIRData.protocol));
    Serial.println(IrReceiver.decodedIRData.rawlen);
    IrReceiver.compensateAndPrintIRResultAsPronto(&Serial);
  }
  IrReceiver.resume();
}`,
      wired('D2', '5V'),
    );
    rig.run(0.05);
    tap(rig, 'sensor-ir', '1', 0.3).run(0.12);
    const said = lines(rig).join('\n');
    expect(said).toMatch(/^.*NEC/);
    expect(said).toContain('Protocol=NEC Address=0x0 Command=0x45 Raw-Data=0xBA45FF00 32 bits LSB first\nNEC\n68\n');
    // 38 kHz, and the 34 pairs of a whole message.
    expect(said).toMatch(/0000 006D 0022 0000 /);
    expect(said).toMatch(/Protocol=NEC Address=0x0 Command=0x45 Repeat gap=\d{5}us/);
  }, 60_000);

  it('rests high, and is read by a Pico', async () => {
    const rig = onPico(
      `${example('pico/programs/Remote control.py')}`.replace('while True:', 'print("on")\nwhile True:'),
      wired('GP15', '3V3'),
    );
    await rig.until('on', 4);
    expect(rig.now.volts(h('c34'))).toBeCloseTo(3.3, 1);
    tap(rig, 'sensor-ir', 'up', 0.25).run(0.1);
    tap(rig, 'sensor-ir', '#', 0.02).run(0.12);
    expect(lines(rig).slice(-3)).toEqual(['on', 'Key 0x18', 'Key 0x0D']);
  }, 60_000);
});

describe('what can be pressed on a model', () => {
  it('is what its chip asks for, in front of the board and behind it', () => {
    for (const [def, names] of [
      ['keypad-4x4', [...KEYS]],
      ['joystick-ky023', ['stick']],
      ['encoder-ky040', ['knob']],
      ['sensor-sound', ['clap']],
      ['rfid-rc522', ['card', 'fob', 'held']],
      ['sensor-ir', Object.keys(REMOTE_KEYS)],
    ] as const)
      for (const look of [MODULE_VIEWS[def], MODULE_VIEWS[def].far!])
        expect(look.controls!.map((c) => c.name).sort()).toEqual([...names].sort());
  });
});
