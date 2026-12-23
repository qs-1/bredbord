// The chip on each module (`ModuleDef` in parts.ts), by the part's id.

import type { ChipModel } from '../chips';
import { BME280_MODEL } from './bme280';
import { DS3231_MODEL } from './ds3231';
import { LCD1602_I2C_MODEL } from './lcd1602-i2c';
import { MPU6050_MODEL } from './mpu6050';
import { L7805_MODEL, LD1117V33_MODEL, MOSFET_MODEL } from './power';
import { SSD1306_MODEL } from './ssd1306';
import type { Sounding } from '../sound';
import { ACTIVE_BUZZER_MODEL, PASSIVE_BUZZER_MODEL } from './buzzer';
import { MOTOR_MODEL } from './motor';
import { RELAY_MODEL } from './relay';
import { SERVO_MODEL } from './servo';
import { STEPPER_MODEL } from './stepper';

/** What a module's model keeps while it has power (`ChipState.module`). */
export interface ModuleState {
  /** What it's doing, in a few words for its card: "Turned to 90°". */
  says?(): string;
  /** What's harming it or stopping it, as a problem of the circuit's: null for nothing. `keep` as in `Problem`. */
  trouble?(): { message: string; keep?: number } | null;
  /** The sound it makes, for the speakers. */
  readonly sound?: Sounding;
}

export const MODULE_MODELS: Readonly<Record<string, ChipModel>> = {
  'oled-ssd1306': SSD1306_MODEL,
  'servo-sg90': SERVO_MODEL,
  'motor-dc': MOTOR_MODEL,
  'stepper-28byj48': STEPPER_MODEL,
  'relay-5v': RELAY_MODEL,
  'buzzer-active': ACTIVE_BUZZER_MODEL,
  'buzzer-passive': PASSIVE_BUZZER_MODEL,
  'lcd-1602-i2c': LCD1602_I2C_MODEL,
  'sensor-mpu6050': MPU6050_MODEL,
  'sensor-bme280': BME280_MODEL,
  'sensor-ds3231': DS3231_MODEL,
  IRLZ44N: MOSFET_MODEL,
  L7805: L7805_MODEL,
  LD1117V33: LD1117V33_MODEL,
};
