// The settings of the selected part that the phone app shows in its card (an LED's colour and size, a
// resistor's value, a switch's position, a power module's jumpers...), as lists to choose from, and its
// pins. The app sends a choice back as `{ type: 'option', id, value }` and a pin tapped in its diagram as
// `{ type: 'pin', index }` (see src/embed.ts, where `applyOption` below is called).

import { boardOf } from './engine/boards';
import type { PartDoc } from './engine/circuit';
import { CUSTOM_IMAGE, IMAGES, sketchOf } from './engine/sim/nano';
import {
  CERAMIC_VALUES,
  displayId,
  ELECTROLYTIC_VALUES,
  formatFarads,
  formatHenries,
  formatOhms,
  formatWatts,
  formatSpeed,
  INDUCTOR_VALUES,
  type LedColor,
  NETWORK_VALUES,
  type PartDef,
  PARTS,
  POT_VALUES,
  POWER_JUMPERS,
  powerJumper,
  RESISTOR_SIZES,
  RESISTOR_VALUES,
  speedOf,
} from './engine/parts';
import { splitValue, UNITS, VALUE_EXAMPLE, type Unit } from './engine/values';

export interface DeskOption {
  /**
   * What it sets: 'color' (an LED's or a display's colour), 'size' (an LED's), 'value' (resistance,
   * capacitance or how fast it goes), 'def' (which kind: diode, transistor, display), 'held' (a push button), 'switch' (a
   * slide or push switch, or one of a DIP switch's), 'jumper0' / 'jumper1' (a power module's sides),
   * 'image' (what an Arduino's EEPROM programmer writes), 'usb' (a microcontroller's cable in or out), 'jack' (what's
   * in an Uno's barrel jack, volts), 'around:…' (what's round a sensor to notice, by its
   * key); and a board's or an instrument's (see embed-bench.ts).
   */
  id: string;
  label: string;
  /**
   * How it's drawn: 'choice' (one of, the default), 'swatch' (one of, as colour squares: each choice has
   * a `color`), 'toggles' (each choice on or off by itself: a DIP switch's switches; `current` is a
   * bit mask and a tap sends the choice's `value`, the switch's number), 'number' (a value stepped or
   * typed, in `number`; sent as the number, or 'reset' for its `reset` button), 'buttons' (each choice
   * is a button that does something: a scope's Run and Auto), 'said' (only said, not to be set: its one
   * choice is what it is).
   */
  look?: 'choice' | 'swatch' | 'toggles' | 'number' | 'buttons' | 'said';
  number?: { value: number; min: number; max: number; step: number; unit: string; reset?: string };
  choices: { value: string; label: string; color?: string }[];
  /** The `value` of the choice that is on now (for 'toggles', the bit mask). */
  current: string;
  /**
   * Any other value can be typed, as it's printed (`example`: 22n), and is sent as it was typed under
   * the id 'typed'. A bare number is in `unit`, which is what the value it has now is shown in, as `now`.
   */
  other?: { now: string; unit: string; example: string };
}

/**
 * What changes what the circuit is built of. The rest is what a hand does at a bench: a button, a knob, what's round a
 * sensor, an instrument.
 */
const EDITS: ReadonlySet<string> = new Set(['color', 'size', 'value', 'typed', 'def', 'image', 'holes', 'railsize']);

export const isEdit = (id: DeskOption['id']): boolean => EDITS.has(id);

/** The settings of something in a circuit that's only played: what would change it says what it is instead. */
export const played = (options: readonly DeskOption[]): DeskOption[] =>
  options.flatMap((o) => {
    if (!isEdit(o.id)) return [o];
    const { id, label, current } = o;
    const is = o.choices.find((c) => c.value === current);
    return is ? [{ id, label, look: 'said' as const, choices: [is], current }] : [];
  });

/** A part's pins, for the app's pin diagram. */
export interface DeskPins {
  /** In pin order, pin 1 first. */
  names: string[];
  /** 'dip': drawn as a chip from above, pin 1 top left; 'list': one under another. */
  layout: 'dip' | 'list';
}

export const LED_COLORS: readonly LedColor[] = ['red', 'green', 'yellow', 'blue', 'white'];

