// The Arduino Uno: a Nano's chip on a board that lies on the desk, with sockets for wires.

import { describe, expect, it } from 'vitest';
import { boardSpec, holeOnDesk, specOf } from '../src/engine/breadboard';
import { Checker } from '../src/engine/check';
import { createDoc, occupancy, type CircuitDoc, type HoleRef, type PartDoc } from '../src/engine/circuit';
import { roleAt } from '../src/engine/decode';
import { addUno, boardOfPart, partOfBoard, unoPins } from '../src/engine/desk-boards';
import { readDoc } from '../src/engine/document';
import { mergeInto } from '../src/engine/merge';
import { Connectivity } from '../src/engine/netlist';
import { UNO_PIN_NAMES } from '../src/engine/parts';
import { drawSchematic } from '../src/engine/schematic/schematic';
import { BLINK } from '../src/engine/sim/nano';
import { Simulator } from '../src/engine/sim/simulator';
import { UNO_SOCKETS } from '../src/engine/uno';
import { h } from './helpers/bench';
import { compileSketch, firmware } from './helpers/sketch';

const LED = 'void setup() { pinMode(13, OUTPUT); digitalWrite(13, HIGH); } void loop() {}';

/** A breadboard, and an Uno beside it with a wire for each pair: a socket of the Uno's to one more or to a breadboard's hole. */
function desk(
  wires: [string, string][] = [],
  more: Partial<PartDoc> = {},
): { doc: CircuitDoc; at(name: string): HoleRef } {
  const doc = createDoc();
  const { board } = addUno(doc, { type: 'uno', x: -130, z: 0 }, { state: BLINK, ...more });
  const sockets = new Set(UNO_SOCKETS.map((s) => s.hole));
  const at = (name: string): HoleRef => (sockets.has(name) ? { board, hole: name } : h(name));
  wires.forEach(([a, b], i) => doc.wires.push({ id: `w${i}`, a: at(a), b: at(b), color: 'blue' }));
  return { doc, at };
}

/** That desk with the power on, `also` having put more on it. */
function on(wires: [string, string][] = [], more: Partial<PartDoc> = {}, also?: (doc: CircuitDoc) => void) {
  const { doc, at } = desk(wires, more);
  also?.(doc);
  const uno = doc.parts.find((p) => p.def === 'uno')!;
  const conn = new Connectivity(doc);
  const sim = new Simulator();
  sim.run(doc, conn, new Set(), true);
  const read = () => sim.snapshot();
  return {
    doc,
    sim,
    at,
    id: uno.id,
    run(seconds: number) {
      sim.advance(seconds);
      return read();
    },
    volts: (name: string) => read().volts(at(name)) ?? NaN,
    serial: () => read().mcus.get(uno.id)?.serial ?? '',
    says: () =>
      read()
        .problems.filter((p) => p.partId === uno.id)
        .map((p) => p.message),
    rises: (name: string): number => sim.edges(sim.netOf(at(name))).rises,
  };
}

