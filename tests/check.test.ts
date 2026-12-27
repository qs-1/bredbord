import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { helloWorldDoc } from '../src/app/examples/make/hello-world';
import { Checker, HINT_AFTER, Hints } from '../src/engine/check';
import { createDoc, type CircuitDoc, type PartDoc } from '../src/engine/circuit';
import { readDoc } from '../src/engine/document';
import { Connectivity } from '../src/engine/netlist';
import { PARTS } from '../src/engine/parts';
import { Simulator, type Problem } from '../src/engine/sim/simulator';
import { Bench, h, pinHole, rail, railNear, sameStrip } from './helpers/bench';
import { firmware } from './helpers/sketch';

/** Runs a circuit for a moment and looks it over. */
function check(doc: CircuitDoc, pressed: string[] = [], seconds = 0.1): Problem[] {
  const conn = new Connectivity(doc);
  const sim = new Simulator();
  sim.update(doc, conn, new Set(pressed), true);
  sim.advance(seconds);
  return new Checker(doc, conn).hints(sim.snapshot());
}
const said = (b: Bench | CircuitDoc, pressed?: string[]): string[] =>
  check('doc' in b ? b.doc : b, pressed).map((p) => p.message);

/** + to column 10, an LED, a resistor and a wire to −, with some of it changed. */
const lamp = (
  change: { led?: string[]; r?: string[]; ohms?: number; back?: [string, string]; led2?: string } = {},
): Bench =>
  new Bench()
    .wire(rail('T+', 9), 'b10')
    .part('led', change.led2 ?? 'led-red', change.led ?? ['a10', 'a11'])
    .part('r', 'resistor', change.r ?? ['b11', 'b14'], { value: change.ohms ?? 470 })
    .wire(...(change.back ?? (['a14', rail('T-', 14)] as [string, string])));

/** A Nano across the channel, pin 1 at column 35. */
const nanoHoles = [
  ...Array.from({ length: 15 }, (_, i) => `h${35 + i}`),
  ...Array.from({ length: 15 }, (_, i) => `c${49 - i}`),
].map(h);

