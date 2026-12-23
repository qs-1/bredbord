// The schematic viewer on its own (embed/schematic.html), for the phone app's Schematic modal.
// Receives a circuit document from the app, lays out and draws each sheet, handles pan/pinch/tap,
// and builds the PDF bytes on demand.
import './embed-schematic.css';
import { EXAMPLES } from './app/example';
import { readDoc } from './engine/document';
import { SHEET_H, SHEET_W, type Schematic } from './engine/schematic/schematic';
import { loadFonts } from './fonts';
import { safeFileName } from './ui/dom';
import { schematicPdf } from './ui/pdf';
import { sheetSvg } from './ui/schematic-svg';
import { schematicOf } from './ui/schematic-view';

type ToSchematic =
  { type: 'draw'; doc: unknown; title: string } | { type: 'sheet'; index: number } | { type: 'fit' } | { type: 'pdf' };

type FromSchematic =
  | { type: 'ready' }
  | { type: 'drawn'; sheets: number; sheet: number; empty: boolean }
  | { type: 'sheet'; index: number }
  | { type: 'pdf'; base64: string; filename: string };

const host = (window as unknown as { ReactNativeWebView?: { postMessage(data: string): void } }).ReactNativeWebView;
/** In a frame of the phone app's web version: the page around it is who it talks to, as the desk does. */
const framed = !host && window.parent !== window;
const post = (message: FromSchematic): void => {
  if (host) host.postMessage(JSON.stringify(message));
  else if (framed) window.parent.postMessage(JSON.stringify(message), location.origin);
};

const FACES = [
  '400 16px "Atkinson Hyperlegible Next"',
  '500 16px "Atkinson Hyperlegible Next"',
  '400 16px "Atkinson Hyperlegible Mono"',
  '500 16px "Atkinson Hyperlegible Mono"',
];

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(bin);
}

