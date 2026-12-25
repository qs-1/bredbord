import type { Lesson } from '../lesson';
import { start } from '../start';

export default {
  start: start(
    [
      ['resistor', 'T+10 a11', { value: 220 }],
      ['led-red', 'c11 c12'],
    ],
    [],
  ),
  parts: ['led', 'resistor'],
  steps: [
    {
      say: 'Two lights in a row first. Put in a second LED with its + leg in the column of the first one’s − leg.',
      why: 'What goes out of the first LED has to go into the second. There’s no other way for it.',
      need: [
        { is: 'put', part: 'led', count: 2 },
        { is: 'joined', a: 'led.-', b: 'led.+' },
      ],
      hint: 'The + leg, the long one, goes in the lit hole on the left. Rotate turns the LED round.',
      at: ['e12', 'e13'],
    },
    {
      say: 'Join the second LED’s − leg to a − row.',
      why: 'The same current goes through both. Each keeps about 1.7 V for itself, so less is left for the resistor, and both are a bit dimmer than one by itself.',
      need: [
        { is: 'lit', count: 2 },
        { is: 'joined', a: 'led.-', b: 'led.+' },
      ],
      hint: 'A wire from the column of its − leg to the − row.',
      at: ['a13', '-'],
    },
    {
      say: 'Take one of the two LEDs out: click it and press Delete.',
      why: 'Both are dark, the one that’s still there too. In a row there’s one way round, and it’s broken now. Old strings of lights went out like that when one bulb died.',
      need: [{ is: 'lit', count: 0, of: 1 }],
      hint: 'Click either LED, then Delete at the top.',
      at: ['led'],
    },
    {
      say: 'Now side by side. Give each of two LEDs its own resistor from a + row, and its own wire to a − row.',
      why: 'Each has a way round of its own now, so each gets all of the 5 V, and neither takes light from the other.',
      need: [
        { is: 'light', ways: [['+', '-']], ohms: [220, 1000], count: 2 },
        { is: 'lit', count: 2 },
      ],
      hint: 'Mend the one that’s left with a wire to −. Then build the same thing again further along.',
      at: ['c19', 'c20', 'a19', 'a20', '+', '-'],
    },
    {
      say: 'Take one of them out again.',
      why: 'The other one doesn’t mind. That’s how the lights in a house are wired: turn one off and the rest stay on.',
      need: [{ is: 'lit', count: 1, of: 1 }],
      hint: 'Click either LED, then Delete at the top.',
      at: ['led'],
    },
  ],
} satisfies Lesson;
