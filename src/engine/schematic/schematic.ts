// A schematic drawn from the desk. Parts go on letter-size sheets laid out the way they sit on the
// boards: a board's parts above its channel in one row, the chips across it in the next, the parts
// below it in a third, boards in reading order. Supplies get a ground or supply symbol at each pin
// rather than wires. Everything else is wired where a short wire can be found, and labelled with its
// net's name where it can't or where the net carries on to another sheet.

import type { CircuitDoc } from '../circuit';
import { PARTS } from '../parts';
import { unitOf } from '../rails';
import { Pen, placePoint, placePrim, primBox, roundRect, type Box, type Place, type Prim, type TextPrim } from './draw';
import { buildNets, deskPoint, type SchNet } from './nets';
import { Router, type PinEnd, type Polyline } from './route';
import { DX, DY, G, generatorSymbol, partSymbol, SIZE, supplySymbol, type Dir, type Sym } from './symbols';
import { roomFor } from './text';

/** US Letter, landscape, in hundredths of an inch. */
export const SHEET_W = 1100;
export const SHEET_H = 850;
/** Where parts may go: inside the frame, above the title block. */
const AREA = { x0: 60, y0: 60, x1: 1040, y1: 750 };

export interface SchematicPart {
  id: string;
  ref: string;
  /** Where it sits on its sheet, for finding it again. */
  box: Box;
}

export interface Sheet {
  prims: Prim[];
  parts: SchematicPart[];
}

export interface Schematic {
  sheets: Sheet[];
  nets: SchNet[];
  /** The sheets (0-based) each net appears on. */
  netSheets: number[][];
}

export interface SchematicOptions {
  /** A part's or bench source's reference name (R1, U2, PS1). */
  refOf(id: string): string;
  title: string;
  /** When it was drawn, in words, for the title block. */
  date: string;
}

interface Item {
  id: string;
  sym: Sym;
  ref: string;
  rot: Place['rot'];
  /** Net of each of the symbol's pins. */
  nets: number[];
  desk: { x: number; z: number };
  group: string;
  /** True for a bench supply or a signal generator: tucked into the board it's wired to when a row has room. */
  supply?: boolean;
  /** 0 above the channel, 1 across it, 2 below. */
  band: number;
  /** What it takes up with its words and supply symbols, relative to its origin. */
  foot: Box;
  /** Pins expected to carry a flag, with the other sheets their net is on. */
  flags: Map<number, string>;
  /** Origin on the sheet. */
  x: number;
  y: number;
  sheet: number;
}

const snap = (v: number): number => Math.round(v / G) * G;

export function drawSchematic(doc: CircuitDoc, opts: SchematicOptions): Schematic {
  const { nets, netOf } = buildNets(doc, opts.refOf);
  const items = makeItems(doc, nets, netOf, opts.refOf);
  let pages = placeItems(items, nets);
  // Laid out once to see which pins end up alone on their sheet (they'll carry a flag with their
  // net's name), then again with room kept for those flags.
  let netSheets = sheetsOfNets(items, nets);
  for (const it of items) {
    it.flags = lonelyPins(it, items, nets, netSheets);
    it.foot = footprint(it, nets);
  }
  pages = placeItems(items, nets);
  netSheets = sheetsOfNets(items, nets);
  const sheetCount = Math.max(1, pages.length);
  const sheets: Sheet[] = [];
  for (let s = 0; s < sheetCount; s++) {
    sheets.push(drawSheet(pages[s] ?? [], s, sheetCount, nets, netSheets, opts));
  }
  return { sheets, nets, netSheets };
}

/** The sheets (0-based, in order) each net has pins on. */
function sheetsOfNets(items: Item[], nets: SchNet[]): number[][] {
  const out: number[][] = nets.map(() => []);
  for (const it of items) for (const n of it.nets) if (n >= 0 && !out[n].includes(it.sheet)) out[n].push(it.sheet);
  for (const list of out) list.sort((a, b) => a - b);
  return out;
}

/** The item's pins whose net has no other pin on its sheet: what each one's flag will say. */
function lonelyPins(item: Item, items: Item[], nets: SchNet[], netSheets: number[][]): Map<number, string> {
  const out = new Map<number, string>();
  item.nets.forEach((n, k) => {
    if (n < 0 || nets[n].volts !== null || nets[n].pins.length < 2) return;
    let here = 0;
    for (const other of items) if (other.sheet === item.sheet) for (const m of other.nets) if (m === n) here++;
    if (here === 1) out.set(k, otherSheets(netSheets, n, item.sheet));
  });
  return out;
}

