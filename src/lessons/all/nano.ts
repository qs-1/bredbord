import { BLINK } from '../../engine/sim/nano';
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

export default {
  // A Nano is sold with a blink of its own little light on it.
  start: start([['nano', PINS, { state: BLINK, source: SKETCH }]], [], false),
  parts: ['led', 'resistor'],
  steps: [
    {
      title: 'Connect an LED',
      say: 'Place a resistor from j12 (D2) to j4.\nPlace an LED in g4 (+) and g5 (−).\nAdd a wire from j5 to j11 (GND).',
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
      at: ['nano.D2', 'nano.GND', 'led.+|g4', 'led.-|g5'],
    },
    {
      title: 'Upload the code',
      say: 'Click the Nano, then Code, then Write to Nano.\nThe LED turns on.',
      need: [{ is: 'lit', count: 1 }],
      at: ['nano'],
    },
    {
      title: 'Make it blink',
      say: 'Add these two lines at the end of loop:\ndigitalWrite(2, LOW);\ndelay(500);\nClick Write to Nano again.',
      need: [{ is: 'blinks', every: [0.15, 5] }],
      at: ['nano'],
    },
    {
      title: 'Change the speed',
      say: 'Change both delays to 100 and click Write to Nano.\nThe LED blinks five times a second.',
      need: [{ is: 'blinks', every: [0.06, 0.26] }],
      at: ['nano'],
    },
  ],
} satisfies Lesson;
