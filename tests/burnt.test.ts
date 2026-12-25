// Parts that get more than they stand: how long they last, what's left of them, and that they stay dead.

import { beforeAll, describe, expect, it } from 'vitest';
import { Store } from '../src/app/store';
import { addParts } from '../src/app/tools/edits';
import { burn, burntText, isDead, renew } from '../src/engine/burnt';
import { createDoc, type CircuitDoc, type PartDoc } from '../src/engine/circuit';
import { readDoc } from '../src/engine/document';
import { wear } from '../src/engine/limits';
import { boardWithParts, mergeInto, partsAlone } from '../src/engine/merge';
import { Connectivity } from '../src/engine/netlist';
import { ohmmeterVolts, Simulator } from '../src/engine/sim/simulator';
import { BOARDS } from '../src/engine/boards';
import { h, pinHole, rail, sameStrip } from './helpers/bench';
import { Burner, runDown } from './helpers/burner';
import { onNano, Rig, useEsp32 } from './helpers/rig';

beforeAll(useEsp32);

/** An LED from + to −, with a resistor in line or without. */
const lamp = (ohms?: number): Burner => {
  const b = new Burner();
  b.wire(rail('T+', 9), 'b10').part('led', 'led-red', ['a10', 'a11']);
  if (!ohms) return b.wire('b11', rail('T-', 14)) as Burner;
  return b.part('r', 'resistor', ['b11', 'b14'], { value: ohms }).wire('a14', rail('T-', 14)) as Burner;
};
/** A big resistor straight across the power module. */
const load = (ohms: number): Burner =>
  new Burner()
    .wire(rail('T+', 9), 'a10')
    .part('r', 'resistor-5w', ['b10', 'b20'], { value: ohms })
    .wire('a20', rail('T-', 20)) as Burner;

describe('how long a part lasts', () => {
  it('goes by how far over it is: at once at ten times, seconds at a little', () => {
    const lasts = (over: number): number => 1 / wear({ by: 'amps', at: over, most: 1 });
    expect(lasts(10)).toBeLessThan(0.05);
    expect(lasts(3)).toBeLessThan(0.5);
    expect(lasts(1.2)).toBeGreaterThan(5);
    expect(lasts(1.2)).toBeLessThan(10);
    expect(wear({ by: 'watts', at: 0.9, most: 1 })).toBeLessThan(0);
  });

  it('is a warning first, and then the end of it, with the number and what to do', () => {
    const b = lamp(47);
    b.run();
    expect(b.says()).toEqual(['Too much current: 57 mA, limit 45 mA.']);
    const { dead, after } = b.down(30);
    expect(dead.map((d) => d.id)).toEqual(['led']);
    expect(after).toBeGreaterThan(3);
    expect(after).toBeLessThan(10);
    expect(b.burnt('led')).toEqual(['Burnt out: 57 mA, made for 20 mA. Put a resistor in line.']);
    // It's dark, nothing goes through it, and it's still said.
    expect(b.sim.snapshot().leds.has('led')).toBe(false);
    expect(b.v('b14')).toBeCloseTo(0);
    expect(b.sim.snapshot().problems).toEqual([
      { partId: 'led', message: b.burnt('led')[0], keep: expect.any(Number), gone: 'burnt' },
    ]);
  });

  it('straight across 5 V is no time at all, and with a resistor for ever', () => {
    expect(lamp().down(5).after).toBeLessThan(0.3);
    expect(lamp(220).down(120).dead).toEqual([]);
  });

  it('counts what it gets on average, however fast it blinks, and lets it cool in between', () => {
    // 57 mA half the time is no more than 29 on average.
    const b = lamp(47);
    b.run();
    const { wires } = b.doc;
    const [feed] = wires.splice(0, 1);
    let dead = 0;
    for (let i = 0; i < 400; i++) {
      if (i % 2) wires.unshift(feed);
      else if (i) wires.splice(0, 1);
      b.run();
      b.sim.advance(0.1);
      dead += b.sim.takeGone().dead.length;
    }
    expect(dead).toBe(0);
  });

  it('stands a spike that’s over at once, however often one comes, and not the same for good', async () => {
    // Over an amp through a transistor made for 200 mA: 20 ms of it five times a second, or all the time.
    const dies = async (low: string): Promise<string[]> => {
      const rig = await onNano(
        `void setup() { pinMode(2, OUTPUT); } void loop() { digitalWrite(2, HIGH); delay(20); ${low} delay(180); }`,
        [
          { def: 'resistor', id: 'rb', holes: ['a34', 'a38'], value: 330, to: { a: 'D2' } },
          { def: '2N3904', id: 'q', holes: ['b40', 'b38', 'b39'], to: { e: 'GND' } },
        ],
      );
      rig.doc.supplies = [{ id: 's', x: 0, z: 90, volts: 5, limit: 5 }];
      rig.doc.wires.push(
        { id: 's1', a: { board: 's', hole: '+' }, b: h('c39'), color: 'red' },
        { id: 's2', a: { board: 's', hole: '-' }, b: h('e40'), color: 'black' },
      );
      rig.sim.burning = true;
      rig.changed();
      return runDown(rig.doc, rig.sim, 8, true).dead.map((d) => d.id);
    };
    expect(await dies('digitalWrite(2, LOW);')).toEqual([]);
    expect(await dies('')).toEqual(['q']);
  }, 60_000);

  it('gets to the moment it’s asked for, to the last bit', () => {
    const b = lamp(220);
    b.run();
    b.sim.advance(0.2);
    const was = b.sim.time;
    b.sim.advance(1e-15);
    expect(b.sim.time).toBeGreaterThan(was);
  });

  it('never comes with burning out switched off, which every circuit starts with', () => {
    const b = lamp();
    b.sim.burning = false;
    expect(b.down(60).dead).toEqual([]);
    expect(new Simulator().burning).toBe(false);
  });
});

