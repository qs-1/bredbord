// What the parts panel offers, in its sections: plain data, so the phone app's parts sheet is made from
// the same list (scripts/build-embed.mjs writes it into the app).

import type { DeskTile } from '../app/tools/desk';
import type { BoardType } from '../engine/breadboard';
import { PART_LIST, PARTS, RESISTOR_SIZES, type PartDef } from '../engine/parts';
import type { ModulePictureName } from './module-pictures';
import type { PictureName, TilePicture } from './pictures';

export const SECTIONS = [
  'Boards and power',
  'Instruments',
  'Basics',
  'Switches and displays',
  'Sensors and motors',
  'Logic chips',
  'Memory and CPU',
] as const;
export type Section = (typeof SECTIONS)[number];

/** Short descriptions for the chip tiles, in the panel's words. */
const CHIP_SUB: Record<string, string> = {
  '74LS00': '4 NAND gates',
  '74LS02': '4 NOR gates',
  '74LS04': '6 inverters',
  '74LS08': '4 AND gates',
  '74LS10': '3 NAND gates, 3 inputs',
  '74LS11': '3 AND gates, 3 inputs',
  '74LS14': '6 Schmitt inverters',
  '74LS27': '3 NOR gates, 3 inputs',
  '74LS32': '4 OR gates',
  '74LS86': '4 XOR gates',
  '74LS74': '2 flip-flops',
  '74LS76': '2 JK flip-flops',
  '74LS107': '2 JK flip-flops',
  '74LS138': '3-to-8 decoder',
  '74LS139': '2 2-to-4 decoders',
  '74LS47': '7-segment decoder',
  '74LS125': '4 tri-state buffers',
  '74LS157': '4 2-to-1 switches',
  '74HC153': '2 4-to-1 switches',
  '74LS161': '4-bit counter',
  '74LS193': 'Up and down counter',
  '74LS173': '4-bit register',
  '74LS245': 'Bus buffer',
  '74LS273': '8-bit register',
  '74LS283': '4-bit adder',
  '74HC595': 'Shift register',
  '74HC165': 'Parallel to serial',
  CD4017: 'Counter, 10 outputs',
  CD4026: 'Counter for a digit',
  CD4511: '7-segment decoder',
  CD40106: '6 Schmitt inverters',
  NE555: 'Timer',
  LM358: '2 op-amps',
  MCP6002: '2 op-amps, 1.8 to 6 V',
  TL072: '2 op-amps, for sound',
  LM741: 'Op-amp',
  LM393: '2 comparators',
  LM386: 'Speaker amplifier',
  L293D: 'Motor driver, 2 motors',
  ULN2003A: '7 power switches',
  W65C02S: '6502 processor',
  W65C22: '16 pins and 2 timers',
  W65C51: 'Serial port',
  AT28C256: '32K EEPROM',
  '62256': '32K RAM',
  '28C16': '2K EEPROM',
  '74LS189': '64-bit RAM',
};
const MEMORY_ORDER = ['W65C02S', 'AT28C256', '62256', 'W65C22', 'W65C51', '28C16', '74LS189'];

/** Something for the desk that isn't a board. */
export type InstrumentTile = Exclude<DeskTile, 'board' | 'uno'>;

/**
 * What picking a tile brings out: a part by its id ('led' is the LED in the last colour picked), a
 * board, something for the desk, or the probe.
 */
export type CataloguePick =
  | { kind: 'part'; part: string }
  | { kind: 'led' }
  | { kind: 'board'; type: BoardType }
  | { kind: 'desk'; what: InstrumentTile }
  | { kind: 'probe' };

export interface CatalogueEntry {
  id: string;
  name: string;
  sub: string;
  section: Section;
  pic: TilePicture;
  keywords: string;
  pick: CataloguePick;
}

