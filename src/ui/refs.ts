// Reference names, as on a schematic: R1, U2, D3, W4, P1. Numbered by the order things were added to
// the circuit, per letter, so they stay put while the circuit is edited elsewhere.

import type { Death } from '../engine/burnt';
import type { CircuitDoc } from '../engine/circuit';
import { PARTS, type PartDef } from '../engine/parts';

/** The letters a kind of part goes by. */
export function refPrefix(def: PartDef): string {
  switch (def.kind) {
    case 'dip':
    case 'nano':
    case 'lcd':
    case 'pico':
    case 'esp32':
    case 'tft':
    case 'amp':
      return 'U';
    case 'module':
      return def.ref ?? 'U';
    case 'resistor':
      return 'R';
    case 'network':
      return 'RN';
    case 'capacitor':
      return 'C';
    case 'inductor':
      return 'L';
    case 'led':
    case 'diode':
      return 'D';
    case 'transistor':
      return 'Q';
    case 'pot':
      return 'RV';
    case 'button':
    case 'slide':
    case 'pushswitch':
    case 'dipswitch':
      return 'S';
    case 'display':
    case 'bargraph':
      return 'DS';
    case 'power':
      return 'PS';
  }
}

const numberIn = (ids: readonly string[], id: string): number => ids.indexOf(id) + 1;

/** Every reference name at once, by id: a list of a big circuit's parts asks for them all. */
export function allRefs(doc: CircuitDoc): Map<string, string> {
  const refs = new Map<string, string>();
  const counts = new Map<string, number>();
  const count = (prefix: string, id: string): void => {
    const n = (counts.get(prefix) ?? 0) + 1;
    counts.set(prefix, n);
    refs.set(id, `${prefix}${n}`);
  };
  for (const p of doc.parts) if (PARTS[p.def]) count(refPrefix(PARTS[p.def]), p.id);
  for (const s of doc.supplies ?? []) count('PS', s.id);
  for (const m of doc.meters ?? []) count('M', m.id);
  for (const s of doc.scopes ?? []) count('OS', s.id);
  for (const g of doc.generators ?? []) count('FG', g.id);
  for (const w of doc.wires) count('W', w.id);
  return refs;
}

/** A part's reference name, from its place among the parts with the same letters. */
export function partRef(doc: CircuitDoc, id: string): string {
  const part = doc.parts.find((p) => p.id === id);
  const def = part && PARTS[part.def];
  if (!def) return '';
  const prefix = refPrefix(def);
  // Power modules share PS with bench supplies; they count first.
  const same = doc.parts.filter((p) => PARTS[p.def] && refPrefix(PARTS[p.def]) === prefix).map((p) => p.id);
  return `${prefix}${numberIn(same, id)}`;
}

/** The name the next part of this kind would get. */
export function nextRef(doc: CircuitDoc, def: PartDef): string {
  const prefix = refPrefix(def);
  let n = doc.parts.filter((p) => PARTS[p.def] && refPrefix(PARTS[p.def]) === prefix).length;
  if (prefix === 'PS') n += doc.supplies?.length ?? 0;
  return `${prefix}${n + 1}`;
}

export function wireRef(doc: CircuitDoc, id: string): string {
  return `W${numberIn(
    doc.wires.map((w) => w.id),
    id,
  )}`;
}

export function probeRef(doc: CircuitDoc, id: string): string {
  return `P${numberIn(
    (doc.probes ?? []).map((p) => p.id),
    id,
  )}`;
}

export function supplyRef(doc: CircuitDoc, id: string): string {
  const modules = doc.parts.filter((p) => PARTS[p.def]?.kind === 'power').length;
  return `PS${
    modules +
    numberIn(
      (doc.supplies ?? []).map((s) => s.id),
      id,
    )
  }`;
}

export const meterRef = (doc: CircuitDoc, id: string): string =>
  `M${numberIn(
    (doc.meters ?? []).map((m) => m.id),
    id,
  )}`;

/** What stands on the desk with a symbol of its own in the schematic: a bench supply, or a signal generator. */
export const sourceRef = (doc: CircuitDoc, id: string): string =>
  doc.generators?.some((g) => g.id === id) ? generatorRef(doc, id) : supplyRef(doc, id);

export const generatorRef = (doc: CircuitDoc, id: string): string =>
  `FG${numberIn(
    (doc.generators ?? []).map((g) => g.id),
    id,
  )}`;

export const scopeRef = (doc: CircuitDoc, id: string): string =>
  `OS${numberIn(
    (doc.scopes ?? []).map((m) => m.id),
    id,
  )}`;

/** "D1 has burnt out", said as it happens. */
export function burntNews(doc: CircuitDoc, dead: readonly Death[], paused: boolean): string {
  const [{ id, burnt }] = dead;
  const others = new Set(dead.map((d) => d.id)).size - 1;
  const first = `${burnt.pin === undefined ? '' : 'Something in '}${partRef(doc, id)}`;
  const all = others ? `${first} and ${others === 1 ? 'one other' : `${others} others`} have` : `${first} has`;
  return `${paused ? 'Paused: ' : ''}${all} burnt out`;
}