describe('what goes, and what’s left of it', () => {
  it('a resistor with too much heat in it, once it has warned', () => {
    const b = new Burner()
      .wire(rail('T+', 9), 'a10')
      .part('r', 'resistor', ['b10', 'b14'], { value: 33 })
      .wire('a14', rail('T-', 14)) as Burner;
    const { after } = b.down(30);
    expect(after).toBeGreaterThan(1);
    expect(b.burnt('r')).toEqual(['Burnt out: 0.8 W, made for ¼ W. Use more ohms, or one made for more watts.']);
    // Open: a meter sees nothing between its legs.
    b.doc.meters = [{ id: 'm', x: 0, z: 90, mode: 'ohm' }];
    b.doc.wires = [
      { id: 'm1', a: { board: 'm', hole: 'V' }, b: h('c10'), color: 'red' },
      { id: 'm2', a: { board: 'm', hole: 'COM' }, b: h('c14'), color: 'black' },
    ];
    expect(ohmmeterVolts(b.doc, new Connectivity(b.doc), 'm', { volts: 2, ohms: 1000 })).toBeCloseTo(2);
  });

  it('a diode, which is a short circuit then and takes what’s behind it along', () => {
    const b = new Burner()
      .wire(rail('T+', 9), 'a10')
      .part('d', '1N4148', ['b10', 'b14'])
      .part('r', 'resistor-5w', ['c14', 'c24'], { value: 10 })
      .wire('a24', rail('T-', 24)) as Burner;
    b.run();
    b.sim.advance(0.4);
    expect(b.says().some((s) => /^Too much current: \d+ mA, limit 200 mA\.$/.test(s))).toBe(true);
    expect(b.down(30).dead.map((d) => d.id)).toEqual(['d']);
    expect(b.burnt('d')[0]).toMatch(/^Burnt out and shorted: \d+ mA, made for 200 mA\. Take less through it\.$/);
    expect(b.v('b14')).toBeGreaterThan(4.9);
  });

  it('a Zener diode by its heat', () => {
    const b = new Burner();
    b.doc.supplies = [{ id: 's', x: 0, z: 90, volts: 12, limit: 5 }];
    b.doc.wires.push(
      { id: 's1', a: { board: 's', hole: '+' }, b: h('a10'), color: 'red' },
      { id: 's2', a: { board: 's', hole: '-' }, b: h('a30'), color: 'black' },
    );
    b.part('r', 'resistor-5w', ['b10', 'b20'], { value: 15 }).part('z', '1N4733A', ['b30', 'c20']);
    expect(b.down(30).dead[0]).toMatchObject({ id: 'z', burnt: { by: 'watts', made: 1 } });
  });

  it('a transistor’s base on its own, so nothing turns it on any more', () => {
    const b = new Burner()
      .wire(rail('T+', 9), 'a10')
      .part('rc', 'resistor', ['b10', 'b14'], { value: 1000 })
      .part('q', '2N3904', ['c16', 'c15', 'c14'])
      // What's left in line keeps the power module from cutting out first.
      .part('rb', 'resistor-5w', ['b15', 'b25'], { value: 10 })
      .toRail('a25', 'T+')
      .toRail('a16', 'T-') as Burner;
    b.run();
    const { dead, cut } = b.down(10);
    expect(cut).toBe(false);
    expect(dead[0].burnt.pin).toBe(2);
    expect(b.burnt('q')[0]).toMatch(/^Its base is burnt out: .+ made for 200 mA\. Put a resistor in line with it/);
    expect(b.v('b14')).toBeCloseTo(5, 1);
  });

  it('an electrolytic capacitor the wrong way round', () => {
    const b = new Burner()
      .wire(rail('T-', 9), 'a10')
      .part('c', 'cap-electrolytic', ['b10', 'b11'], { value: 10e-6 })
      .wire('a11', rail('T+', 14)) as Burner;
    const { after } = b.down(30);
    expect(after).toBeGreaterThan(1);
    expect(after).toBeLessThan(5);
    expect(b.burnt('c')).toEqual(['Burst: 5.0 V backwards. Turn it round.']);
  });

  it('a chip fed backwards, and one with too many volts', () => {
    const back = new Burner().chip('u', '74LS00', 20, false) as Burner;
    back.toRail(sameStrip(pinHole('74LS00', 20, 14)), 'T-', 20).toRail(sameStrip(pinHole('74LS00', 20, 7)), 'T+', 20);
    expect(back.down(10).after).toBeLessThan(1);
    expect(back.burnt('u')).toEqual(['Burnt out: 5.0 V backwards. Swap its + and −.']);
    expect(back.says()).toEqual(back.burnt('u'));

    const high = new Burner();
    high.doc.parts = [];
    high.doc.supplies = [{ id: 's', x: 0, z: 90, volts: 9, limit: 1 }];
    high.chip('u', '74LS00', 20, false);
    high.doc.wires.push(
      { id: 's1', a: { board: 's', hole: '+' }, b: h(sameStrip(pinHole('74LS00', 20, 14))), color: 'red' },
      { id: 's2', a: { board: 's', hole: '-' }, b: h(sameStrip(pinHole('74LS00', 20, 7))), color: 'black' },
    );
    expect(high.down(20).dead).toHaveLength(1);
    expect(high.burnt('u')).toEqual(['Burnt out: 9.0 V, made for 7 V. Give it less.']);
  });

  it('a pin of an Arduino, and only that one', async () => {
    const rig = await onNano(
      'void setup() { pinMode(2, OUTPUT); pinMode(3, OUTPUT); digitalWrite(2, HIGH); digitalWrite(3, HIGH); } void loop() {}',
      [{ def: 'resistor', holes: ['a34', 'a38'], value: 10, to: { a: 'D2', b: 'GND' } }],
    );
    rig.sim.burning = true;
    rig.run(0.2);
    const { dead } = runDown(rig.doc, rig.sim, 20, true);
    const pin = BOARDS.nano.pins.indexOf('D2') + 1;
    expect(dead).toEqual([{ id: 'mcu', burnt: { by: 'amps', at: expect.any(Number), made: 0.04, pin } }]);
    expect(burntText(rig.doc.parts[0], dead[0].burnt)).toMatch(/^D2 is burnt out: \d+ mA, made for 40 mA\./);
    rig.run(0.2);
    expect(rig.now.volts(h('b34'))).toBeCloseTo(0, 1);
    // The board goes on with the rest.
    expect(rig.now.volts(h(`a${rig.column('D3')}`))).toBeGreaterThan(4);
    expect(rig.now.chips.get('mcu')!.powered).toBe(true);
    expect(runDown(rig.doc, rig.sim, 5, true).dead).toEqual([]);
  }, 60_000);

  it('a 3.3 V pin with 5 V on it, but not with a module’s pull-up to 5 V, which is only said', () => {
    const at5V = (ohms?: number): { rig: Rig; dead: string[] } => {
      const rig = new Rig('esp32', '', []);
      const [from, to] = ['5V', 'P27'].map((pin) => `j${rig.column(pin)}`);
      if (ohms) rig.doc.parts.push({ id: 'r', def: 'resistor', pins: [h(from), h(to)], value: ohms });
      else rig.wire(from, to);
      rig.sim.burning = true;
      rig.start();
      const { dead } = runDown(rig.doc, rig.sim, 8, true);
      return { rig, dead: dead.map((d) => burntText(rig.doc.parts[0], d.burnt)) };
    };
    expect(at5V().dead).toEqual(['P27 is burnt out: 5.0 V, made for 3.3 V. Put a divider or a level shifter in line.']);
    const pulled = at5V(4700);
    expect(pulled.dead).toEqual([]);
    expect(pulled.rig.now.problems.map((p) => p.message)).toEqual([
      expect.stringMatching(/^Too much voltage: \d\.\d V on P27, limit 3\.3 V\.$/),
    ]);
  });

  it('a battery whose leads are joined, but not in a moment', () => {
    const b = new Burner();
    b.doc.parts = [];
    b.part('b', 'battery-9v', ['a10', 'a11']).wire('b10', 'b11');
    const { dead, after } = b.down(60);
    expect(dead).toHaveLength(1);
    expect(after).toBeGreaterThan(5);
    expect(b.burnt('b')[0]).toMatch(/^Ruined: 5\.\d A, made for 500 mA\. Take less from it\.$/);
    // It gives nothing any more, so nothing has power.
    expect(b.sim.snapshot().live).toBe(false);
    expect(b.says()).toEqual(b.burnt('b'));
  });
});

