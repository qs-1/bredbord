import { describe, expect, it, vi } from 'vitest';
import { createDoc, type CircuitDoc, type PartDoc } from '../src/engine/circuit';
import { Connectivity } from '../src/engine/netlist';
import { electricalKey, Simulator } from '../src/engine/sim/simulator';
import { EXAMPLES } from '../src/app/example';
import { helloWorldDoc } from '../src/app/examples/make/hello-world';
import { Bench, h, pinHole, rail, railNear, sameStrip } from './helpers/bench';
import { firmware } from './helpers/sketch';

/**
 * Runs a circuit twice side by side, one of them put together again every `every` seconds, as an edit that has
 * nothing to do with it or a press of a loose button does. Whatever `read` says has to come out the same.
 */
function sideBySide(
  doc: CircuitDoc,
  read: (sim: Simulator) => unknown,
  { seconds, every }: { seconds: number; every: number },
): void {
  const alone = new Simulator();
  const edited = new Simulator();
  const other = structuredClone(doc);
  for (const [sim, d] of [
    [alone, doc],
    [edited, other],
  ] as const)
    sim.update(d, new Connectivity(d), new Set(), true);
  for (let n = 1; n * every <= seconds + 1e-9; n++) {
    alone.advance(every);
    edited.advance(every);
    // A loose button is pressed and let go, and a wire put across two empty columns and taken out.
    other.wires.push({ id: 'spare', a: h('a61'), b: h('a63'), color: 'blue' });
    edited.update(other, new Connectivity(other), new Set(['loose']), true);
    other.wires.pop();
    edited.update(other, new Connectivity(other), new Set(), true);
    expect(read(edited), `after ${(n * every).toFixed(3)} s`).toEqual(read(alone));
  }
}

/** The holes left in a chip pin's strip after the first (`sameStrip`), counting from 1. */
const more = (hole: string, n: number): string => `${(hole[0] === 'a' ? 'abcd' : 'jihg')[n]}${hole.slice(1)}`;

const looseButton: PartDoc = { id: 'loose', def: 'button', pins: ['e58', 'f58', 'e60', 'f60'].map(h) };

