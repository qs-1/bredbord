import type { Lesson } from '../lesson';
import { start } from '../start';

export default {
  start: start(),
  parts: ['pot', 'led', 'resistor'],
  steps: [
    {
      say: 'Put in a potentiometer, a resistor with a knob. Then click it and set it to 10 kΩ on its card.',
      why: 'There’s a strip of 10 kΩ inside it, from one outer leg to the other. The middle leg touches the strip somewhere along it, and the knob moves where.',
      need: [{ is: 'put', part: 'pot', value: [1000, 10000] }],
      hint: 'Click the middle one of the lit holes. Its legs go in all three.',
      at: ['d14', 'd15', 'd16'],
    },
    {
      say: 'Join one of its outer legs to a + row, and the other to a − row.',
      why: 'One end of the strip is at 5 V now and the other at 0 V. The middle leg is somewhere between: halfway along, it’s at 2.5 V.',
      need: [{ is: 'between', part: 'pot', ways: [['+', '-']], legs: [0, 2] }],
      hint: 'Two wires: the left leg’s column to +, and the right leg’s column to −.',
      at: ['pot.1', 'pot.3', '+', '-'],
      onTheWay: true,
    },
    {
      say: 'Now the light. From the middle leg a resistor, from there an LED, and from its − leg a wire to a − row.',
      why: 'The voltage at the middle leg is what pushes current through the LED. Higher up the strip it pushes harder.',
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
      hint: 'The LED goes in the two lit holes side by side, its + leg on the left. The resistor goes from the middle leg’s column to the LED’s + leg: put it down and drag its legs there.',
      at: ['pot.2', 'led.+|c21', 'led.-|c22', '-'],
      onTheWay: true,
    },
    {
      say: 'Turn the knob from one end to the other: drag it, with the power on.',
      why: 'It goes from dark to bright and back. Low down it’s dark before the voltage gets to 0, as an LED needs about 1.7 V before it lights at all. A knob for the volume works the same way.',
      need: [{ is: 'dims' }],
      hint: 'Drag the knob up or to the right to turn it one way, and down or to the left for the other.',
      at: ['pot'],
    },
  ],
} satisfies Lesson;