describe('what cuts out rather than dying', () => {
  it('a power module, till the power has been off', () => {
    const b = load(5);
    const { dead, cut, after } = b.down(30);
    expect([dead, cut]).toEqual([[], true]);
    expect(after).toBeGreaterThan(1);
    expect(b.doc.parts.every((p) => !p.burnt)).toBe(true);
    expect(b.says()).toEqual([
      'Its top side has cut out: 1.0 A, made for 700 mA. Take something off it, then turn the power off and on.',
    ]);
    expect(b.sim.snapshot().volts(h('a10'))).not.toBeCloseTo(5);
    // The other side goes on.
    expect(b.sim.snapshot().volts(h('B+5'))).toBeCloseTo(5);
    const conn = new Connectivity(b.doc);
    b.sim.run(b.doc, conn, new Set(), false);
    b.doc.parts.find((p) => p.id === 'r')!.value = 100;
    b.sim.run(b.doc, conn, new Set(), true);
    expect(b.v('a10')).toBeCloseTo(5);
    expect(b.says()).toEqual([]);
  });

  it('the USB of a board, and all that’s on it', () => {
    const b = new Burner();
    b.doc.parts = [];
    b.part(
      'n',
      'nano',
      BOARDS.nano.pins.map((_, i) => `a${i + 1}`),
    )
      .part('r', 'resistor-5w', ['b40', 'b50'], { value: 5 })
      .wire(`b${BOARDS.nano.v5}`, 'a40')
      .wire(`b${BOARDS.nano.gnd[0]}`, 'a50');
    expect(b.down(30).cut).toBe(true);
    expect(b.says()).toEqual([
      'Its USB has cut out: 1.0 A, made for 500 mA. Take something off it, then turn the power off and on.',
    ]);
    expect(b.sim.snapshot().live).toBe(false);
  });
});