// ---- items ----

function makeItems(
  doc: CircuitDoc,
  nets: SchNet[],
  netOf: (part: string, pin: number) => number,
  refOf: (id: string) => string,
): Item[] {
  const items: Item[] = [];
  for (const part of doc.parts) {
    const sym = partSymbol(part);
    const def = PARTS[part.def];
    if (!sym || !def) continue;
    const points = part.pins.map((r) => deskPoint(doc, r));
    const known = points.filter((p): p is { x: number; z: number } => !!p);
    if (!known.length) continue;
    const desk = {
      x: known.reduce((a, p) => a + p.x, 0) / known.length,
      z: known.reduce((a, p) => a + p.z, 0) / known.length,
    };
    const unit = unitOf(doc, part.pins[0].board);
    const board = doc.boards.find((b) => b.id === unit);
    const local = board ? desk.z - board.z : 0;
    const item: Item = {
      id: part.id,
      sym,
      ref: refOf(part.id),
      rot: 0,
      nets: sym.pins.map((p) => netOf(part.id, p.pins[0])),
      desk,
      group: unit,
      band: local < -3 ? 0 : local > 3 ? 2 : 1,
      foot: { x: 0, y: 0, w: 0, h: 0 },
      flags: new Map(),
      x: 0,
      y: 0,
      sheet: 0,
    };
    if (sym.turns) item.rot = turnFor(item, points, nets);
    item.foot = footprint(item, nets);
    items.push(item);
  }
  const sources = [
    ...(doc.supplies ?? []).map((s) => ({ ...s, sym: supplySymbol(s.volts) })),
    ...(doc.generators ?? []).map((g) => ({ ...g, sym: generatorSymbol(g) })),
  ];
  for (const { sym, ...s } of sources) {
    const sNets = [netOf(s.id, 0), netOf(s.id, 1)];
    if (sNets.every((n) => n < 0)) continue;
    // Share the main sheet with the board it powers (the one sharing its nets, or nearest on the desk).
    const sSet = new Set(sNets.filter((n) => n >= 0));
    const boardItems = items.filter((it) => !it.supply);
    const shared = boardItems.find((it) => it.nets.some((n) => sSet.has(n)));
    const nearest =
      shared ??
      boardItems.reduce<Item | undefined>((best, it) => {
        if (!best) return it;
        const d1 = Math.hypot(it.desk.x - s.x, it.desk.z - s.z);
        const d0 = Math.hypot(best.desk.x - s.x, best.desk.z - s.z);
        return d1 < d0 ? it : best;
      }, undefined);
    const board = nearest ? doc.boards.find((b) => b.id === nearest.group) : undefined;
    const item: Item = {
      id: s.id,
      sym,
      ref: refOf(s.id),
      rot: 0,
      nets: sNets,
      desk: { x: s.x, z: s.z },
      group: nearest ? nearest.group : s.id,
      supply: true,
      band: board && s.z > board.z ? 2 : 0,
      foot: { x: 0, y: 0, w: 0, h: 0 },
      flags: new Map(),
      x: 0,
      y: 0,
      sheet: 0,
    };
    item.foot = footprint(item, nets);
    items.push(item);
  }
  return items;
}

/**
 * Which way a two-legged part lies: as it lies on the board, left to right or top to bottom in the
 * same order, but standing up with its supply end up (or its ground end down) when one leg is on a supply.
 */
function turnFor(item: Item, points: ({ x: number; z: number } | null)[], nets: SchNet[]): Place['rot'] {
  const v = item.nets.map((n) => (n >= 0 ? nets[n].volts : null));
  if (v[0] !== null || v[1] !== null) {
    // Which end goes up: the higher supply, or the end that isn't ground.
    const up0 = v[0] !== null && v[1] !== null ? v[0] >= v[1] : v[0] !== null ? v[0] > 0 : !(v[1]! > 0);
    return up0 ? 1 : 3;
  }
  const a = points[item.sym.pins[0].pins[0]];
  const b = points[item.sym.pins[1].pins[0]];
  if (!a || !b) return 0;
  if (Math.abs(b.z - a.z) > Math.abs(b.x - a.x)) return b.z >= a.z ? 1 : 3;
  return b.x >= a.x ? 0 : 2;
}

