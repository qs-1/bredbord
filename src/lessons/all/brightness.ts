import type { Lesson } from '../lesson';
import { start } from '../start';

export default {
  start: start(
    [
      ['resistor', 'T+10 a11', { value: 220 }],
      ['led-red', 'c11 c12'],
    ],
    [['a12', 'T-11', 'black']],
  ),
  parts: ['resistor', 'led'],
  steps: [
    {
      title: 'Dim the LED',
      say: 'Click the resistor and set it to 10 kΩ.\nThe current drops from 15 mA to about 0.3 mA.',
      need: [
        { is: 'amps', value: [0.0001, 0.0005] },
        { is: 'lit', count: 1 },
      ],
      at: ['resistor'],
    },
    {
      title: 'Make it brighter',
      say: 'Set the resistor to 330 Ω.\nThe current is now about 10 mA.',
      need: [{ is: 'amps', value: [0.009, 0.03] }],
      at: ['resistor'],
    },
    {
      title: 'Calculate a value',
      say: 'Resistance = voltage ÷ current. The LED uses about 1.7 V of the 5 V.\nFor 5 mA: (5 − 1.7) ÷ 0.005 = 660 Ω.\nChoose Other… and enter 680, the closest standard value.',
      need: [{ is: 'amps', value: [0.004, 0.006] }],
      at: ['resistor'],
    },
  ],
} satisfies Lesson;