describe('a board’s own regulator', () => {
  it('cuts out from the heat, which is nothing to it once it’s back on its USB', () => {
    const b = new Burner();
    b.doc.parts = [];
    b.part(
      'n',
      'nano',
      BOARDS.nano.pins.map((_, i) => `a${i + 1}`),
    )
      .part('r', 'resistor-5w', ['b40', 'b50'], { value: 20 })
      .wire(`b${BOARDS.nano.v5}`, 'a40')
      .wire(`b${BOARDS.nano.gnd[0]}`, 'a50');
    b.doc.parts[0].unplugged = true;
    b.doc.supplies = [{ id: 's', x: 0, z: 90, volts: 12, limit: 2 }];
    b.doc.wires.push(
      { id: 's1', a: { board: 's', hole: '+' }, b: h(`c${BOARDS.nano.feed.pin}`), color: 'red' },
      { id: 's2', a: { board: 's', hole: '-' }, b: h('c50'), color: 'black' },
    );
    const { dead, cut } = b.down(30);
    expect([dead, cut]).toEqual([[], true]);
    expect(b.says()[0]).toMatch(/^Its regulator has cut out: /);
    delete b.doc.parts[0].unplugged;
    b.run();
    expect(b.v('a40')).toBeCloseTo(5);
    expect(b.says()).toEqual([]);
  });
});