function build(): CatalogueEntry[] {
  const out: CatalogueEntry[] = [];
  const part = (id: string, name: string, sub: string, section: Section, pic: CatalogueEntry['pic'], keywords = '') => {
    if (PARTS[id]) out.push({ id, name, sub, section, pic, keywords, pick: { kind: 'part', part: id } });
  };
  const board = (id: string, type: BoardType, name: string, sub: string, pic: PictureName, keywords: string) =>
    out.push({ id, name, sub, section: 'Boards and power', pic, keywords, pick: { kind: 'board', type } });
  const desk = (
    what: InstrumentTile,
    name: string,
    sub: string,
    section: Section,
    pic: PictureName,
    keywords: string,
  ) => out.push({ id: what, name, sub, section, pic, keywords, pick: { kind: 'desk', what } });
  const module = (id: ModulePictureName, name: string, sub: string, section: Section, keywords: string) =>
    part(id, name, sub, section, { module: id }, keywords);

  board('bb', 'bb830', 'Full breadboard', '830 holes', 'bb', 'bb830 full');
  board('bb-bare', 'core-bb830', 'Full breadboard, no rails', '630 holes', 'core', 'bb830 630 bare core no rails');
  board('half', 'bb400', 'Half breadboard', '400 holes', 'half', 'bb400');
  board('mini', 'mini', 'Mini breadboard', '170 holes', 'mini', 'small');
  board('rail', 'strip-bb830-top', 'Full power rail', '+ and −', 'rail', 'bus strip');
  part('power', 'Power module', '5 V or 3.3 V', 'Boards and power', 'pmod', 'usb mb102');
  desk('supply', 'Bench supply', '0 to 30 V', 'Boards and power', 'bench', 'power psu');
  module('battery-9v', '9 V battery', 'PP3, on a clip', 'Boards and power', '9v block 6lr61 power supply cell');
  module(
    'battery-2aa',
    '2 AA batteries',
    '3 V, in a holder',
    'Boards and power',
    'cells alkaline mignon lr6 power supply',
  );
  module(
    'battery-4aa',
    '4 AA batteries',
    '6 V, in a holder',
    'Boards and power',
    'cells alkaline mignon lr6 power supply',
  );
  module(
    'battery-coin',
    'Coin cell',
    '3 V, CR2032',
    'Boards and power',
    'battery button cell lithium 2032 power supply',
  );
  out.push({
    id: 'probe',
    name: 'Probe',
    sub: 'Watch one hole',
    section: 'Instruments',
    pic: 'probe',
    keywords: 'logic analyser analyzer',
    pick: { kind: 'probe' },
  });
  desk('meter', 'Multimeter', 'Volts, ohms, amps', 'Instruments', 'meter', 'voltmeter ammeter dmm continuity');
  const looks = 'scope fft spectrum analyser analyzer frequency frequencies dso';
  desk('scope', 'Oscilloscope', '2 channels', 'Instruments', 'scope', looks);
  desk('scope4', 'Four-channel oscilloscope', '4 channels', 'Instruments', 'scope4', `${looks} 4-channel quad`);
  desk(
    'generator',
    'Signal generator',
    'Up to 1 MHz',
    'Instruments',
    'generator',
    'function waveform sine square triangle awg oscillator frequency clock',
  );

  part('resistor', 'Resistor', 'Any value', 'Basics', 'res', 'ohm watt power cement');
  out.push({
    id: 'led',
    name: 'LED',
    sub: '3 or 5 mm',
    section: 'Basics',
    pic: 'led',
    keywords: 'light diode red green blue yellow white',
    pick: { kind: 'led' },
  });
  part('cap-ceramic', 'Capacitor', 'Ceramic', 'Basics', 'cer', 'disc');
  part('cap-electrolytic', 'Capacitor', 'Electrolytic', 'Basics', 'elec', 'polarised polarized');
  part('inductor', 'Inductor', 'Any value', 'Basics', 'coil', 'coil choke henry');
  part('1N4148', 'Diode', 'Signal, rectifier or Zener', 'Basics', 'diode', '1n4148 1n4007 1n4733a');
  part('2N3904', 'Transistor', 'NPN', 'Basics', 'npn', 'bjt 2n3904 2n2222 bc547 bc548 s8050 ss8050 8050');
  part('2N3906', 'Transistor', 'PNP', 'Basics', 'pnp', 'bjt 2n3906 bc557 bc558');
  part('pot', 'Potentiometer', 'Knob', 'Basics', 'pot', 'variable resistor trimmer');
  part('resistor-network', 'Resistor network', '8 resistors', 'Basics', 'network', 'sip array bussed');

  part('button', 'Push button', 'Press to close', 'Switches and displays', 'push', 'tactile momentary');
  part('slide-switch', 'Slide switch', 'On or off', 'Switches and displays', 'slide', 'toggle spdt');
  part(
    'push-switch',
    'Push switch',
    'Push on, push off',
    'Switches and displays',
    'latch',
    'dpdt latching self-locking toggle',
  );
  part('dip-switch-8', 'DIP switch', '4 or 8 switches', 'Switches and displays', 'dip', '');
  part('7seg-cc', '7-segment', 'One digit', 'Switches and displays', 'seg7', 'seven segment display');
  part('bargraph', 'LED bar graph', '10 segments', 'Switches and displays', 'bar', 'array');
  part('lcd-1602', 'LCD', '16 × 2 characters', 'Switches and displays', 'lcd', 'character display 1602 hd44780');
  part(
    'tft-st7735',
    'TFT screen',
    '1.8" colour, 160 × 128',
    'Switches and displays',
    'tft',
    'st7735 spi colour color lcd',
  );
  part(
    'amp-max98357',
    'I2S amplifier',
    'MAX98357A, with a speaker',
    'Switches and displays',
    'amp',
    'sound audio max98357 i2s loudspeaker buzzer music',
  );

  module('IRLZ44N', 'MOSFET', 'IRLZ44N, switches motors', 'Basics', 'n-channel transistor irlz44n irf520 power switch');
  module('L7805', '5 V regulator', 'L7805, from 7 V or more', 'Basics', 'l7805 7805 voltage supply linear');
  module('LD1117V33', '3.3 V regulator', 'LD1117, from 5 V', 'Basics', 'ld1117 ams1117 voltage supply linear');
  module(
    'lcd-1602-i2c',
    'I2C LCD',
    '16 × 2, on 4 wires',
    'Switches and displays',
    'character display 1602 pcf8574 hd44780 backpack liquidcrystal',
  );
  module('oled-ssd1306', 'OLED screen', '128 × 64 dots, I2C', 'Switches and displays', 'ssd1306 i2c 0.96 display');
  module(
    'pixels-ws2812-8',
    'LED stick',
    '8 LEDs of any colour',
    'Switches and displays',
    'ws2812b sk6812 neopixel pixels addressable rgb strip colour color fastled',
  );
  module(
    'pixels-ws2812-16',
    'LED ring',
    '16 LEDs of any colour',
    'Switches and displays',
    'ws2812b sk6812 neopixel pixels addressable rgb circle colour color fastled',
  );
  module(
    'pixels-ws2812-64',
    'LED panel',
    '64 LEDs of any colour',
    'Switches and displays',
    'ws2812b sk6812 neopixel pixels addressable rgb matrix 8x8 square grid colour color fastled',
  );
  module(
    'pixels-ws2812-30',
    'LED strip',
    '30 LEDs of any colour',
    'Switches and displays',
    'ws2812b sk6812 neopixel pixels addressable rgb tape colour color fastled',
  );
  const four = 'four digits 7-segment seven segment numbers clock counter multiplexed';
  module('digits-4-cc', '4-digit display', 'Common cathode, −', 'Switches and displays', `${four} 5461as`);
  module('digits-4-ca', '4-digit display', 'Common anode, +', 'Switches and displays', `${four} 5461bs`);
  module(
    'matrix-max7219',
    'LED matrix',
    '8 × 8 dots, MAX7219',
    'Switches and displays',
    'max7219 dot matrix display 8x8 1088as 7219 spi scrolling text ledcontrol',
  );
  module(
    'tm1637',
    'Clock display',
    '4 digits, TM1637',
    'Switches and displays',
    'tm1637 7-segment seven segment 7 numbers time counter 3642',
  );
  module(
    'keypad-4x4',
    'Keypad',
    '16 keys, 4 × 4',
    'Switches and displays',
    '4x4 keyboard matrix membrane number pad buttons pin code',
  );
  module(
    'encoder-ky040',
    'Rotary encoder',
    'KY-040, a knob with clicks',
    'Switches and displays',
    'ky040 ky-040 ec11 knob dial endless turn volume menu quadrature',
  );
  module(
    'joystick-ky023',
    'Joystick',
    'Two axes and a switch',
    'Switches and displays',
    'ky-023 ps2 thumb stick analog game controller',
  );
  module('rgb-led', 'RGB LED', 'Common cathode, −', 'Switches and displays', 'colour color tricolour multicolour');
  module('rgb-led-ca', 'RGB LED', 'Common anode, +', 'Switches and displays', 'colour color tricolour multicolour');
  module(
    'sensor-mpu6050',
    'Tilt sensor',
    'MPU-6050, gyro too',
    'Sensors and motors',
    'mpu6050 gy-521 accelerometer gyroscope imu motion angle i2c',
  );
  module(
    'sensor-bme280',
    'Weather sensor',
    'BME280, reads the air',
    'Sensors and motors',
    'bme280 bmp280 temperature humidity pressure barometer altitude thermometer i2c',
  );
  module(
    'sensor-ds3231',
    'Real-time clock',
    'DS3231, keeps the time',
    'Sensors and motors',
    'ds3231 rtc date alarm zs-042 ds1307 i2c',
  );
  module(
    'sensor-hcsr04',
    'Distance sensor',
    'HC-SR04, ultrasonic',
    'Sensors and motors',
    'hcsr04 hc-sr04 ultrasound sonar range proximity ping echo',
  );
  module(
    'sensor-dht22',
    'Humidity sensor',
    'DHT22, temperature too',
    'Sensors and motors',
    'dht22 am2302 dht21 am2301 thermometer weather damp',
  );
  module(
    'sensor-dht11',
    'DHT11 sensor',
    'Humidity and temperature',
    'Sensors and motors',
    'dht11 ky-015 thermometer weather damp',
  );
  module(
    'sensor-ds18b20',
    'Thermometer',
    'DS18B20, on one wire',
    'Sensors and motors',
    'ds18b20 18b20 dallas onewire 1-wire temperature sensor probe',
  );
  module(
    'sensor-tmp36',
    'Temperature sensor',
    'TMP36, gives volts',
    'Sensors and motors',
    'tmp36 tmp35 analog analogue thermometer',
  );
  module(
    'sensor-lm35',
    'Temperature sensor',
    'LM35, gives volts',
    'Sensors and motors',
    'lm35 lm35dz analog analogue thermometer',
  );
  module(
    'sensor-thermistor',
    'Thermistor',
    '10 kΩ, for temperature',
    'Sensors and motors',
    'ntc mf52 thermometer heat analog',
  );
  module(
    'sensor-light',
    'Light sensor',
    'Photoresistor, GL5528',
    'Sensors and motors',
    'ldr photocell gl5528 light-dependent brightness dark analog',
  );
  module(
    'sensor-ir',
    'Remote control',
    'Infrared, and its receiver',
    'Sensors and motors',
    'ir infrared receiver vs1838b hx1838 tsop38238 tsop4838 nec irremote ky-022 tv',
  );
  module(
    'rfid-rc522',
    'RFID reader',
    'RC522, with a card and fob',
    'Sensors and motors',
    'mfrc522 rfid-rc522 nfc mifare classic 1k tag key card fob contactless 13.56 mhz iso 14443 access lock door',
  );
  module(
    'sensor-pir',
    'Motion sensor',
    'HC-SR501, sees people',
    'Sensors and motors',
    'pir hcsr501 hc-sr501 infrared movement presence alarm person detector',
  );
  module(
    'sensor-sound',
    'Sound sensor',
    'KY-038, hears a clap',
    'Sensors and motors',
    'ky038 ky-037 ky037 microphone mic electret clap noise loud lm393 analog analogue',
  );
  module(
    'sensor-water',
    'Water level sensor',
    'Gives volts, up to 40 mm',
    'Sensors and motors',
    'hw-038 rain leak depth liquid analog analogue',
  );
  module(
    'sensor-soil',
    'Soil sensor',
    'Moisture, gives volts',
    'Sensors and motors',
    'capacitive hw-390 sen0193 plant ground water humidity analog analogue',
  );
  module(
    'tilt-switch',
    'Tilt switch',
    'SW-520D, opens past 45°',
    'Sensors and motors',
    'sw520d sw-520d ball angle lean knock sensor',
  );
  module('servo-sg90', 'Servo', 'SG90, turns to an angle', 'Sensors and motors', 'micro servo sg90 motor arm 9g');
  module('motor-dc', 'DC motor', '4.5 to 9 V, with a fan', 'Sensors and motors', 'hobby toy 130 brushed spin');
  module(
    'stepper-28byj48',
    'Stepper motor',
    '28BYJ-48 and its driver',
    'Sensors and motors',
    '28byj-48 uln2003 step geared turn',
  );
  module(
    'relay-5v',
    'Relay',
    '5 V coil, 2 contacts',
    'Sensors and motors',
    'g5v-2 dpdt coil contact switch click mains',
  );
  module('buzzer-active', 'Active buzzer', 'Beeps by itself', 'Sensors and motors', 'alarm beeper tone');
  module(
    'buzzer-passive',
    'Passive buzzer',
    'Plays tones from a pin',
    'Sensors and motors',
    'tune melody tone beeper music',
  );
  module('speaker-8ohm', 'Speaker', '8 Ω, on two wires', 'Sensors and motors', 'loudspeaker audio music sound 0.25w');

  const chips = PART_LIST.filter((d): d is Extract<PartDef, { kind: 'dip' }> => d.kind === 'dip');
  for (const d of chips.filter((c) => !MEMORY_ORDER.includes(c.id)))
    part(d.id, d.id, CHIP_SUB[d.id] ?? d.subtitle, 'Logic chips', { chip: d.id, pins: d.pins }, d.subtitle);
  for (const id of MEMORY_ORDER) {
    const d = PARTS[id];
    if (d?.kind === 'dip')
      part(
        id,
        d.id,
        CHIP_SUB[id] ?? d.subtitle,
        'Memory and CPU',
        { chip: d.id === 'W65C02S' ? '65C02' : d.id.replace('AT', ''), pins: d.pins },
        d.subtitle,
      );
  }
  module(
    'usb-serial',
    'USB serial adapter',
    'A terminal to type into',
    'Memory and CPU',
    'uart ttl ftdi ft232 ft232rl cp2102 ch340 rs232 max232 keyboard basic',
  );
  module('oscillator', 'Crystal oscillator', '1 to 16 MHz clock', 'Memory and CPU', 'clock can mhz square wave xo');
  module('crystal', 'Crystal', 'Sets a chip’s speed', 'Memory and CPU', 'quartz xtal 1.8432 mhz hc-49 hc49');
  part('uno', 'Arduino Uno', 'Runs sketches', 'Memory and CPU', 'uno', 'atmega328 arduino r3');
  part('nano', 'Arduino Nano', 'Runs sketches', 'Memory and CPU', 'nano', 'atmega328 arduino');
  part('pico', 'Raspberry Pi Pico', 'RP2040', 'Memory and CPU', 'pico', 'rp2040 raspberry uf2 doom');
  part('esp32', 'ESP32', 'With WiFi', 'Memory and CPU', 'esp32', 'nodemcu wroom espressif wifi web server iot devkit');
  return out;
}

export const CATALOGUE: readonly CatalogueEntry[] = build();

/** Parts whose card switches between them while placing, and the tile they share. */
export const SAME_TILE: Record<string, string> = {
  ...Object.fromEntries(RESISTOR_SIZES.map((d) => [d.id, 'resistor'])),
  '1N4007': '1N4148',
  '1N4733A': '1N4148',
  '2N2222': '2N3904',
  BC547: '2N3904',
  S8050: '2N3904',
  BC557: '2N3906',
  'dip-switch-4': 'dip-switch-8',
  '7seg-ca': '7seg-cc',
  'i2s-amp': 'amp-max98357',
};
