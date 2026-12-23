// What modules are built on (sim/modules/): links between their pins, LEDs of their own, keys, and parts that have
// no supply. Tried with parts made up for it, so it holds whichever parts there are.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Checker } from '../src/engine/check';
import { Connectivity } from '../src/engine/netlist';
import { PARTS, type PartDef } from '../src/engine/parts';
import type { ChipModel } from '../src/engine/sim/chips';
import { MODULE_MODELS } from '../src/engine/sim/modules';
import { ohmmeterVolts } from '../src/engine/sim/simulator';
import { Bench, h } from './helpers/bench';
import { onNano } from './helpers/rig';

const OHMS = 100;
/** Two keys that each join a pin to the common one, and a light. */
const KEYS: ChipModel = {
  family: 'HC',
  vcc: 0,
  gnd: 0,
  passive: true,
  inputs: [],
  outputs: [],
  joins: [
    [1, 2],
    [1, 3],
  ],
  leds: [{ anode: 4, cathode: 1, vf: 2, ohms: 100 }],
  eval: (io) => ['A', 'B'].forEach((key, k) => io.join!(k, io.pressed!(key) ? 1 / OHMS : 0)),
};
/** A changeover contact that moves over when IN goes high, and only then says how much it carries. */
const RELAY: ChipModel = {
  family: 'HC',
  vcc: 1,
  gnd: 2,
  minVcc: 3,
  inputs: [3],
  outputs: [],
  joins: [
    [4, 5],
    [4, 6],
  ],
  rest: (io) => io.join!(1, 20),
  eval(io, s) {
    io.join!(0, io.get(3) ? 20 : 0);
    io.join!(1, io.get(3) ? 0 : 20);
    const on = !!io.get(3);
    s.module = { trouble: () => (on ? { message: 'Clicked over.' } : null) };
  },
};
/** Spins faster the longer it's on: volts in a link that change with time. */
const MOTOR: ChipModel = {
  family: 'HC',
  vcc: 0,
  gnd: 0,
  passive: true,
  inputs: [1, 2],
  outputs: [],
  joins: [[1, 2]],
  clocked: true,
  init: () => ({ module: { speed: 0, at: 0 } }),
  eval(io, s) {
    const m = s.module as { speed: number; at: number };
    m.speed += (io.now - m.at) * 100 * (io.volts(1) - io.volts(2) - m.speed);
    m.at = io.now;
    io.join!(0, 1 / OHMS, m.speed);
    s.wake = io.now + 1e-3;
  },
};
/** A driver that pushes IN's level out through a transistor that loses 1 V, and can't pull. */
const DRIVER: ChipModel = {
  family: 'HC',
  vcc: 1,
  gnd: 2,
  minVcc: 3,
  inputs: [3],
  outputs: [],
  joins: [[1, 4]],
  oneWay: [0],
  eval(io, s) {
    io.join!(0, io.get(3) ? 1 / 10 : 0, 1);
    s.module = { amps: () => io.amps!(0) };
  },
};
/** Notes every change on IN, and when: told of them by whoever drives it, or following it by itself. */
const LISTENER: ChipModel = {
  family: 'HC',
  vcc: 1,
  gnd: 2,
  minVcc: 3,
  inputs: [3],
  outputs: [],
  reads: { mode: 'wire', clock: 3, data: 3, select: 0 },
  init: () => ({ module: { heard: [] } }),
  eval(io, s) {
    if (!io.handed && (io.rose(3) || io.fell(3))) (s.module as Heard).heard.push([io.get(3), io.now]);
  },
  word: (_io, s, level, _channel, _bits, at) => void (s.module as Heard).heard.push([level, at]),
};
interface Heard {
  heard: [level: number, at: number][];
}
const made: Record<string, [ChipModel, Omit<PartDef & { kind: 'module' }, 'kind' | 'id'>]> = {
  'try-keys': [KEYS, { title: 'Keys', subtitle: '', pinNames: ['COM', 'A', 'B', 'LED'] }],
  'try-relay': [RELAY, { title: 'Relay', subtitle: '', pinNames: ['VCC', 'GND', 'IN', 'COM', 'NO', 'NC'] }],
  'try-driver': [DRIVER, { title: 'Driver', subtitle: '', pinNames: ['VCC', 'GND', 'IN', 'OUT'] }],
  'try-motor': [MOTOR, { title: 'Motor', subtitle: '', pinNames: ['+', '−'] }],
  'try-listener': [LISTENER, { title: 'Listener', subtitle: '', pinNames: ['VCC', 'GND', 'IN'] }],
};
const [parts, models] = [PARTS as Record<string, PartDef>, MODULE_MODELS as Record<string, ChipModel>];
beforeAll(() => {
  for (const [id, [model, def]] of Object.entries(made)) {
    parts[id] = { kind: 'module', id, ...def };
    models[id] = model;
  }
});
afterAll(() => {
  for (const id of Object.keys(made)) {
    delete parts[id];
    delete models[id];
  }
});

