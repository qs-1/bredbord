// The gates inside a logic chip, drawn in the chip outline of the card's pin list: each gate's
// symbol, wired to the pins it uses. A still drawing, like the diagram on a datasheet.

import type { GateLayout } from '../engine/sim/chips';

/** Width of the drawing, px: the package's column less its border. */
export const GATES_WIDTH = 93;
/** Height of a pin row in the pin list, px. */
const ROW = 22;
/** Where the first row's middle is, measured inside the package's border. */
const FIRST = 12.5;
/** Where a gate's body starts, out from the pins its inputs come from. */
const BODY = 16;
/** Where inputs turn from their pin's row towards the gate. */
const TURN = 8;
const SVG = 'http://www.w3.org/2000/svg';

/** An SVG of a chip's gates, sized to sit inside the package of a pin list with `pins` pins. */
export function gatesDrawing(layout: GateLayout, pins: number): SVGSVGElement {
  const half = pins / 2;
  const height = half * ROW + 3;
  const W = GATES_WIDTH;
  const left = (p: number): boolean => p <= half;
  const rowY = (p: number): number => FIRST + ROW * (left(p) ? p - 1 : pins - p);

  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'gates');
  svg.setAttribute('viewBox', `0 0 ${W} ${height}`);
  svg.setAttribute('width', String(W));
  svg.setAttribute('height', String(height));
  svg.setAttribute('aria-hidden', 'true');

  for (const gate of layout.gates) {
    const homeLeft = gate.inputs.filter(left).length * 2 >= gate.inputs.length;
    // Drawn as if its inputs were on the left; a gate whose inputs are on the right is mirrored.
    const home = (p: number): boolean => left(p) === homeLeft;
    const homeRows = gate.inputs.filter(home).map(rowY);
    const y = homeRows.reduce((a, b) => a + b, 0) / homeRows.length;
    const g = document.createElementNS(SVG, 'g');
    if (!homeLeft) g.setAttribute('transform', `translate(${W},0) scale(-1,1)`);

    // Input slots down the gate's back, a cross-side input (only ever one) at the top.
    const n = gate.inputs.length;
    const gap = n === 3 ? 6 : 8;
    const order = [...gate.inputs].sort((a, b) => (home(a) ? 1 : 0) - (home(b) ? 1 : 0) || rowY(a) - rowY(b));
    const lines: string[] = [];
    order.forEach((p, i) => {
      const slot = y + (i - (n - 1) / 2) * gap;
      const py = rowY(p);
      if (home(p)) lines.push(py === slot ? `M0 ${py}H${BODY + 2}` : `M0 ${py}H${TURN}V${slot}H${BODY + 2}`);
      else lines.push(`M${W} ${py}H${W - 5}V9H12V${slot}H${BODY + 2}`);
    });

    const { body, tip } = symbol(layout.gate, y, !!layout.schmitt);
    // Which input is which, by the order they came out in.
    if (layout.gate === 'amp')
      order.forEach((p, i) => {
        const at = y + (i - 0.5) * gap;
        body.push(path(`M${BODY + 2} ${at}h4${p === gate.inputs[1] ? `M${BODY + 4} ${at - 2}v4` : ''}`, 'mark'));
      });
    const out = rowY(gate.output);
    if (home(gate.output)) lines.push(`M${tip} ${y}H${tip + 4}V${out}H0`);
    else lines.push(`M${tip} ${y}H${W - 10}V${out}H${W}`);
    if (gate.enable !== undefined) {
      const top = y - 5.5;
      lines.push(`M0 ${rowY(gate.enable)}H24V${top - 2}`);
      body.push(circle(24, top, 2));
    }

    const leads = document.createElementNS(SVG, 'path');
    leads.setAttribute('class', 'lead');
    leads.setAttribute('d', lines.join(''));
    g.append(leads, ...body);
    svg.append(g);
  }
  return svg;
}

/** A gate's symbol with its back at `BODY` and its middle at `y`, and where its output leaves it. */
function symbol(kind: GateLayout['gate'], y: number, schmitt: boolean): { body: SVGElement[]; tip: number } {
  const x = BODY;
  const t = y - 8;
  const b = y + 8;
  const or = (x: number): string =>
    `M${x - 1} ${t}Q${x + 10} ${t} ${x + 17} ${y}Q${x + 10} ${b} ${x - 1} ${b}Q${x + 3} ${y} ${x - 1} ${t}Z`;
  const body: SVGElement[] = [];
  let tip: number;
  switch (kind) {
    case 'and':
    case 'nand':
      body.push(path(`M${x} ${t}H${x + 8}A8 8 0 0 1 ${x + 8} ${b}H${x}Z`));
      tip = x + 16;
      break;
    case 'or':
    case 'nor':
      body.push(path(or(x)));
      tip = x + 17;
      break;
    case 'xor':
      body.push(path(or(x + 3)), path(`M${x - 1} ${t}Q${x + 3} ${y} ${x - 1} ${b}`, 'back'));
      tip = x + 20;
      break;
    case 'not':
    case 'buffer':
      body.push(path(`M${x} ${y - 7}L${x + 14} ${y}L${x} ${y + 7}Z`));
      tip = x + 14;
      if (schmitt) body.push(path(`M${x + 1} ${y + 2}h4v-4h2M${x + 3} ${y + 2}v-4h4`, 'mark'));
      break;
    case 'amp':
      body.push(path(`M${x} ${y - 11}L${x + 20} ${y}L${x} ${y + 11}Z`));
      tip = x + 20;
      break;
  }
  if (kind === 'nand' || kind === 'nor' || kind === 'not') {
    body.push(circle(tip + 2, y, 2));
    tip += 4;
  }
  return { body, tip };
}

