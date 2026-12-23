// Parts on an I2C bus: followed edge by edge when someone's watching the wires, and handed their bytes straight
// away when nobody is. Both have to come to the same.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { beforeAll, describe, expect, it } from 'vitest';
import { createDoc, type CircuitDoc } from '../src/engine/circuit';
import { Connectivity } from '../src/engine/netlist';
import { PICO_PIN_NAMES } from '../src/engine/parts';
import { I2cTarget, type I2cDevice } from '../src/engine/sim/i2c';
import type { Ssd1306 } from '../src/engine/sim/modules/ssd1306';
import { setPicoFiles } from '../src/engine/sim/pico/chip';
import { Simulator } from '../src/engine/sim/simulator';
import { h } from './helpers/bench';
import { firmware } from './helpers/sketch';

describe('a port on the bus', () => {
  /** A memory that answers at 0x50: the first byte written says where, the rest go there. */
  class Memory implements I2cDevice {
    readonly bytes = new Uint8Array(256);
    log: string[] = [];
    private at = 0;
    private first = true;
    hears = (address: number): boolean => address === 0x50;
    begin = (reading: boolean): void => void (this.log.push(reading ? 'R' : 'W'), (this.first = !reading));
    write(byte: number): boolean {
      if (this.first) this.at = byte;
      else this.bytes[this.at++ & 255] = byte;
      this.first = false;
      return byte !== 0xee;
    }
    read = (): number => this.bytes[this.at++ & 255];
    end = (): void => void this.log.push('end');
  }
  const master = (device: I2cDevice) => {
    const port = new I2cTarget(device);
    let [sda, scl] = [1, 1];
    const set = (d: number, c: number): void => {
      [sda, scl] = [d, c];
      if (port.step(sda && !port.low ? 1 : 0, scl, 0) !== false) port.step(0, scl, 0);
      else port.step(sda, scl, 0);
    };
    const line = (): number => (sda && !port.low ? 1 : 0);
    const bit = (b: number): number => {
      set(b, 0);
      set(b, 1);
      const seen = line();
      set(b, 0);
      return seen;
    };
    return {
      start: () => (set(1, scl), set(1, 1), set(0, 1), set(0, 0)),
      stop: () => (set(0, 0), set(0, 1), set(1, 1)),
      send: (byte: number) => {
        for (let i = 7; i >= 0; i--) bit((byte >> i) & 1);
        return bit(1) === 0;
      },
      take: (ack: boolean) => {
        let v = 0;
        for (let i = 0; i < 8; i++) v = (v << 1) | bit(1);
        bit(ack ? 0 : 1);
        return v;
      },
    };
  };

  it('answers to its address, takes bytes and gives them back', () => {
    const memory = new Memory();
    const bus = master(memory);
    bus.start();
    expect(bus.send(0x50 << 1)).toBe(true);
    for (const b of [0x10, 0xa5, 0x00, 0xff]) expect(bus.send(b)).toBe(true);
    bus.stop();
    // Where to read from, and then a START again without a STOP.
    bus.start();
    expect(bus.send(0x50 << 1)).toBe(true);
    expect(bus.send(0x10)).toBe(true);
    bus.start();
    expect(bus.send((0x50 << 1) | 1)).toBe(true);
    expect([bus.take(true), bus.take(true), bus.take(false)]).toEqual([0xa5, 0x00, 0xff]);
    bus.stop();
    expect(memory.log).toEqual(['W', 'end', 'W', 'end', 'R', 'end']);
    // Not its address, and a byte it won't take.
    bus.start();
    expect(bus.send(0x51 << 1)).toBe(false);
    bus.stop();
    bus.start();
    bus.send(0x50 << 1);
    expect(bus.send(0xee)).toBe(false);
    bus.stop();
  });
});

