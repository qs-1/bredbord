// What there is to press, turn and set in a circuit, in words, for somebody who has just opened it to play with. The
// parts themselves come with each, to be pointed out on the desk.

import type { CircuitDoc, Id, PartDoc } from '../engine/circuit';
import { PARTS } from '../engine/parts';
import { picoFirmware } from '../engine/sim/pico/chip';
import { allRefs } from '../ui/refs';

export interface Playable {
  id: Id;
  kind: 'part' | 'supply' | 'generator' | 'meter' | 'scope';
  /** Its name on the desk's cards and the schematic: S1. */
  ref: string;
}

export interface ToTry {
  /** "Press the buttons". */
  text: string;
  things: Playable[];
  /** It works on the desk itself; the others have it on their cards. */
  byHand: boolean;
}

interface Way {
  one: string;
  many: string;
  byHand?: true;
}

const BY_KIND: Partial<Record<(typeof PARTS)[string]['kind'], Way>> = {
  button: { one: 'Press the button', many: 'Press the buttons', byHand: true },
  slide: { one: 'Flip the switch', many: 'Flip the switches', byHand: true },
  dipswitch: { one: 'Flip the DIP switches', many: 'Flip the DIP switches', byHand: true },
  pot: { one: 'Turn the knob', many: 'Turn the knobs', byHand: true },
};

const card = (what: string, one: string, many = `${one}s`): Way => ({
  one: `${what} the ${one}, on its card`,
  many: `${what} the ${many}, on their cards`,
});

/** Modules with something to work by hand or to notice. Those that aren't here have nothing worth sending anybody to. */
const BY_PART: Readonly<Record<string, Way>> = {
  'keypad-4x4': { one: 'Press the keys on the keypad', many: 'Press the keys on the keypads', byHand: true },
  'joystick-ky023': { one: 'Drag the joystick', many: 'Drag the joysticks', byHand: true },
  'sensor-ir': { one: 'Press the keys on the remote', many: 'Press the keys on the remotes', byHand: true },
  'usb-serial': { one: 'Type in the terminal, under Code', many: 'Type in the terminals, under Code' },
  'motor-dc': card('Hold the shaft of', 'motor'),
  'sensor-mpu6050': card('Tilt', 'tilt sensor'),
  'sensor-bme280': card('Change the weather at', 'weather sensor'),
  'sensor-hcsr04': card('Put something nearer to', 'distance sensor'),
  'sensor-dht22': card('Change the air at', 'humidity sensor'),
  'sensor-dht11': card('Change the air at', 'humidity sensor'),
  'sensor-ds18b20': card('Warm', 'thermometer'),
  'sensor-tmp36': card('Warm', 'temperature sensor'),
  'sensor-thermistor': card('Warm', 'thermistor'),
  'sensor-light': card('Change the light on', 'light sensor'),
  'sensor-pir': card('Move in front of', 'motion sensor'),
};

const DOOM: Way = {
  one: 'Play Doom: Full screen is on the screen’s card',
  many: 'Play Doom: Full screen is on their cards',
};

const BENCH = [
  ['scope', 'scopes', { one: 'Turn the oscilloscope’s knobs', many: 'Turn the oscilloscopes’ knobs' }],
  [
    'generator',
    'generators',
    { one: 'Change the signal generator’s wave', many: 'Change the signal generators’ waves' },
  ],
  ['supply', 'supplies', { one: 'Turn the bench supply up or down', many: 'Turn the bench supplies up or down' }],
  ['meter', 'meters', { one: 'Turn the multimeter’s dial', many: 'Turn the multimeters’ dials' }],
] as const;

/** What's worked by hand first, as it's there to be seen; then what's on a card; then the bench. */
export function toTry(doc: CircuitDoc): ToTry[] {
  const refs = allRefs(doc);
  const found = new Map<Way, Playable[]>();
  const add = (way: Way, kind: Playable['kind'], id: Id): void => {
    const all = found.get(way) ?? [];
    all.push({ id, kind, ref: refs.get(id) ?? '' });
    found.set(way, all);
  };
  // Pushed in or slid across, a switch is a switch.
  const wayOf = (part: PartDoc, doom: boolean): Way | undefined => {
    const kind = PARTS[part.def]?.kind;
    if (kind === 'tft') return doom ? DOOM : undefined;
    return BY_PART[part.def] ?? BY_KIND[kind === 'pushswitch' ? 'slide' : kind];
  };
  const doom = doc.parts.some((p) => PARTS[p.def]?.kind === 'pico' && picoFirmware(p) === 'doom');
  for (const part of doc.parts) {
    const way = wayOf(part, doom);
    if (way) add(way, 'part', part.id);
  }
  for (const [kind, list, way] of BENCH) for (const thing of doc[list] ?? []) add(way, kind, thing.id);
  const all = [...found].map(([way, things]) => ({
    text: things.length > 1 ? way.many : way.one,
    things,
    byHand: !!way.byHand,
  }));
  return [...all.filter((t) => t.byHand), ...all.filter((t) => !t.byHand)];
}

/** What to say while what's worked by hand is lit up at the start, or null when there's none of it. */
export function invitation(list: readonly ToTry[]): { text: string; things: Playable[] } | null {
  const byHand = list.filter((t) => t.byHand);
  if (!byHand.length) return null;
  const things = byHand.flatMap((t) => t.things);
  const [first, second] = byHand.map((t) => t.text);
  const what = second ? `${first}, ${second[0].toLowerCase()}${second.slice(1)}` : first;
  return { text: `${what}: ${things.length > 1 ? 'they’re' : 'it’s'} lit up now`, things };
}
