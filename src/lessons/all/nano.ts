import type { Lesson } from '../lesson';
import { start } from '../start';

const SKETCH = `// The light is on pin D2.
void setup() {
  pinMode(2, OUTPUT);
}

void loop() {
  digitalWrite(2, HIGH);
  delay(500);
}
`;

const PINS = [
  ...Array.from({ length: 15 }, (_, i) => `h${i + 8}`),
  ...Array.from({ length: 15 }, (_, i) => `d${22 - i}`),
].join(' ');

/** What a Nano is sold with on it: a blink of its own little light, by the number of its built-in program. */
const BLINK = 2;

export default {
  start: start([['nano', PINS, { state: BLINK, source: SKETCH }]], [], false),
  parts: ['led', 'resistor'],
  steps: [
    {
      say: 'An Arduino Nano is a small computer, and gets its power from its USB plug. Put a resistor and an LED in line from its pin D2 to its pin GND.',
      why: 'GND is its −. D2 is a pin a program can turn on and off: on is 5 V and off is 0 V. No program does yet, so the LED is dark.',
      need: [
        {
          is: 'light',
          ways: [
            ['nano.D2', '-'],
            ['+', 'nano.D2'],
          ],
          ohms: [220, 1000],
        },
      ],
      hint: 'The LED goes in the lit holes on the left, its + leg first. The resistor goes from D2 to the + leg, and a wire from the − leg to GND.',
      at: ['nano.D2', 'nano.GND', 'g4', 'g5', 'j4', 'j5'],
    },
    {
      say: 'Click the Nano, then Code on its card. There’s a program in it for you. Press Write to Nano, and look at the LED.',
      why: 'setup runs once, and says D2 is for giving out. Then loop runs over and over. digitalWrite(2, HIGH) turns the pin on.',
      need: [{ is: 'lit', count: 1 }],
      hint: 'The first write takes a little longer: it has to fetch the compiler, which turns your words into the chip’s.',
      at: ['nano'],
    },
    {
      say: 'It’s on and never off. Add two lines after delay(500); that turn it off and wait again:\ndigitalWrite(2, LOW);\ndelay(500);\nThen write it to the Nano.',
      why: 'On, wait, off, wait, and loop starts again from the top. The number in delay is in milliseconds, so 500 is half a second.',
      need: [{ is: 'blinks', every: [0.15, 5] }],
      hint: 'They go inside loop, above its last }. Every line ends in a semicolon.',
      at: ['nano'],
    },
    {
      say: 'Make it blink at least four times a second. Change both numbers, and write it again.',
      why: 'No wire has moved, and the circuit does something else. That’s what a program is for.',
      need: [{ is: 'blinks', every: [0.06, 0.26] }],
      hint: 'Both delays together are one blink. 100 and 100 makes five a second.',
      at: ['nano'],
    },
  ],
} satisfies Lesson;
