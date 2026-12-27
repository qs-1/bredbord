import type { Lesson } from '../lesson';
import { start } from '../start';

export default {
  start: start(
    [
      ['resistor', 'T+10 a11', { value: 470 }],
      ['led-red', 'c11 c12'],
    ],
    [],
  ),
  parts: ['button'],
  steps: [
    {
      title: 'Add a push button',
      say: 'Place a push button across the middle gap, with its legs in columns 16 and 18.',
      need: [{ is: 'put', part: 'button' }],
      at: ['e16', 'f16', 'e18', 'f18'],
    },
    {
      title: 'Connect the LED to the button',
      say: 'Add a wire from a12 to a16.',
      need: [{ is: 'joined', a: 'led.-', b: 'button' }],
      at: ['led.-', 'button.side'],
      onTheWay: true,
    },
    {
      title: 'Connect the button to ground',
      say: 'Add a wire from a18 to the top − rail.',
      need: [{ is: 'between', part: 'button', ways: [['led.-', '-']] }],
      at: ['button.side', '-'],
      onTheWay: true,
    },
    {
      title: 'Press the button',
      say: 'Press and hold the button.\nThe LED is on only while the button is pressed.',
      need: [{ is: 'pressed' }],
      at: ['button'],
    },
  ],
} satisfies Lesson;