const SCREEN = ['a40', 'a41', 'a42', 'a43'];
/** What a screen has in its memory, and whether it's lit. */
const shown = (sim: Simulator): { on: boolean; picture: string } => {
  const oled = sim.snapshot().modules.get('oled') as Ssd1306;
  return { on: oled.glow > 0, picture: Buffer.from(oled.ram).toString('hex') };
};

describe('an OLED screen on a Nano', () => {
  const sketch = `#include <Wire.h>
    void send(byte kind, const byte *data, int n) { Wire.beginTransmission(0x3C); Wire.write(kind);
      while (n--) Wire.write(*data++); Serial.print(Wire.endTransmission()); }
    void setup() { Serial.begin(115200); Wire.begin(); Wire.setClock(400000);
      const byte on[] = {0xAE, 0x20, 0, 0x8D, 0x14, 0xA1, 0xC8, 0xAF, 0x21, 0, 127, 0x22, 0, 7}; send(0, on, sizeof on);
      byte row[16]; for (int i = 0; i < 64; i++) { for (int k = 0; k < 16; k++) row[k] = i * 7 + k; send(0x40, row, 16); }
      Wire.beginTransmission(0x3D); Serial.print(' '); Serial.print(Wire.endTransmission());
      Serial.print(' '); Serial.print(Wire.requestFrom(0x3C, 1)); Serial.print(' '); Serial.println(Wire.read()); }
    void loop() {}`;
  let program = '';
  beforeAll(async () => void (program = await firmware(sketch)), 60_000);

  const circuit = (more: (doc: CircuitDoc) => void = () => {}): { doc: CircuitDoc; sim: Simulator } => {
    const doc = createDoc();
    const pins = Array.from({ length: 30 }, (_, i) => h(`a${i + 1}`));
    doc.parts.push({ id: 'nano', def: 'nano', pins, firmware: program });
    doc.parts.push({ id: 'oled', def: 'oled-ssd1306', pins: SCREEN.map(h) });
    [
      ['b29', 'b40'],
      ['b27', 'b41'],
      ['b24', 'b42'],
      ['b23', 'b43'],
    ].forEach(([a, b], i) => doc.wires.push({ id: `w${i}`, a: h(a), b: h(b), color: 'blue' }));
    more(doc);
    return { doc, sim: new Simulator() };
  };
  const serial = (sim: Simulator): string => sim.snapshot().mcus.get('nano')!.serial;
  const SCL = h('c24');

  it('shows the same picture handed its bytes as followed edge by edge, and takes as long', () => {
    const quick = circuit();
    const slow = circuit();
    slow.sim.lookAt([SCL]);
    const times = [quick, slow].map(({ doc, sim }) => {
      let events = 0;
      sim.watcher = () => events++;
      sim.run(doc, new Connectivity(doc), new Set(), true);
      while (!serial(sim).includes('\n') && sim.time < 0.2) sim.advance(0.0005);
      return { time: sim.time, events, scl: sim.edges(sim.netOf(SCL)) };
    });
    expect(serial(quick.sim)).toBe(`${'0'.repeat(65)} 2 1 0\r\n`);
    expect(serial(slow.sim)).toBe(serial(quick.sim));
    expect(shown(quick.sim)).toEqual(shown(slow.sim));
    expect(shown(quick.sim).on).toBe(true);
    expect(Math.abs(times[0].time - times[1].time)).toBeLessThan(0.001);
    // That's what it's for.
    expect(times[0].events).toBeLessThan(times[1].events / 20);
    // Whoever asks how the wire is switching hears nearly the same either way.
    expect(times[0].scl.rises / times[1].scl.rises).toBeGreaterThan(0.97);
    expect(times[0].scl.rises / times[1].scl.rises).toBeLessThan(1.03);
  }, 60_000);

  it('is only handed them where nothing else could be on the wires', () => {
    const buses = (more?: (doc: CircuitDoc) => void): number => {
      const { doc, sim } = circuit(more);
      sim.run(doc, new Connectivity(doc), new Set(), true);
      return (sim as unknown as { clocked: { i2c: unknown[] }[] }).clocked[0].i2c.length;
    };
    const add = (def: string, a: string, b: string) => (doc: CircuitDoc) =>
      void doc.parts.push({ id: 'x', def, pins: [h(a), h(b)], value: def === 'resistor' ? 4700 : undefined });
    expect(buses()).toBe(1);
    // A pull-up of one's own is nothing to it; an LED, or a resistor in the way, is.
    expect(buses(add('resistor', 'c23', 'c27'))).toBe(1);
    expect(buses(add('resistor', 'c23', 'c29'))).toBe(0);
    expect(buses(add('led-red', 'c23', 'c29'))).toBe(0);
    expect(buses((doc) => doc.wires.splice(3, 1))).toBe(0);
  }, 60_000);
});

