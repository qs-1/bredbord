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
      say: 'Press the button and let it go. The light comes on, and goes out at once.',
      why: 'With the button up, nothing is left to push current through the LED.',
      need: [{ is: 'pressed' }],
      hint: 'Press and hold the push button’s cap, with the power on.',
      at: ['button'],
    },
    {
      say: 'Put in an electrolytic capacitor with its + leg in the column the lower yellow wire goes to, and its − leg joined to a − row. Click it and set it to 1000 µF.',
      why: 'A capacitor is like a tiny battery that fills in no time. The µF, the microfarad, says how much it holds. This kind has a + and a −, and the stripe on its side marks the −.',
      need: [{ is: 'between', part: 'capacitor', ways: [['j20', '-']], value: [470e-6, 1000e-6] }],
      hint: 'Click the lit hole on the left for its + leg, and its − leg goes beside it. Then a wire goes from the − leg’s column to the − row at the bottom.',
      at: ['capacitor.+|g20', 'capacitor.-|g21', '-'],
      onTheWay: true,
    },
    {
      say: 'Press the button again and let go.',
      why: 'The button fills the capacitor. Let go, and it empties through the LED, slower and slower, so the light fades. Twice the capacitor or twice the resistor takes twice as long.',
      need: [{ is: 'fades', seconds: 0.8 }],
      hint: 'Hold the button for a moment, let go, and wait till it’s dark.',
      at: ['button'],
    },
  ],
} satisfies Lesson;