describe('mistakes everyone makes once', () => {
  it('says nothing about a circuit that works', () => {
    expect(said(lamp())).toEqual([]);
  });

  it('an LED in backwards', () => {
    const [hint, ...rest] = check(lamp({ led: ['a11', 'a10'] }).doc);
    expect(hint).toEqual({ message: 'LED is in backwards. Turn it round with Rotate.', partId: 'led', hint: true });
    expect(rest).toEqual([]);
  });

  it('a return wire one column off, on the wire', () => {
    const found = check(lamp({ back: ['a15', rail('T-', 14)] }).doc);
    expect(found).toEqual([
      {
        message:
          'The wire ends at a15, where nothing else is connected. Move that end to column 14, to meet the resistor’s leg.',
        wireId: 'w1',
        hint: true,
      },
    ]);
  });

  it('both legs in one strip', () => {
    const b = lamp({ led: ['a10', 'c10'], r: ['d10', 'd14'] });
    expect(check(b.doc)).toEqual([
      {
        message: 'Both legs of the LED are in column 10, which joins them. Move one leg to another column.',
        partId: 'led',
        hint: true,
      },
    ]);
  });

  it('the two halves taken for one', () => {
    const b = lamp({ r: ['g11', 'g14'], back: ['j14', rail('B-', 14)] });
    expect(said(b)).toEqual([
      'a11 and g11 aren’t joined: the centre channel splits each column in two. Add a wire from e11 to f11.',
    ]);
    // Done as it says, it works.
    b.wire('e11', 'f11');
    expect(said(b)).toEqual([]);
    expect(b.run().leds.get('led')!.current).toBeGreaterThan(0.005);
  });

  it('a resistor far too big, naming it and one that would do', () => {
    expect(check(lamp({ ohms: 1e6 }).doc)).toEqual([
      {
        message: 'Almost no current gets to the LED: the 1 MΩ resistor is too big. Use about 330 Ω.',
        partId: 'r',
        hint: true,
      },
    ]);
    expect(said(lamp({ ohms: 100_000, led2: 'led-blue' }))[0]).toMatch(/100 kΩ resistor is too big. Use about 220 Ω/);
    // Dim, but lit.
    expect(said(lamp({ ohms: 10_000 }))).toEqual([]);
  });

  it('the resistor’s legs a column off the LED’s', () => {
    expect(said(lamp({ r: ['b12', 'b14'] }))).toEqual([
      'The LED’s leg at a11 and the resistor’s at b12 don’t meet. Put both in one column.',
    ]);
  });

  it('no way back to ground at all', () => {
    const b = lamp();
    b.doc.wires.pop();
    expect(said(b)).toEqual([
      'The resistor’s leg at b14 isn’t connected to anything. Put a wire or another part in column 14, rows a to e.',
    ]);
  });

  it('a wire from the rail to an empty column', () => {
    const b = lamp().wire(rail('T+', 30), 'a40');
    expect(said(b)).toEqual([
      'The wire ends at a40, where nothing else is connected. Move that end to the column you meant, or delete it.',
    ]);
  });

  it('the other half of the board left without power', () => {
    // Taking the bottom rails for the top ones, on a board whose module only feeds... a board of its own.
    const b = new Bench();
    b.doc.boards.push({ id: 'b2', type: 'bb830', x: 0, z: 70 });
    const on2 = (hole: string) => ({ board: 'b2', hole });
    b.doc.parts.push(
      { id: 'led', def: 'led-red', pins: [on2('a10'), on2('a11')] },
      { id: 'r', def: 'resistor', pins: [on2('b11'), on2('b14')], value: 470 },
    );
    b.doc.wires.push(
      { id: 'p', a: on2('T+10'), b: on2('b10'), color: 'red' },
      { id: 'g', a: on2('T-14'), b: on2('a14'), color: 'black' },
    );
    expect(said(b)).toEqual([
      'The top + rail on board 2 isn’t connected to power. Join it to the top + rail on board 1 with a wire.',
      'The top − rail on board 2 isn’t connected to power. Join it to the top − rail on board 1 with a wire.',
    ]);
    b.doc.wires.push({ id: 'pp', a: h('T+20'), b: on2('T+20'), color: 'red' });
    b.doc.wires.push({ id: 'gg', a: h('T-20'), b: on2('T-20'), color: 'black' });
    expect(said(b)).toEqual([]);
  });

  it('rails never wired to the Nano that powers it', () => {
    const b = lamp();
    b.doc.parts[0] = { id: 'nano', def: 'nano', pins: nanoHoles, state: 2 };
    expect(said(b)).toEqual([
      'The top + rail isn’t connected to power. Wire it to the Nano’s 5V pin.',
      'The top − rail isn’t connected to power. Wire it to the Nano’s GND pin.',
    ]);
    b.wire('a38', rail('T+', 5)).wire('a36', rail('T-', 5));
    expect(said(b)).toEqual([]);
  });

  it('a side of the power module switched off', () => {
    const b = lamp();
    b.doc.parts[0].state = 1 | (1 << 1);
    expect(check(b.doc)).toEqual([
      {
        message: 'The top + rail is switched off at the power module. Set that side’s jumper to 5 V.',
        partId: 'pwr',
        hint: true,
      },
    ]);
    b.doc.parts[0].state = 1 | (1 << 1) | (1 << 3);
    expect(said(b)).toEqual(['Both of the power module’s jumpers are off, so nothing gets power. Set one to 5 V.']);
  });

  it('a bench supply that gives nothing', () => {
    const b = lamp();
    b.doc.parts.shift();
    b.doc.supplies = [{ id: 's1', x: -150, z: 0, volts: 5, limit: 1 }];
    expect(said(b)).toEqual([
      'The bench supply isn’t wired up, so nothing gets power. Run a wire from its + to a + rail and from its − to a − rail.',
    ]);
    b.doc.wires.push({ id: 'ws1', a: { board: 's1', hole: '+' }, b: h('T+3'), color: 'red' });
    b.doc.wires.push({ id: 'ws2', a: { board: 's1', hole: '-' }, b: h('T-3'), color: 'black' });
    expect(said(b)).toEqual([]);
    b.doc.supplies[0].off = true;
    expect(said(b)).toEqual(['The bench supply’s output is off, so nothing gets power. Switch it on.']);
  });

  it('a display of the wrong kind', () => {
    const cols = [1, 2, 3, 4, 5].map((n) => 20 + n);
    const holes = [...cols.map((c) => `f${c}`), ...cols.reverse().map((c) => `e${c}`)];
    // The commons (pins 3 and 8) on + and segments a and b to ground: right for a common anode one only.
    const wire = (def: string): Bench =>
      new Bench()
        .part('ds', def, holes)
        .toRail('a23', 'T+', 20)
        .part('ra', 'resistor', ['a24', railNear('T-', 26)], { value: 330 })
        .part('rb', 'resistor', ['a25', railNear('T-', 30)], { value: 330 });
    expect(said(wire('7seg-ca'))).toEqual([]);
    expect(said(wire('7seg-cc'))).toEqual([
      'This display is common cathode: its common pins go to −, not +. Rewire it, or use a common anode one.',
    ]);
  });

  it('an RGB LED of the wrong kind', () => {
    // Its shared leg on ground and its green one on + through a resistor: right for a common cathode one only.
    const wire = (def: string): Bench =>
      new Bench()
        .part('d', def, ['a20', 'a21', 'a22', 'a23'])
        .toRail('b21', 'T-', 20)
        .part('r', 'resistor', ['b22', railNear('T+', 26)], { value: 330 });
    expect(said(wire('rgb-led'))).toEqual([]);
    expect(said(wire('rgb-led-ca'))).toEqual([
      'This RGB LED is common anode: its + leg goes to +. Rewire it, or use a common cathode one.',
    ]);
  });

  it('a four-digit display of the wrong kind', () => {
    // A segment on + through a resistor and a digit on ground: right for a common cathode one only.
    const wire = (def: string): Bench =>
      new Bench()
        .part(
          'ds',
          def,
          [20, 21, 22, 23, 24, 25].map((c) => `h${c}`).concat([25, 24, 23, 22, 21, 20].map((c) => `c${c}`)),
        )
        .toRail('a20', 'T-', 20)
        .part('r', 'resistor', ['a21', railNear('T+', 26)], { value: 1000 });
    expect(said(wire('digits-4-cc'))).toEqual([]);
    expect(said(wire('digits-4-ca'))).toEqual([
      'This display is common anode: its DIG pins go to +. Rewire it, or use a common cathode one.',
    ]);
  });

  it('doesn’t say it when the power has been cut by a short, or a part already has a problem', () => {
    const short = lamp({ led: ['a11', 'a10'] }).wire(rail('T+', 20), rail('T-', 20));
    expect(said(short)).toEqual([]);
  });
});

