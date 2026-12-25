import type { Lesson, Ways } from '../lesson';
import { start } from '../start';

/** From any gate's output to −, or to it from +: a light the other way round shows the opposite, which is fair enough. */
const FROM_A_GATE: Ways = ['1Y', '2Y', '3Y', '4Y'].flatMap(
  (y) =>
    [
      [`74LS00.${y}`, '-'],
      ['+', `74LS00.${y}`],
    ] as const,
);

export default {
  start: start(
    [['74LS00', 'f11 f12 f13 f14 f15 f16 f17 e17 e16 e15 e14 e13 e12 e11']],
    [
      ['a11', 'T+10', 'red'],
      ['j17', 'B-15', 'black'],
    ],
  ),
  parts: ['slide-switch', 'led', 'resistor'],
  steps: [
    {
      say: 'This chip has power already. Put in two slide switches, each with its three legs in three columns.',
      why: 'A slide switch joins its middle leg to one of the outer legs, whichever side its slider is on.',
      need: [{ is: 'put', part: 'slide', count: 2 }],
      hint: 'Click the middle one of the three lit holes on the left for one, and of those on the right for the other.',
      at: ['h3', 'h4', 'h5', 'h21', 'h22', 'h23'],
    },
    {
      say: 'On both switches, join one outer leg to a + row and the other to a − row.',
      why: 'The middle leg is now at 5 V or 0 V. Logic calls that 1 and 0, or high and low.',
      need: [{ is: 'between', part: 'slide', ways: [['+', '-']], legs: [0, 2], count: 2 }],
      hint: 'Four short wires to the rows at the bottom.',
      at: ['slide.1', 'slide.3', 'slide.1', 'slide.3', '+', '-'],
      onTheWay: true,
    },
    {
      say: 'Join the middle leg of one switch to pin 1 (1A) and the middle leg of the other to pin 2 (1B).',
      why: 'A and B are what the first gate in the chip looks at, and Y is its answer. There are four gates in here, all alike.',
      need: [
        { is: 'joined', a: '74LS00.1A', b: 'slide.2' },
        { is: 'joined', a: '74LS00.1B', b: 'slide.2' },
      ],
      hint: 'Pin 1 is at the bottom left of the chip, by the notch, and pin 2 is next to it.',
      at: ['slide.2', 'slide.2', '74LS00.1A', '74LS00.1B'],
      onTheWay: true,
    },
    {
      say: 'Put a resistor and a red LED in line from pin 3 (1Y) to a − row. Then click the switches and try all four ways they can be set.',
      why: 'It goes out only with both switches on. That’s NAND, short for “not and”: the answer is no only when A and B are both yes. Red means locked.',
      need: [
        { is: 'light', ways: FROM_A_GATE, ohms: [220, 1000] },
        { is: 'settings', lit: 3 },
      ],
      hint: 'The LED goes in the two lit holes side by side, + on the left. The resistor goes from pin 3 to its + leg’s column, and a wire from its − leg’s column to −.',
      at: ['74LS00.1Y', 'led.+|g8', 'led.-|g9', '-'],
    },
    {
      say: 'Now a green light for open. Join pin 3 to both pin 4 (2A) and pin 5 (2B), and put a resistor and a green LED from pin 6 (2Y) to a − row. Try the switches again.',
      why: 'With the same thing on both inputs, the second gate gives the opposite of it. So green is on only when both switches are right. A whole computer can be built out of nothing but this gate.',
      need: [
        { is: 'light', ways: FROM_A_GATE, ohms: [220, 1000], count: 2 },
        { is: 'settings', lit: 3 },
        { is: 'settings', lit: 1 },
      ],
      hint: 'Two short wires for the inputs. The light is built like the red one, on the other side of the chip.',
      at: ['74LS00.1Y', '74LS00.2A', '74LS00.2B', '74LS00.2Y', '-'],
    },
  ],
} satisfies Lesson;