/** A symbol pin's end and direction where the item sits. */
function pinEnd(item: Item, k: number): PinEnd {
  const p = item.sym.pins[k];
  const place = { rot: item.rot, x: item.x, y: item.y };
  const [x, y] = placePoint(place, p.x, p.y);
  return { x, y, dir: ((p.dir + item.rot) % 4) as Dir };
}

/** The reference and value, placed beside the symbol where it sits at (0, 0). */
function labelsAt(item: Item): TextPrim[] {
  const place = { rot: item.rot, x: 0, y: 0 };
  const body = primBox(item.sym.prims.map((p) => placePrim(place, p)));
  const out: TextPrim[] = [];
  const add = (s: string, x: number, y: number, anchor: TextPrim['anchor'], ink: 'ref' | 'value'): void => {
    if (!s) return;
    // Reference names, and what's printed on a chip, are in the mono face.
    const mono = ink === 'ref' || item.sym.labels === 'chip';
    out.push({ k: 'text', x, y, s, size: ink === 'ref' ? SIZE.ref : SIZE.value, anchor, ink, mono, part: item.id });
  };
  const cx = body.x + body.w / 2;
  const cy = body.y + body.h / 2;
  const right = body.x + body.w;
  const bottom = body.y + body.h;
  if (item.sym.labels === 'chip') {
    const b = item.sym.body!;
    add(item.ref, b.x, b.y - 4, 'start', 'ref');
    add(item.sym.value, b.x, b.y + b.h + 4 + SIZE.value * 0.8, 'start', 'value');
    return out;
  }
  // The first side no pin leaves from: above, right, below, left.
  const sides = new Set(item.sym.pins.map((p) => (p.dir + item.rot) % 4));
  const side = [3, 0, 1, 2].find((d) => !sides.has(d)) ?? 3;
  switch (side) {
    case 3:
      add(item.ref, cx, body.y - 4, 'middle', 'ref');
      add(item.sym.value, cx, bottom + 4 + SIZE.value * 0.8, 'middle', 'value');
      // Nothing below to stop it: the value goes under, unless pins leave downwards too.
      if (sides.has(1) && item.sym.value) {
        out.pop();
        out[0].y = body.y - 4 - SIZE.value - 1;
        add(item.sym.value, cx, body.y - 4, 'middle', 'value');
      }
      break;
    case 0:
      add(item.ref, right + 4, cy - 2, 'start', 'ref');
      add(item.sym.value, right + 4, cy + SIZE.value + 0.5, 'start', 'value');
      break;
    case 1:
      add(item.ref, cx, bottom + 4 + SIZE.ref * 0.8, 'middle', 'ref');
      add(item.sym.value, cx, bottom + 6 + SIZE.ref * 0.8 + SIZE.value, 'middle', 'value');
      break;
    case 2:
      add(item.ref, body.x - 4, cy - 2, 'end', 'ref');
      add(item.sym.value, body.x - 4, cy + SIZE.value + 0.5, 'end', 'value');
      break;
  }
  return out;
}

/** The box a line of text takes up. */
export function textBox(t: TextPrim): Box {
  const w = roomFor(t.s, t.size);
  const asc = t.size * 0.78;
  const desc = t.size * 0.24;
  if (t.up) {
    const y0 = t.anchor === 'start' ? t.y - w : t.anchor === 'middle' ? t.y - w / 2 : t.y;
    return { x: t.x - asc, y: y0, w: asc + desc, h: w };
  }
  const x0 = t.anchor === 'start' ? t.x : t.anchor === 'middle' ? t.x - w / 2 : t.x - w;
  return { x: x0, y: t.y - asc, w, h: asc + desc };
}

const union = (a: Box, b: Box): Box => {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};

/** Everything the item puts on the sheet, with it at (0, 0). */
function footprint(item: Item, nets: SchNet[]): Box {
  const place = { rot: item.rot, x: 0, y: 0 };
  let box = primBox(item.sym.prims.map((p) => placePrim(place, p)));
  for (const t of labelsAt(item)) box = union(box, textBox(t));
  const at = { ...item, x: 0, y: 0 };
  item.sym.pins.forEach((_, k) => {
    const n = item.nets[k];
    if (n < 0) return;
    const marks =
      nets[n].volts !== null
        ? powerSymbol(pinEnd(at, k), nets[n], n)
        : item.flags.has(k)
          ? flag(pinEnd(at, k), nets[n].name, n, item.flags.get(k)!)
          : [];
    for (const p of marks) box = union(box, p.k === 'text' ? textBox(p) : primBox([p]));
  });
  return box;
}

