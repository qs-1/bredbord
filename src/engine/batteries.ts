// The batteries there are, and what each gives as it's used up. Figures are what makers give for
// ordinary alkaline cells at room temperature, and for a CR2032.

/** Volts of one cell with nothing on it, by how much of it is left, from full to empty. */
type Falls = readonly (readonly [left: number, volts: number])[];

const ALKALINE: Falls = [
  [1, 1.58],
  [0.9, 1.48],
  [0.8, 1.42],
  [0.6, 1.34],
  [0.4, 1.28],
  [0.2, 1.21],
  [0.1, 1.13],
  [0.05, 1.05],
  [0, 0.85],
];
/** Lithium holds its voltage till it's nearly gone. */
const LITHIUM: Falls = [
  [1, 3.2],
  [0.9, 3.05],
  [0.3, 2.98],
  [0.1, 2.8],
  [0.05, 2.5],
  [0, 2],
];

export interface Battery {
  /** What it's sold as, volts, and what a sentence calls it after "the". */
  readonly volts: number;
  readonly name: string;
  readonly cells: number;
  readonly falls: Falls;
  /** What it holds when it's full, milliamp-hours. */
  readonly mAh: number;
  /** Its own resistance while it's fresh, ohms: with the contacts of its holder. */
  readonly ohms: number;
  /** The most it's made to give for any length of time, amps. */
  readonly most: number;
}

const AA = { falls: ALKALINE, mAh: 2500, most: 2 } as const;

export const BATTERIES: Readonly<Record<string, Battery>> = {
  'battery-9v': { volts: 9, name: '9 V battery', cells: 6, falls: ALKALINE, mAh: 550, ohms: 1.7, most: 0.5 },
  'battery-2aa': { ...AA, volts: 3, name: 'AA batteries', cells: 2, ohms: 0.4 },
  'battery-4aa': { ...AA, volts: 6, name: 'AA batteries', cells: 4, ohms: 0.8 },
  'battery-coin': { volts: 3, name: 'coin cell', cells: 1, falls: LITHIUM, mAh: 225, ohms: 12, most: 0.03 },
};

/** Volts it has inside with `left` of its charge, 0 to 1. */
export function insideVolts({ cells, falls }: Battery, left: number): number {
  const at = falls.findIndex(([share]) => left >= share);
  if (at <= 0) return cells * falls[at < 0 ? falls.length - 1 : 0][1];
  const [[more, high], [less, low]] = [falls[at - 1], falls[at]];
  return cells * (low + ((high - low) * (left - less)) / (more - less));
}

/** Its own resistance then: little changes till near the end, and an empty one can hardly give anything. */
export const insideOhms = ({ ohms }: Battery, left: number): number =>
  ohms * (1 + 3 * (1 - left) ** 3 + 0.02 / (Math.max(0, left) + 1e-6));
