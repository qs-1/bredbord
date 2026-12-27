// Programs for an ESP32 to start from. Those for a part are the Pico's, on the pins an ESP32 has for it.

import { byName, type Example } from '../language';
import { SCREEN } from '../pico/screen';

const programs = import.meta.glob<string>('../pico/programs/*.py', { query: '?raw', import: 'default', eager: true });
const own = import.meta.glob<string>('./programs/*.py', { query: '?raw', import: 'default', eager: true });

/** Where each of the Pico's pins goes: I2C to P21 and P22, SPI to P18 and P23, and voltages to P34 and P35. */
const PINS: Readonly<Record<string, number>> = {
  ...{ 2: 16, 3: 17, 4: 21, 5: 22, 6: 25, 7: 26, 8: 32, 9: 33 },
  ...{ 13: 13, 14: 14, 15: 15, 16: 4, 17: 5, 18: 18, 19: 23, 20: 19, 22: 27, 25: 2, 26: 34, 27: 35 },
};
const moved = (numbers: string): string => numbers.replace(/\d+/g, (n) => String(PINS[n] ?? n));

/** A Pico's program for an ESP32. */
export const fromPico = (source: string): string =>
  source
    .replace(
      /wires in order from R1 to GP2 up to C4 to GP9\./,
      'R1 to R4 to GP2, GP3, GP4 and GP5, C1 to C4 to GP6, GP7, GP8 and GP9.',
    )
    .replace(/\bGP(\d+)/g, (_, n: string) => `P${moved(n)}`)
    .replace('Pin("LED"', 'Pin(25')
    .replace(/\bPin\(\d+/g, moved)
    .replace(/_pin=\d+/g, moved)
    .replace(/\b(sck|mosi|miso|rst|cs)=\d+/g, moved)
    .replace(/for n in \([\d, ]+\)/g, moved)
    // It reads up to 1 V unless told.
    .replace(/\bADC\((\d+)\)/g, (_, n: string) => `ADC(${moved(n)}, atten=ADC.ATTN_11DB)`)
    .replace(/(\w+)\.read_u16\(\) \* 3\.3 \/ 65535/, '$1.read_uv() / 1_000_000')
    .replace('level = sensor.read_u16()\n    # The two', 'volts = sensor.read_uv() / 1_000_000\n    # The two')
    .replace('RESISTOR * level / (65535 - level)', 'RESISTOR * volts / (3.3 - volts)')
    .replace(/\bSPI\(0/, 'SPI(2')
    .replaceAll('VBUS', '5V')
    .replaceAll('a Pico', 'an ESP32')
    .replaceAll('Pico!', 'ESP32!');

export const EXAMPLES: readonly Example[] = [
  {
    title: 'Blink',
    source: `from machine import Pin
import time

led = Pin(2, Pin.OUT)  # the blue LED on the board

while True:
    led.value(not led.value())
    time.sleep(0.5)
`,
  },
  {
    title: 'Button',
    source: `from machine import Pin

button = Pin(4, Pin.IN, Pin.PULL_UP)  # the other leg goes to GND
led = Pin(2, Pin.OUT)  # the blue LED on the board

while True:
    led.value(not button.value())
`,
  },
  {
    title: 'Fade',
    source: `from machine import Pin, PWM
import time

led = PWM(Pin(15), freq=1000)  # through a resistor and an LED to GND

while True:
    for duty in list(range(0, 65536, 1024)) + list(range(65535, -1, -1024)):
        led.duty_u16(duty)
        time.sleep_ms(10)
`,
  },
  {
    title: 'Voltage',
    source: `from machine import ADC
import time

knob = ADC(34, atten=ADC.ATTN_11DB)  # P34, between 3V3 and GND through a potentiometer

while True:
    print(f"{knob.read_uv() / 1_000_000:.2f} V")
    time.sleep(0.5)
`,
  },
  {
    title: 'Serial',
    source: `name = input("What's your name? ")
print("Hello,", name)
`,
  },
  { title: 'Screen', source: fromPico(SCREEN) },
  ...byName(own),
  ...byName(programs).map(({ title, source }) => ({ title, source: fromPico(source) })),
];
