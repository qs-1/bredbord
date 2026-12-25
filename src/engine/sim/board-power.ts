// A board with its USB unplugged: what comes in at VIN, VSYS or 5V goes through the regulators on the board to
// its own pins, and to whatever is wired to them. Plugged in, USB holds those pins and none of this runs.

import type { BoardKind } from '../boards';
import { ESP32_POWER, PICO_POWER } from '../parts';
import type { ChipModel } from './chips';
import { ESP32_VIN, ESP32_WATTS, NANO_VIN, NANO_WATTS, PICO_VSYS } from '../limits';
import type { ModuleState, Trouble } from './modules';
import { regulator, type Regulator } from './modules/power';
import { NANO_POWER } from './nano';

const [GND, PICO_GND] = [NANO_POWER.gnd[1], PICO_POWER.gnd[7]];

/** Too many volts for the board, which is the end of it. */
const tooMuch = (r: Regulator, on: string, limit: number): Trouble => ({
  message: `Too much on ${on}: ${r.vin.toFixed(1)} V, limit ${limit} V.`,
  keep: r.vin,
  strain: { by: 'volts', at: r.vin, most: limit },
});
/** Too much heat for its regulator, which cuts out. */
const tooHot = (watts: number, limit: number, instead: string): Trouble => ({
  message: `Its regulator is too hot: ${watts.toFixed(1)} W, limit ${limit} W. ${instead}`,
  keep: watts,
  heat: true,
  strain: { by: 'watts', at: watts, most: limit, cuts: 'Its regulator' },
});

function said(model: ChipModel, trouble: (r: Regulator) => Trouble | null): ChipModel {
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

/** VIN to the 5V pin, and that to the 3V3 one. */
const NANO_REGULATORS: readonly ChipModel[] = [
  said(regulator({ in: NANO_POWER.vin, gnd: GND, out: NANO_POWER.v5 }, 5, 1.5, 0.8), (r) => {
    const watts = (r.vin - r.vout) * r.amps;
    if (r.vin > NANO_VIN) return tooMuch(r, 'VIN', NANO_VIN);
    if (r.state === 'low')
      return {
        message: `Too little on VIN: ${r.vin.toFixed(1)} V, so its 5V pin gets ${r.vout.toFixed(1)} V. It needs 7 V.`,
      };
    return watts > NANO_WATTS
      ? tooHot(watts, NANO_WATTS, `Use less than ${r.vin.toFixed(0)} V on VIN, or power the rest from somewhere else.`)
      : null;
  }),
  said(regulator({ in: NANO_POWER.v5, gnd: GND, out: NANO_POWER.v3 }, 3.3, 0.6, 0.05), () => null),
];

/** VSYS to the 3V3 pin, up or down: it works from 1.8 V to 5.5 V. */
const PICO_REGULATORS: readonly ChipModel[] = [
  said(regulator({ in: PICO_POWER.vsys, gnd: PICO_GND, out: PICO_POWER.v3 }, 3.3, 0, 0.8, 1.8), (r) =>
    r.vin > PICO_VSYS
      ? tooMuch(r, 'VSYS', PICO_VSYS)
      : r.vin > 0.3 && r.vin < 1.8
        ? { message: `Too little on VSYS: ${r.vin.toFixed(1)} V. It needs 1.8 V.` }
        : null,
  ),
];

/** The ESP32 board's 5V pin to the 3V3 one. */
const ESP32_REGULATORS: readonly ChipModel[] = [
  said(regulator({ in: ESP32_POWER.v5, gnd: ESP32_POWER.gnd[2], out: ESP32_POWER.v3 }, 3.3, 1.1, 0.8), (r) => {
    const watts = (r.vin - r.vout) * r.amps;
    if (r.vin > ESP32_VIN) return tooMuch(r, '5V', ESP32_VIN);
    if (r.state === 'low')
      return {
        message: `Too little on 5V: ${r.vin.toFixed(1)} V, so its chip gets ${r.vout.toFixed(1)} V. It needs 5 V.`,
      };
    return watts > ESP32_WATTS ? tooHot(watts, ESP32_WATTS, 'Give its 5V pin 5 V.') : null;
  }),
];

export const BOARD_REGULATORS: Readonly<Record<BoardKind, readonly ChipModel[]>> = {
  nano: NANO_REGULATORS,
  pico: PICO_REGULATORS,
  esp32: ESP32_REGULATORS,
};