/** The swatch colours, as on the site's card. */
const LED_CSS: Record<LedColor, string> = {
  red: '#e2362a',
  green: '#2fa84f',
  yellow: '#f0c419',
  blue: '#2a62d8',
  white: '#f2f1ee',
};

const capitalise = (s: string): string => s[0].toUpperCase() + s.slice(1);

/** The choices for a number, with the part's own value added at the front when it isn't one of them. */
function numbers(values: readonly number[], now: number, format: (n: number) => string): DeskOption['choices'] {
  const list = values.includes(now) ? [...values] : [now, ...values];
  return list.map((v) => ({ value: String(v), label: format(v) }));
}

/** What a part's value is measured in; null for one that has none to type. */
export function valueUnit(def: PartDef): Unit | null {
  if (def.kind === 'capacitor') return 'farad';
  if (def.kind === 'inductor') return 'henry';
  return def.kind === 'resistor' || def.kind === 'network' || def.kind === 'pot' ? 'ohm' : null;
}

const AMOUNTS: Readonly<Record<Unit, { label: string; format: (n: number) => string }>> = {
  ohm: { label: 'Resistance', format: formatOhms },
  farad: { label: 'Capacitance', format: formatFarads },
  henry: { label: 'Inductance', format: formatHenries },
};

/** A part's resistance, capacitance or inductance: the usual ones to tap, and any other to type. */
function amount(unit: Unit, values: readonly number[], now: number): DeskOption {
  const { n, scale } = splitValue(now, unit);
  return {
    id: 'value',
    label: AMOUNTS[unit].label,
    choices: numbers(values, now, AMOUNTS[unit].format),
    current: String(now),
    other: { now: String(n), unit: UNITS[unit].find(([s]) => s === scale)![1], example: VALUE_EXAMPLE[unit] },
  };
}

/** What a microcontroller's board runs on: its USB cable, and an Uno's barrel jack. */
function power(part: PartDoc, def: PartDef): DeskOption[] {
  const jack = boardOf(def)?.jack;
  const now = part.jack ?? 0;
  const usual = [0, ...(jack?.usual ?? [])];
  return [
    {
      id: 'usb',
      label: 'USB',
      choices: [
        { value: '1', label: 'Plugged in' },
        { value: '0', label: 'Out' },
      ],
      current: part.unplugged ? '0' : '1',
    },
    ...(jack
      ? [
          {
            id: 'jack',
            label: 'Barrel jack',
            choices: numbers(usual, now, (v) => (v ? `${v} V` : 'Empty')),
            current: String(now),
          },
        ]
      : []),
  ];
}

const colours = (current: LedColor): DeskOption => ({
  id: 'color',
  label: 'Colour',
  look: 'swatch',
  choices: LED_COLORS.map((c) => ({ value: c, label: capitalise(c), color: LED_CSS[c] })),
  current,
});

const kinds = (label: string, ids: readonly string[], current: string): DeskOption => ({
  id: 'def',
  label,
  choices: ids.map((id) => ({ value: id, label: PARTS[id]?.title ?? id })),
  current,
});

