import { describe, expect, it } from 'vitest';
import { createDoc, type HoleRef } from '../src/engine/circuit';
import { Checker } from '../src/engine/check';
import { readDoc } from '../src/engine/document';
import { Connectivity } from '../src/engine/netlist';
import { Simulator } from '../src/engine/sim/simulator';
import { h } from './helpers/bench';
import { onPico } from './helpers/rig';
import { firmware } from './helpers/sketch';

/** A Nano with no USB, D2 always on, and a bench supply's + on the header pin given (15 is D13, 27 5V, 30 VIN). */
async function nano(pin: number | null, volts: number, load?: number, [plus, minus] = ['+', '-']) {
  const doc = createDoc();
  doc.parts.push({
    id: 'nano',
    def: 'nano',
    pins: Array.from({ length: 30 }, (_, i) => h(`a${i + 1}`)),
    firmware: await firmware('void setup() { pinMode(2, OUTPUT); digitalWrite(2, HIGH); } void loop() {}'),
    unplugged: true,
  });
  // 220 ohms and nothing else on D2: about 21 mA.
  doc.parts.push({ id: 'r', def: 'resistor', pins: [h('b5'), h('b4')], value: 220 });
  if (load) doc.parts.push({ id: 'load', def: 'resistor', pins: [h('c27'), h('c29')], value: load });
  if (pin !== null) {
    doc.supplies = [{ id: 's', x: -150, z: 0, volts, limit: 3 }];
    const lead = (id: string, hole: string, to: HoleRef): void =>
      void doc.wires.push({ id, a: { board: 's', hole }, b: to, color: 'red' });
    lead('p', plus, h(`d${pin}`));
    lead('m', minus, h('d29'));
  }
  const sim = new Simulator();
  sim.run(doc, new Connectivity(doc), new Set(), true);
  sim.advance(0.2);
  sim.snapshot();
  sim.advance(0.3);
  const r = sim.snapshot();
  return {
    doc,
    v: (n: number) => r.volts(h(`e${n}`)) ?? NaN,
    amps: (r.supplies.get('s')?.amps ?? 0) * 1000,
    says: r.problems.filter((p) => p.partId === 'nano').map((p) => p.message),
  };
}

describe('a Nano with its USB unplugged', () => {
  it('goes on what’s wired to VIN, which feels everything it runs', async () => {
    const n = await nano(30, 9);
    expect(n.v(27)).toBeCloseTo(5, 1);
    expect(n.v(17)).toBeCloseTo(3.3, 1);
    expect(n.v(5)).toBeGreaterThan(4);
    expect(n.says).toEqual([]);
    // Its own 20 mA, and what D2 gives.
    expect(n.amps).toBeGreaterThan(38);
    expect(n.amps).toBeLessThan(52);
  });

  it('runs from 5 V on its 5V pin too', async () => {
    const n = await nano(27, 5);
    expect(n.v(5)).toBeGreaterThan(4);
    expect(n.says).toEqual([]);
  });

  it('says what’s missing, too little, too much and too hot', async () => {
    // Something else is on, and the Nano isn't.
    expect((await nano(8, 5)).says).toEqual([
      'No power: its USB is unplugged. Plug it in, or wire 7 to 12 V to VIN (pin 30).',
    ]);
    // Nothing is.
    const { doc } = await nano(null, 0);
    const conn = new Connectivity(doc);
    const hints = new Checker(doc, conn).hints(new Simulator().run(doc, conn, new Set(), true));
    expect(hints.map((p) => p.message)).toEqual([
      'The Nano’s USB is unplugged, so nothing gets power. Plug it in, or wire a bench supply to its VIN and GND.',
    ]);
    const low = await nano(30, 5);
    expect(low.says).toHaveLength(1);
    expect(low.says[0]).toMatch(/^Too little on VIN: 5\.0 V, so its 5V pin gets 3\.\d V\. It needs 7 V\.$/);
    expect((await nano(30, 24)).says).toEqual(['Too much on VIN: 24.0 V, limit 20 V.']);
    expect((await nano(30, 12, 25)).says[0]).toMatch(
      /^Its regulator is too hot: 1\.\d W, limit 1 W\. Use less than 12 V/,
    );
  });

  it('says when what’s wired to it is the wrong way round', async () => {
    const says = async (pin: number) => (await nano(pin, 5, undefined, ['-', '+'])).says;
    expect(await says(30)).toEqual(['Supply backwards: VIN (pin 30) is on − and GND (pin 29) is on +.']);
    expect(await says(27)).toEqual(['Supply backwards: 5V (pin 27) is on − and GND (pin 29) is on +.']);
  });

  it('is kept with the circuit', async () => {
    const { doc } = await nano(null, 0);
    const read = readDoc(JSON.parse(JSON.stringify(doc)));
    expect('doc' in read && read.doc.parts[0].unplugged).toBe(true);
  });
});

describe('a Pico with its USB unplugged', () => {
  it('goes on two batteries at VSYS, with 3.3 V on its 3V3 pin all the same', async () => {
    const rig = onPico(
      `from machine import Pin
Pin(5, Pin.OUT).value(1)
print('up')`,
      [{ def: 'resistor', id: 'r', holes: ['a40', 'a45'], value: 1000, to: { a: 'GP5', b: '' } }],
    );
    rig.doc.parts[0].unplugged = true;
    rig.doc.supplies = [{ id: 's', x: -150, z: 0, volts: 3, limit: 1 }];
    // VSYS is pin 39, at column 2 of the far side, and GND pin 38 beside it.
    rig.doc.wires.push(
      { id: 'p', a: { board: 's', hole: '+' }, b: h('a2'), color: 'red' },
      { id: 'm', a: { board: 's', hole: '-' }, b: h('a3'), color: 'black' },
    );
    rig.changed();
    await rig.until('up', 3);
    rig.run(0.01);
    const { now } = rig;
    expect(now.volts(h('a5'))).toBeCloseTo(3.3, 1);
    expect(now.volts(h('b40'))).toBeCloseTo(3.3, 1);
    expect(now.volts(h('a1'))).toBeNaN();
    // 25 mA at 3.3 V is a little more of it at 3 V.
    expect(now.supplies.get('s')!.amps * 1000).toBeGreaterThan(28);
    expect(now.problems.map((p) => p.message)).toEqual([]);
  }, 60_000);
});