describe('an edit that has nothing to do with it', () => {
  /** A Nano in column 1 up with a button to ground on D2, nothing else. */
  const nano = async (sketch: string): Promise<CircuitDoc> => {
    const doc = createDoc();
    const pins = Array.from({ length: 30 }, (_, i) => h(`a${i + 1}`));
    doc.parts.push({ id: 'nano', def: 'nano', pins, firmware: await firmware(sketch) }, structuredClone(looseButton));
    return doc;
  };

  it('leaves a Nano running, counting no presses of a button nobody pressed', async () => {
    const doc = await nano(`volatile int n;
      void setup() { Serial.begin(115200); pinMode(2, INPUT_PULLUP); pinMode(3, INPUT_PULLUP);
        attachInterrupt(digitalPinToInterrupt(2), [] { n++; }, FALLING); }
      void loop() { delay(10); Serial.print(millis()); Serial.print(' '); Serial.println(n); }`);
    sideBySide(doc, (sim) => sim.snapshot().mcus.get('nano')!.serial, { seconds: 0.2, every: 0.0137 });
    const sim = new Simulator();
    sim.update(doc, new Connectivity(doc), new Set(), true);
    sim.advance(0.1);
    sim.update(doc, new Connectivity(doc), new Set(['loose']), true);
    sim.advance(0.1);
    const lines = sim.snapshot().mcus.get('nano')!.serial.trim().split('\r\n');
    expect(lines.length).toBeGreaterThan(15);
    // Started once, and never interrupted.
    expect(Number(lines.at(-1)!.split(' ')[0])).toBeGreaterThan(150);
    expect(lines.every((l) => l.endsWith(' 0'))).toBe(true);
  }, 60_000);

  it('leaves a 6502 on the clock cycle it was on', () => {
    const doc = helloWorldDoc();
    doc.parts.push({ ...structuredClone(looseButton), pins: looseButton.pins.map((p) => ({ ...p, board: 'none' })) });
    const cpu = doc.parts.find((p) => p.def === 'W65C02S')!;
    // It wakes up with whatever in its registers: the same in both here.
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    sideBySide(
      doc,
      (sim) => {
        const { a, x, y, p, pc } = sim.cpuOf(cpu)! as unknown as Record<string, number>;
        return [a, x, y, p, pc, sim.busOf(cpu)?.length, sim.busOf(cpu)?.at(-1)?.addr];
      },
      { seconds: 0.4, every: 0.0371 },
    );
    vi.restoreAllMocks();
  });

  it.each(['4-bit counter', '555 clock'])('leaves the %s counting and its capacitors charging', (title) => {
    const doc = EXAMPLES.find((e) => e.title === title)!.make() as CircuitDoc;
    const chips = doc.parts.filter((p) => /^74|^NE/.test(p.def));
    sideBySide(
      doc,
      (sim) => {
        const r = sim.snapshot();
        return [
          ...chips.map((c) => c.pins.map((pin) => (r.volts(pin) ?? NaN).toFixed(3))),
          ...[...r.capacitors.values()].map((v) => v.toFixed(4)),
        ];
      },
      { seconds: 3, every: 0.171 },
    );
  });

  it('leaves a 555 timing on a bench supply that is down at its current limit', () => {
    // 12 V set, but 50 Ω across it at 100 mA leaves 5 V. At 12 V the capacitor would be under a third of the supply.
    const b = new Bench(false).chip('t', 'NE555', 20);
    const at = (pin: number): string => sameStrip(pinHole('NE555', 20, pin));
    b.toRail(at(4), 'B+', 20).wire(at(2), at(6));
    b.part('r1', 'resistor', [more(at(8), 1), at(7)], { value: 1000 });
    b.part('r2', 'resistor', [more(at(7), 1), more(at(6), 1)], { value: 10000 });
    b.part('c', 'cap-ceramic', [more(at(6), 2), railNear('T-', 40)], { value: 10e-6 });
    b.part('load', 'resistor', ['T+50', 'T-50'], { value: 50 });
    b.wire('T+49', 'B+49').wire('T-49', 'B-49');
    b.doc.parts = b.doc.parts.filter((p) => p.def !== 'power').concat(looseButton);
    b.doc.supplies = [{ id: 's1', x: -150, z: 0, volts: 12, limit: 0.1 }];
    b.doc.wires.push({ id: 'ws1', a: { board: 's1', hole: '+' }, b: h('T+3'), color: 'red' });
    b.doc.wires.push({ id: 'ws2', a: { board: 's1', hole: '-' }, b: h('T-3'), color: 'black' });
    sideBySide(b.doc, (sim) => (sim.snapshot().volts(h(at(3))) ?? NaN) > 1.5, {
      seconds: 0.5,
      every: 0.0171,
    });
  });

  it('is known by what the simulator reads: names, notes, colours and places are nothing to it', () => {
    const make = (): CircuitDoc => {
      const { doc } = new Bench()
        .chip('u', '74LS00', 20)
        .part('led', 'led-red', ['a10', 'a11'])
        .part('r', 'resistor', ['b11', 'b14'], { value: 470 })
        .part('rv', 'pot', ['a40', 'a41', 'a42'], { value: 10000, state: 500 })
        .part('nano', 'nano', [], { state: 2 })
        .wire('a14', rail('T-', 14));
      doc.supplies = [{ id: 's1', x: 0, z: 0, volts: 5, limit: 1 }];
      doc.meters = [{ id: 'm1', x: 0, z: 0, mode: 'dcv' }];
      doc.scopes = [{ id: 'o1', x: 0, z: 0, timebase: 0.1, voltsPerDiv: 2 }];
      return doc;
    };
    const was = electricalKey(make());
    const after = (change: (doc: CircuitDoc) => void): string => {
      const doc = make();
      change(doc);
      return electricalKey(doc);
    };
    const part = (doc: CircuitDoc, id: string): PartDoc => doc.parts.find((p) => p.id === id)!;
    const same: ((doc: CircuitDoc) => void)[] = [
      (d) => (d.name = 'Counter'),
      (d) => (d.notes = [{ id: 'n', at: h('a10'), text: 'Clock' }]),
      (d) => (d.probes = [{ id: 'p', at: h('a10'), break: 'rise' }]),
      (d) => (d.wires[0].color = 'green'),
      (d) => (d.wires[0].points = [{ x: 1, z: 2 }]),
      (d) => (d.boards[0].x = 30),
      (d) => (d.supplies![0].z = 30),
      (d) => (d.meters![0].mode = 'ohm' as never),
      (d) => Object.assign(d.scopes![0], { timebase: 1, voltsPerDiv: 10, wide1: true, flip2: true, off1: true }),
      (d) => (d.scopes![0].trigger = { source: 'CH2', edge: 'fall', mode: 'auto' }),
      (d) => (d.scopes![0].fft = { source: 'CH2', top: 1000 }),
      (d) => (part(d, 'led').value = 3),
      (d) => (part(d, 'nano').source = 'void loop() {}'),
    ];
    for (const change of same) expect(after(change), String(change)).toBe(was);
    const electrical: ((doc: CircuitDoc) => void)[] = [
      (d) => d.wires.pop(),
      (d) => (d.wires[0].a = h('a63')),
      // It has more sockets.
      (d) => (d.scopes![0].channels = 4),
      (d) => d.parts.pop(),
      (d) => (part(d, 'led').pins = [h('a11'), h('a10')]),
      (d) => (part(d, 'led').def = 'led-blue'),
      (d) => (part(d, 'r').value = 1000),
      (d) => (part(d, 'rv').state = 501),
      (d) => (part(d, 'pwr').state = 0),
      (d) => (part(d, 'nano').state = 0),
      (d) => (part(d, 'nano').firmware = 'AAAA'),
      (d) => (part(d, 'nano').data = 'AAAA'),
      (d) => (part(d, 'nano').eeprom = 'AAAA'),
      (d) => (part(d, 'u').initialMemory = 'AAAA'),
      (d) => (d.supplies![0].volts = 9),
      (d) => (d.supplies![0].limit = 2),
      (d) => (d.supplies![0].off = true),
      (d) => (d.boards[0].type = 'bb830-split'),
      (d) => (d.meters = []),
      (d) => (d.scopes = [{ id: 'o', x: 0, z: 0, timebase: 1, voltsPerDiv: 1 }]),
    ];
    for (const change of electrical) expect(after(change), String(change)).not.toBe(was);
  });
});

