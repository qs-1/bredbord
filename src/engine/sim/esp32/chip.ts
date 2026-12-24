// An ESP32 board, a NodeMCU-32S, in the circuit (see board/run.ts for how a board runs in one). It has MicroPython in
// its flash; the core is esp32sim's, built from native/esp32/.

import type { PartDoc } from '../../circuit';
import { ESP32_PIN_NAMES, ESP32_POWER } from '../../parts';
import type { BoardSpec } from '../board/core';
import { BoardRun, mainOf } from '../board/run';
import type { ChipIO, ChipModel } from '../chips';
import { ESP32_ANALOG, ESP32_GPIOS, makeEsp32, type Esp32Core } from './core';
import { BoardWeb } from './web';

/** Header pin (1–38) of each bit of the core's masks. */
const PINS = ESP32_GPIOS.map((gpio) => ESP32_PIN_NAMES.findIndex((name) => name.split('/')[0] === `P${gpio}`) + 1);
const pinOf = (gpio: number): number => PINS[ESP32_GPIOS.indexOf(gpio)];
const EN = ESP32_PIN_NAMES.indexOf('EN') + 1;
const GND = ESP32_POWER.gnd[2];
/** The pins with a converter to put a voltage on them, and what's in the way of it, ohms. */
const DACS = [25, 26].map((gpio) => ESP32_GPIOS.indexOf(gpio));
const DAC_OHMS = 100;

const BOARD: BoardSpec = {
  name: 'ESP32',
  pins: PINS,
  reset: EN,
  high: 0,
  analog: ESP32_ANALOG.map((gpio) => ESP32_GPIOS.indexOf(gpio)),
  // Its bootloader, and MicroPython making itself a file system the first time.
  prompt: 3_000_000,
};

/** Where the core, its boot ROM and MicroPython come from: the app fetches them, tests read them from disk. */
export interface Esp32Files {
  core(): Promise<WebAssembly.Module>;
  rom(): Promise<Uint8Array>;
  firmware(): Promise<Uint8Array>;
  /** The files a program needs saved beside it: the drivers it imports, by name. */
  drivers?(code: string): ReadonlyMap<string, string>;
}
let files: Esp32Files | null = null;
export function setEsp32Files(f: Esp32Files): void {
  files = f;
}

export class Esp32Run extends BoardRun {
  private chip: Esp32Core | null = null;
  /** What's on its network, once there's a chip. */
  web: BoardWeb | null = null;

  constructor(key: string, part: PartDoc) {
    super(key, part, BOARD);
  }

  protected loose(): number {
    return this.chip?.loose() ?? 0;
  }

  protected files(): [string, string][] | null {
    const main = mainOf(this.part);
    return main === null ? null : [...(files?.drivers?.(main) ?? []), ['main.py', main]];
  }

  protected async open(): Promise<string> {
    if (!files) throw new Error('its core isn’t available here');
    const chip = await makeEsp32(...(await Promise.all([files.core(), files.rom(), files.firmware()])));
    if (!chip) return 'MicroPython doesn’t fit on the ESP32';
    if (this.closed) return '';
    this.x = this.chip = chip;
    this.web = new BoardWeb(chip);
    return '';
  }

  override step(io: ChipIO): number {
    const next = super.step(io);
    this.web?.poll();
    return next;
  }
  protected override forget(): void {
    super.forget();
    this.web?.drop();
  }
  override close(): void {
    super.close();
    this.web?.drop();
  }

  protected override volt(bit: number, volts: number): void {
    const dac = DACS.indexOf(bit);
    if (dac < 0) return;
    if (Number.isNaN(volts)) this.io.join?.(dac, 0);
    else this.io.join?.(dac, 1 / DAC_OHMS, volts);
  }
}

/** How the board looks to the circuit. */
export const ESP32_MODEL: ChipModel = {
  family: 'ESP32',
  vcc: ESP32_POWER.v3,
  gnd: GND,
  inputs: [...PINS, EN],
  outputs: ESP32_GPIOS.filter((gpio) => gpio < 34).map(pinOf),
  schmitt: { rise: 1.8, fall: 1.45 },
  // The board's own resistors: EN and the BOOT button's pin are held high.
  bias: [EN, pinOf(0)].map((pin) => ({ pin, volts: () => 3.3, g: 1 / 12000 })),
  joins: DACS.map((bit) => [PINS[bit], GND] as const),
  clocked: true,
  taps: true,
  rushes: true,
  ahead: true,
  eval(io, s) {
    const key = io.part.data ?? '';
    if (s.board?.key !== key) {
      s.board?.close();
      s.board = new Esp32Run(key, io.part);
    }
    s.wake = io.now + s.board.step(io);
    s.slack = s.board.slack(io.now);
    s.spoke = s.board.spoke;
  },
};
