// The chip on each module (`ModuleDef` in parts.ts), by the part's id.

import type { ChipModel } from '../chips';
import { BATTERIES } from '../../batteries';
import { batteryModel } from './battery';
import { BME280_MODEL } from './bme280';
import { CRYSTAL_MODEL } from './crystal';
import { DS18B20_MODEL } from './ds18b20';
import { DS3231_MODEL } from './ds3231';
import { DHT11, DHT22, dhtModel } from './dht';
import { HCSR04_MODEL } from './hcsr04';
import { IR_MODEL } from './ir';
import { JOYSTICK_MODEL } from './joystick';
import { KEYPAD_MODEL } from './keypad';
import { LCD1602_I2C_MODEL } from './lcd1602-i2c';
import { MAX7219_MODEL } from './max7219';
import { MPU6050_MODEL } from './mpu6050';
import { PHOTORESISTOR_MODEL } from './photoresistor';
import { PIR_MODEL } from './pir';
import { PIXEL_PANEL_MODEL, PIXEL_RING_MODEL, PIXEL_STICK_MODEL, PIXEL_STRIP_MODEL } from './pixels';
import { L7805_MODEL, LD1117V33_MODEL, MOSFET_MODEL } from './power';
import { rgbLed } from './rgb-led';
import { SSD1306_MODEL } from './ssd1306';
import type { Sounding } from '../sound';
import { ACTIVE_BUZZER_MODEL, PASSIVE_BUZZER_MODEL } from './buzzer';
import { MOTOR_MODEL } from './motor';
import { RELAY_MODEL } from './relay';
import { SERVO_MODEL } from './servo';
import { SOIL_SENSOR_MODEL } from './soil-sensor';
import { SPEAKER_MODEL } from './speaker';
import { STEPPER_MODEL } from './stepper';
import { THERMISTOR_MODEL } from './thermistor';
import { TILT_SWITCH_MODEL } from './tilt-switch';
import { TM1637_MODEL } from './tm1637';
import { digits } from './digits';
import { ENCODER_MODEL } from './encoder';
import { LM35_MODEL, TMP36_MODEL } from './tmp36';
import { USB_SERIAL_MODEL } from './usb-serial';
import { RC522_MODEL } from './rc522';
import { SOUND_SENSOR_MODEL } from './sound-sensor';
import { WATER_SENSOR_MODEL } from './water-sensor';
import { OSCILLATOR_MODEL } from '../oscillator';

/** What a module's model keeps while it has power (`ChipState.module`). */
export interface ModuleState {
  /** What it's doing, in a few words for its card: "Turned to 90°". */
  says?(): string;
  /**
   * What's harming it or stopping it, as a problem of the circuit's: null for nothing. `keep` as in `Problem`. One
   * that's `heat` only counts once it has lasted: a capacitor filling makes no difference to a heatsink.
   */
  trouble?(): { message: string; keep?: number; heat?: true } | null;
  /** The sound it makes, for the speakers. */
  readonly sound?: Sounding;
}

export const MODULE_MODELS: Readonly<Record<string, ChipModel>> = {
  'oled-ssd1306': SSD1306_MODEL,
  oscillator: OSCILLATOR_MODEL,
  crystal: CRYSTAL_MODEL,
  'usb-serial': USB_SERIAL_MODEL,
  'servo-sg90': SERVO_MODEL,
  ...Object.fromEntries(Object.keys(BATTERIES).map((id) => [id, batteryModel(id)])),
  'motor-dc': MOTOR_MODEL,
  'stepper-28byj48': STEPPER_MODEL,
  'relay-5v': RELAY_MODEL,
  'buzzer-active': ACTIVE_BUZZER_MODEL,
  'buzzer-passive': PASSIVE_BUZZER_MODEL,
  'speaker-8ohm': SPEAKER_MODEL,
  'lcd-1602-i2c': LCD1602_I2C_MODEL,
  'sensor-mpu6050': MPU6050_MODEL,
  'sensor-bme280': BME280_MODEL,
  'sensor-ds3231': DS3231_MODEL,
  'sensor-hcsr04': HCSR04_MODEL,
  'sensor-dht22': dhtModel(DHT22),
  'sensor-dht11': dhtModel(DHT11),
  'sensor-ds18b20': DS18B20_MODEL,
  'sensor-pir': PIR_MODEL,
  'sensor-light': PHOTORESISTOR_MODEL,
  'sensor-thermistor': THERMISTOR_MODEL,
  'sensor-tmp36': TMP36_MODEL,
  'sensor-lm35': LM35_MODEL,
  'sensor-sound': SOUND_SENSOR_MODEL,
  'rfid-rc522': RC522_MODEL,
  'sensor-water': WATER_SENSOR_MODEL,
  'sensor-soil': SOIL_SENSOR_MODEL,
  'tilt-switch': TILT_SWITCH_MODEL,
  IRLZ44N: MOSFET_MODEL,
  L7805: L7805_MODEL,
  LD1117V33: LD1117V33_MODEL,
  'pixels-ws2812-8': PIXEL_STICK_MODEL,
  'pixels-ws2812-16': PIXEL_RING_MODEL,
  'pixels-ws2812-64': PIXEL_PANEL_MODEL,
  'pixels-ws2812-30': PIXEL_STRIP_MODEL,
  'rgb-led': rgbLed('cathode'),
  'rgb-led-ca': rgbLed('anode'),
  'digits-4-cc': digits('cathode'),
  'digits-4-ca': digits('anode'),
  'matrix-max7219': MAX7219_MODEL,
  tm1637: TM1637_MODEL,
  'keypad-4x4': KEYPAD_MODEL,
  'joystick-ky023': JOYSTICK_MODEL,
  'encoder-ky040': ENCODER_MODEL,
  'sensor-ir': IR_MODEL,
};