// ---- placement ----

/** Space between neighbours in a row: more where many wires leave the sides facing each other. */
function gapBetween(a: Item, b: Item, nets: SchNet[]): number {
  const facing = (it: Item, dir: Dir): number =>
    it.sym.pins.filter((_, k) => {
      const n = it.nets[k];
      return (
        n >= 0 && nets[n].volts === null && nets[n].pins.length > 1 && pinEnd({ ...it, x: 0, y: 0 }, k).dir === dir
      );
    }).length;
  const wires = facing(a, 0) + facing(b, 2);
  return Math.min(140, 30 + G * Math.ceil(wires / 2));
}

interface Row {
  items: Item[];
  w: number;
  h: number;
}

/** A row of items left to right with room between them, wrapped where it gets wider than the sheet. */
function packRows(list: Item[], nets: SchNet[]): Row[] {
  const width = AREA.x1 - AREA.x0;
  const rows: Row[] = [];
  let row: Row = { items: [], w: 0, h: 0 };
  for (const it of list) {
    const gap = row.items.length ? gapBetween(row.items[row.items.length - 1], it, nets) : 0;
    if (row.items.length && row.w + gap + it.foot.w > width) {
      rows.push(row);
      row = { items: [], w: 0, h: 0 };
    }
    const left = row.items.length ? row.w + gapBetween(row.items[row.items.length - 1], it, nets) : 0;
    it.x = left;
    row.items.push(it);
    row.w = left + it.foot.w;
    row.h = Math.max(row.h, it.foot.h);
  }
  if (row.items.length) rows.push(row);
  return rows;
}

/** How much room the wires between two rows need: more for more nets between them. */
function rowGap(a: Row, b: Row): number {
  const netsIn = (r: Row): Set<number> => new Set(r.items.flatMap((it) => it.nets.filter((n) => n >= 0)));
  const na = netsIn(a);
  let shared = 0;
  for (const n of netsIn(b)) if (na.has(n)) shared++;
  return Math.min(180, 40 + G * Math.ceil(shared / 2));
}

interface Block {
  rows: Row[];
  gaps: number[];
  w: number;
  h: number;
}

function blockOf(rows: Row[]): Block {
  const gaps = rows.slice(1).map((r, i) => rowGap(rows[i], r));
  return {
    rows,
    gaps,
    w: Math.max(0, ...rows.map((r) => r.w)),
    h: rows.reduce((a, r) => a + r.h, 0) + gaps.reduce((a, g) => a + g, 0),
  };
}

