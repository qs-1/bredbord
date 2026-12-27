import type { Lesson } from '../lesson';
import { start } from '../start';

export default {
  start: start(),
  parts: ['pot', 'led', 'resistor'],
  steps: [
    {
      title: 'Add a potentiometer',
      say: 'Place a potentiometer in d14, d15 and d16.\nClick it and set it to 10 kΩ.',
      need: [{ is: 'put', part: 'pot', value: [1000, 10000] }],
      at: ['pot|d14', 'pot|d15', 'pot|d16'],
    },
    {
      title: 'Connect the outer legs',
      say: 'Add a wire from a14 to the top − rail.\nAdd a wire from a16 to the top + rail.',
      need: [{ is: 'between', part: 'pot', ways: [['+', '-']], legs: [0, 2] }],
      at: ['pot.3', 'pot.1', '+', '-'],
      onTheWay: true,
    },
    {
      title: 'Connect an LED to the middle leg',
      say: 'Place a resistor from a15 to a21.\nPlace an LED in c21 (+) and c22 (−).\nAdd a wire from a22 to the top − rail.',
      need: [
        {
          is: 'light',
          ways: [
            ['pot.2', '-'],
            ['+', 'pot.2'],
          ],
          ohms: [220, 1000],
        },
      ],
      at: ['pot.2', 'led.+|c21', 'led.-|c22', '-'],
      onTheWay: true,
    },
    {
      title: 'Turn the knob',
      say: 'Drag the knob from one end to the other.\nThe voltage on the middle leg changes from 0 V to 5 V.',
      need: [{ is: 'dims' }],
      at: ['pot'],
    },
  ],
} satisfies Lesson;