const run = (b: Bench, pressed: string[] = []) => b.sim.run(b.doc, new Connectivity(b.doc), new Set(pressed), true);

describe('a part with no supply of its own', () => {
  const keys = (): Bench =>
    new Bench()
      .part('k', 'try-keys', ['a20', 'a21', 'a22', 'a23'])
      .toRail('b20', 'T-')
      .part('r', 'resistor', ['b21', 'b30'], { value: 300 })
      .toRail('c30', 'T+');

  it('joins its pins while its keys are pressed, by name', () => {
    const b = keys();
    expect(run(b).volts(h('d21'))).toBeCloseTo(5, 3);
    expect(run(b, ['k:A']).volts(h('d21'))).toBeCloseTo((5 * OHMS) / (OHMS + 300), 3);
    expect(run(b, ['k:B', 'x:A']).volts(h('d21'))).toBeCloseTo(5, 3);
  });

  it('lights its LEDs by what goes through them', () => {
    const b = keys().part('r2', 'resistor', ['b23', 'b31'], { value: 200 }).toRail('c31', 'T+');
    expect(run(b).segments.get('k')![0].current).toBeCloseTo(3 / 300, 4);
  });

  it('is measured with the power off', () => {
    const b = keys();
    b.doc.meters = [{ id: 'm', x: 0, z: 0, mode: 'ohms' } as never];
    b.doc.wires.push({ id: 'm1', a: { board: 'm', hole: 'V' }, b: h('e21'), color: 'red' });
    b.doc.wires.push({ id: 'm2', a: { board: 'm', hole: 'COM' }, b: h('e20'), color: 'red' });
    const ohms = (pressed: string[]): number =>
      ohmmeterVolts(b.doc, new Connectivity(b.doc), 'm', { volts: 1, ohms: 100 }, new Set(pressed));
    expect(ohms([])).toBeGreaterThan(0.99);
    expect(ohms(['k:A'])).toBeCloseTo(OHMS / (OHMS + 100), 3);
  });

  it('can have volts of its own that change as time goes on', () => {
    const b = new Bench().part('m', 'try-motor', ['a20', 'a21']).toRail('b20', 'T+');
    b.part('r', 'resistor', ['b21', 'b30'], { value: OHMS }).toRail('c30', 'T-');
    run(b);
    b.sim.advance(1e-4);
    const early = b.sim.snapshot().volts(h('d21'))!;
    b.sim.advance(0.2);
    expect(early).toBeGreaterThan(2);
    expect(b.sim.snapshot().volts(h('d21'))!).toBeLessThan(0.1);
  });
});

