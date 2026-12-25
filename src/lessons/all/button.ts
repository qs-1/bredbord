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
      say: 'This LED has its resistor, but its − leg goes nowhere, so it’s dark. Put a push button over the gap in the middle of the board.',
      why: 'The button has four legs. The two facing each other over the gap are always joined, so it has two sides, left and right. Pressing it joins them.',
      need: [{ is: 'put', part: 'button' }],
      hint: 'Click Push button in the list, then the lit hole on the left at the top.',
      at: ['e16', 'f16', 'e18', 'f18'],
    },
    {
      say: 'Join the LED’s − leg to one side of the button with a wire.',
      why: 'The current can now get as far as the button, and no further.',
      need: [{ is: 'joined', a: 'led.-', b: 'button' }],
      hint: 'From the column of the LED’s − leg to the column of either of the button’s left legs.',
      at: ['led.-', 'a16'],
      onTheWay: true,
    },
    {
      say: 'Join the other side of the button to a − row.',
      why: 'Now there’s a way all round, except for the gap inside the button.',
      need: [{ is: 'between', part: 'button', ways: [['led.-', '-']], legs: [0, 2] }],
      hint: 'From the column of the button’s right legs to the − row.',
      at: ['a18', '-'],
      onTheWay: true,
    },
    {
      say: 'Press the button and let it go.',
      why: 'It’s lit only while the button’s down. A switch doesn’t make electricity: it closes a gap in the way round. A light switch on a wall is the same thing.',
      need: [{ is: 'pressed' }],
      hint: 'Hold the mouse button down on the push button’s cap, with the power on.',
      at: ['button'],
    },
  ],
} satisfies Lesson;