describe('an Uno’s sockets', () => {
  it('are where the drawing has them, in their order, with the odd gap by D7', () => {
    const spec = boardSpec('uno');
    const row = (z: number) => spec.holes.filter((o) => Math.sign(o.z) === z).sort((a, b) => a.x - b.x);
    expect(
      row(-1)
        .map((o) => o.name)
        .join(' '),
    ).toBe('SCL SDA AREF GND3 D13 D12 D11 D10 D9 D8 D7 D6 D5 D4 D3 D2 D1 D0');
    expect(
      row(1)
        .map((o) => o.name)
        .join(' '),
    ).toBe('NC IOREF RESET 3V3 5V GND1 GND2 VIN A0 A1 A2 A3 A4 A5');
    const apart = (a: string, b: string): number => spec.hole(b)!.x - spec.hole(a)!.x;
    expect(apart('D9', 'D8')).toBeCloseTo(2.54, 6);
    expect(apart('D8', 'D7')).toBeCloseTo(4.064, 6);
    expect(apart('VIN', 'A0')).toBeCloseTo(5.08, 6);
    // A shield's two rows are 1.9 inches apart, and D0 is above A5.
    expect(spec.hole('A5')!.z - spec.hole('D0')!.z).toBeCloseTo(48.26, 6);
    expect(apart('D0', 'A5')).toBeCloseTo(0, 6);
    expect(UNO_PIN_NAMES).toHaveLength(32);
    for (const o of spec.holes) {
      expect(Math.abs(o.x)).toBeLessThan(spec.length / 2);
      expect(Math.abs(o.z)).toBeLessThan(spec.width / 2);
    }
  });

  it('turn with it, a quarter at a time', () => {
    const start = holeOnDesk({ type: 'uno', x: 10, z: 20 }, 'D13')!;
    const right = holeOnDesk({ type: 'uno-v', x: 10, z: 20 }, 'D13')!;
    const half = holeOnDesk({ type: 'uno', turned: true, x: 10, z: 20 }, 'D13')!;
    // Clockwise seen from above: what was at the back is at the right.
    expect(start.z).toBeLessThan(20);
    expect(right.x - 10).toBeCloseTo(-(start.z - 20), 6);
    expect(right.z - 20).toBeCloseTo(start.x - 10, 6);
    expect(half.x - 10).toBeCloseTo(-(start.x - 10), 6);
    expect([boardSpec('uno-v').length, boardSpec('uno-v').width]).toEqual([
      boardSpec('uno').width,
      boardSpec('uno').length,
    ]);
    for (const type of ['uno', 'uno-v'] as const)
      for (const turned of [undefined, true] as const) {
        const spec = specOf({ type, turned });
        for (const o of spec.holes) expect(spec.nearestHole(o.x + 0.5, o.z - 0.5)?.name).toBe(o.name);
      }
  });

  it('are free for wires, and joined as they are on the board', () => {
    const { doc, at } = desk();
    expect(occupancy(doc).size).toBe(0);
    const conn = new Connectivity(doc);
    for (const [a, b] of [
      ['SDA', 'A4'],
      ['SCL', 'A5'],
      ['GND1', 'GND2'],
      ['GND1', 'GND3'],
      ['IOREF', '5V'],
    ])
      expect(conn.connected(at(a), at(b)), `${a} ${b}`).toBe(true);
    for (const [a, b] of [
      ['NC', 'IOREF'],
      ['3V3', '5V'],
      ['D13', 'GND3'],
      ['VIN', '5V'],
      ['AREF', '5V'],
    ])
      expect(conn.connected(at(a), at(b)), `${a} ${b}`).toBe(false);
  });
});

