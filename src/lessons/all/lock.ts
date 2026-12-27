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
      title: 'Add two switches',
      say: 'Place a slide switch in h3, h4 and h5.\nPlace another one in h21, h22 and h23.',
      need: [{ is: 'put', part: 'slide', count: 2 }],
      at: ['h3', 'h4', 'h5', 'h21', 'h22', 'h23'],
    },
    {
      title: 'Connect the switches to power',
      say: 'Add a wire from j3 to the bottom + rail, and one from j21.\nAdd a wire from j5 to the bottom − rail, and one from j23.',
      need: [{ is: 'between', part: 'slide', ways: [['+', '-']], legs: [0, 2], count: 2 }],
      at: ['slide.1', 'slide.3', 'slide.1', 'slide.3', '+', '-'],
      onTheWay: true,
    },
    {
      title: 'Connect the inputs',
      say: 'Add a wire from j4 to j11 (pin 1, 1A).\nAdd a wire from j22 to j12 (pin 2, 1B).',
      need: [
        { is: 'joined', a: '74LS00.1A', b: 'slide.2' },
        { is: 'joined', a: '74LS00.1B', b: 'slide.2' },
      ],
      at: ['slide.2', 'slide.2', '74LS00.1A', '74LS00.1B'],
      onTheWay: true,
    },
    {
      title: 'Connect an LED to the output',
      say: 'Place a resistor from j13 (pin 3, 1Y) to j8.\nPlace a red LED in g8 (+) and g9 (−).\nAdd a wire from j9 to the bottom − rail.\nTry all four switch positions. The LED is off only when both switches are on.',
      need: [
        { is: 'light', ways: FROM_A_GATE, ohms: [220, 1000] },
        { is: 'settings', lit: 3 },
      ],
      at: ['74LS00.1Y', 'led.+|g8', 'led.-|g9', '-'],
    },
    {
      title: 'Make an AND gate',
      say: 'Add a wire from i13 to i14, and one from h14 to h15.\nPlace a resistor from j16 (pin 6, 2Y) to j25.\nPlace a green LED in g25 (+) and g26 (−).\nAdd a wire from j26 to the bottom − rail.\nTry the switches again. The green LED is on only when both switches are on.',
      need: [
        { is: 'light', ways: FROM_A_GATE, ohms: [220, 1000], count: 2 },
        { is: 'settings', lit: 3 },
        { is: 'settings', lit: 1 },
      ],
      at: ['74LS00.1Y', '74LS00.2A', '74LS00.2B', '74LS00.2Y', '-'],
    },
  ],
} satisfies Lesson;
