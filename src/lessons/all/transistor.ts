import type { Lesson } from '../lesson';
import { start } from '../start';

export default {
  start: start(),
  parts: ['2N3904', 'led', 'resistor', 'button'],
  steps: [
    {
      say: 'Put in an NPN transistor, with its three legs in three columns.',
      why: 'With its flat side towards you its legs are E, B and C from left to right: emitter, base and collector. A small current into B opens the way from C to E for a much bigger one.',
      need: [{ is: 'put', part: 'transistor' }],
      hint: 'Click the middle one of the lit holes. Point at a leg to see which it is.',
      at: ['d14', 'd15', 'd16'],
    },
    {
      say: 'Join its E leg to a − row.',
      why: 'Both currents, the small one and the big one, come out here.',
      need: [{ is: 'joined', a: 'transistor.E', b: '-' }],
      hint: 'A wire from the column of the E leg to the − row.',
      at: ['transistor.E', '-'],
      onTheWay: true,
    },
    {
      say: 'Put a resistor and an LED in line from a + row to its C leg, the LED’s − leg towards the transistor.',
      why: 'This is the big current’s way. It stays dark, because the transistor doesn’t let anything through yet.',
      need: [{ is: 'light', ways: [['+', 'transistor.C']], ohms: [220, 1000] }],
      hint: 'The LED goes in the two lit holes side by side, + on the left. The resistor goes from + to its + leg’s column, and a wire from its − leg’s column to C.',
      at: ['led.+|c20', 'led.-|c21', 'transistor.C', '+'],
      onTheWay: true,
    },
    {
      say: 'Now the small one. Put in a push button, one side joined to a + row, and a 10 kΩ resistor from its other side to the B leg.',
      why: 'The resistor keeps the current into B small. Without it the transistor would burn out.',
      need: [{ is: 'between', part: 'resistor', ways: [['transistor.B', 'button']], value: [4700, 47000] }],
      hint: 'The button goes over the gap in the middle. Join its left side to +, and put the resistor between its right side and B.',
      at: ['button.side|e5', 'button.side|f5', 'button.side|e7', 'button.side|f7', 'transistor.B', '+'],
      onTheWay: true,
    },
    {
      say: 'Press the button.',
      why: 'Less than half a milliamp goes through the button, and many times that through the LED. That’s how something small switches something big: a phone a loudspeaker, a chip a motor.',
      need: [{ is: 'pressed', through: 'transistor' }],
      hint: 'Press and hold the push button’s cap, with the power on. Then let go.',
      at: ['button'],
    },
  ],
} satisfies Lesson;