describe('a link that carries current one way', () => {
  it('gives its volts less what it loses, and nothing backwards', () => {
    const b = new Bench().part('d', 'try-driver', ['a20', 'a21', 'a22', 'a23']);
    b.toRail('b20', 'T+').toRail('b21', 'T-').part('r', 'resistor', ['b23', 'b33'], { value: 90 });
    b.toRail('c33', 'T-').wire('b22', 'c20');
    const r = run(b);
    expect(r.volts(h('d23'))).toBeCloseTo(5 - 1 - 0.4, 6);
    expect((r.modules.get('d') as { amps(): number }).amps()).toBeCloseTo(0.04, 6);
    // Held up to 5 V from outside, it lets nothing back.
    b.doc.wires = b.doc.wires.filter((w) => w.a.hole !== 'c33');
    b.toRail('c33', 'T+', 40);
    expect(run(b).volts(h('d23'))).toBeCloseTo(5, 6);
    b.doc.wires = b.doc.wires.filter((w) => w.a.hole !== 'c33' && w.a.hole !== 'b22');
    b.toRail('c33', 'T-', 50);
    expect(run(b).volts(h('d23'))).toBeCloseTo(0, 6);
  });
});

describe('contacts moved by a chip', () => {
  it('rest where they do without power, and move over with it', () => {
    const b = new Bench().part('y', 'try-relay', ['a20', 'a21', 'a22', 'a23', 'a24', 'a25']);
    b.toRail('b23', 'T+').part('r1', 'resistor', ['b24', 'b34'], { value: 1000 }).toRail('c34', 'T-');
    b.part('r2', 'resistor', ['b25', 'b36'], { value: 1000 }).toRail('c36', 'T-');
    const out = (): number[] => [h('d24'), h('d25')].map((at) => Math.round(run(b).volts(at)!));
    expect(out()).toEqual([0, 5]);
    b.toRail('b20', 'T+').toRail('b21', 'T-').wire('b22', 'e21');
    expect(out()).toEqual([0, 5]);
    b.doc.wires.pop();
    b.wire('b22', 'e20');
    expect(out()).toEqual([5, 0]);
    expect(run(b).problems.map((p) => p.message)).toContain('Clicked over.');
    // What goes through a contact isn't lost on the hints.
    expect(new Checker(b.doc, new Connectivity(b.doc)).hints(run(b))).toEqual([]);
  });
});

describe('a part that reads a wire by its pulses', () => {
  it('hears the same at the same moments whether somebody’s watching the wire or not', async () => {
    const heard = async (watched: boolean, resistor: boolean): Promise<Heard['heard']> => {
      const rig = await onNano(
        `void setup() {
          Serial.begin(115200);
          pinMode(6, OUTPUT); pinMode(7, OUTPUT);
          for (byte i = 0; i < 20; i++) { digitalWrite(6, HIGH); if (i & 1) digitalWrite(7, HIGH); PORTD = 0; }
          tone(6, 5000); delay(3); noTone(6); digitalWrite(6, LOW);
          Serial.println("done");
        }
        void loop() {}`,
        [
          { def: 'try-listener', to: { VCC: '5V', GND: 'GND', IN: resistor ? 'c50' : 'D6' } },
          ...(resistor ? [{ def: 'resistor', holes: ['b50', 'b55'], value: 470, to: { a: '', b: 'D6' } }] : []),
        ],
      );
      if (watched) rig.sim.lookAt([h('b36')]);
      await rig.until('done');
      // Both of its ways end low.
      expect(rig.now.volts(h('b36'))).toBeCloseTo(0, 3);
      return rig.module<Heard>('try-listener').heard;
    };
    const [followed, told, through] = [await heard(true, false), await heard(false, false), await heard(false, true)];
    expect(followed.length).toBeGreaterThan(60);
    for (const other of [told, through]) {
      expect(other.map(([level]) => level)).toEqual(followed.map(([level]) => level));
      other.forEach(([, at], i) => expect(Math.abs(at - followed[i][1])).toBeLessThan(2e-9));
    }
  }, 30_000);
});