/**
 * A chip that is better drawn as blocks than as gates (a multiplexer, a shift register): its paths, in the
 * same frame as `gatesDrawing`, so pin rows sit at `FIRST + ROW × row` down each side, 0 to `GATES_WIDTH` across.
 */
export interface BlockLayout {
  /** False for a part with no notch to show where pin 1 is (a chip's): a push button or push switch. */
  notch?: boolean;
  /** Wires from the pins. */
  leads: string;
  /** Outlines, drawn like a gate's body. */
  bodies: readonly string[];
  /** Thin lines inside the bodies: a register's cell walls. */
  walls?: string;
  /** Strokes inside the bodies: the shift path, a clock wedge. */
  marks?: string;
  /** Inversion bubbles. */
  bubbles?: readonly (readonly [number, number])[];
  /** Where wires join. */
  dots?: readonly (readonly [number, number])[];
  /** Small letters inside the bodies, [x, y, text], and which part of the text is at x: its start, unless said. */
  labels?: readonly (readonly [number, number, string, ('start' | 'middle' | 'end')?])[];
  /** Plated holes, for a board with a row of pins rather than a chip. */
  pads?: readonly (readonly [number, number])[];
  /** How many pins go down the left, where it's not half of them. Both sides end at the bottom. */
  left?: number;
  /** Its pins go by their names, and their numbers aren't shown. */
  named?: true;
  /** Width of the drawing, px, for a package narrower than a chip's (one row of pins). */
  width?: number;
}

/**
 * A push button: legs 1 and 2 joined inside, 3 and 4 joined inside, and the switch between the
 * pairs, its plunger on top. Pins run down the left (1, 2) and up the right (3, 4), as in the list.
 */
export const BUTTON_LAYOUT: BlockLayout = {
  notch: false,
  leads: 'M0 12.5H22V34.5H0M22 23.5H34M93 12.5H71V34.5H93M71 23.5H59',
  bodies: [],
  marks: 'M35.8 22.6L56 13M45.5 17.6V12.5M41 12.5H50',
  bubbles: [
    [36, 23.5],
    [57, 23.5],
  ],
  dots: [
    [22, 23.5],
    [71, 23.5],
  ],
};

/** A potentiometer: its track between legs 1 and 3, and the wiper (leg 2) pressing on it. */
export const POT_LAYOUT: BlockLayout = {
  leads: 'M37 12.5H13V20M37 56.5H13V49M37 34.5H21',
  bodies: ['M9 20H17V49H9Z'],
  marks: 'M21 34.5H17.6M21 31L17.6 34.5L21 38',
  width: 37,
};

/**
 * A slide switch: legs 1 and 3 each end at a contact, and leg 2's blade rests on one of them,
 * leg 1's with the switch to the left (`position` 0), leg 3's to the right.
 */
export function slideLayout(position: 0 | 1): BlockLayout {
  return {
    leads: 'M37 12.5H12M37 56.5H12M37 34.5H24',
    bodies: [],
    marks: position ? 'M21 36L11 53' : 'M21 33L11 16',
    bubbles: [
      [10, 12.5],
      [10, 56.5],
      [22, 34.5],
    ],
    width: 37,
  };
}

/**
 * A latching DPDT push switch, pinned like a 6-pin DIP: 1–3 down the left, 4–6 up the right. The middle
 * pins' blades rest on 1 and 6 with the switch out (`position` 0), on 3 and 4 pushed in.
 */
export function pushSwitchLayout(position: 0 | 1): BlockLayout {
  return {
    notch: false,
    leads: 'M0 12.5H20M0 34.5H36M0 56.5H20M93 12.5H73M93 34.5H57M93 56.5H73',
    bodies: [],
    marks: position ? 'M36.8 36.1L23.5 54.5M56.2 36.1L69.5 54.5' : 'M36.8 32.9L23.5 14.5M56.2 32.9L69.5 14.5',
    bubbles: [
      [22, 12.5],
      [38, 34.5],
      [22, 56.5],
      [71, 12.5],
      [55, 34.5],
      [71, 56.5],
    ],
  };
}

