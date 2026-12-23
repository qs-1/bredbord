// Reading messages off probed wires: what programs really send, as recorded off the wires.

import { describe, expect, it } from 'vitest';
import { Decoder, roleAt, type Role } from '../src/engine/decode';
import { Connectivity } from '../src/engine/netlist';
import { h } from './helpers/bench';
import { onNano, type OnBoard, type Rig } from './helpers/rig';

/** Records holes while the program prints up to `text`, as probes on them would. */
async function record(rig: Rig, holes: string[], text: string): Promise<{ t: number[]; v: number[] }[]> {
  const { sim } = rig;
  sim.lookAt(holes.map(h));
  const nets = holes.map((hole) => sim.netOf(h(hole)));
  const traces = holes.map(() => ({ t: [] as number[], v: [] as number[] }));
  const note = (): void =>
    nets.forEach((n, i) => {
      const v = sim.netVolts(n);
      const { t: ts, v: vs } = traces[i];
      if (vs.length && Math.abs(vs[vs.length - 1] - v) < 0.005) return;
      ts.push(sim.time);
      vs.push(v);
    });
  note();
  sim.watcher = note;
  await rig.until(text);
  rig.run(0.03);
  return traces;
}
const read = (roles: Role[], traces: { t: number[]; v: number[] }[], now: number, pieces = 1): Decoder => {
  const d = new Decoder(roles[0]);
  // In pieces, as it comes in on the desk.
  for (let k = 1; k <= pieces; k++) {
    const until = (now * k) / pieces;
    const part = traces.map(({ t, v }) => {
      const n = t.filter((x) => x <= until).length;
      return { t: t.slice(0, n), v: v.slice(0, n) };
    });
    d.update(
      roles.map((role, i) => [role, part[i]] as const),
      until,
    );
  }
  return d;
};
const said = (d: Decoder): string => d.pieces.map((p) => (p.kind === 'bad' ? `!${p.text}` : p.text)).join(' ');

const OLED: OnBoard = { def: 'oled-ssd1306', to: { GND: 'GND', VCC: '5V', SCL: 'A5', SDA: 'A4' } };

describe('reading messages off wires', () => {
  it('reads I2C: addresses, bytes, and who doesn’t answer', async () => {
    const rig = await onNano(
      `#include <Wire.h>
      void setup() { Serial.begin(115200); Wire.begin();
        Wire.beginTransmission(0x3C); Wire.write(0); Wire.write(0xAF); Wire.endTransmission();
        Wire.beginTransmission(0x68); Wire.endTransmission();
        Wire.requestFrom(0x3C, 2); Serial.println("done"); }
      void loop() {}`,
      [OLED],
    );
    const traces = await record(rig, ['e23', 'e24'], 'done');
    for (const pieces of [1, 7]) {
      const d = read(['sda', 'scl'], traces, rig.sim.time, pieces);
      expect(said(d)).toBe('S 3C W 00 AF P S !68 W P S 3C R 00 00 P');
      expect(d.pieces[1].long).toBe('0x3C write');
      // At 100 kHz a byte and its answer are nine clocks.
      expect(d.pieces[2].to - d.pieces[2].from).toBeCloseTo(85e-6, 5);
    }
    const conn = new Connectivity(rig.doc);
    expect(['e23', 'e24', 'e1', 'e5'].map((hole) => roleAt(rig.doc, conn, h(hole)))).toEqual([
      'sda',
      'scl',
      'serial',
      null,
    ]);
  }, 60_000);

  it('reads serial at whatever speed it goes', async () => {
    for (const baud of [9600, 115200]) {
      const rig = await onNano(
        `void setup() { Serial.begin(${baud}); Serial.println("Hi there"); Serial.write(0x07); Serial.write(0xF0); Serial.print("done"); }
        void loop() {}`,
        [],
      );
      const traces = await record(rig, ['e1'], 'done');
      const d = read(['serial'], traces, rig.sim.time, 5);
      expect(d.baud).toBe(baud);
      expect(said(d)).toBe('H i ␣ t h e r e \\r \\n 07 F0 d o n e');
    }
  }, 60_000);

  it('reads SPI, by itself and with a select', async () => {
    const rig = await onNano(
      `#include <SPI.h>
      void setup() { pinMode(10, OUTPUT); digitalWrite(10, HIGH); Serial.begin(115200); SPI.begin();
        digitalWrite(10, LOW); SPI.transfer(0x9F); SPI.transfer(0x01); digitalWrite(10, HIGH); SPI.transfer(0x55);
        digitalWrite(10, LOW); SPI.transfer(0xA5); digitalWrite(10, HIGH); Serial.println("done"); }
      void loop() {}`,
      [],
    );
    // D11, D13 and D10.
    const col = (name: string): string => `e${rig.column(name)}`;
    const traces = await record(rig, [col('D11'), col('D13'), col('D10')], 'done');
    expect(said(read(['mosi', 'sck'], traces, rig.sim.time))).toBe('9F 01 55 A5');
    expect(said(read(['mosi', 'sck', 'cs'], traces, rig.sim.time, 3))).toBe('9F 01 A5');
  }, 60_000);

  it('reads the colours sent to addressable LEDs', () => {
    const t: number[] = [0];
    const v: number[] = [0];
    let now = 1e-3;
    const send = (value: number): void => {
      for (let i = 23; i >= 0; i--) {
        const high = (value >> i) & 1 ? 0.8e-6 : 0.4e-6;
        t.push(now, now + high);
        v.push(5, 0);
        now += 1.25e-6;
      }
    };
    for (const colour of [0x00ff00, 0x123456]) send(colour);
    now += 300e-6;
    send(0xffffff);
    const d = read(['pixels'], [{ t, v }], now);
    expect(d.pieces.map((p) => p.long)).toEqual(['LED 1: #FF0000', 'LED 2: #341256', 'LED 1: #FFFFFF']);
  });
});