describe('an Uno running', () => {
  it('blinks its L light to begin with, a second at a time', () => {
    const n = on();
    const lit = (seconds: number): boolean => n.run(seconds).mcus.get(n.id)!.led;
    expect([lit(0.2), lit(0.5), lit(1), lit(1)]).toEqual([false, true, false, true]);
  });

  it('lights an LED on a breadboard through its wires', async () => {
    const n = on(
      [
        ['D13', 'a1'],
        ['a10', 'GND3'],
      ],
      { firmware: await firmware(LED) },
      (doc) => {
        doc.parts.push({ id: 'r', def: 'resistor', pins: [h('b1'), h('b5')], value: 220 });
        doc.parts.push({ id: 'led', def: 'led-red', pins: [h('c5'), h('c10')] });
      },
    );
    const r = n.run(0.1);
    expect(r.leds.get('led')!.current).toBeGreaterThan(0.01);
    expect(r.mcus.get(n.id)!.led).toBe(true);
    expect(r.problems).toEqual([]);
  }, 60_000);

  it('reads voltages, writes serial and has PWM on its pins', async () => {
    const n = on(
      [
        ['5V', 'a1'],
        ['GND1', 'a3'],
        ['A0', 'a2'],
        ['D9', 'D2'],
      ],
      {
        firmware: await firmware(`void setup() { Serial.begin(115200); analogWrite(9, 64); }
          void loop() { Serial.println(analogRead(A0)); Serial.println(pulseIn(2, HIGH)); delay(1000); }`),
      },
      (doc) =>
        void doc.parts.push({ id: 'pot', def: 'pot', pins: ['b1', 'b2', 'b3'].map(h), value: 10_000, state: 250 }),
    );
    n.run(0.1);
    const [read, pulse] = n.serial().split('\r\n').map(Number);
    expect(Math.min(Math.abs(read - 256), Math.abs(read - 768))).toBeLessThan(12);
    expect(Math.abs(pulse - 64 * 2 * 4)).toBeLessThan(10);
  }, 60_000);

  it('hears one of its pins on another when they’re wired together, with nothing else there', async () => {
    const code = await firmware(`volatile int n; void count() { n++; }
      void setup() { Serial.begin(115200); attachInterrupt(0, count, RISING); analogWrite(9, 128);
        delay(100); int got = n; Serial.println(got); }
      void loop() {}`);
    const n = on([['D9', 'D2']], { firmware: code });
    n.run(0.2);
    expect(Math.abs(Number(n.serial()) - 49)).toBeLessThan(3);
    expect(n.sim.edges(n.sim.netOf(n.at('D2'))).rises).toBeGreaterThan(90);
    const { nets } = drawSchematic(n.doc, { refOf: (id) => id, title: '', date: '' });
    expect(
      nets
        .find((net) => net.pins.length > 1)
        ?.pins.map((p) => UNO_PIN_NAMES[p.pin])
        .sort(),
    ).toEqual(['D2', 'D9']);
  }, 60_000);

  it('goes by what’s on AREF when a program asks it to', async () => {
    const code = await firmware(`void setup() { Serial.begin(115200); analogReference(EXTERNAL); analogRead(A0);
        Serial.println(analogRead(A0)); analogReference(DEFAULT); analogRead(A0); Serial.println(analogRead(A0)); }
      void loop() {}`);
    const n = on(
      [
        ['3V3', 'a1'],
        ['AREF', 'b1'],
        ['A0', 'c1'],
      ],
      { firmware: code },
    );
    n.run(0.1);
    const [external, usual] = n.serial().split('\r\n').map(Number);
    expect(external).toBeGreaterThan(1015);
    expect(Math.abs(usual - (3.3 / 5) * 1024)).toBeLessThan(4);
  }, 60_000);

  it('is an Uno to a sketch that asks which board it’s on', async () => {
    const asks = `#if defined(ARDUINO_AVR_UNO) && NUM_ANALOG_INPUTS == 6
      #elif defined(ARDUINO_AVR_NANO) && NUM_ANALOG_INPUTS == 8
      #error "a Nano"
      #endif
      void setup() {} void loop() {}`;
    expect((await compileSketch(asks, 'UNO')).diagnostics).toEqual([]);
    expect((await compileSketch(asks)).diagnostics.map((d) => d.text)).toEqual(['#error "a Nano"']);
  }, 60_000);

  it('talks I2C on SDA and SCL as on A4 and A5, to an address that answers', async () => {
    const code = await firmware(`#include <Wire.h>
      void setup() { Serial.begin(115200); Wire.begin();
        for (int a = 8; a < 120; a++) { Wire.beginTransmission(a); if (!Wire.endTransmission()) Serial.println(a); } }
      void loop() {}`);
    for (const [sda, scl] of [
      ['SDA', 'SCL'],
      ['A4', 'A5'],
    ]) {
      const n = on(
        [
          ['5V', 'a3'],
          ['GND2', 'a4'],
          [sda, 'a2'],
          [scl, 'a1'],
        ],
        { firmware: code },
        (doc) => {
          doc.parts.push({ id: 'lcd', def: 'lcd-1602-i2c', pins: ['b4', 'b3', 'b2', 'b1'].map(h) });
        },
      );
      n.run(0.3);
      expect(n.serial(), sda).toBe('39\r\n');
    }
  }, 60_000);

  it('starts over when its reset is held low, and reads nothing on the inputs it hasn’t got', async () => {
    const held = on([['RESET', 'GND1']], { firmware: await firmware(LED) });
    expect(held.run(0.1).mcus.get(held.id)?.led ?? false).toBe(false);
    const n = on([], {
      firmware: await firmware(`void setup() { Serial.begin(115200); Serial.println(analogRead(6) >= 0); }
        void loop() {}`),
    });
    n.run(0.05);
    expect(n.serial()).toBe('1\r\n');
    n.sim.restart(n.id);
    n.run(0.05);
    expect(n.serial()).toBe('1\r\n');
  }, 60_000);

  it('runs a Nano’s program as it is', async () => {
    const code = await firmware(LED);
    const doc = createDoc();
    doc.parts.push({
      id: 'n',
      def: 'nano',
      pins: Array.from({ length: 30 }, (_, i) => h(`a${i + 1}`)),
      firmware: code,
    });
    addUno(doc, { type: 'uno', x: 0, z: 90 }, { firmware: code });
    const sim = new Simulator();
    sim.run(doc, new Connectivity(doc), new Set(), true);
    sim.advance(0.1);
    expect([...sim.snapshot().mcus.values()].map((m) => m.led)).toEqual([true, true]);
  }, 60_000);
});