/** An LED bar graph: each bar an LED from its + leg on the left straight across to its − leg on the right. */
export function barGraphLayout(segments: number): BlockLayout {
  let leads = '';
  let marks = '';
  const bodies: string[] = [];
  for (let s = 0; s < segments; s++) {
    const y = 12.5 + 22 * s;
    leads += `M0 ${y}H39M54 ${y}H93`;
    bodies.push(`M39 ${y - 6}V${y + 6}L53 ${y}Z`);
    marks += `M54 ${y - 6}V${y + 6}`;
  }
  return { leads, bodies, marks };
}

/** An SVG of a part drawn as blocks, sized like `gatesDrawing`, with `rows` rows of pins down its sides. */
export function blockDrawing(layout: BlockLayout, rows: number): SVGSVGElement {
  const W = layout.width ?? GATES_WIDTH;
  const height = rows * ROW + 3;
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'gates');
  svg.setAttribute('viewBox', `0 0 ${W} ${height}`);
  svg.setAttribute('width', String(W));
  svg.setAttribute('height', String(height));
  svg.setAttribute('aria-hidden', 'true');
  svg.append(path(layout.leads, 'lead'), ...layout.bodies.map((d) => path(d)));
  if (layout.walls) svg.append(path(layout.walls, 'wall'));
  if (layout.marks) svg.append(path(layout.marks, 'mark'));
  for (const [x, y] of layout.bubbles ?? []) svg.append(circle(x, y, 2));
  for (const [x, y] of layout.dots ?? []) {
    const dot = circle(x, y, 1.6);
    dot.setAttribute('class', 'dot');
    svg.append(dot);
  }
  for (const [x, y] of layout.pads ?? []) {
    const ring = circle(x, y, 3.2);
    ring.setAttribute('class', 'pad');
    svg.append(ring);
  }
  for (const [x, y, text, anchor] of layout.labels ?? []) {
    const t = document.createElementNS(SVG, 'text');
    t.setAttribute('class', 'label');
    t.setAttribute('x', String(x));
    t.setAttribute('y', String(y));
    if (anchor) t.setAttribute('text-anchor', anchor);
    t.textContent = text;
    svg.append(t);
  }
  return svg;
}

function path(d: string, cls = 'gate'): SVGPathElement {
  const p = document.createElementNS(SVG, 'path');
  p.setAttribute('class', cls);
  p.setAttribute('d', d);
  return p;
}

function circle(cx: number, cy: number, r: number): SVGCircleElement {
  const c = document.createElementNS(SVG, 'circle');
  c.setAttribute('class', 'gate');
  c.setAttribute('cx', String(cx));
  c.setAttribute('cy', String(cy));
  c.setAttribute('r', String(r));
  return c;
}

/** A seven-segment digit, each segment with its letter: the drawing, and its segments in the order a to g, then the point. */
export function digitDrawing(names: readonly string[]): { svg: SVGSVGElement; segments: SVGElement[] } {
  // Each segment runs between two corners of the digit, its ends cut to a point, and the letter goes beside its middle.
  const [x0, x1, y0, y1, y2] = [46, 82, 10, 46, 82];
  const lines = [
    [x0, y0, x1, y0],
    [x1, y0, x1, y1],
    [x1, y1, x1, y2],
    [x0, y2, x1, y2],
    [x0, y1, x0, y2],
    [x0, y0, x0, y1],
    [x0, y1, x1, y1],
  ] as const;
  const letters = [
    [64, 21],
    [92, 30.5],
    [92, 66.5],
    [64, 76.5],
    [36, 66.5],
    [36, 30.5],
    [64, 40.5],
    [104, 85],
  ] as const;
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('class', 'gates digit');
  svg.setAttribute('viewBox', '0 0 128 92');
  svg.setAttribute('width', '128');
  svg.setAttribute('height', '92');
  svg.setAttribute('aria-hidden', 'true');
  const segments: SVGElement[] = lines.map(([ax, ay, bx, by]) => {
    const [gap, cut, half] = [1.2, 4.7, 3.5];
    return path(
      ay === by
        ? `M${ax + gap} ${ay}L${ax + cut} ${ay - half}H${bx - cut}L${bx - gap} ${ay}L${bx - cut} ${ay + half}H${ax + cut}Z`
        : `M${ax} ${ay + gap}L${ax + half} ${ay + cut}V${by - cut}L${ax} ${by - gap}L${ax - half} ${by - cut}V${ay + cut}Z`,
    );
  });
  segments.push(circle(93, 82, 3.5));
  svg.append(...segments);
  letters.forEach(([x, y], i) => {
    const t = document.createElementNS(SVG, 'text');
    t.setAttribute('class', 'label');
    t.setAttribute('x', String(x));
    t.setAttribute('y', String(y));
    t.setAttribute('text-anchor', 'middle');
    t.textContent = names[i];
    svg.append(t);
  });
  return { svg, segments };
}