/** Puts the items on sheets, in blocks per board. Returns the items of each sheet. */
function placeItems(items: Item[], nets: SchNet[]): Item[][] {
  // Groups (boards and supplies) in reading order: by rows of the desk, then left to right.
  const groups = new Map<string, Item[]>();
  for (const it of items) {
    let g = groups.get(it.group);
    if (!g) groups.set(it.group, (g = []));
    g.push(it);
  }
  const centre = (list: Item[]): { x: number; z: number } => {
    const parts = list.filter((it) => !it.supply);
    const use = parts.length ? parts : list;
    return {
      x: use.reduce((a, it) => a + it.desk.x, 0) / use.length,
      z: use.reduce((a, it) => a + it.desk.z, 0) / use.length,
    };
  };
  const ordered = [...groups.values()]
    .map((list) => ({ list, c: centre(list) }))
    .sort((a, b) => (Math.abs(a.c.z - b.c.z) > 40 ? a.c.z - b.c.z : a.c.x - b.c.x));

  // Each group's rows: above the channel, across it, below it; each left to right as on the desk.
  const blocks: Block[] = [];
  for (const { list } of ordered) {
    const byBand: Item[][] = [0, 1, 2].map((b) =>
      list.filter((it) => !it.supply && it.band === b).sort((a, b) => a.desk.x - b.desk.x),
    );
    // Tuck supplies and generators into a row that already has room so they don't add a row or split sheets.
    for (const s of list.filter((it) => it.supply)) {
      const order = [s.band, ...[0, 1, 2].filter((b) => b !== s.band)];
      const fit = order.find((b) => {
        if (!byBand[b].length) return false;
        const next = [...byBand[b], s].sort((a, b) => a.desk.x - b.desk.x);
        return packRows(next, nets).length === packRows(byBand[b], nets).length;
      });
      const target = fit ?? s.band;
      byBand[target].push(s);
      byBand[target].sort((a, b) => a.desk.x - b.desk.x);
    }
    const rows: Row[] = [];
    for (const inBand of byBand) if (inBand.length) rows.push(...packRows(inBand, nets));
    // A board too tall for one sheet goes over several.
    let chunk: Row[] = [];
    for (const r of rows) {
      if (chunk.length && blockOf([...chunk, r]).h > AREA.y1 - AREA.y0) {
        blocks.push(blockOf(chunk));
        chunk = [];
      }
      chunk.push(r);
    }
    if (chunk.length) blocks.push(blockOf(chunk));
  }

  // Blocks onto sheets, side by side while they fit, then below, then on a new sheet.
  const pages: { block: Block; x: number; y: number }[][] = [];
  let page: { block: Block; x: number; y: number }[] = [];
  let shelfX = 0;
  let shelfY = 0;
  let shelfH = 0;
  const W = AREA.x1 - AREA.x0;
  const H = AREA.y1 - AREA.y0;
  const GAP = 80;
  for (const b of blocks) {
    if (page.length && shelfX + GAP + b.w <= W && shelfY + b.h <= H) {
      page.push({ block: b, x: shelfX + GAP, y: shelfY });
      shelfX += GAP + b.w;
      shelfH = Math.max(shelfH, b.h);
      continue;
    }
    const nextY = page.length ? shelfY + shelfH + GAP : 0;
    if (page.length && nextY + b.h <= H) {
      page.push({ block: b, x: 0, y: nextY });
      shelfX = b.w;
      shelfY = nextY;
      shelfH = b.h;
      continue;
    }
    if (page.length) pages.push(page);
    page = [{ block: b, x: 0, y: 0 }];
    shelfX = b.w;
    shelfY = 0;
    shelfH = b.h;
  }
  if (page.length) pages.push(page);

  // Positions on the sheet, the whole drawing centred in the area.
  return pages.map((p, s) => {
    const w = Math.max(...p.map((e) => e.x + e.block.w));
    const h = Math.max(...p.map((e) => e.y + e.block.h));
    const ox = snap(AREA.x0 + (W - w) / 2);
    const oy = snap(AREA.y0 + Math.max(0, (H - h) / 2) * 0.6);
    const out: Item[] = [];
    for (const { block, x, y } of p) {
      let top = y;
      block.rows.forEach((row, r) => {
        const left = x + (block.w - row.w) / 2;
        for (const it of row.items) {
          // Each item centred on its row's middle line.
          it.x = snap(ox + left + it.x - it.foot.x);
          it.y = snap(oy + top + (row.h - it.foot.h) / 2 - it.foot.y);
          it.sheet = s;
          out.push(it);
        }
        top += row.h + (block.gaps[r] ?? 0);
      });
    }
    return out;
  });
}

// ---- drawing a sheet ----

/** A ground or supply symbol on the end of a pin, pointing the way the pin does. */
function powerSymbol(end: PinEnd, net: SchNet, id: number): Prim[] {
  const dx = DX[end.dir];
  const dy = DY[end.dir];
  // Across the pin's direction.
  const ax = -dy;
  const ay = dx;
  const at = (along: number, across: number): [number, number] => [
    end.x + dx * along + ax * across,
    end.y + dy * along + ay * across,
  ];
  const pen = new Pen().M(end.x, end.y).L(...at(10, 0));
  if (net.volts === 0) {
    // Ground always points down: out of a side pin it turns down first.
    let [gx, gy] = at(10, 0);
    if (end.dir !== 1) {
      if (end.dir === 3) [gx, gy] = [end.x, end.y];
      pen.L(gx, gy + 10);
      gy += 10;
    }
    pen.M(gx - 8, gy).L(gx + 8, gy);
    pen.M(gx - 5, gy + 3.5).L(gx + 5, gy + 3.5);
    pen.M(gx - 2, gy + 7).L(gx + 2, gy + 7);
    const sign: Prim = { k: 'path', ink: 'power', d: pen.d, net: id };
    if (net.name === 'GND') return [sign];
    // One of several that aren't joined says which it is.
    const y = gy + 7 + SIZE.power;
    return [sign, { k: 'text', s: net.name, size: SIZE.power, ink: 'power', net: id, x: gx, y, anchor: 'middle' }];
  }
  pen.M(...at(10, -6)).L(...at(10, 6));
  const [tx, ty] = at(14, 0);
  const text: TextPrim = {
    k: 'text',
    s: net.name,
    size: SIZE.power,
    ink: 'power',
    net: id,
    x: tx,
    y: ty,
    anchor: 'middle',
  };
  if (end.dir === 3) text.y = ty - 1;
  else if (end.dir === 1) text.y = ty + SIZE.power * 0.75;
  else {
    text.anchor = end.dir === 0 ? 'start' : 'end';
    text.y = ty + SIZE.power * 0.35;
  }
  return [{ k: 'path', ink: 'power', d: pen.d, net: id }, text];
}