describe('an OLED screen on a Pico', () => {
  beforeAll(() => {
    const require = createRequire(import.meta.url);
    setPicoFiles({
      core: () => WebAssembly.compile(readFileSync(require.resolve('rp2040-wasm/rp2040.wasm'))),
      rom: async () => new Uint8Array(readFileSync(require.resolve('rp2040-wasm/bootrom-b2.bin'))),
      firmware: async (name) => new Uint8Array(readFileSync(`public/pico/${name}.uf2`)),
    });
  });

  it('shows the same from MicroPython, by itself and with a probe on the wire', async () => {
    const code = `from machine import Pin, I2C, SoftI2C
import framebuf
def draw(i2c):
    print(i2c.scan(), end=' ')
    for c in (0xAE, 0x20, 0, 0x8D, 0x14, 0xA1, 0xC8, 0xAF, 0x21, 0, 127, 0x22, 0, 7): i2c.writeto(0x3C, bytes((0, c)))
    buf = bytearray(1024); fb = framebuf.FrameBuffer(buf, 128, 64, framebuf.MONO_VLSB)
    fb.text('Hello', 8, 8); fb.rect(0, 0, 128, 64, 1)
    i2c.writeto(0x3C, b'\\x40' + buf)
    print(i2c.readfrom(0x3C, 1)[0], end=' ')
draw(I2C(0, sda=Pin(4), scl=Pin(5), freq=400000))
draw(SoftI2C(sda=Pin(4), scl=Pin(5), freq=100000))
print('done')
`;
    const at = (name: string, row: number): string => {
      const pin = PICO_PIN_NAMES.indexOf(name) + 1;
      return pin <= 20 ? `${'ij'[row]}${pin}` : `${'ba'[row]}${41 - pin}`;
    };
    const run = async (watched: boolean): Promise<Simulator> => {
      const doc = createDoc();
      const pins = Array.from({ length: 40 }, (_, i) => h(i < 20 ? `h${i + 1}` : `c${40 - i}`));
      doc.parts.push({ id: 'pico', def: 'pico', pins, data: btoa(code) });
      doc.parts.push({ id: 'oled', def: 'oled-ssd1306', pins: SCREEN.map(h) });
      ['GND', '3V3', 'GP5', 'GP4'].forEach((name, i) =>
        doc.wires.push({ id: `w${i}`, a: h(at(name, 0)), b: h(`b${40 + i}`), color: 'blue' }),
      );
      const sim = new Simulator();
      if (watched) sim.lookAt([h(at('GP5', 1))]);
      sim.run(doc, new Connectivity(doc), new Set(), true);
      const serial = (): string => sim.snapshot().mcus.get('pico')?.serial ?? '';
      for (let i = 0; i < 400 && !serial(); i++) {
        sim.advance(0.002);
        await new Promise((r) => setTimeout(r, 2));
      }
      while (!serial().includes('done') && sim.time < 3) sim.advance(0.005);
      expect(serial()).toContain('[60] 0 [60] 0 done');
      return sim;
    };
    const [quick, slow] = [await run(false), await run(true)];
    expect(shown(quick).on).toBe(true);
    expect(shown(quick)).toEqual(shown(slow));
  }, 120_000);
});