describe('an Uno’s pins, by its maker’s schematic and its chip’s datasheet', () => {
  const quiet = 'void setup() {} void loop() {}';
  /** With so many ohms from a socket to GND. */
  const down = async (name: string, ohms: number, code = quiet) => {
    const n = on(
      [
        [name, 'a1'],
        ['GND1', 'a5'],
      ],
      { firmware: await firmware(code) },
      (doc) => void doc.parts.push({ id: 'r', def: 'resistor', pins: [h('b1'), h('b5')], value: ohms }),
    );
    n.run(0.05);
    return n;
  };

  it('has RX held up through 1 kΩ by its USB chip, and RESET through 10 kΩ', async () => {
    expect((await down('D0', 1000)).volts('D0')).toBeCloseTo(2.5, 2);
    // The chip has a weak one on RESET as well.
    expect((await down('RESET', 10_000)).volts('RESET')).toBeCloseTo(2.8, 1);
    const alone = on([], { firmware: await firmware(quiet) });
    alone.run(0.01);
    expect(alone.volts('D0')).toBeCloseTo(5, 3);
  }, 60_000);

  it('has L behind a buffer, so that D13 reads as any other pin', async () => {
    const n = on([], {
      firmware: await firmware(`void setup() { Serial.begin(115200); pinMode(13, INPUT_PULLUP); delay(1);
        Serial.println(digitalRead(13)); } void loop() {}`),
    });
    expect(n.run(0.05).mcus.get(n.id)!.led).toBe(true);
    expect(n.volts('D13')).toBeCloseTo(5, 3);
    expect(n.serial()).toBe('1\r\n');
  }, 60_000);

  it('has PWM on six of them, twice as fast on D5 and D6', async () => {
    const pins = [3, 5, 6, 9, 10, 11];
    const n = on(
      pins.map((p, i) => [`D${p}`, `a${i + 1}`]),
      {
        firmware: await firmware(
          `void setup() { ${pins.map((p) => `analogWrite(${p}, 128);`).join(' ')} } void loop() {}`,
        ),
      },
    );
    n.run(0.1);
    const before = pins.map((p) => n.rises(`D${p}`));
    n.run(1);
    pins.forEach((p, i) => {
      const hz = n.rises(`D${p}`) - before[i];
      expect(Math.abs(hz - (p === 5 || p === 6 ? 976.6 : 490.2)), `D${p}: ${hz}`).toBeLessThan(2);
    });
  }, 60_000);

  it('lights RX for what’s typed and TX for what it says, and neither with its USB out', async () => {
    const code = await firmware(`void setup() { Serial.begin(115200); }
      void loop() { while (Serial.available()) Serial.write(Serial.read()); }`);
    const lights = (more: Partial<PartDoc>): boolean[][] => {
      const n = on([], { firmware: code, ...more });
      const now = (seconds: number): boolean[] => {
        const { tx, rx } = n.run(seconds).mcus.get(n.id)!;
        return [tx, rx];
      };
      const before = now(0.1);
      n.sim.type(n.id, 'a');
      return [before, now(0.01), now(0.1)];
    };
    const off = [false, false];
    expect(lights({})).toEqual([off, [true, true], off]);
    // With enough in its jack it runs from that, and its USB is still in.
    expect(lights({ jack: 9 })).toEqual([off, [true, true], off]);
    expect(lights({ unplugged: true, jack: 9 })).toEqual([off, off, off]);
  }, 60_000);

  it('says when all of them together give or take too much, though no one of them does', async () => {
    const every = [...Array.from({ length: 14 }, (_, n) => `D${n}`), ...Array.from({ length: 6 }, (_, n) => `A${n}`)];
    /** `names` high through so many ohms each to GND, or low through them to 5 V. */
    const says = async (names: string[], level: 'HIGH' | 'LOW', ohms: number): Promise<string[]> => {
      const all = names
        .map((p) => p.replace('D', ''))
        .map((p) => `pinMode(${p}, OUTPUT); digitalWrite(${p}, ${level});`);
      const n = on(
        [[level === 'HIGH' ? 'GND1' : '5V', 'T-1'], ...names.map((p, i): [string, string] => [p, `a${i + 1}`])],
        { firmware: await firmware(`void setup() { ${all.join(' ')} } void loop() {}`) },
        (doc) =>
          names.forEach((_, i) =>
            doc.parts.push({ id: `r${i}`, def: 'resistor', pins: [h(`b${i + 1}`), h(`T-${i + 1}`)], value: ohms }),
          ),
      );
      n.run(0.1);
      return n.says();
    };
    // Eight LEDs' worth, as people have on D2 to D9.
    expect(await says(every.slice(2, 10), 'HIGH', 330)).toEqual([]);
    expect(await says(every.slice(5, 14), 'HIGH', 220)).toEqual([
      'Too much current through its pins together: 184 mA from D5 to D13, limit 150 mA.',
    ]);
    expect(await says(every.slice(14), 'LOW', 220)).toEqual([
      'Too much current through its pins together: 122 mA into A0 to A5, limit 100 mA.',
    ]);
    expect(await says(every, 'HIGH', 330)).toEqual([
      'Too much current through its pins together: 282 mA from all its pins, limit 200 mA.',
    ]);
  }, 60_000);
});

