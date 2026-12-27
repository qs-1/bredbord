import type { Lesson } from '../lesson';
import { start } from '../start';

export default {
  start: start(
    [
      ['button', 'e14 f14 e16 f16'],
      ['resistor', 'c20 c24', { value: 1000 }],
      ['led-red', 'e24 e25'],
    ],
    [
      ['a14', 'T+12', 'red'],
      ['a16', 'a20', 'yellow'],
      ['j16', 'j20', 'yellow'],
      ['a25', 'T-21', 'black'],
    ],
  ),
  parts: ['cap-electrolytic', 'resistor'],
  steps: [
    {
      title: 'Press the button',
      say: 'Press the button and let go.\nThe LED turns off right away.',
      need: [{ is: 'pressed' }],
      at: ['button'],
    },
    {
      title: 'Add a capacitor',
      say: 'Place an electrolytic capacitor in g20 (+) and g21 (−), and set it to 1000 µF.\nAdd a wire from j21 to the bottom − rail.',
      need: [{ is: 'between', part: 'capacitor', ways: [['j20', '-']], value: [470e-6, 1000e-6] }],
      at: ['capacitor.+|g20', 'capacitor.-|g21', '-'],
      onTheWay: true,
    },
    {
      title: 'Press the button again',
      say: 'Hold the button for a second and let go.\nThe LED fades out as the capacitor discharges.',
      need: [{ is: 'fades', seconds: 0.8 }],
      at: ['button'],
    },
  ],
} satisfies Lesson;