/**
 * A net's name in a flag on the end of a pin that isn't wired on this sheet, with the other sheets
 * it's on after it.
 */
function flag(end: PinEnd, name: string, id: number, others: string): Prim[] {
  const len = roomFor(name, SIZE.net) + 12;
  const dx = DX[end.dir];
  const dy = DY[end.dir];
  const ax = -dy;
  const ay = dx;
  const at = (along: number, across: number): [number, number] => [
    end.x + dx * along + ax * across,
    end.y + dy * along + ay * across,
  ];
  // A tag: a short lead from the pin, then a box with rounded corners holding the name.
  const [c1x, c1y] = at(4, -5.5);
  const [c2x, c2y] = at(len, 5.5);
  const pen = roundRect(
    new Pen().line(end.x, end.y, ...at(4, 0)),
    Math.min(c1x, c2x),
    Math.min(c1y, c2y),
    Math.abs(c2x - c1x),
    Math.abs(c2y - c1y),
    2.5,
  );
  const up = end.dir === 1 || end.dir === 3;
  const [tx, ty] = at(8, 0);
  const t: TextPrim = {
    k: 'text',
    s: name,
    size: SIZE.net,
    ink: 'net',
    net: id,
    x: up ? tx + SIZE.net * 0.35 : tx,
    y: up ? ty : ty + SIZE.net * 0.35,
    anchor: end.dir === 0 || end.dir === 3 ? 'start' : 'end',
    up,
  };
  const out: Prim[] = [{ k: 'path', ink: 'flag', fill: true, d: pen.d, net: id }, t];
  if (others) {
    const [ox, oy] = at(len + 3, 0);
    out.push({
      k: 'text',
      s: others,
      size: SIZE.net * 0.85,
      ink: 'sheets',
      net: id,
      x: up ? ox + SIZE.net * 0.3 : ox,
      y: up ? oy : oy + SIZE.net * 0.3,
      anchor: t.anchor,
      up,
    });
  }
  return out;
}

/** The sheets a net carries on to, as "[2,3]". */
function otherSheets(netSheets: number[][], net: number, sheet: number): string {
  const others = netSheets[net].filter((s) => s !== sheet).map((s) => s + 1);
  return others.length ? `[${others.join(',')}]` : '';
}

