// The Arduino Uno R3's shape and sockets, by its maker's published drawing and pin tables. It lies on the desk like a
// breadboard does, and wires go into its sockets; what runs on it is the part whose pins those sockets are.

/**
 * Its sizes, mm. The board with its USB socket is measured from the end of that socket: `usb` is how far it reaches
 * over the board's own end. `under` is how high the board lies, on the ends of what's soldered through it.
 */
export const UNO = {
  length: 68.58,
  width: 53.34,
  usb: 6.5,
  under: 2,
  pcb: 1.6,
  header: 8.5,
} as const;

/** From end to end with the USB socket, and up to the tops of its sockets. */
export const UNO_LENGTH = UNO.length + UNO.usb;
export const UNO_HEIGHT = UNO.under + UNO.pcb + UNO.header;

/** From places on the drawing, mm from the board's USB end and from its digital side, to places from the middle of it all. */
export const unoPlace = (along: number, across: number): { x: number; z: number } => ({
  x: along + UNO.usb - UNO_LENGTH / 2,
  z: across - UNO.width / 2,
});

export interface UnoSocket {
  /** The hole's name in a saved circuit. */
  hole: string;
  /** The pin's, as the other boards have theirs. */
  name: string;
  /** What's printed beside it. */
  print: string;
  /** Which side it's on, and how many along from the USB end. */
  side: 'digital' | 'analog';
  place: number;
  x: number;
  z: number;
  /** The hole whose pin this is: its own, or that of the one it's joined to on the board. */
  same: string;
}

const MIL = 0.0254;
/** Where its four headers begin and which side they're on, thousandths of an inch. The digital side's gap isn't a whole tenth. */
const HEADERS: readonly {
  side: UnoSocket['side'];
  from: number;
  sockets: readonly (readonly [hole: string, print: string, name?: string, same?: string])[];
}[] = [
  {
    side: 'analog',
    from: 1100,
    sockets: [
      ['NC', ''],
      ['IOREF', 'IOREF', 'IOREF', '5V'],
      ['RESET', 'RESET'],
      ['3V3', '3.3V'],
      ['5V', '5V'],
      ['GND1', 'GND', 'GND'],
      ['GND2', 'GND', 'GND', 'GND1'],
      ['VIN', 'Vin'],
    ],
  },
  { side: 'analog', from: 2000, sockets: [0, 1, 2, 3, 4, 5].map((n) => [`A${n}`, `A${n}`] as const) },
  {
    side: 'digital',
    from: 740,
    sockets: [
      ['SCL', 'SCL', 'SCL', 'A5'],
      ['SDA', 'SDA', 'SDA', 'A4'],
      ['AREF', 'AREF'],
      ['GND3', 'GND', 'GND', 'GND1'],
      ['D13', '13'],
      ['D12', '12'],
      ['D11', '~11'],
      ['D10', '~10'],
      ['D9', '~9'],
      ['D8', '8'],
    ],
  },
  {
    side: 'digital',
    from: 1800,
    sockets: [
      ['D7', '7'],
      ['D6', '~6'],
      ['D5', '~5'],
      ['D4', '4'],
      ['D3', '~3'],
      ['D2', '2'],
      ['D1', 'TX→1', 'D1/TX'],
      ['D0', 'RX←0', 'D0/RX'],
    ],
  },
];

/** Its sockets as they lie on each side, from the USB end. */
const along = (side: UnoSocket['side']): UnoSocket[] =>
  HEADERS.filter((h) => h.side === side)
    .flatMap(({ from, sockets }) => sockets.map((s, i) => [s, from + i * 100] as const))
    .map(([[hole, print, name = hole, same = hole], mil], place) => ({
      hole,
      name,
      print,
      side,
      place,
      same,
      ...unoPlace(mil * MIL, (side === 'digital' ? 100 : 2000) * MIL),
    }));

/** Its sockets by pin, pin 1 first: the power and analog side from the USB end, then the digital side back to it. */
export const UNO_SOCKETS: readonly UnoSocket[] = [...along('analog'), ...along('digital').reverse()];
/** The last pin on its power and analog side, counted from 0. */
export const UNO_CORNER = UNO_SOCKETS.findIndex((s) => s.side === 'digital') - 1;

/**
 * Whether pin `i`, counted from 0, is another's over again, joined to it on the board: SDA is A4, and there are three
 * GNDs. Whoever asks what's on a wire has to take them for the one pin that they are.
 */
export const isPinAgain = (def: string, i: number): boolean =>
  def === 'uno' && UNO_SOCKETS[i].same !== UNO_SOCKETS[i].hole;

/** The pin a socket is, counted from 1. */
const pin = (hole: string): number => UNO_SOCKETS.findIndex((s) => s.hole === hole) + 1;

/** Its 5V and 3V3 pins, its grounds, and VIN, where to power it without its USB or its jack. */
export const UNO_POWER = {
  v5: pin('5V'),
  gnd: [pin('GND1'), pin('GND2'), pin('GND3')],
  v3: pin('3V3'),
  vin: pin('VIN'),
} as const;

/** The pins of D0 to D13, then A0 to A5. */
export const UNO_HEADER: readonly number[] = [
  ...Array.from({ length: 14 }, (_, n) => pin(`D${n}`)),
  ...Array.from({ length: 6 }, (_, n) => pin(`A${n}`)),
];
export const UNO_AREF = pin('AREF');
export const UNO_RESET = pin('RESET');

/**
 * Volts on VIN past which it runs from there though its USB is in: a comparator on the board holds half of VIN against
 * its 3.3 V, and cuts USB's 5 V off.
 */
export const UNO_OFF_USB = 6.6;
/** What may be plugged into its barrel jack, volts, and what the adapters people have for it give. */
export const UNO_JACK = { min: 7, max: 12, usual: [7, 9, 12] } as const;