describe('a microcontroller reading a pin that nothing holds', () => {
  const nano = async (sketch: string, wires: [string, string][] = []): Promise<CircuitDoc> => {
    const doc = createDoc();
    const pins = Array.from({ length: 30 }, (_, i) => h(`a${i + 1}`));
    doc.parts.push({ id: 'nano', def: 'nano', pins, firmware: await firmware(sketch) });
    wires.forEach(([a, b], i) => doc.wires.push({ id: `w${i}`, a: h(a), b: h(b), color: 'blue' }));
    return doc;
  };
  const read = (mode: string): string =>
    `void setup() { pinMode(2, ${mode}); pinMode(13, OUTPUT); } void loop() { digitalWrite(13, digitalRead(2)); }`;
  /** A button from D2 (pin 5) to GND (pin 4), across the channel. */
  const button = (doc: CircuitDoc): CircuitDoc => {
    doc.parts.push({ id: 'btn', def: 'button', pins: ['e40', 'f40', 'e42', 'f42'].map(h) });
    doc.wires.push(
      { id: 'x', a: h('b5'), b: h('a40'), color: 'blue' },
      { id: 'y', a: h('b4'), b: h('a42'), color: 'black' },
    );
    return doc;
  };

  it('says so for a button without a pull-up, and not once it has one', async () => {
    const doc = button(await nano(read('INPUT')));
    expect(check(doc)).toEqual([
      {
        message:
          'The code reads D2, but nothing holds it high or low. Use INPUT_PULLUP in the code, or a 10 kΩ resistor to 5V or GND.',
        partId: 'nano',
        hint: true,
      },
    ]);
    expect(said(button(await nano(read('INPUT_PULLUP'))))).toEqual([]);
    doc.parts.push({ id: 'r', def: 'resistor', pins: [h('c5'), h('c27')], value: 10_000 });
    expect(said(doc)).toEqual([]);
  }, 60_000);

  it('goes by the pins the code picks out, not the whole port', async () => {
    // D3 has an LED on it that the code forgets about; it's on the same port as D2.
    const doc = await nano(read('INPUT'));
    doc.parts.push({ id: 'led', def: 'led-red', pins: [h('b6'), h('b45')] });
    doc.wires.push({ id: 'g', a: h('a45'), b: h('b4'), color: 'black' });
    expect(said(doc)).toEqual([expect.stringContaining('The code reads D2, but nothing holds it')]);
  }, 60_000);

  it('says so for an interrupt’s pin, and an analog one with something on it', async () => {
    const doc = await nano(
      `volatile int n; int v;
      void setup() { pinMode(3, INPUT); attachInterrupt(digitalPinToInterrupt(3), [] { n++; }, FALLING); }
      void loop() { v += analogRead(A1); delay(5); }`,
    );
    doc.parts.push({ id: 'c', def: 'cap-ceramic', pins: [h('b20'), h('b45')], value: 1e-7 });
    expect(said(doc)).toEqual([
      expect.stringContaining('The code reads D3, but'),
      'The code reads A1, but nothing gives it a voltage. Wire up what it’s meant to read, such as a potentiometer’s middle leg.',
    ]);
  }, 60_000);

  it('says so when the code lights an LED on a pin it never set as an output', async () => {
    const lit = async (setup: string): Promise<CircuitDoc> => {
      const doc = await nano(`void setup() { ${setup} } void loop() { digitalWrite(8, HIGH); }`);
      // D8 is pin 11.
      doc.parts.push({ id: 'r', def: 'resistor', pins: [h('b11'), h('b40')], value: 330 });
      doc.parts.push({ id: 'led', def: 'led-red', pins: [h('a40'), h('a41')] });
      doc.wires.push({ id: 'g', a: h('b41'), b: h('b4'), color: 'black' });
      return doc;
    };
    expect(check(await lit(''))).toEqual([
      {
        message: 'The LED on D8 barely glows: the code has D8 as an input. Add pinMode(8, OUTPUT) to setup.',
        partId: 'nano',
        hint: true,
      },
    ]);
    expect(said(await lit('pinMode(8, OUTPUT);'))).toEqual([]);
  }, 60_000);

  it('leaves alone a random seed read off an empty pin, and a Nano that reads nothing', async () => {
    const random = `void setup() { randomSeed(analogRead(A0)); pinMode(13, OUTPUT); } void loop() { digitalWrite(13, random(2)); delay(3); }`;
    expect(said(await nano(random))).toEqual([]);
    const blink: PartDoc = {
      id: 'nano',
      def: 'nano',
      pins: Array.from({ length: 30 }, (_, i) => h(`a${i + 1}`)),
      state: 2,
    };
    expect(said({ ...createDoc(), parts: [blink] })).toEqual([]);
  }, 60_000);

  it('says so for the built-in EEPROM reader with no EEPROM, all its pins in one', () => {
    const pins = Array.from({ length: 30 }, (_, i) => h(`a${i + 1}`));
    const doc = { ...createDoc(), parts: [{ id: 'nano', def: 'nano', pins, state: 1 }] };
    expect(check(doc, [], 0.8).map((p) => p.message)).toEqual([
      'The code reads D5, D6, D7 and 5 more, but nothing holds them high or low. Use INPUT_PULLUP in the code, or a 10 kΩ resistor to 5V or GND.',
    ]);
  });
});

