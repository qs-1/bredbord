// A board with its USB unplugged: what comes in at VIN, VSYS or 5V goes through the regulators on the board to
// its own pins, and to whatever is wired to them. Plugged in, USB holds those pins and none of this runs, but for an Uno
// with enough on VIN (see `offUsb`). What's in its barrel jack comes in at VIN too, through a diode.

import { BOARDS, pinOf, type BoardKind } from '../boards';
import { ESP32_POWER, PICO_POWER } from '../parts';
import type { ChipModel } from './chips';
import type { ModuleState } from './modules';
import { regulator, type Regulator } from './modules/power';

/** What an Arduino's VIN stands, volts. */
const VIN_MAX = 20;
/** The diode behind an Uno's barrel jack, what's after it when that runs nothing, and the most its supply gives, amps. */
export const JACK_DIODE = { vf: 0.7, ohms: 0.2, idle: 2000 } as const;
export const JACK_AMPS = 1;

const PICO_GND = PICO_POWER.gnd[7];

function said(model: ChipModel, trouble: (r: Regulator) => ReturnType<NonNullable<ModuleState['trouble']>>): ChipModel {
  return {
    ...model,
    init: () => {
      const made = model.init!();
      const r = made.module as Regulator;
      const says: ModuleState = { trouble: () => trouble(r) };
      return { ...made, module: Object.assign(r, says) };
    },
  };
}

/** What's said of a power pin that gives more than it's made for: `from` it, `limit` amps. */
export const tooMuchFrom = (from: string, amps: number, limit: number): string =>
  `Too much current from ${from}: ${amps < 1 ? `${(amps * 1000).toFixed(0)} mA` : `${amps.toFixed(1)} A`}, limit ${limit * 1000} mA.`;

/** A regulator: how many volts more than it gives it needs, and the most it gives, amps. */
interface Gives {
  drop: number;
  amps: number;
}

/**
 * An Arduino's: VIN to the 5V pin, and that to the 3V3 one. The first can get rid of `watts`, soldered to its board. The
 * second may have more in it than the board's maker lets the pin give.
 */
function arduino(
  kind: 'nano' | 'uno',
  gnd: number,
  five: Gives & { watts: number },
  three: Gives,
): readonly ChipModel[] {
  const board = BOARDS[kind];
  const { feed, v5, v3, amps3, name } = board;
  const { watts: most } = five;
  const main = said(regulator({ in: feed.pin, gnd, out: v5 }, 5, five.drop, five.amps), (r) => {
    const watts = (r.vin - r.vout) * r.amps;
    if (r.vin > VIN_MAX) return { message: `Too much on VIN: ${r.vin.toFixed(1)} V, limit ${VIN_MAX} V.`, keep: r.vin };
    if (r.state === 'low')
      return {
        message: `Too little on VIN: ${r.vin.toFixed(1)} V, so its 5V pin gets ${r.vout.toFixed(1)} V. It needs 7 V.`,
      };
    if (watts > most)
      return {
        message: `Its regulator is too hot: ${watts.toFixed(1)} W, limit ${most} W. Use less than ${r.vin.toFixed(0)} V on VIN, or power the rest from somewhere else.`,
        keep: watts,
        heat: true,
      };
    return null;
  });
  const small = said(regulator({ in: v5, gnd, out: v3 }, 3.3, three.drop, three.amps), (r) =>
    r.amps > amps3 * 1.001
      ? { message: tooMuchFrom(`the ${name}’s ${pinOf(board, v3)} pin`, r.amps, amps3), keep: r.amps, heat: true }
      : null,
  );
  return [main, small];
}

/** VSYS to the 3V3 pin, up or down: it works from 1.8 V to 5.5 V. */
const PICO_REGULATORS: readonly ChipModel[] = [
  said(regulator({ in: PICO_POWER.vsys, gnd: PICO_GND, out: PICO_POWER.v3 }, 3.3, 0, 0.8, 1.8), (r) =>
    r.vin > 5.5
      ? { message: `Too much on VSYS: ${r.vin.toFixed(1)} V, limit 5.5 V.`, keep: r.vin }
      : r.vin > 0.3 && r.vin < 1.8
        ? { message: `Too little on VSYS: ${r.vin.toFixed(1)} V. It needs 1.8 V.` }
        : null,
  ),
];

/** What the ESP32 board's AMS1117 stands, volts, and can get rid of there, watts. */
const ESP32_MAX = 15;
const ESP32_WATTS = 1.2;
/** Its 5V pin to the 3V3 one. */
const ESP32_REGULATORS: readonly ChipModel[] = [
  said(regulator({ in: ESP32_POWER.v5, gnd: ESP32_POWER.gnd[2], out: ESP32_POWER.v3 }, 3.3, 1.1, 0.8), (r) => {
    const watts = (r.vin - r.vout) * r.amps;
    if (r.vin > ESP32_MAX)
      return { message: `Too much on 5V: ${r.vin.toFixed(1)} V, limit ${ESP32_MAX} V.`, keep: r.vin };
    if (r.state === 'low')
      return {
        message: `Too little on 5V: ${r.vin.toFixed(1)} V, so its chip gets ${r.vout.toFixed(1)} V. It needs 5 V.`,
      };
    if (watts > ESP32_WATTS)
      return {
        message: `Its regulator is too hot: ${watts.toFixed(1)} W, limit ${ESP32_WATTS} W. Give its 5V pin 5 V.`,
        keep: watts,
        heat: true,
      };
    return null;
  }),
];

export const BOARD_REGULATORS: Readonly<Record<BoardKind, readonly ChipModel[]>> = {
  nano: arduino('nano', BOARDS.nano.gnd[1], { drop: 1.5, amps: 0.8, watts: 1 }, { drop: 0.6, amps: 0.05 }),
  // An NCP1117, with more of the board round it to take its heat, and an LP2985.
  uno: arduino('uno', BOARDS.uno.gnd[0], { drop: 1.2, amps: 1, watts: 1.5 }, { drop: 0.28, amps: 0.3 }),
  pico: PICO_REGULATORS,
  esp32: ESP32_REGULATORS,
};