/** `held`: a push button is being held down (the simulation knows, not the circuit). */
export function optionsOf(part: PartDoc | undefined, held = false): DeskOption[] {
  const def = part ? PARTS[part.def] : undefined;
  if (!part || !def) return [];
  switch (def.kind) {
    case 'led':
      return [
        colours(def.color),
        {
          id: 'size',
          label: 'Size',
          choices: [
            { value: '3', label: '3 mm' },
            { value: '5', label: '5 mm' },
          ],
          current: String(part.value ?? 5),
        },
      ];
    case 'resistor':
      return [
        amount('ohm', RESISTOR_VALUES, part.value ?? 470),
        {
          id: 'def',
          label: 'Made for',
          choices: RESISTOR_SIZES.map((d) => ({ value: d.id, label: formatWatts(d.watts) })),
          current: def.id,
        },
      ];
    case 'network':
      return [amount('ohm', NETWORK_VALUES, part.value ?? 1000)];
    case 'pot':
      return [amount('ohm', POT_VALUES, part.value ?? 1e6)];
    case 'capacitor':
      return def.style === 'ceramic'
        ? [amount('farad', CERAMIC_VALUES, part.value ?? 100e-9)]
        : [amount('farad', ELECTROLYTIC_VALUES, part.value ?? 1e-6)];
    case 'inductor':
      return [amount('henry', INDUCTOR_VALUES, part.value ?? 10e-3)];
    case 'diode':
      return [kinds('Type', ['1N4148', '1N4007', '1N4733A'], def.id)];
    case 'transistor':
      return [kinds('Type', def.pnp ? ['2N3906', 'BC557'] : ['2N3904', '2N2222', 'BC547', 'S8050'], def.id)];
    case 'display':
      return [
        {
          id: 'def',
          label: 'Type',
          choices: [
            { value: displayId('cathode', def.color), label: 'Common cathode' },
            { value: displayId('anode', def.color), label: 'Common anode' },
          ],
          current: def.id,
        },
        colours(def.color),
      ];
    case 'button':
      return [
        {
          id: 'held',
          label: 'Button',
          choices: [
            { value: '0', label: 'Up' },
            { value: '1', label: 'Held down' },
          ],
          current: held ? '1' : '0',
        },
      ];
    case 'slide':
    case 'pushswitch': {
      const [a, b] = def.kind === 'slide' ? ['Left', 'Right'] : ['Out', 'In'];
      return [
        {
          id: 'switch',
          label: 'Position',
          choices: [
            { value: '0', label: a },
            { value: '1', label: b },
          ],
          current: String((part.state ?? 0) & 1),
        },
      ];
    }
    case 'dipswitch':
      return [
        {
          id: 'switch',
          label: 'Switches',
          look: 'toggles',
          choices: Array.from({ length: def.positions }, (_, k) => ({ value: String(k), label: String(k + 1) })),
          current: String((part.state ?? 0) & ((1 << def.positions) - 1)),
        },
      ];
    case 'power':
      return ([0, 1] as const).map((side) => ({
        id: side === 0 ? 'jumper0' : 'jumper1',
        label: side === 0 ? 'Top side' : 'Bottom side',
        choices: POWER_JUMPERS.map((j, i) => ({ value: String(i), label: j.label })).reverse(),
        current: String(powerJumper(part.state, side)),
      }));
    case 'pico':
    case 'esp32':
      return power(part, def);
    case 'nano':
    case 'uno': {
      const sketch = sketchOf(part);
      const out = power(part, def);
      if (!part.firmware && sketch.usesImage) {
        const value = part.value ?? 0;
        out.push({
          id: 'image',
          label: 'Image',
          choices: [
            ...IMAGES.map((img, i) => ({ value: String(i), label: img.title })),
            ...(value === CUSTOM_IMAGE ? [{ value: String(CUSTOM_IMAGE), label: 'A file you loaded' }] : []),
          ],
          current: String(value),
        });
      }
      return out;
    }
    case 'module': {
      const { speed, senses = [] } = def;
      const now = speedOf(part);
      return [
        ...(speed
          ? [
              {
                id: 'value',
                label: speed.label,
                choices: numbers(speed.choices, now, (v) => formatSpeed(v, speed.unit)),
                current: String(now),
              },
            ]
          : []),
        ...senses.map((sense): DeskOption => {
          const { key, label, min, max, step, unit, usual, choices } = sense;
          const value = part.around?.[key] ?? usual;
          return {
            id: `around:${key}`,
            label,
            ...(choices ? {} : { look: 'number' as const, number: { value, min, max, step, unit } }),
            choices: (choices ?? []).map(([v, text]) => ({ value: String(v), label: text })),
            current: String(value),
          };
        }),
      ];
    }
    default:
      return [];
  }
}

/** The line under a part's name: what a chip is ("Timer"); nothing where the name says it already. */
export function subtitleOf(def: PartDef | undefined): string {
  return def && 'pinNames' in def ? def.subtitle : '';
}

export function pinsOf(def: PartDef | undefined): DeskPins | null {
  if (!def) return null;
  if (def.kind === 'dip') return { names: [...def.pinNames], layout: 'dip' };
  return 'pinNames' in def ? { names: [...def.pinNames], layout: 'list' } : null;
}