function drawSheet(
  items: Item[],
  sheet: number,
  sheetCount: number,
  nets: SchNet[],
  netSheets: number[][],
  opts: SchematicOptions,
): Sheet {
  const prims: Prim[] = [...frame(sheet, sheetCount, opts)];
  const parts: SchematicPart[] = [];
  const keepClear = (router: Router, list: Prim[], pad = 0): void => {
    for (const p of list) {
      const b = p.k === 'text' ? textBox(p) : primBox([p]);
      router.block(b.x - pad, b.y - pad, b.x + b.w + pad, b.y + b.h + pad);
    }
  };

  // Symbols, their words and supply symbols: drawn once, and kept clear of wires on every try.
  const fixed: { prims: Prim[]; pad: number }[] = [];
  const pins: { end: PinEnd; net: number }[] = [];
  const pinsByNet = new Map<number, PinEnd[]>();
  for (const it of items) {
    const place = { rot: it.rot, x: it.x, y: it.y };
    const symPrims = it.sym.prims.map((p) => ({ ...placePrim(place, p), part: it.id }) as Prim);
    prims.push(...symPrims);
    const body = primBox(symPrims);
    fixed.push({ prims: [{ k: 'path', ink: 'sym', d: new Pen().rect(body.x, body.y, body.w, body.h).d }], pad: 0 });
    const words = labelsAt(it).map((t) => ({ ...t, x: t.x + it.x, y: t.y + it.y }));
    prims.push(...words);
    fixed.push({ prims: words, pad: 2 });
    parts.push({
      id: it.id,
      ref: it.ref,
      box: { x: it.x + it.foot.x, y: it.y + it.foot.y, w: it.foot.w, h: it.foot.h },
    });
    it.sym.pins.forEach((_, k) => {
      const end = pinEnd(it, k);
      const n = it.nets[k];
      if (n >= 0 && nets[n].volts !== null) {
        const ps = powerSymbol(end, nets[n], n);
        prims.push(...ps);
        fixed.push({ prims: ps, pad: 1 });
        // The lead to the symbol is the pin's own: nothing else may run up to it.
        pins.push({ end, net: -2 });
        return;
      }
      pins.push({ end, net: n >= 0 ? n : -2 });
      if (n < 0) return;
      let list = pinsByNet.get(n);
      if (!list) pinsByNet.set(n, (list = []));
      list.push(end);
    });
  }

  // Pins that get a flag with their net's name: alone on this sheet, or (after a try) not reached.
  const flagged = new Map<number, PinEnd[]>();
  const addFlag = (n: number, end: PinEnd): void => {
    let list = flagged.get(n);
    if (!list) flagged.set(n, (list = []));
    if (!list.includes(end)) list.push(end);
  };
  for (const [n, ends] of pinsByNet) if (ends.length === 1 && nets[n].pins.length > 1) addFlag(n, ends[0]);
  const flagPrims = (n: number, end: PinEnd): Prim[] => flag(end, nets[n].name, n, otherSheets(netSheets, n, sheet));

  // Wires: the nets that span least first, so short local wiring gets the clear paths. A pin not
  // reached gets a flag, and everything is wired again around it, a few times at most.
  const span = (ends: PinEnd[]): number => {
    const xs = ends.map((e) => e.x);
    const ys = ends.map((e) => e.y);
    return Math.max(...xs) - Math.min(...xs) + Math.max(...ys) - Math.min(...ys);
  };
  let router = new Router(SHEET_W, SHEET_H);
  let wires: { net: number; lines: Polyline[] }[] = [];
  for (let attempt = 0; attempt < 3; attempt++) {
    router = new Router(SHEET_W, SHEET_H);
    // The frame and title block are off limits.
    router.block(0, 0, SHEET_W, AREA.y0 - 20);
    router.block(0, 0, AREA.x0 - 20, SHEET_H);
    router.block(AREA.x1 + 20, 0, SHEET_W, SHEET_H);
    router.block(0, AREA.y1 + 30, SHEET_W, SHEET_H);
    for (const f of fixed) keepClear(router, f.prims, f.pad);
    for (const [n, ends] of flagged) for (const e of ends) keepClear(router, flagPrims(n, e));
    for (const p of pins) router.addPin(p.end, p.net);
    const flaggedBefore = [...flagged.values()].reduce((a, l) => a + l.length, 0);
    wires = [];
    const toWire = [...pinsByNet]
      .map(([n, ends]) => [n, ends.filter((e) => !flagged.get(n)?.includes(e))] as const)
      .filter(([, ends]) => ends.length > 1)
      .sort((a, b) => span(a[1]) - span(b[1]));
    for (const [n, ends] of toWire) {
      // Start from the pin nearest the middle; then join the nearest pin not yet wired, again and again.
      const mx = ends.reduce((a, e) => a + e.x, 0) / ends.length;
      const my = ends.reduce((a, e) => a + e.y, 0) / ends.length;
      const left = [...ends].sort(
        (a, b) => Math.abs(a.x - mx) + Math.abs(a.y - my) - (Math.abs(b.x - mx) + Math.abs(b.y - my)),
      );
      const root = left.shift()!;
      router.addRoot(root, n);
      const box = { x0: root.x, y0: root.y, x1: root.x, y1: root.y };
      const lines: Polyline[] = [];
      while (left.length) {
        const dist = (e: PinEnd): number =>
          Math.max(0, box.x0 - e.x, e.x - box.x1) + Math.max(0, box.y0 - e.y, e.y - box.y1);
        left.sort((a, b) => dist(a) - dist(b));
        const e = left.shift()!;
        const d = dist(e) / G;
        // A wire may wander a little past the straight way; failing that (an output looping back round
        // its own chip, as in a latch), it may go the long way round, but not across the whole sheet.
        const line =
          (d <= 50 ? router.connect(e, n, box, Math.round(d * 1.8 + 18)) : null) ??
          (d <= 75 ? router.connect(e, n, box, Math.round(d * 2.5 + 60)) : null);
        if (!line) {
          addFlag(n, e);
          continue;
        }
        lines.push(line);
        for (const [x, y] of line) {
          box.x0 = Math.min(box.x0, x);
          box.y0 = Math.min(box.y0, y);
          box.x1 = Math.max(box.x1, x);
          box.y1 = Math.max(box.y1, y);
        }
      }
      // A first pin that nothing reached is on its own: it gets a flag like the ones that failed.
      if (!lines.length) addFlag(n, root);
      wires.push({ net: n, lines });
    }
    const flaggedNow = [...flagged.values()].reduce((a, l) => a + l.length, 0);
    if (flaggedNow === flaggedBefore) break;
  }

  for (const [n, ends] of flagged) for (const e of ends) prims.push(...flagPrims(n, e));
  for (const { net, lines } of wires) {
    for (const line of lines) {
      const pen = new Pen();
      line.forEach(([x, y], i) => (i ? pen.L(x, y) : pen.M(x, y)));
      prims.push({ k: 'path', ink: 'wire', d: pen.d, net });
    }
    for (const [x, y] of router.junctions(net)) prims.push({ k: 'circle', ink: 'dot', fill: true, x, y, r: 2.2, net });
    // Its name on its longest straight run where it carries on elsewhere, was named on the desk, or
    // has pins here that carry flags (so the flags can be matched to it).
    if (lines.length && (nets[net].noted || netSheets[net].length > 1 || flagged.has(net))) {
      const label = runLabel(lines, nets[net].name, net, otherSheets(netSheets, net, sheet));
      if (label) prims.push(...label);
    }
  }
  return { prims, parts };
}

