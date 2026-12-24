import { beforeAll, describe, expect, it, vi } from 'vitest';
import { h } from './helpers/bench';
import { Rig, useEsp32, type OnBoard } from './helpers/rig';

// A chip running real programs: slower than most tests, more so beside the others.
vi.setConfig({ testTimeout: 120_000 });
beforeAll(useEsp32);

const esp32 = (code: string, parts: readonly OnBoard[] = []): Rig => new Rig('esp32', code, parts).start();

describe('an ESP32 running MicroPython in the circuit', () => {
  it('saves the code as main.py and runs it, blinking an LED at its own pace', async () => {
    const rig = esp32(
      'from machine import Pin\nimport time\nled = Pin(23, Pin.OUT)\nprint("on")\nwhile True:\n    led.value(not led.value())\n    time.sleep_ms(10)\n',
      [
        { def: 'resistor', value: 330, to: { a: 'P23', b: 'c60' } },
        { def: 'led-red', to: { a: 'b60', k: 'GND' } },
      ],
    );
    await rig.until('on', 5);
    expect(rig.serial).toBe('MPY: soft reboot\r\non\r\n');
    let rises = 0;
    let was = false;
    for (let i = 0; i < 200; i++) {
      rig.run(0.001);
      const lit = (rig.now.leds.get('led-red')?.current ?? 0) > 1e-3;
      if (lit && !was) rises++;
      was = lit;
    }
    // On 10 ms, off 10 ms: 10 in 0.2 s.
    expect(rises).toBeGreaterThanOrEqual(9);
    expect(rises).toBeLessThanOrEqual(11);
  });

  it('reads a button through its pull-up, and lights its own LED', async () => {
    const rig = esp32(
      'from machine import Pin\nled = Pin(2, Pin.OUT)\nb = Pin(18, Pin.IN, Pin.PULL_UP)\nprint("on")\nwhile True:\n    led.value(not b.value())\n',
      [{ def: 'button', holes: ['e40', 'f40', 'e42', 'f42'], to: { a: 'P18', b: '', c: 'GND', d: '' } }],
    );
    await rig.until('on', 5);
    rig.run(0.01);
    expect(rig.now.mcus.get('mcu')?.led).toBe(false);
    rig.press(new Set(['button'])).run(0.01);
    expect(rig.now.mcus.get('mcu')?.led).toBe(true);
    rig.press(new Set()).run(0.01);
    expect(rig.now.mcus.get('mcu')?.led).toBe(false);
  });

  it('reads a voltage, and puts one out', async () => {
    const rig = esp32(
      'from machine import ADC, DAC, Pin\na = ADC(Pin(34), atten=ADC.ATTN_11DB)\nDAC(Pin(25)).write(128)\nprint(a.read_uv())\n',
      [
        { def: 'resistor', id: 'r1', value: 10000, to: { a: '3V3', b: 'P34' } },
        { def: 'resistor', id: 'r2', value: 10000, holes: ['c35', 'a50'], to: { a: '', b: 'GND' } },
        { def: 'resistor', id: 'load', value: 100000, to: { a: 'P25', b: 'c50' } },
      ],
    );
    await rig.until(() => /\d{6}/.test(rig.serial), 5);
    expect(Number(/\d{6,}/.exec(rig.serial)![0]) / 1e6).toBeCloseTo(1.65, 1);
    const at = rig.doc.parts.find((p) => p.id === 'load')!.pins[0];
    rig.run(0.01);
    expect(rig.now.volts(at)).toBeCloseTo(1.66, 1);
  });

  it('says on which line the code went wrong', async () => {
    const rig = esp32('x = 1\ny = 2\nz = not_defined + y\n');
    await rig.until(() => !!rig.now.mcus.get('mcu')?.error, 5);
    expect(rig.now.mcus.get('mcu')?.error).toEqual({ line: 3, text: "NameError: name 'not_defined' isn't defined" });
  });

  it('warns about 5 V on a pin', () => {
    const rig = esp32('print("on")\n');
    rig
      .wire(`j${rig.column('5V')}`, `j${rig.column('P27')}`)
      .changed()
      .run(0.01);
    expect(rig.now.problems.map((p) => p.message)).toContain('Too much voltage: 5.0 V on P27, limit 3.3 V.');
  });

  it('runs from a bench supply on its 5V pin with no USB, and says when that’s too little', () => {
    const rig = esp32('print("on")\n');
    rig.doc.parts[0].unplugged = true;
    rig.doc.supplies = [{ id: 's', x: -150, z: 0, volts: 5, limit: 3 }];
    const lead = (id: string, hole: string, to: string): void =>
      void rig.doc.wires.push({ id, a: { board: 's', hole }, b: h(to), color: 'red' });
    lead('p', '+', `j${rig.column('5V')}`);
    lead('m', '-', 'j14');
    const v3 = h('j1');
    rig.changed().run(0.05);
    expect(rig.now.problems).toEqual([]);
    expect(rig.now.volts(v3)).toBeCloseTo(3.3, 1);
    rig.doc.supplies[0].volts = 3.6;
    rig.changed().run(0.1);
    expect(rig.now.problems.map((p) => p.message)[0]).toMatch(/^Too little on 5V: 3\.6 V, so its chip gets 2\.8 V/);
  });
});