describe('a dead part stays dead', () => {
  const gone = (): Burner => {
    const b = lamp();
    b.down(1);
    return b;
  };

  it('with the power off and on, saved and opened again', () => {
    const { doc } = gone();
    const read = readDoc(JSON.parse(JSON.stringify(doc)));
    if ('error' in read) throw new Error(read.error);
    expect(read.whole).toBe(true);
    expect(read.doc).toEqual(doc);
    const sim = new Simulator();
    for (const on of [true, false, true]) {
      const r = sim.run(read.doc, new Connectivity(read.doc), new Set(), on);
      expect(r.leds.has('led')).toBe(false);
      expect(r.problems.map((p) => p.gone)).toEqual(['burnt']);
    }
  });

  it('through undoing something else, and comes back dead when its replacement is undone', () => {
    const store = new Store(gone().doc);
    const led = (): PartDoc => store.doc.parts.find((p) => p.id === 'led')!;
    store.update((doc) => (doc.name = 'Lamp'));
    store.undo();
    expect(isDead(led())).toBe(true);
    store.update((doc) => doc.parts.forEach(renew));
    expect(led()).toMatchObject({ renewed: 1 });
    expect(led().burnt).toBeUndefined();
    store.undo();
    expect(isDead(led())).toBe(true);
    store.redo();
    expect(isDead(led())).toBe(false);
    // The new one dies too: undoing what was done before that doesn't bring it back.
    store.update((doc) => (doc.name = 'Lamp'));
    store.update((doc) => burn(doc, [{ id: 'led', burnt: { by: 'amps', at: 1, made: 0.02 } }]), { history: false });
    store.undo();
    expect(led()).toMatchObject({ renewed: 1, burnt: [{ at: 1 }] });
    // And undone further, it's the first one that's dead there.
    store.undo();
    expect(led().burnt![0].at).not.toBe(1);
    expect(led().renewed).toBeUndefined();
  });

  it('but not one of another value that was there before it, which undoing puts back', () => {
    const store = new Store(lamp(330).doc);
    const r = (): PartDoc => store.doc.parts.find((p) => p.id === 'r')!;
    store.update(() => (r().value = 10));
    store.update((doc) => burn(doc, [{ id: 'r', burnt: { by: 'watts', at: 1, made: 0.25 } }]), { history: false });
    store.undo();
    expect(r()).toMatchObject({ value: 330 });
    expect(r().burnt).toBeUndefined();
    store.redo();
    expect(isDead(r())).toBe(true);
    // A Nano is the same one whatever its programmer is set to write.
    const board = createDoc();
    board.parts.push({ id: 'n', def: 'nano', pins: BOARDS.nano.pins.map((_, i) => h(`a${i + 1}`)) });
    const other = new Store(board);
    other.update((doc) => (doc.parts[0].value = 1));
    other.update((doc) => burn(doc, [{ id: 'n', burnt: { by: 'volts', at: 30, made: 20 } }]), { history: false });
    other.undo();
    expect(isDead(other.doc.parts[0])).toBe(true);
  });

  it('but a copy of it is a new part', () => {
    const { doc } = gone();
    doc.burns = true;
    const clean = (copy: CircuitDoc): boolean => copy.parts.length > 0 && copy.parts.every((p) => !p.burnt);
    expect(clean(partsAlone(doc, new Set(['led'])))).toBe(true);
    const board = boardWithParts(doc, 'b1')!;
    expect(clean(board)).toBe(true);
    expect(board.burns).toBe(true);
    // A whole circuit added from a file is that circuit, dead parts and all.
    const into = createDoc();
    mergeInto(into, doc, 0, 200);
    expect(clean(into)).toBe(false);
  });

  it('leaves out what makes no sense in a file', () => {
    const doc = gone().doc as unknown as { parts: Record<string, unknown>[]; burns: unknown };
    doc.burns = 'yes';
    doc.parts.find((p) => p.id === 'led')!.burnt = [
      { by: 'amps', at: 'much', made: 1 },
      { by: 'amps', at: 1, made: 1, pin: 9 },
      { by: 'amps', at: 1, made: 0.02, pin: 1 },
    ];
    const read = readDoc(doc);
    if ('error' in read) throw new Error(read.error);
    expect(read.doc.burns).toBeUndefined();
    expect(read.doc.parts.find((p) => p.id === 'led')!.burnt).toEqual([{ by: 'amps', at: 1, made: 0.02, pin: 1 }]);
  });
});

