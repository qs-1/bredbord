// Parts that are dead: what's gone in one, what's left of it in the circuit, and how it's put to somebody. The simulator
// finds out that something has gone (`limits.ts` says when); from then on it's in the circuit's document, so it stays so
// with the power off, saved and opened again, till it's replaced.

import { boardOf, isBoard, pinOf } from './boards';
import { BATTERIES } from './batteries';
import type { Burnt, CircuitDoc, Id, PartDoc } from './circuit';
import { formatWatts, PARTS, SEGMENT_NAMES, SEGMENT_PINS, type PartDef } from './parts';

/** Something that has just gone in a part. */
export interface Death {
  id: Id;
  burnt: Burnt;
}

/** Whether the whole part is gone, rather than nothing or only some of its pins. */
export const isDead = (part: PartDoc): boolean => !!part.burnt?.some((b) => b.pin === undefined);

/** Whether only this pin of it is gone. */
export const pinIsDead = (part: PartDoc, pin: number): boolean => !!part.burnt?.some((b) => b.pin === pin);

/** Which two of its legs, counted from 0, a dead one is a short circuit between; null for one that's open, as most are. */
export function shortedLegs(def: PartDef): readonly [number, number] | null {
  if (def.kind === 'diode') return [0, 1];
  if (def.kind === 'transistor') return [0, 2];
  return def.id === 'IRLZ44N' ? [1, 2] : null;
}

/** Notes down in the document what has gone. */
export function burn(doc: CircuitDoc, deaths: readonly Death[]): void {
  for (const { id, burnt } of deaths) {
    const part = doc.parts.find((p) => p.id === id);
    if (!part || isDead(part)) continue;
    // With all of it gone there's no more to say about a pin.
    if (burnt.pin === undefined) part.burnt = [burnt];
    else if (!pinIsDead(part, burnt.pin)) part.burnt = [...(part.burnt ?? []), burnt];
  }
}

/** Parts with something burnt out in them. */
export const burntParts = (doc: CircuitDoc): PartDoc[] => doc.parts.filter((p) => p.burnt?.length);

/** Puts a new part in for a dead one, with the same settings and program. */
export function renew(part: PartDoc): void {
  if (!part.burnt) return;
  delete part.burnt;
  part.renewed = (part.renewed ?? 0) + 1;
}

/**
 * Whether what's in one place at two moments is one and the same part: not another put in for it since, nor one of
 * another kind or value. A board is the same one whatever it's set to.
 */
export const isSame = (a: PartDoc, b: PartDoc): boolean =>
  a.renewed === b.renewed && a.def === b.def && (a.value === b.value || isBoard(PARTS[a.def]?.kind));

/** A copy of a part is a new one, whatever has happened to the one it was copied from. */
export function asNew(part: PartDoc): PartDoc {
  const { burnt: _burnt, renewed: _renewed, ...rest } = part;
  return rest;
}

/** 1.2 A, 20 mA, 9.0 V, ¼ W. What something's made for is a round figure. */
function amount(by: Burnt['by'], of: number, round = false): string {
  const short = (v: number, places: number): string => (round ? String(Number(v.toFixed(2))) : v.toFixed(places));
  if (by === 'watts') return round ? formatWatts(Number(of.toFixed(2))) : `${of.toFixed(of < 0.1 ? 2 : 1)} W`;
  if (by === 'amps') return of >= 1 ? `${short(of, 1)} A` : `${short(of * 1000, 0)} mA`;
  return `${short(of, 1)} V`;
}

/** "1.2 A, made for 20 mA", or "5.0 V backwards". */
export const tooMuch = ({ by, at, made }: Pick<Burnt, 'by' | 'at' | 'made'>): string =>
  by === 'reversed' ? `${amount(by, at)} backwards` : `${amount(by, at)}, made for ${amount(by, made, true)}`;

/** What has gone, as the start of a sentence. */
function what(def: PartDef, pin: number | undefined): string {
  if (pin === undefined) {
    if (BATTERIES[def.id]) return 'Ruined';
    if (def.kind === 'capacitor') return 'Burst';
    return shortedLegs(def) ? 'Burnt out and shorted' : 'Burnt out';
  }
  const board = boardOf(def);
  const name = board
    ? pinOf(board, pin)
    : def.kind === 'display'
      ? `Segment ${SEGMENT_NAMES[SEGMENT_PINS.indexOf(pin)]}`
      : def.kind === 'bargraph'
        ? `Bar ${pin}`
        : def.kind === 'transistor'
          ? 'Its base'
          : def.kind === 'lcd' || def.kind === 'tft'
            ? 'Its backlight'
            : def.kind === 'module'
              ? 'One of its LEDs'
              : `Pin ${pin}`;
  return `${name} is burnt out`;
}

/** What to do so that the next one lives. */
function advice(def: PartDef, { by, pin }: Burnt): string {
  if (by === 'reversed') return def.kind === 'capacitor' ? 'Turn it round.' : 'Swap its + and −.';
  if (by === 'volts') return pin === undefined ? 'Give it less.' : 'Put a divider or a level shifter in line.';
  if (def.kind === 'resistor') return 'Use more ohms, or one made for more watts.';
  if (def.kind === 'transistor' && pin !== undefined) return 'Put a resistor in line with it, such as 1 kΩ.';
  if (def.id === 'IRLZ44N') return 'Give its gate more volts, or take less through it.';
  if (def.id === 'sensor-light' || def.id === 'sensor-thermistor') return 'Put more resistance with it.';
  if (BATTERIES[def.id]) return 'Take less from it.';
  const limited = def.kind === 'led' || (pin !== undefined && def.id !== 'L293D' && def.id !== 'ULN2003A');
  return limited ? 'Put a resistor in line.' : 'Take less through it.';
}

/** "Burnt out: 1.2 A, made for 20 mA. Put a resistor in line." */
export function burntText(part: PartDoc, burnt: Burnt): string {
  const def = PARTS[part.def];
  return `${what(def, burnt.pin)}: ${tooMuch(burnt)}. ${advice(def, burnt)}`;
}
