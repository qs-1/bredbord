import { describe, expect, it } from 'vitest';
import { benchDoc } from '../src/app/bench';
import { EXAMPLES } from '../src/app/example';
import { createDoc, type CircuitDoc } from '../src/engine/circuit';
import { DOC_VERSION, readDoc, tooMany } from '../src/engine/document';

const read = (raw: unknown): { doc: CircuitDoc; notes: string[] } => {
  const r = readDoc(raw);
  if ('error' in r) throw new Error(r.error);
  return r;
};

describe('reading saved circuits', () => {
  it('reads back every example and the benchmark exactly as saved', async () => {
    for (const doc of [...(await Promise.all(EXAMPLES.map((e) => e.make()))), benchDoc()]) {
      const saved = JSON.parse(JSON.stringify(doc));
      const { doc: back, notes } = read(saved);
      expect(notes).toEqual([]);
      expect(back).toEqual(saved);
    }
  });

  it('keeps loaded Nano firmware in saved circuits', () => {
    const doc = createDoc();
    doc.parts.push({
      id: 'nano1',
      def: 'nano',
      pins: Array.from({ length: 30 }, () => ({ board: 'b1', hole: 'a1' })),
      firmware: 'AQID',
      firmwareName: 'blink.hex',
    });
    expect(read(JSON.parse(JSON.stringify(doc))).doc.parts[0]).toMatchObject({
      firmware: 'AQID',
      firmwareName: 'blink.hex',
    });
  });

  it('reads scopes and their terminals, and rejects an invalid scope terminal', () => {
    const doc = createDoc();
    doc.scopes = [{ id: 'o1', x: 180, z: -70, timebase: 0.5, voltsPerDiv: 1 }];
    doc.wires.push(
      { id: 'w1', a: { board: 'o1', hole: 'GND' }, b: { board: 'b1', hole: 'T-1' }, color: 'black' },
      { id: 'w2', a: { board: 'o1', hole: 'CH1' }, b: { board: 'b1', hole: 'T+1' }, color: 'yellow' },
      { id: 'w3', a: { board: 'o1', hole: 'NOPE' }, b: { board: 'b1', hole: 'a1' }, color: 'blue' },
    );
    const { doc: back, notes } = read(JSON.parse(JSON.stringify(doc)));
    expect(back.scopes).toEqual(doc.scopes);
    expect(back.wires.map((w) => w.id)).toEqual(['w1', 'w2']);
    expect(notes).toHaveLength(1);
  });

  describe('with a four-channel scope', () => {
    const scoped = (set: object, hole = 'CH3'): Record<string, unknown> => ({
      ...createDoc(),
      scopes: [{ id: 'o1', x: 0, z: -90, timebase: 0.5, voltsPerDiv: 1, ...set }],
      wires: [{ id: 'w1', a: { board: 'o1', hole }, b: { board: 'b1', hole: 'a1' }, color: 'blue' }],
    });
    const back = (raw: unknown) => {
      const r = readDoc(JSON.parse(JSON.stringify(raw)));
      if ('error' in r) throw new Error(r.error);
      return r;
    };

    it('reads it back exactly as saved, with everything on it set', () => {
      const set = {
        ...{ channels: 4, voltsPerDiv: 10, voltsPerDiv2: 0.05, voltsPerDiv3: 10, voltsPerDiv4: 2 },
        ...{ wide1: true, wide3: true, offset3: -1.4, offset4: 3, off2: true, off4: true },
        ...{ ac3: true, ac4: true, flip1: true, flip3: true, chosen: 'CH3' },
        trigger: { source: 'CH4', edge: 'fall', mode: 'normal', level: -72 },
        fft: { source: 'CH3', top: 5000, log: true, volts: true },
      };
      for (const hole of ['CH3', 'CH4']) {
        const doc = scoped(set, hole);
        const r = back(doc);
        expect(r.doc.scopes).toEqual(doc.scopes);
        expect(r.doc.wires).toEqual(doc.wires);
        expect(r).toMatchObject({ notes: [], whole: true });
      }
    });

    it('has no third socket on one with two', () => {
      const r = back(scoped({}));
      expect(r.doc.wires).toEqual([]);
      expect(r.whole).toBe(false);
      expect(back(scoped({}, 'CH2')).whole).toBe(true);
    });

    it('never writes over a newer version’s settings it can only come near', () => {
      const trigger = { source: 'CH1', edge: 'rise', mode: 'auto' };
      const fft = { source: 'CH1', top: 5000 };
      for (const beyond of [
        { channels: 8 },
        { channels: 'four' },
        { voltsPerDiv: 50 },
        { voltsPerDiv: 20 },
        { voltsPerDiv2: 0.001 },
        { timebase: 1e-7 },
        { trigger: { ...trigger, source: 'CH3' } },
        { channels: 4, trigger: { ...trigger, source: 'CH9' } },
        { channels: 4, chosen: 'CH9' },
        { fft: { ...fft, source: 'CH3' } },
        { fft: { ...fft, top: 1e9 } },
      ])
        expect(back(scoped(beyond, 'CH1')).whole, JSON.stringify(beyond)).toBe(false);
      // Older versions had steps between ours.
      expect(back(scoped({ voltsPerDiv: 3, timebase: 0.03, trigger, fft }, 'CH1')).whole).toBe(true);
    });

    it('hands back what it doesn’t know inside the trigger and the frequencies', () => {
      const trigger = { source: 'CH1', edge: 'rise', mode: 'auto', holdoff: 0.1 };
      const fft = { source: 'CH2', top: 5000, window: 'flat top' };
      const r = back(scoped({ trigger, fft, invert: 'soon' }, 'CH1'));
      expect(r.doc.scopes![0]).toMatchObject({ trigger, fft, invert: 'soon' });
      expect(r.whole).toBe(true);
    });

    it('forgets 20 V a division where an older version has turned it to something else since', () => {
      const r = back(scoped({ voltsPerDiv: 5, wide1: true, wide2: true }, 'CH1'));
      expect(r.doc.scopes).toEqual([{ id: 'o1', x: 0, z: -90, timebase: 0.5, voltsPerDiv: 5 }]);
      expect(r.whole).toBe(true);
    });
  });

  it('turns away things that aren’t circuits, and circuits from a newer version', () => {
    for (const junk of [null, 42, 'circuit', [], {}, { version: 1 }, { version: '1', boards: [] }])
      expect('error' in readDoc(junk)).toBe(true);
    const newer = readDoc({ ...createDoc(), version: DOC_VERSION + 1 });
    expect('error' in newer && newer.error).toMatch(/newer/);
  });

  it('turns away things nested thousands deep, and keeps what’s a little deep', () => {
    const nested = (deep: number): unknown => JSON.parse('['.repeat(deep) + ']'.repeat(deep));
    const saved = JSON.parse(JSON.stringify(createDoc()));
    for (const junk of [
      { ...saved, more: nested(50_000) },
      { ...saved, boards: [{ ...saved.boards[0], more: nested(50_000) }] },
    ])
      expect(readDoc(junk)).toEqual({ error: 'That isn’t a saved circuit' });
    // What a newer version might add.
    expect(read({ ...saved, more: nested(20) }).doc).toEqual({ ...saved, more: nested(20) });
  });

  it('leaves out what doesn’t make sense, and says so', () => {
    const doc = createDoc();
    doc.parts.push(
      {
        id: 'p2',
        def: 'resistor',
        pins: [
          { board: 'b1', hole: 'a1' },
          { board: 'b1', hole: 'a5' },
        ],
      },
      {
        id: 'p3',
        def: 'flux-capacitor',
        pins: [
          { board: 'b1', hole: 'a7' },
          { board: 'b1', hole: 'a9' },
        ],
      },
      // A resistor with one leg, and one into a board that isn't there.
      { id: 'p4', def: 'resistor', pins: [{ board: 'b1', hole: 'b1' }] },
      {
        id: 'p5',
        def: 'resistor',
        pins: [
          { board: 'b9', hole: 'a1' },
          { board: 'b9', hole: 'a5' },
        ],
      },
    );
    doc.wires.push(
      { id: 'w6', a: { board: 'b1', hole: 'j1' }, b: { board: 'b1', hole: 'j9' }, color: 'blue' },
      { id: 'w7', a: { board: 'b1', hole: 'j10' }, b: { board: 'b1', hole: 'z99' }, color: 'blue' },
    );
    const { doc: back, notes } = read(JSON.parse(JSON.stringify(doc)));
    expect(back.parts.map((p) => p.id)).toEqual(['p2']);
    expect(back.wires.map((w) => w.id)).toEqual(['w6']);
    expect(notes).toHaveLength(2);
  });

  it('keeps what a newer version added to things it knows, and says the circuit is whole', () => {
    const doc = createDoc();
    doc.parts.push({
      id: 'p2',
      def: 'resistor',
      pins: [
        { board: 'b1', hole: 'a1' },
        { board: 'b1', hole: 'a5' },
      ],
    });
    doc.wires.push({ id: 'w3', a: { board: 'b1', hole: 'j1' }, b: { board: 'b1', hole: 'j9' }, color: 'blue' });
    const saved = JSON.parse(JSON.stringify(doc));
    saved.nextId = 4;
    saved.climate = { celsius: 21 };
    saved.boards[0].tilt = 3;
    saved.parts[0].label = 'Pull-up';
    saved.wires[0].gauge = 22;
    const r = readDoc(saved);
    expect(r).toMatchObject({ notes: [], whole: true });
    expect('doc' in r && r.doc).toEqual(saved);
  });

  it('isn’t whole once anything is left out or taken for something else', () => {
    const whole = (change: (doc: Record<string, any>) => void): boolean => {
      const doc = JSON.parse(JSON.stringify(createDoc()));
      doc.wires.push({ id: 'w3', a: { board: 'b1', hole: 'j1' }, b: { board: 'b1', hole: 'j9' }, color: 'blue' });
      doc.meters = [{ id: 'm4', x: 200, z: 0, mode: 'ohm' }];
      change(doc);
      const r = readDoc(doc);
      return 'whole' in r && r.whole;
    };
    expect(whole((d) => (d.meters[0].mode = 'dcv'))).toBe(true);
    expect(whole((d) => d.parts.push({ id: 'p9', def: 'flux-capacitor', pins: [] }))).toBe(false);
    expect(whole((d) => (d.wires[0].color = 'brown'))).toBe(false);
    expect(whole((d) => (d.meters[0].mode = 'frequency'))).toBe(false);
    expect(whole((d) => (d.boards[0].type = 'bb1660'))).toBe(false);
  });

  it('keeps handing out unused ids even when the saved counter is behind', () => {
    const doc = createDoc();
    doc.wires.push({ id: 'w40', a: { board: 'b1', hole: 'j1' }, b: { board: 'b1', hole: 'j9' }, color: 'red' });
    doc.nextId = 3;
    expect(read(JSON.parse(JSON.stringify(doc))).doc.nextId).toBe(41);
  });

  it('drops a second thing with an id already taken, and tidies bad values', () => {
    const raw = {
      ...createDoc(),
      wires: [
        {
          id: 'w2',
          a: { board: 'b1', hole: 'j1' },
          b: { board: 'b1', hole: 'j9' },
          color: 'chartreuse',
          points: [{ x: 1, z: 2 }, { x: 'no' }],
        },
        { id: 'w2', a: { board: 'b1', hole: 'j2' }, b: { board: 'b1', hole: 'j8' }, color: 'red' },
      ],
      supplies: [{ id: 's3', x: 0, z: 0, volts: 500, limit: -1 }],
      probes: [
        { id: 'p4', at: { board: 's3', hole: '+' }, break: 'rise' },
        { id: 'p5', at: { board: 'b1', hole: 'a1' }, break: 'sideways' },
      ],
    };
    const { doc } = read(raw);
    expect(doc.wires).toEqual([
      {
        id: 'w2',
        a: { board: 'b1', hole: 'j1' },
        b: { board: 'b1', hole: 'j9' },
        color: 'red',
        points: [{ x: 1, z: 2 }],
      },
    ]);
    expect(doc.supplies?.[0].volts).toBe(30);
    expect(doc.supplies?.[0].limit).toBeGreaterThan(0);
    expect(doc.probes).toEqual([
      { id: 'p4', at: { board: 's3', hole: '+' }, break: 'rise' },
      { id: 'p5', at: { board: 'b1', hole: 'a1' } },
    ]);
  });

  it('gives a resistor or capacitor of nothing its default, and keeps others in range', () => {
    const doc = createDoc();
    const two = [
      { board: 'b1', hole: 'a1' },
      { board: 'b1', hole: 'a5' },
    ];
    doc.parts.push(
      { id: 'r1', def: 'resistor', pins: two, value: 0 },
      { id: 'r2', def: 'resistor', pins: two, value: -220 },
      { id: 'r3', def: 'resistor', pins: two, value: 1e-30 },
      { id: 'c1', def: 'cap-ceramic', pins: two, value: 1e9 },
      { id: 'c2', def: 'cap-ceramic', pins: two, value: 100e-9 },
    );
    const parts = read(JSON.parse(JSON.stringify(doc))).doc.parts;
    expect(parts.map((p) => p.value)).toEqual([undefined, undefined, 0.001, 100, 100e-9]);
  });

  it('caps how much a circuit can hold, and says what it left out', () => {
    const doc = createDoc();
    const wire = (i: number) => ({
      id: `w${i}`,
      a: { board: 'b1', hole: 'a1' },
      b: { board: 'b1', hole: 'a2' },
      color: 'red' as const,
    });
    doc.wires = Array.from({ length: 20005 }, (_, i) => wire(i));
    doc.wires[0].points = Array.from({ length: 500 }, (_, i) => ({ x: i, z: 0 }));
    doc.boards.push({ id: 'far', type: 'bb830', x: 1e9, z: 0 });
    const { doc: back, notes } = read(JSON.parse(JSON.stringify(doc)));
    expect(back.wires).toHaveLength(20000);
    expect(back.wires[0].points).toHaveLength(200);
    expect(back.boards.map((b) => b.id)).toEqual(['b1']);
    expect(notes).toEqual(['Skipped 5 wires to missing holes', 'Skipped 1 invalid item']);
  });

  it('knows when more would be left out', () => {
    const doc = createDoc();
    const n = (length: number) => ({ length });
    expect(
      tooMany(doc, { boards: n(999), parts: n(10_000), wires: n(20_000), notes: n(100), scopes: n(100) }),
    ).toBeNull();
    expect(tooMany(doc, { boards: n(1000) })).toBe(
      'That would make 1,001 boards, and a circuit can have 1,000 at most',
    );
    expect(tooMany(doc, { scopes: n(101) })).toBe(
      'That would make 101 oscilloscopes, and a circuit can have 100 at most',
    );
    // Too many already is no reason to turn away something else.
    doc.notes = Array.from({ length: 101 }, (_, i) => ({ id: `n${i}`, at: { board: 'b1', hole: 'a1' }, text: 'x' }));
    expect(tooMany(doc, { parts: n(1), notes: n(0) })).toBeNull();
  });

  it('gives new pieces ids of their own, however big the numbers in the file', () => {
    const doc = createDoc();
    doc.wires.push({
      id: 'w99999999999999999999',
      a: { board: 'b1', hole: 'a1' },
      b: { board: 'b1', hole: 'a9' },
      color: 'red',
    });
    for (const nextId of [1, 1e300]) {
      const { nextId: next } = read({ ...JSON.parse(JSON.stringify(doc)), nextId }).doc;
      expect(`w${next + 1}`).not.toBe(`w${next}`);
    }
  });

  it('leaves out an EEPROM image too big for any chip', () => {
    const doc = createDoc();
    doc.parts.push({
      id: 'e1',
      def: '28C16',
      pins: Array.from({ length: 24 }, () => ({ board: 'b1', hole: 'a1' })),
      data: 'A'.repeat(200_000),
    });
    expect(read(JSON.parse(JSON.stringify(doc))).doc.parts[0].data).toBeUndefined();
  });
});