describe('which circuits have parts burn out', () => {
  const led = { id: 'x', def: 'led-red', pins: [h('a1'), h('a2')] };

  it('one that gets its first part now, if they’re to; never one that’s there already', () => {
    const add = (doc: CircuitDoc): unknown => doc.parts.push({ ...led });
    const fresh = createDoc();
    addParts(fresh, true, add);
    expect(fresh.burns).toBe(true);
    const off = createDoc();
    addParts(off, false, add);
    expect(off.burns).toBeUndefined();
    const old = { ...createDoc(), parts: [{ ...led }] };
    addParts(old, true, add);
    expect(old.burns).toBeUndefined();
  });

  it('takes it from a circuit added to an empty desk, and from nothing added to one with parts', () => {
    const old: CircuitDoc = { ...createDoc(), parts: [{ ...led }] };
    const anew: CircuitDoc = { ...createDoc(), parts: [{ ...led }], burns: true };
    const both = (doc: CircuitDoc, from: CircuitDoc): boolean => {
      mergeInto(doc, from, 0, 200);
      return !!doc.burns;
    };
    expect(both(createDoc(), old)).toBe(false);
    expect(both(createDoc(), anew)).toBe(true);
    expect(both(structuredClone(old), anew)).toBe(false);
  });

  it('keeps it as it’s set through undo, but gives an old circuit back as it was', () => {
    const store = new Store({ ...createDoc(), parts: [{ ...led }] });
    store.update((doc) => (doc.name = 'Old'));
    store.update((doc) => (doc.burns = true), { history: false });
    store.undo();
    expect(store.doc.burns).toBe(true);
    const cleared = new Store({ ...createDoc(), parts: [{ ...led }] });
    cleared.update((doc) => (doc.parts = []));
    cleared.update((doc) => addParts(doc, true, (d) => d.parts.push({ ...led })));
    expect(cleared.doc.burns).toBe(true);
    cleared.undo();
    cleared.undo();
    expect(cleared.doc.parts).toHaveLength(1);
    expect(cleared.doc.burns).toBeUndefined();
  });
});