describe('low supplies', () => {
  /** A bench with both sides of the power module at 3.3 V. */
  const low = (): Bench => {
    const b = new Bench();
    b.doc.parts[0].state = 1 | (2 << 1) | (2 << 3);
    return b;
  };
  const said = (b: Bench): string[] => b.run().problems.map((p) => p.message);

  it('runs a 74HC595 and a W65C02S from 3.3 V, their inputs switching at half of it', () => {
    const b = low().chip('hc', '74HC595', 10).chip('cpu', 'W65C02S', 30);
    const r = b.run();
    expect(r.chips.get('hc')!.powered).toBe(true);
    expect(r.chips.get('cpu')!.powered).toBe(true);
    // A divider puts 2 V on SER (pin 14) as a bit is clocked in: high from a 3.3 V supply, low from a 5 V one.
    for (const [side, full, level] of [
      [low(), 3.3, 1],
      [new Bench(), 5, 0],
    ] as const) {
      const at = (pin: number): string => sameStrip(pinHole('74HC595', 10, pin));
      side.chip('hc', '74HC595', 10);
      side.part('up', 'resistor', [at(14), 'a50'], { value: 1000 * (full / 2 - 1) });
      side.toRail('b50', 'T+', 50);
      side.part('down', 'resistor', [more(at(14), 1), 'a52'], { value: 1000 }).toRail('b52', 'T-', 52);
      side.toRail(at(13), 'B-', 35).toRail(at(10), 'B+', 35);
      for (const pin of [11, 12])
        for (const to of ['B-', 'B+'] as const) {
          side.toRail(at(pin), to, 40).run();
          if (to === 'B-') side.doc.wires.pop();
        }
      expect(side.v(at(14))).toBeCloseTo(2, 2);
      expect(side.v(at(15)) > full / 2 ? 1 : 0, `${full} V`).toBe(level);
    }
  });

  it('says a 74LS chip at 3.3 V has too little, not none', () => {
    expect(said(low().chip('u', '74LS00', 20))).toEqual(['Supply too low: 3.3 V, needs 4.75 V.']);
    expect(said(low().chip('u', 'NE555', 20))).toEqual(['Supply too low: 3.3 V, needs 4.5 V.']);
    expect(said(new Bench().chip('u', '74LS00', 20, false))).toEqual(['No power. VCC is pin 14, GND is pin 7.']);
  });

  it('says so when a chip is in the wrong way round', () => {
    const b = new Bench().chip('u', '74LS00', 20);
    const chip = b.doc.parts.find((p) => p.id === 'u')!;
    chip.pins = chip.pins.map((_, i) => chip.pins[(i + 7) % 14]);
    expect(said(b)).toEqual(['Supply backwards: VCC (pin 14) is on − and GND (pin 7) is on +.']);
  });

  it('goes off as its own supply runs down, not as a 5 V chip’s would', () => {
    // A switch lets go of the chip's VCC, which runs down with a capacitor and a resistor across it.
    const b = new Bench().chip('hc', '74HC595', 20, false);
    const [vcc, gnd] = [16, 8].map((pin) => sameStrip(pinHole('74HC595', 20, pin)));
    b.part('s', 'slide-switch', ['a50', 'a51', 'a52'], { state: 1 }).toRail('b52', 'T+', 54);
    b.wire('b51', vcc).toRail(gnd, 'B-', 20);
    b.part('c', 'cap-electrolytic', ['c51', railNear('T-', 40)], { value: 1e-3 });
    b.part('r', 'resistor', ['d51', railNear('T-', 46)], { value: 1000 });
    b.run();
    b.sim.advance(0.1);
    expect(b.v(vcc)).toBeCloseTo(5, 1);
    b.doc.parts.find((p) => p.id === 's')!.state = 0;
    b.run();
    for (let n = 0; n < 3000 && b.sim.snapshot().chips.get('hc')!.powered; n++) b.sim.advance(0.001);
    expect(b.v(vcc)).toBeGreaterThan(1.98);
    expect(b.v(vcc)).toBeLessThan(2.001);
  });
});