describe('what a working circuit does', () => {
  it('says nothing about the examples, whatever their buttons and switches are at', () => {
    const dir = new URL('../src/app/examples/', import.meta.url);
    const docs = readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .map((f): [string, CircuitDoc] => {
        const read = readDoc(JSON.parse(readFileSync(new URL(f, dir), 'utf8')));
        if ('error' in read) throw new Error(read.error);
        return [f, read.doc];
      });
    expect(docs.length).toBeGreaterThan(5);
    docs.push(['made hello world', helloWorldDoc()]);
    for (const [name, doc] of docs) {
      const conn = new Connectivity(doc);
      const checker = new Checker(doc, conn);
      const sim = new Simulator();
      const hints = (): string[] => {
        sim.advance(0.05);
        sim.frame();
        return checker.hints(sim.snapshot()).map((p) => p.message);
      };
      sim.update(doc, conn, new Set(), true);
      for (let i = 0; i < 5; i++) expect(hints(), name).toEqual([]);
      for (const part of doc.parts) {
        const kind = PARTS[part.def]?.kind;
        if (kind === 'button') {
          sim.update(doc, conn, new Set([part.id]), true);
          expect(hints(), `${name}, ${part.id} pressed`).toEqual([]);
        } else if (kind === 'slide' || kind === 'pushswitch' || kind === 'dipswitch') {
          part.state = (part.state ?? 0) ^ 0xff;
          sim.update(doc, conn, new Set(), true);
          expect(hints(), `${name}, ${part.id} switched`).toEqual([]);
        }
      }
    }
  }, 60_000);

  it('leaves alone parked parts, open capacitors, unused gates and outputs, and wires out for later', () => {
    const at = (pin: number): string => sameStrip(pinHole('74LS00', 20, pin));
    const b = lamp()
      .chip('u', '74LS00', 20)
      // Parked: nothing on either leg, or both in one strip by itself.
      .part('spare', 'led-red', ['a50', 'a51'])
      .part('spare2', 'resistor', ['a53', 'a57'], { value: 1e6 })
      .part('spare3', 'resistor', ['a55', 'e55'], { value: 470 })
      .wire('g50', 'g60')
      // A capacitor with one leg on a rail.
      .part('c', 'cap-ceramic', ['a60', railNear('T+', 60)], { value: 1e-7 })
      // Gate 1's output brought out to an empty column; the rails joined.
      .wire(at(3), 'j45')
      .wire(rail('T+', 40), rail('B+', 40));
    expect(said(b)).toEqual([]);
  });

  it('leaves alone what a meter, a scope or a probe is on', () => {
    // A resistor to nowhere but a voltmeter, and one to nowhere but a probe.
    const b = lamp()
      .part('r1', 'resistor', ['a40', railNear('T+', 40)], { value: 10_000 })
      .part('r2', 'resistor', ['a45', railNear('T+', 45)], { value: 10_000 });
    b.doc.meters = [{ id: 'm', x: 0, z: 90, mode: 'dcv' }];
    b.doc.wires.push({ id: 'v', a: { board: 'm', hole: 'V' }, b: h('b40'), color: 'red' });
    b.doc.wires.push({ id: 'com', a: { board: 'm', hole: 'COM' }, b: h('T-40'), color: 'black' });
    b.doc.wires.push({ id: 'loose', a: { board: 'm', hole: 'mA' }, b: h('a60'), color: 'red' });
    b.doc.probes = [{ id: 'p', at: h('c45') }];
    expect(said(b)).toEqual([]);
  });

  it('leaves alone LEDs that are off or faint because of what drives them', () => {
    const at = (pin: number): string => sameStrip(pinHole('74HC595', 20, pin));
    // An indicator on a line with a 100 kΩ pull-up, driven by an output that has let go (G high).
    const b = new Bench().chip('u', '74HC595', 20);
    for (const pin of [10, 13]) b.toRail(at(pin), 'B+', 20);
    for (const pin of [11, 12, 14]) b.toRail(at(pin), 'B-', 20);
    b.part('led', 'led-red', [`h${at(1).slice(1)}`, 'h45']).part('r', 'resistor', ['j45', 'j50'], { value: 330 });
    b.toRail('i50', 'B-', 45);
    b.part('pull', 'resistor', [`i${at(1).slice(1)}`, railNear('B+', 40)], { value: 100_000 });
    const r = b.run().leds.get('led')!;
    expect(r.current).toBeGreaterThan(0);
    expect(r.current).toBeLessThan(1e-4);
    expect(said(b)).toEqual([]);
  });

  it('leaves alone LEDs back to back, and ones between two outputs', () => {
    const b = lamp().part('led2', 'led-green', ['d11', 'd10']);
    expect(said(b)).toEqual([]);
    const at = (pin: number): string => sameStrip(pinHole('74LS04', 20, pin));
    const two = new Bench().chip('u', '74LS04', 20).wire(at(2), `i${at(3).slice(1)}`);
    two.toRail(at(1), 'B-', 30);
    for (const legs of [
      ['a40', 'a41'],
      ['a41', 'a40'],
    ]) {
      const c = new Bench();
      c.doc.parts = structuredClone(two.doc.parts);
      c.doc.wires = structuredClone(two.doc.wires);
      c.part('led', 'led-red', legs).part('r', 'resistor', ['b41', 'b45'], { value: 330 });
      c.doc.wires.push({ id: 'o1', a: h(`h${at(2).slice(1)}`), b: h('c40'), color: 'blue' });
      c.doc.wires.push({ id: 'o2', a: h(`h${at(4).slice(1)}`), b: h('c45'), color: 'blue' });
      expect(said(c), legs.join()).toEqual([]);
    }
  });

  it('leaves alone a rail fed through a switch that’s off, and one used as a common line', () => {
    const b = new Bench(false);
    b.doc.parts = [];
    b.doc.supplies = [{ id: 's1', x: -150, z: 0, volts: 5, limit: 1 }];
    b.doc.wires.push({ id: 'ws1', a: { board: 's1', hole: '+' }, b: h('a20'), color: 'red' });
    b.doc.wires.push({ id: 'ws2', a: { board: 's1', hole: '-' }, b: h('T-3'), color: 'black' });
    // + through a slide switch to the top + rail; the LEDs' cathodes on the bottom − rail, one resistor from it to ground.
    b.part('s', 'slide-switch', ['b19', 'b20', 'b21'], { state: 1 }).wire('a19', rail('T+', 20));
    b.wire(rail('T+', 9), 'b10').part('led', 'led-red', ['a10', railNear('B-', 10)]);
    b.wire(rail('B-', 30), 'j30').part('r', 'resistor', ['f30', 'f34'], { value: 330 }).wire('j34', rail('T-', 30));
    expect(b.sim.run(b.doc, new Connectivity(b.doc), new Set(), true).leds.get('led')!.current).toBe(0);
    expect(said(b)).toEqual([]);
    b.doc.parts.find((p) => p.id === 's')!.state = 0;
    expect(b.sim.run(b.doc, new Connectivity(b.doc), new Set(), true).leds.get('led')!.current).toBeGreaterThan(0.005);
    expect(said(b)).toEqual([]);
  });
});