async function start(): Promise<void> {
  await loadFonts(FACES);
  const pageEl = document.getElementById('page')!;
  const sheetEl = document.getElementById('sheet')!;
  const emptyEl = document.getElementById('empty')!;
  const tipEl = document.getElementById('tip')!;

  let sch: Schematic | null = null;
  let title = 'Untitled circuit';
  let sheet = 0;
  let x = 0;
  let y = 0;
  let scale = 1;
  let lit: number | null = null;

  const place = (): void => {
    sheetEl.style.width = `${SHEET_W}px`;
    sheetEl.style.height = `${SHEET_H}px`;
    sheetEl.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
  };

  const fit = (): void => {
    const r = pageEl.getBoundingClientRect();
    if (!r.width || !r.height) return;
    const pad = 16;
    scale = Math.min((r.width - 2 * pad) / SHEET_W, (r.height - 2 * pad) / SHEET_H);
    x = (r.width - SHEET_W * scale) / 2;
    y = (r.height - SHEET_H * scale) / 2;
    place();
  };

  const zoom = (f: number, px: number, py: number): void => {
    const next = Math.min(8, Math.max(0.15, scale / f));
    const k = next / scale;
    x = px - (px - x) * k;
    y = py - (py - y) * k;
    scale = next;
    place();
  };

  const light = (net: number | null): void => {
    lit = net;
    const svg = sheetEl.querySelector('svg');
    if (svg) {
      svg.querySelectorAll('.lit').forEach((n) => n.classList.remove('lit'));
      svg.classList.toggle('dim', net !== null);
      if (net !== null) svg.querySelectorAll(`[data-net="${net}"]`).forEach((n) => n.classList.add('lit'));
    }
    const info = net === null ? null : sch?.nets.find((n) => n.id === net);
    if (!info || !sch) {
      tipEl.hidden = true;
      return;
    }
    const sheets = sch.netSheets[net!] ?? [];
    tipEl.textContent =
      `${info.name} (${info.pins.length} pin${info.pins.length === 1 ? '' : 's'})` +
      (sheets.length > 1 ? `, on sheets ${sheets.map((s) => s + 1).join(' and ')}` : '');
    tipEl.hidden = false;
  };

  const paint = (): void => {
    sheetEl.innerHTML = sch ? sheetSvg(sch.sheets[sheet]) : '';
    lit = null;
    tipEl.hidden = true;
    place();
  };

  const draw = (raw: unknown, name: string): void => {
    title = name.trim() || 'Untitled circuit';
    const got = readDoc(raw);
    const doc = 'doc' in got ? got.doc : null;
    const empty = !doc || (!doc.parts.length && !doc.supplies?.length && !doc.generators?.length);
    emptyEl.hidden = !empty;
    pageEl.hidden = empty;
    sch = empty ? null : schematicOf(doc, title);
    sheet = 0;
    paint();
    fit();
    post({ type: 'drawn', sheets: sch?.sheets.length ?? 0, sheet, empty });
  };

  const show = (i: number): void => {
    if (!sch || i < 0 || i >= sch.sheets.length || i === sheet) return;
    sheet = i;
    paint();
    fit();
    post({ type: 'sheet', index: sheet });
  };

  // Drag to pan; two fingers pinch to zoom; tap to highlight a net (tap again to jump sheets).
  const pointers = new Map<number, [number, number]>();
  let moved = false;
  const local = (e: { clientX: number; clientY: number }): [number, number] => {
    const r = pageEl.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  pageEl.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault();
      zoom(Math.exp(e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)), ...local(e));
    },
    { passive: false },
  );
  pageEl.addEventListener('pointerdown', (e) => {
    pointers.set(e.pointerId, local(e));
    moved = false;
    pageEl.setPointerCapture(e.pointerId);
  });
  pageEl.addEventListener('pointermove', (e) => {
    const was = pointers.get(e.pointerId);
    if (!was) return;
    const now = local(e);
    if (pointers.size === 1) {
      x += now[0] - was[0];
      y += now[1] - was[1];
    } else {
      const [a, b] = [...pointers.values()];
      const other = a === was ? b : a;
      const d0 = Math.hypot(was[0] - other[0], was[1] - other[1]);
      const d1 = Math.hypot(now[0] - other[0], now[1] - other[1]);
      if (d0 > 0) zoom(d0 / d1, (now[0] + other[0]) / 2, (now[1] + other[1]) / 2);
    }
    if (Math.hypot(now[0] - was[0], now[1] - was[1]) > 4) moved = true;
    pointers.set(e.pointerId, now);
    place();
  });
  const up = (e: PointerEvent): void => {
    pointers.delete(e.pointerId);
  };
  pageEl.addEventListener('pointerup', (e) => {
    const tap = !moved && pointers.size <= 1;
    up(e);
    if (!tap) return;
    const target = (e.target as Element).closest?.('[data-net]');
    const net = target ? Number(target.getAttribute('data-net')) : null;
    if (net === null) {
      light(null);
      return;
    }
    if (net === lit && sch) {
      const sheets = sch.netSheets[net] ?? [];
      const next = sheets.find((s) => s > sheet) ?? sheets.find((s) => s !== sheet);
      if (next !== undefined) {
        show(next);
        light(net);
        return;
      }
    }
    light(net);
  });
  pageEl.addEventListener('pointercancel', up);

  const handle = (m: ToSchematic): void => {
    switch (m.type) {
      case 'draw':
        return draw(m.doc, m.title);
      case 'sheet':
        return show(m.index);
      case 'fit':
        return fit();
      case 'pdf': {
        if (!sch) return;
        const bytes = schematicPdf(sch, title);
        post({ type: 'pdf', base64: toBase64(bytes), filename: `${safeFileName(title, 'circuit')} schematic.pdf` });
        return;
      }
    }
  };

  Object.assign(window, { bredbord: { send: handle } });
  post({ type: 'ready' });
  if (!host && !framed) draw(await EXAMPLES[0].make(), EXAMPLES[0].title);
}

void start();
