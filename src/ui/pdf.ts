// A schematic as a vector PDF, written by hand: Letter landscape, one page a sheet, Helvetica (built into
// every PDF reader, so nothing is embedded). The sheet's units are hundredths of an inch; a PDF point
// is a seventy-second, so the page is drawn at 0.72 with y turned downwards.

import type { PathCmd, Prim } from '../engine/schematic/draw';
import { KAPPA } from '../engine/schematic/draw';
import type { Schematic } from '../engine/schematic/schematic';
import { prefixWidth, splitBars } from '../engine/schematic/text';
import { BLUE, INK, RED, SILK } from './px';
import { STROKE, TEXT_FILL } from './schematic-svg';

const num = (v: number): string => String(Math.round(v * 100) / 100);

/** '#rrggbb' as PDF's three 0 to 1 numbers. */
function rgb(hex: string): string {
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255].map((c) => num(c / 255)).join(' ');
}

const PAPER = '#fbfaf7';
const TAG = '#f0eee9';

function pathOps(d: readonly PathCmd[]): string {
  return d
    .map((c) => {
      if (c[0] === 'M') return `${num(c[1])} ${num(c[2])} m`;
      if (c[0] === 'L') return `${num(c[1])} ${num(c[2])} l`;
      if (c[0] === 'C')
        return `${c
          .slice(1)
          .map((v) => num(v as number))
          .join(' ')} c`;
      return 'h';
    })
    .join('\n');
}

function circleOps(x: number, y: number, r: number): string {
  const k = r * KAPPA;
  return [
    `${num(x + r)} ${num(y)} m`,
    `${num(x + r)} ${num(y + k)} ${num(x + k)} ${num(y + r)} ${num(x)} ${num(y + r)} c`,
    `${num(x - k)} ${num(y + r)} ${num(x - r)} ${num(y + k)} ${num(x - r)} ${num(y)} c`,
    `${num(x - r)} ${num(y - k)} ${num(x - k)} ${num(y - r)} ${num(x)} ${num(y - r)} c`,
    `${num(x + k)} ${num(y - r)} ${num(x + r)} ${num(y - k)} ${num(x + r)} ${num(y)} c`,
    'h',
  ].join('\n');
}

/** A string in WinAnsi, with PDF's escapes; anything outside it becomes '?'. */
function pdfString(s: string): string {
  let out = '';
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    const b = c < 256 ? c : ch === '–' ? 0x96 : ch === '—' ? 0x97 : ch === '•' ? 0x95 : 0x3f;
    if (b === 0x28 || b === 0x29 || b === 0x5c) out += `\\${String.fromCharCode(b)}`;
    else if (b < 32 || b > 126) out += `\\${b.toString(8).padStart(3, '0')}`;
    else out += String.fromCharCode(b);
  }
  return `(${out})`;
}

function primOps(p: Prim): string {
  if (p.k === 'logo') {
    const rect = (x: number, y: number, w: number, color: string): string =>
      `${rgb(color)} rg ${num(p.x + x * p.px)} ${num(p.y + y * p.px)} ${num(w * p.px)} ${num(p.px)} re f`;
    const out = [rect(0, 0, 45, RED), rect(0, 10, 45, BLUE)];
    SILK.forEach((row, r) => {
      for (const m of row.matchAll(/#+/g)) out.push(rect(m.index!, r + 3, m[0].length, INK));
    });
    return out.join('\n');
  }
  if (p.k === 'text') {
    const { text, barred } = splitBars(p.s);
    const w = prefixWidth(text, text.length, p.size);
    const shift = p.anchor === 'middle' ? -w / 2 : p.anchor === 'end' ? -w : 0;
    // Text reads left to right on the page; 'up' turns it a quarter to read upwards.
    const m = p.up ? [0, -p.size, -p.size, 0] : [p.size, 0, 0, -p.size];
    const ox = p.up ? p.x : p.x + shift;
    const oy = p.up ? p.y - shift : p.y;
    const bold = p.ink === 'ref' || p.ink === 'title';
    let out = `${rgb(TEXT_FILL[p.ink])} rg BT /${bold ? 'F2' : 'F1'} 1 Tf ${m.map(num).join(' ')} ${num(ox)} ${num(oy)} Tm ${pdfString(text)} Tj ET`;
    // Overlines, drawn as lines over the barred characters.
    for (let i = 0; i < text.length; i++) {
      if (!barred[i]) continue;
      let j = i;
      while (j < text.length && barred[j]) j++;
      const a = prefixWidth(text, i, p.size) + shift;
      const b = prefixWidth(text, j, p.size) + shift;
      const h = p.size * 0.82;
      const seg = p.up ? [p.x - h, p.y - a, p.x - h, p.y - b] : [p.x + a, p.y - h, p.x + b, p.y - h];
      out += `\n${rgb(TEXT_FILL[p.ink])} RG 0.5 w ${num(seg[0])} ${num(seg[1])} m ${num(seg[2])} ${num(seg[3])} l S`;
      i = j;
    }
    return out;
  }
  const [stroke0, width] = STROKE[p.ink];
  const stroke = p.color ?? stroke0;
  const shape = p.k === 'circle' ? circleOps(p.x, p.y, p.r) : pathOps(p.d);
  const dash = p.k === 'path' && p.dash ? '[3 2.5] 0 d' : '[] 0 d';
  if (p.fill) {
    const fill = p.ink === 'flag' ? TAG : stroke;
    return `${rgb(fill)} rg ${rgb(stroke)} RG ${num(p.ink === 'flag' ? width : 0.6)} w ${dash}\n${shape}\nB`;
  }
  return `${rgb(stroke)} RG ${num(width)} w ${dash}\n${shape}\nS`;
}

/** The whole schematic as a PDF file's bytes. */
export function schematicPdf(sch: Schematic, title: string): Uint8Array<ArrayBuffer> {
  const objects: string[] = [];
  const add = (body: string): number => objects.push(body);
  add('<< /Type /Catalog /Pages 2 0 R >>');
  add(''); // the page list, filled in below
  const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const pages: number[] = [];
  for (const sheet of sch.sheets) {
    const ops = [
      '0.72 0 0 -0.72 0 612 cm 1 J 1 j',
      `${rgb(PAPER)} rg 0 0 1100 850 re f`,
      ...sheet.prims.map(primOps),
    ].join('\n');
    const content = add(`<< /Length ${ops.length} >>\nstream\n${ops}\nendstream`);
    pages.push(
      add(
        `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 792 612] /Contents ${content} 0 R ` +
          `/Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> >>`,
      ),
    );
  }
  objects[1] = `<< /Type /Pages /Kids [${pages.map((p) => `${p} 0 R`).join(' ')}] /Count ${pages.length} >>`;
  const info = add(`<< /Title ${pdfString(title)} /Producer (Bredbord) >>`);

  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) out += `${String(o).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  // Every character is one byte (the strings are escaped to ASCII), so offsets are byte offsets.
  const bytes = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 255;
  return bytes;
}
