import { describe, expect, it } from 'vitest';
import { createDoc, type CircuitDoc } from '../src/engine/circuit';
import { buildNets } from '../src/engine/schematic/nets';
import { drawSchematic, SHEET_H, SHEET_W } from '../src/engine/schematic/schematic';
import { partRef, sourceRef } from '../src/ui/refs';
import { schematicPdf } from '../src/ui/pdf';
import { sheetSvg } from '../src/ui/schematic-svg';

const files = import.meta.glob('../src/app/examples/*.breadboard.json', { eager: true, import: 'default' });
const examples = Object.entries(files).map(([path, doc]) => [path.split('/').pop()!, doc as CircuitDoc] as const);

const refOf = (doc: CircuitDoc) => {
  const parts = new Set(doc.parts.map((p) => p.id));
  return (id: string): string => (parts.has(id) ? partRef(doc, id) : sourceRef(doc, id));
};
const draw = (doc: CircuitDoc) => drawSchematic(doc, { refOf: refOf(doc), title: 'Test', date: '1 January 2026' });

describe('schematic', () => {
  it('puts nothing of its own into the page from a part’s id, which is whatever a shared file says', () => {
    const doc = createDoc();
    doc.parts.push({
      id: 'x" onmouseover="alert(1)',
      def: 'resistor',
      pins: ['a10', 'a15'].map((hole) => ({ board: 'b1', hole })),
      value: 1000,
    });
    const svg = draw(doc)
      .sheets.map((s) => sheetSvg(s))
      .join('');
    expect(svg).toContain('data-part="x&quot; onmouseover=&quot;alert(1)"');
    expect(svg).not.toContain('" onmouseover="');
  });

  it('finds the examples', () => {
    expect(examples.length).toBeGreaterThanOrEqual(6);
  });

  it.each(examples)('%s: names signal nets once each, supplies by their voltage', (_, doc) => {
    const { nets } = buildNets(doc, refOf(doc));
    // Supply nets may share a name (a power module's two sides are one supply).
    const names = nets.filter((n) => n.volts === null).map((n) => n.name);
    expect(names.filter((n, i) => names.indexOf(n) !== i)).toEqual([]);
    for (const n of nets) if (n.volts !== null) expect(n.name).toMatch(n.volts === 0 ? /^GND/ : /^\+[\d.]+V/);
    expect(nets.some((n) => n.volts === 0)).toBe(true);
    // Each is one circuit, with one ground, and what most of it runs on is the plain supply.
    expect(new Set(nets.flatMap((n) => (n.volts === 0 ? [n.name] : [])))).toEqual(new Set(['GND']));
    const pins = (more: boolean) =>
      Math.max(0, ...nets.filter((n) => n.volts && n.name.includes('_') === more).map((n) => n.pins.length));
    expect(pins(true)).toBeLessThanOrEqual(pins(false));
  });

  // The 8-bit computer is 22 sheets of it, and a CI machine can be slow.
  it.each(examples)(
    '%s: draws every part once, apart and on its sheet',
    (_, doc) => {
      const sch = draw(doc);
      expect(sch.sheets.length).toBeGreaterThan(0);
      const placed = sch.sheets.flatMap((s) => s.parts.map((p) => p.id));
      const bench = [...(doc.supplies ?? []), ...(doc.generators ?? [])];
      expect(placed.sort()).toEqual([...doc.parts, ...bench].map((p) => p.id).sort());
      for (const sheet of sch.sheets) {
        for (const [i, a] of sheet.parts.entries()) {
          const A = a.box;
          expect(A.x).toBeGreaterThanOrEqual(0);
          expect(A.y).toBeGreaterThanOrEqual(0);
          expect(A.x + A.w).toBeLessThanOrEqual(SHEET_W);
          expect(A.y + A.h).toBeLessThanOrEqual(SHEET_H);
          for (const b of sheet.parts.slice(i + 1)) {
            const B = b.box;
            const apart = A.x + A.w <= B.x || B.x + B.w <= A.x || A.y + A.h <= B.y || B.y + B.h <= A.y;
            expect(apart, `${a.ref} and ${b.ref}`).toBe(true);
          }
        }
      }
    },
    20_000,
  );

  it.each(examples)(
    '%s: draws wires, and makes an SVG and a PDF',
    (_, doc) => {
      const sch = draw(doc);
      expect(sch.sheets.flatMap((s) => s.prims).some((p) => p.k === 'path' && p.ink === 'wire')).toBe(true);
      for (const s of sch.sheets) expect(sheetSvg(s)).toMatch(/^<svg[\s\S]*<\/svg>$/);
      const pdf = new TextDecoder('latin1').decode(schematicPdf(sch, 'Test'));
      expect(pdf.startsWith('%PDF-1.4')).toBe(true);
      expect(pdf).toContain(`/Count ${sch.sheets.length}`);
      expect(pdf.trimEnd().endsWith('%%EOF')).toBe(true);
    },
    20_000,
  );

  it.each(['nand-gate', '4-bit-counter', '4-bit-register'])(
    '%s: wires every pin, loops round a chip included',
    (name) => {
      const doc = examples.find(([file]) => file.startsWith(name))![1];
      const tags = draw(doc)
        .sheets.flatMap((s) => s.prims)
        .filter((p) => p.k === 'path' && p.ink === 'flag');
      expect(tags.length).toBe(0);
    },
  );

  it('draws an empty circuit as one empty sheet without failing', () => {
    const doc = { ...examples[0][1], parts: [], wires: [], supplies: [], probes: [] } as CircuitDoc;
    expect(() => draw(doc)).not.toThrow();
  });

  it('keeps a bench supply on the same sheet as the board it powers', () => {
    const base = examples.find(([name]) => name.includes('4-bit-register'))![1];
    const boardId = base.boards[0].id;
    const doc: CircuitDoc = {
      ...base,
      supplies: [{ id: 'ps_test', x: -120, z: -200, volts: 5, limit: 1 }],
      wires: [
        ...base.wires,
        { id: 'w_ps_pos', color: 'red', a: { board: 'ps_test', hole: '+' }, b: { board: boardId, hole: 'T+1' } },
        {
          id: 'w_ps_neg',
          color: 'black',
          a: { board: 'ps_test', hole: '-' },
          b: { board: boardId, hole: 'T-1' },
        },
      ],
    };
    const sch = draw(doc);
    expect(sch.sheets.length).toBe(1);
    expect(sch.sheets[0].parts.some((p) => p.id === 'ps_test')).toBe(true);
    const fed = sch.nets.filter((n) => n.pins.some((p) => p.part === 'ps_test'));
    expect(fed).toHaveLength(2);
    for (const n of fed) expect(new Set(n.pins.map((p) => p.part)).size).toBeGreaterThan(3);
  });

  it('gives batteries that aren’t joined a ground each, and one between them once they are', () => {
    const at = (hole: string) => ({ board: 'b1', hole });
    const doc: CircuitDoc = {
      ...createDoc(),
      boards: [{ id: 'b1', type: 'bb830', x: 0, z: 0 }],
      parts: [
        { id: 'b1t', def: 'battery-9v', pins: [at('T+5'), at('T-5')] },
        { id: 'b2t', def: 'battery-9v', pins: [at('B+5'), at('B-5')] },
        { id: 'r1', def: 'resistor', pins: [at('a10'), at('a15')], value: 1000 },
      ],
      wires: [],
    };
    const supplies = () =>
      draw(doc)
        .nets.flatMap((n) => (n.volts === null ? [] : [n.name]))
        .sort();
    const said = (words: string) => draw(doc).sheets[0].prims.filter((p) => p.k === 'text' && p.s === words).length;
    expect(supplies()).toEqual(['+9V', '+9V_2', 'GND', 'GND_2']);
    // The first is the plain sign, as ever.
    expect([said('GND'), said('GND_2')]).toEqual([0, 1]);
    // Something from one to the other doesn't make them one ground; a wire does.
    doc.wires.push(
      { id: 'w1', color: 'black', a: at('T-10'), b: at('b10') },
      { id: 'w2', color: 'black', a: at('B-10'), b: at('b15') },
    );
    expect(supplies()).toContain('GND_2');
    doc.wires.push({ id: 'w3', color: 'black', a: at('T-20'), b: at('B-20') });
    expect(supplies()).toEqual(['+9V', '+9V_2', 'GND']);
  });

  it('draws a signal generator with its wave, on the nets its leads are on', () => {
    const doc: CircuitDoc = {
      ...examples[0][1],
      boards: [{ id: 'b1', type: 'bb830', x: 0, z: 0 }],
      parts: [{ id: 'r1', def: 'resistor', pins: ['a10', 'a15'].map((hole) => ({ board: 'b1', hole })), value: 1000 }],
      wires: [
        { id: 'w1', color: 'red', a: { board: 'g1', hole: 'OUT' }, b: { board: 'b1', hole: 'c10' } },
        { id: 'w2', color: 'black', a: { board: 'g1', hole: 'GND' }, b: { board: 'b1', hole: 'c15' } },
      ],
      generators: [{ id: 'g1', x: 0, z: -100, wave: 'sine', hz: 1000, volts: 5, offset: 0 }],
    };
    const sch = draw(doc);
    expect(sch.sheets[0].parts.map((p) => p.ref).sort()).toEqual(['FG1', 'R1']);
    expect(sch.sheets[0].prims.some((p) => p.k === 'text' && p.s === '1 kHz, 5 V p-p')).toBe(true);
    const pins = (part: string) => sch.nets.filter((n) => n.pins.some((p) => p.part === part)).map((n) => n.id);
    expect(pins('g1')).toEqual(pins('r1'));
    expect(pins('g1')).toHaveLength(2);
  });
});