describe('power from more than one place', () => {
  const supply = (b: Bench, plus: string, minus: string, volts = 9): Bench => {
    b.doc.supplies = [{ id: 's1', x: -150, z: 0, volts, limit: 1 }];
    b.doc.wires.push({ id: 'ws1', a: { board: 's1', hole: '+' }, b: h(plus), color: 'red' });
    b.doc.wires.push({ id: 'ws2', a: { board: 's1', hole: '-' }, b: h(minus), color: 'black' });
    return b;
  };

  it('knows a leg fed straight from a bench supply is connected', () => {
    const b = supply(new Bench(false), 'b10', 'b16');
    b.doc.parts = [];
    b.part('led', 'led-red', ['a10', 'a11']).part('r', 'resistor', ['c11', 'c16'], { value: 470 });
    expect(said(b)).toEqual([]);
  });

  it('says when a Nano drives something on another supply and they share no ground', () => {
    // A transistor on a supply of its own, its base on a pin of the Nano's.
    const b = supply(new Bench(false), 'b10', 'b16');
    b.doc.parts = [{ id: 'n', def: 'nano', pins: nanoHoles }];
    b.part('q', '2N2222', ['a16', 'a17', 'a18']).part('r', 'resistor', ['c10', 'c18'], { value: 470 });
    b.part('rb', 'resistor', ['c17', 'c30'], { value: 1000 });
    // Nothing between them yet: two circuits, each with its own ground, and no fault in that.
    expect(said(b).filter((m) => m.includes('ground'))).toEqual([]);
    b.wire('a30', 'j39');
    const hint =
      'The Nano and the bench supply have no ground in common. Join the bench supply’s − to the Nano’s GND with a wire.';
    expect(said(b)).toContain(hint);
    // Through a meter measuring the current between them, or a small resistor, they're joined all the same.
    b.doc.meters = [{ id: 'm', x: 150, z: 0, mode: 'ma' }];
    b.doc.wires.push({ id: 'wm1', a: { board: 'm', hole: 'mA' }, b: h('e16'), color: 'red' });
    b.doc.wires.push({ id: 'wm2', a: { board: 'm', hole: 'COM' }, b: h('j38'), color: 'black' });
    expect(said(b)).toEqual([]);
    b.doc.meters = [];
    b.doc.wires.splice(-2);
    expect(said(b)).toContain(hint);
    b.part('shunt', 'resistor', ['d16', 'd22'], { value: 1 }).wire('e22', 'j38');
    expect(said(b)).toEqual([]);
    b.doc.parts.pop();
    b.doc.wires.pop();
    b.wire('e16', 'j38');
    expect(said(b)).toEqual([]);
  });
});

describe('when a hint shows', () => {
  const hint = (message: string): Problem => ({ message, hint: true });

  it('waits until it has held, and says when to look again', () => {
    const hints = new Hints();
    expect(hints.shown([hint('a')], 1000)).toEqual({ hints: [], next: 1000 + HINT_AFTER });
    // Another comes up meanwhile: each has its own wait.
    expect(hints.shown([hint('a'), hint('b')], 1500)).toEqual({ hints: [], next: 1000 + HINT_AFTER });
    expect(hints.shown([hint('a'), hint('b')], 1000 + HINT_AFTER)).toEqual({
      hints: [hint('a')],
      next: 1500 + HINT_AFTER,
    });
    expect(hints.shown([hint('b')], 1500 + HINT_AFTER)).toEqual({ hints: [hint('b')], next: Infinity });
  });

  it('starts again for one that went away, as in a blink', () => {
    const hints = new Hints();
    for (let t = 0; t < 10; t++) expect(hints.shown(t % 2 ? [] : [hint('a')], t * 500).hints).toEqual([]);
  });
});
