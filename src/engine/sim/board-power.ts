// A board with its USB unplugged: what comes in at VIN, VSYS or 5V goes through the regulators on the board to
// its own pins, and to whatever is wired to them. Plugged in, USB holds those pins and none of this runs.

import type { BoardKind } from '../boards';
import { ESP32_POWER, PICO_POWER } from '../parts';
import type { ChipModel } from './chips';
import type { ModuleState } from './modules';
import { regulator, type Regulator } from './modules/power';
import { NANO_POWER } from './nano';

/** What a Nano's VIN stands, volts. */
const VIN_MAX = 20;
/** What a regulator that small can get rid of, soldered to that little board, watts. */
const NANO_WATTS = 1;

const [GND, PICO_GND] = [NANO_POWER.gnd[1], PICO_POWER.gnd[7]];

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

/** VIN to the 5V pin, and that to the 3V3 one. */
const NANO_REGULATORS: readonly ChipModel[] = [
  said(regulator({ in: NANO_POWER.vin, gnd: GND, out: NANO_POWER.v5 }, 5, 1.5, 0.8), (r) => {
    const watts = (r.vin - r.vout) * r.amps;
    if (r.vin > VIN_MAX) return { message: `Too much on VIN: ${r.vin.toFixed(1)} V, limit ${VIN_MAX} V.`, keep: r.vin };
    if (r.state === 'low')
      return {
        message: `Too little on VIN: ${r.vin.toFixed(1)} V, so its 5V pin gets ${r.vout.toFixed(1)} V. It needs 7 V.`,
      };
    if (watts > NANO_WATTS)
      return {
        message: `Its regulator is too hot: ${watts.toFixed(1)} W, limit ${NANO_WATTS} W. Use less than ${r.vin.toFixed(0)} V on VIN, or power the rest from somewhere else.`,
        keep: watts,
        heat: true,
      };
    return null;
  }),
  said(regulator({ in: NANO_POWER.v5, gnd: GND, out: NANO_POWER.v3 }, 3.3, 0.6, 0.05), () => null),
];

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
  nano: NANO_REGULATORS,
  pico: PICO_REGULATORS,
  esp32: ESP32_REGULATORS,
};
