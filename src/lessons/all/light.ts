import type { Lesson } from '../lesson';
import { start } from '../start';

export default {
  start: start(),
  off: true,
  parts: ['led', 'resistor'],
  steps: [
    {
      say: 'This is a breadboard, with a power module on its left end that gives 5 volts. Switch it on with Power on, at the top.',
      why: 'The long rows at the edges carry the power: each + row is now at 5 V, and each − row at 0 V.',
      need: [{ is: 'power' }],
      hint: 'Press Power on, or P on the keyboard.',
      at: ['power'],
    },
    {
      say: 'Take an LED from the parts list and put it in the middle of the board, with its two legs in different columns.',
      why: 'An LED is a light that lets current through one way only: in at its long leg, the +, and out at the short one, the −.',
      need: [{ is: 'put', part: 'led' }],
      hint: 'Click LED in the list, then the lit hole on the left. Its + leg goes where you click, and the − leg beside it.',
      at: ['c11', 'c12'],
    },
    {
      say: 'Now a resistor. One leg goes in the same column as the LED’s + leg, the other in a + row.',
      why: 'The five holes of a column are joined under the board, so the resistor and the LED are now joined too. It holds the current back: straight on 5 V, the LED would burn out.',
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
      hint: 'Click Resistor in the list and put it down close by. Then drag the end of each of its legs to a lit hole.',
      at: ['led.+', '+'],
      onTheWay: true,
    },
    {
      say: 'Join the LED’s − leg to a − row with a wire. Pick Wire at the top, click a hole in the leg’s column, then one in the − row.',
      why: 'It’s lit. The current goes from + through the resistor and the LED to −, all the way round, and that’s a circuit. Break it anywhere and the light goes out.',
      need: [
        { is: 'light', ways: [['+', '-']], ohms: [220, 1000] },
        { is: 'lit', count: 1 },
      ],
      hint: 'The wire goes from one lit hole to the other.',
      at: ['led.-', '-'],
    },
  ],
} satisfies Lesson;