/** A net's name written along its longest straight run of wire. */
function runLabel(lines: Polyline[], name: string, net: number, others: string): Prim[] | null {
  let best: { x: number; y: number; len: number; h: boolean } | null = null;
  for (const line of lines)
    for (let i = 1; i < line.length; i++) {
      const [x1, y1] = line[i - 1];
      const [x2, y2] = line[i];
      const h = y1 === y2;
      const len = Math.abs(x2 - x1) + Math.abs(y2 - y1);
      // Horizontal runs read best: they win unless a vertical one is much longer.
      const score = h ? len * 1.5 : len;
      if (!best || score > (best.h ? best.len * 1.5 : best.len)) best = { x: (x1 + x2) / 2, y: (y1 + y2) / 2, len, h };
    }
  if (!best) return null;
  const text = others ? `${name} ${others}` : name;
  return [
    best.h
      ? { k: 'text', x: best.x, y: best.y - 2.5, s: text, size: SIZE.net, anchor: 'middle', ink: 'net', net }
      : { k: 'text', x: best.x - 2.5, y: best.y, s: text, size: SIZE.net, anchor: 'middle', ink: 'net', net, up: true },
  ];
}

// ---- the frame ----

function frame(sheet: number, count: number, opts: SchematicOptions): Prim[] {
  // One hairline round the sheet, with the corners of a card; the title block in the bottom right.
  const O = 25;
  const out: Prim[] = [
    { k: 'path', ink: 'frame', d: roundRect(new Pen(), O, O, SHEET_W - 2 * O, SHEET_H - 2 * O, 10).d },
  ];
  const tx = 740;
  const ty = 762;
  const tw = SHEET_W - O - 12 - tx;
  out.push({ k: 'path', ink: 'thin', d: roundRect(new Pen(), tx, ty, tw, 51, 6).d });
  out.push({ k: 'text', x: tx + 10, y: ty + 20, s: opts.title, size: 12, anchor: 'start', ink: 'title' });
  out.push({
    k: 'text',
    x: tx + 10,
    y: ty + 39,
    s: `Sheet ${sheet + 1} of ${count}`,
    size: 9,
    anchor: 'start',
    ink: 'frame',
  });
  out.push({ k: 'text', x: tx + tw - 10, y: ty + 39, s: opts.date, size: 9, anchor: 'end', ink: 'frame' });
  // Bredbord's logo, bottom left.
  out.push({ k: 'logo', x: O + 14, y: SHEET_H - O - 14 - 11 * 1.4, px: 1.4 });
  return out;
}
