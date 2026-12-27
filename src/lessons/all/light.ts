import type { Lesson } from '../lesson';
import { start } from '../start';

export default {
  start: start(),
  off: true,
  parts: ['led', 'resistor'],
  steps: [
    {
      title: 'Turn on the power',
      say: 'Click Power on.\nThe + rails are now at 5 V and the − rails at 0 V.',
      need: [{ is: 'power' }],
      at: ['power'],
    },
    {
      title: 'Add an LED',
      say: 'Place an LED in c11 (+) and c12 (−).',
      need: [{ is: 'put', part: 'led' }],
      at: ['c11', 'c12'],
    },
    {
      title: 'Add a resistor',
      say: 'Place a resistor from the top + rail to a11. Press R to rotate it.\nThe five holes in a column are connected, so this connects it to the LED.',
      tap: 'Place a resistor from the top + rail to a11. Use Rotate to turn it.\nThe five holes in a column are connected, so this connects it to the LED.',
      need: [
        {
          is: 'between',
          part: 'resistor',
          ways: [
            ['led.+', '+'],
            ['led.-', '-'],
          ],
          value: [220, 1000],
        },
      ],
      at: ['led.+', '+'],
      onTheWay: true,
    },
    {
      title: 'Connect it to ground',
      say: 'Add a wire from a12 to the top − rail.\nThe LED turns on.',
      need: [
        { is: 'light', ways: [['+', '-']], ohms: [220, 1000] },
        { is: 'lit', count: 1 },
      ],
      at: ['led.-', '-'],
    },
  ],
} satisfies Lesson;