describe('counting edges', () => {
  it('counts a TTL output that an LED holds down to 1.8 V', () => {
    // A Schmitt inverter makes the clock; another of its gates lights a red LED with no resistor, as people often do.
    const b = new Bench().chip('u', '74LS14', 20);
    const [osc, clock, input, out] = [1, 2, 3, 4].map((pin) => sameStrip(pinHole('74LS14', 20, pin)));
    b.part('r', 'resistor', [more(osc, 1), more(clock, 1)], { value: 330 });
    b.part('c', 'cap-ceramic', [osc, railNear('B-', 45)], { value: 1e-6 });
    b.wire(clock, input);
    b.part('led', 'led-red', [out, railNear('B-', 50)]);
    b.run();
    let most = 0;
    for (let n = 0; n < 1000; n++) {
      b.sim.advance(5e-5);
      most = Math.max(most, b.v(out));
    }
    expect(most).toBeGreaterThan(1.7);
    expect(most).toBeLessThan(1.9);
    const rises = (hole: string): number => b.sim.edges(b.sim.netOf(h(hole))).rises;
    expect(rises(clock)).toBeGreaterThan(20);
    expect(Math.abs(rises(out) - rises(clock))).toBeLessThanOrEqual(1);
  });

  it('counts a timing capacitor’s swings, but not an output sagging as its load changes', () => {
    // The capacitor goes between 1.67 and 3.33 V: it's switching, though it never gets down to a logic low.
    const b = new Bench().chip('t', 'NE555', 20);
    const at = (pin: number): string => sameStrip(pinHole('NE555', 20, pin));
    b.toRail(at(4), 'B+', 20).wire(at(2), at(6));
    b.part('r1', 'resistor', [more(at(8), 1), at(7)], { value: 1000 });
    b.part('r2', 'resistor', [more(at(7), 1), more(at(6), 1)], { value: 10000 });
    b.part('c', 'cap-ceramic', [more(at(6), 2), railNear('T-', 40)], { value: 1e-6 });
    b.run();
    b.sim.advance(0.2);
    const rises = (hole: string): number => b.sim.edges(b.sim.netOf(h(hole))).rises;
    expect(rises(at(3))).toBeGreaterThan(8);
    expect(Math.abs(rises(at(6)) - rises(at(3)))).toBeLessThanOrEqual(1);
    // A resistor from 5 V, loaded by the 555's output through another as it goes low: 5 V down to 3.4 V and back.
    b.part('pull', 'resistor', ['a50', railNear('T+', 50)], { value: 1000 });
    b.part('load', 'resistor', ['b50', more(at(3), 1)], { value: 2200 });
    b.run();
    b.sim.advance(0.2);
    expect(rises(at(3))).toBeGreaterThan(8);
    expect(rises('a50')).toBe(0);
  });
});