describe('an Uno’s power', () => {
  const out = { unplugged: true } as const;

  it('comes from its barrel jack through a diode and its regulators', async () => {
    const n = on([], { ...out, jack: 9, firmware: await firmware(LED) });
    expect(n.run(0.3).mcus.get(n.id)!.led).toBe(true);
    expect(n.volts('VIN')).toBeGreaterThan(8);
    expect(n.volts('VIN')).toBeLessThan(8.5);
    expect(n.volts('5V')).toBeCloseTo(5, 1);
    expect(n.volts('IOREF')).toBeCloseTo(5, 1);
    expect(n.volts('3V3')).toBeCloseTo(3.3, 1);
    expect(n.says()).toEqual([]);
    // The least it's made for is enough.
    const least = on([], { ...out, jack: 7 });
    least.run(0.3);
    expect(least.volts('5V')).toBeCloseTo(5, 1);
    expect(least.says()).toEqual([]);
  }, 60_000);

  it('comes from VIN or the jack though its USB is in, once there’s more than 6.6 V there', () => {
    /** 5 V through 8.2 Ω, which is 610 mA, from a supply on VIN or from the jack. */
    const loaded = (volts: number, jack?: number) => {
      const n = on(
        [
          ['5V', 'a1'],
          ['GND1', 'a5'],
        ],
        jack ? { jack } : {},
        (doc) => {
          doc.parts.push({ id: 'load', def: 'resistor', pins: [h('b1'), h('b5')], value: 8.2 });
          if (!volts) return;
          const uno = doc.boards.find((b) => b.type === 'uno')!.id;
          doc.supplies = [{ id: 's', x: 0, z: 90, volts, limit: 2 }];
          doc.wires.push(
            { id: 'p', a: { board: 's', hole: '+' }, b: { board: uno, hole: 'VIN' }, color: 'red' },
            { id: 'm', a: { board: 's', hole: '-' }, b: { board: uno, hole: 'GND2' }, color: 'black' },
          );
        },
      );
      n.run(0.2);
      const r = n.run(0.3);
      return { says: n.says(), amps: r.supplies.get('s')?.amps ?? 0, vin: n.volts('VIN'), v5: n.volts('5V') };
    };
    const seven = loaded(7);
    expect(seven.says).toEqual([]);
    expect(seven.amps).toBeGreaterThan(0.6);
    expect(seven.v5).toBeCloseTo(5, 1);
    const usb = ['Too much current from the Uno’s 5V pin: 630 mA, limit 500 mA.'];
    const six = loaded(6);
    expect(six.says).toEqual(usb);
    expect(six.amps).toBeLessThan(0.01);
    // The jack's diode takes its 0.7 V first.
    expect(loaded(0, 7).says).toEqual(usb);
    const twelve = loaded(0, 12);
    expect(twelve.vin).toBeGreaterThan(11);
    expect(twelve.says[0]).toMatch(/^Its regulator is too hot: \d\.\d W, limit 1\.5 W/);
  });

  it('takes it from a 9 V battery on VIN as well, and only when both its ends are wired', () => {
    const battery = (ground: boolean) => {
      const n = on([['VIN', 'a1'], ...(ground ? [['GND2', 'a2'] as [string, string]] : [])], {}, (doc) => {
        doc.parts.push({ id: 'b', def: 'battery-9v', pins: ['b1', 'b2'].map(h) });
      });
      n.run(0.2);
      return n;
    };
    const both = battery(true);
    expect(both.volts('5V')).toBeCloseTo(5, 1);
    expect(both.volts('5V')).not.toBe(5);
    expect(both.says()).toEqual([]);
    const one = battery(false);
    expect(one.volts('5V')).toBe(5);
    expect(one.says()).toEqual([]);
  });

  it('says its 5V pin is shorted, with its jack in too', () => {
    const n = on([['5V', 'GND1']], { jack: 9 });
    const said = n.run(0.1).problems.map((p) => p.message);
    expect(said).toEqual(['Short circuit on the 5V, 3V3 or GND pin. Power cut.']);
    // Another 5 V on that pin is no short: neither pushes into the other.
    const beside = on(
      [
        ['5V', 'T+5'],
        ['GND1', 'T-5'],
      ],
      { jack: 9 },
      (doc) => {
        doc.parts.push({ id: 'pwr', def: 'power', pins: ['T+1', 'T-1', 'B+1', 'B-1'].map(h), state: 1 });
      },
    );
    expect(beside.run(0.4).problems).toEqual([]);
    expect(beside.volts('5V')).toBe(5);
  });

  it('gives 3.3 V at more than its maker allows, and says so, whichever way it’s powered', () => {
    for (const more of [{}, { ...out, jack: 9 }]) {
      const n = on(
        [
          ['3V3', 'a1'],
          ['GND1', 'a5'],
        ],
        more,
        (doc) => void doc.parts.push({ id: 'load', def: 'resistor', pins: [h('b1'), h('b5')], value: 33 }),
      );
      n.run(0.2);
      n.run(0.4);
      expect(n.volts('3V3')).toBeCloseTo(3.3, 1);
      expect(n.says()).toEqual(['Too much current from the Uno’s 3V3 pin: 100 mA, limit 50 mA.']);
    }
  });

  it('comes from a supply on VIN, which gives nothing back to the jack', () => {
    const supply = (doc: CircuitDoc): void => {
      const uno = doc.boards.find((b) => b.type === 'uno')!.id;
      doc.supplies = [{ id: 's', x: 0, z: 90, volts: 12, limit: 1 }];
      doc.wires.push(
        { id: 'p', a: { board: 's', hole: '+' }, b: { board: uno, hole: 'VIN' }, color: 'red' },
        { id: 'm', a: { board: 's', hole: '-' }, b: { board: uno, hole: 'GND2' }, color: 'black' },
      );
    };
    for (const jack of [undefined, 9]) {
      const n = on([], { ...out, ...(jack ? { jack } : {}) }, supply);
      const r = n.run(0.3);
      expect(n.volts('VIN')).toBe(12);
      expect(n.volts('5V')).toBeCloseTo(5, 1);
      expect(r.supplies.get('s')!.amps).toBeGreaterThan(0.01);
      expect(r.supplies.get('s')!.amps).toBeLessThan(0.06);
      expect(n.says()).toEqual([]);
    }
  });

  it('says what’s wrong: none at all, too much from a pin or the jack, too hot, and power the wrong way round', async () => {
    // Something else has power, and the Uno hasn't.
    const module = (doc: CircuitDoc): void =>
      void doc.parts.push({ id: 'pwr', def: 'power', pins: ['T+1', 'T-1', 'B+1', 'B-1'].map(h), state: 1 });
    const none = on([], out, module);
    none.run(0.1);
    expect(none.says()).toEqual([
      'No power: its USB is unplugged. Plug it in, use its barrel jack, or wire 7 to 12 V to VIN.',
    ]);
    const load =
      (ohms: number) =>
      (doc: CircuitDoc): void =>
        void doc.parts.push({ id: 'load', def: 'resistor', pins: [h('b1'), h('b5')], value: ohms });
    const over = (wires: [string, string][], more: Partial<PartDoc>, ohms: number): string[] => {
      const n = on(wires, more, load(ohms));
      n.run(0.3);
      return n.says();
    };
    expect(
      over(
        [
          ['3V3', 'a1'],
          ['GND1', 'a5'],
        ],
        {},
        22,
      )[0],
    ).toMatch(/^Too much current from the Uno’s 3V3 pin: 150 mA/);
    expect(
      over(
        [
          ['5V', 'a1'],
          ['GND1', 'a5'],
        ],
        {},
        5,
      )[0],
    ).toMatch(/^Too much current from the Uno’s 5V pin/);
    expect(
      over(
        [
          ['5V', 'a1'],
          ['GND1', 'a5'],
        ],
        { ...out, jack: 12 },
        15,
      )[0],
    ).toMatch(/^Its regulator is too hot: 2\.\d W/);
    expect(
      over(
        [
          ['VIN', 'a1'],
          ['GND1', 'a5'],
        ],
        { jack: 9 },
        4,
      )[0],
    ).toMatch(/^Too much current from the Uno’s barrel jack/);
    // Pins are said by the names printed beside them: there are no numbers on it.
    expect(
      over(
        [
          ['D13', 'a1'],
          ['GND3', 'a5'],
        ],
        { firmware: await firmware(LED) },
        47,
      ),
    ).toEqual(['Too much output current: 69 mA on D13, limit 40 mA.']);
    for (const pin of ['5V', 'VIN']) {
      const back = on(
        [
          [pin, 'T-1'],
          ['GND1', 'T+1'],
        ],
        out,
        (doc) => {
          doc.parts.push({ id: 'pwr', def: 'power', pins: ['T+2', 'T-2', 'B+1', 'B-1'].map(h), state: 1 });
        },
      );
      back.run(0.1);
      expect(back.says()).toEqual([`Supply backwards: ${pin} is on − and GND is on +.`]);
    }
  }, 60_000);

  it('counts as power for the hints, whichever way it’s given', () => {
    const hints = (more: Partial<PartDoc>, wires: [string, string][] = []): string[] => {
      const n = on(wires, more, (doc) => {
        doc.parts.push({ id: 'r', def: 'resistor', pins: [h('T+5'), h('a10')], value: 470 });
        doc.parts.push({ id: 'led', def: 'led-red', pins: [h('b10'), h('T-5')] });
      });
      const r = n.run(0.1);
      return new Checker(n.doc, new Connectivity(n.doc)).hints(r).map((p) => p.message);
    };
    const rails: [string, string][] = [
      ['5V', 'T+1'],
      ['GND1', 'T-1'],
    ];
    expect(hints({}, rails)).toEqual([]);
    expect(hints({ ...out, jack: 9 }, rails)).toEqual([]);
    expect(hints({}, [['GND1', 'T-1']])).toEqual([
      'The top + rail isn’t connected to power. Wire it to the Uno’s 5V pin.',
    ]);
    expect(hints(out, rails)[0]).toBe(
      'The Uno’s USB is unplugged, so nothing gets power. Plug it in, use its barrel jack, or wire a bench supply to its VIN and GND.',
    );
  });

  it('gives a sensor alone on A4 its hint, though SDA is there too', () => {
    const n = on(
      [
        ['5V', 'a1'],
        ['A4', 'a5'],
      ],
      {},
      (doc) => void doc.parts.push({ id: 't', def: 'sensor-thermistor', pins: [h('b1'), h('b5')] }),
    );
    const said = new Checker(n.doc, new Connectivity(n.doc)).hints(n.run(0.1)).map((p) => p.message);
    expect(said).toEqual([
      'A4 has only the thermistor on it, so it reads the same whatever happens. Add a 10 kΩ resistor from A4 to GND.',
    ]);
  });
});

