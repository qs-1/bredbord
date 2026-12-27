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
      title: 'Add a second LED',
      say: 'Place an LED in e12 (+) and e13 (−).',
      need: [
        { is: 'put', part: 'led', count: 2 },
        { is: 'joined', a: 'led.-', b: 'led.+' },
      ],
      at: ['e12', 'e13'],
    },
    {
      title: 'Connect it to ground',
      say: 'Add a wire from a13 to the top − rail.\nThe LEDs are in series, so the same current goes through both.',
      need: [
        { is: 'lit', count: 2 },
        { is: 'joined', a: 'led.-', b: 'led.+' },
      ],
      at: ['led.-', '-'],
    },
    {
      title: 'Remove the second LED',
      say: 'Click the second LED and press Delete.\nThe first one turns off too, because the circuit is open.',
      need: [{ is: 'lit', count: 0, of: 1 }],
      at: ['led'],
    },
    {
      title: 'Connect two LEDs in parallel',
      say: 'Add a wire from a12 to the top − rail.\nPlace a resistor from the top + rail to a19.\nPlace an LED in c19 (+) and c20 (−).\nAdd a wire from a20 to the top − rail.',
      need: [
        { is: 'light', ways: [['+', '-']], ohms: [220, 1000], count: 2 },
        { is: 'lit', count: 2 },
      ],
      at: ['c19', 'c20', 'a19', 'a20', '+', '-'],
    },
    {
      title: 'Remove one LED',
      say: 'Click either LED and press Delete.\nThe other one stays on.',
      need: [{ is: 'lit', count: 1, of: 1 }],
      at: ['led'],
    },
  ],
} satisfies Lesson;