describe('an Uno in a saved circuit', () => {
  const saved = (doc: CircuitDoc): Record<string, unknown> => JSON.parse(JSON.stringify(doc));
  const read = (raw: unknown) => {
    const r = readDoc(raw);
    if ('error' in r) throw new Error(r.error);
    return r;
  };

  it('opens as it was saved, its new settings only there when they’re used', () => {
    const { doc } = desk([['D13', 'a1']], { unplugged: true, jack: 12, source: 'void loop() {}' });
    expect(read(saved(doc))).toEqual({ doc, notes: [], whole: true });
    expect(Object.keys(desk().doc.parts[0])).not.toContain('jack');
    const wild = saved(doc);
    (wild.parts as PartDoc[])[0].jack = 400;
    expect(read(wild).doc.parts[0].jack).toBe(12);
  });

  it('is never half there: a lost part comes back, and nothing else has its sockets for pins', () => {
    const { doc } = desk([['D13', 'a1']]);
    const lost = read({ ...saved(doc), parts: [] });
    expect(lost.doc.parts).toHaveLength(1);
    expect(partOfBoard(lost.doc, doc.boards[1].id)?.pins).toEqual(unoPins(doc.boards[1].id));
    expect(lost.whole).toBe(false);
    const board = doc.boards[1].id;
    const twice = saved(doc);
    (twice.parts as PartDoc[]).push(
      { id: 'again', def: 'uno', pins: unoPins(board) },
      { id: 'r', def: 'resistor', pins: [{ board, hole: 'D13' }, h('a5')] },
      { id: 'there', def: 'uno', pins: unoPins('b1') },
    );
    expect(read(twice).doc.parts.map((p) => p.id)).toEqual([doc.parts[0].id]);
    // One whose board is gone isn't there at all.
    expect(read({ ...saved(doc), boards: [doc.boards[0]] }).doc).toMatchObject({ parts: [], wires: [] });
  });

  it('is copied into another circuit with its program and its wires', () => {
    const { doc } = desk([['D13', 'a1']], { source: 'x' });
    const into = desk([], { source: 'y' }).doc;
    const both = structuredClone(into);
    mergeInto(both, doc, 0, 200);
    const unos = both.parts.filter((p) => p.def === 'uno');
    expect(unos.map((p) => p.source)).toEqual(['y', 'x']);
    for (const p of unos) expect(boardOfPart(both, p)?.type).toBe('uno');
    expect(read(saved(both)).whole).toBe(true);
  });

  it('is one part on the schematic, its joined sockets one pin, and says what its RX and TX are for', () => {
    const { doc, at } = desk(
      [
        ['SDA', 'a2'],
        ['D1', 'a7'],
      ],
      { unplugged: true, jack: 9 },
    );
    doc.parts.push({ id: 'r', def: 'resistor', pins: [h('b2'), h('b7')], value: 470 });
    const { sheets, nets } = drawSchematic(doc, { refOf: (id) => id, title: '', date: '' });
    expect(sheets).toHaveLength(1);
    expect(sheets[0].parts).toHaveLength(2);
    expect(
      nets
        .filter((n) => n.volts !== null)
        .map((n) => n.name)
        .sort(),
    ).toEqual(['+3.3V', '+5V', 'GND']);
    for (const net of nets) {
      const of = net.pins.filter((p) => p.part !== 'r').map((p) => p.part);
      expect(new Set(of).size).toBe(of.length);
    }
    // What feeds it by its socket is its own 5 V; a power module with no wire to it is a supply apart.
    doc.parts.push({ id: 'pwr', def: 'power', pins: ['T+1', 'T-1', 'B+1', 'B-1'].map(h), state: 1 });
    const supplies = () =>
      drawSchematic(doc, { refOf: (id) => id, title: '', date: '' })
        .nets.flatMap((n) => (n.volts === null ? [] : [n.name]))
        .sort();
    expect(new Set(supplies())).toEqual(new Set(['+3.3V', '+5V', '+5V_2', 'GND', 'GND_2']));
    doc.wires.push({ id: 'g', a: at('GND2'), b: h('T-5'), color: 'black' });
    expect(new Set(supplies())).toEqual(new Set(['+3.3V', '+5V', '+5V_2', 'GND']));
    const conn = new Connectivity(doc);
    expect(roleAt(doc, conn, at('D1'))).toBe('serial');
    expect(roleAt(doc, conn, at('A4'))).toBe(null);
  });
});
