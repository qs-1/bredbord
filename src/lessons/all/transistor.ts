import type { Lesson } from '../lesson';
import { start } from '../start';

export default {
  start: start(),
  parts: ['2N3904', 'led', 'resistor', 'button'],
  steps: [
    {
      title: 'Add a transistor',
      say: 'Place an NPN transistor in d14, d15 and d16.\nThe legs are emitter (E), base (B) and collector (C).',
      need: [{ is: 'put', part: 'transistor' }],
      at: ['d14', 'd15', 'd16'],
    },
    {
      title: 'Connect the emitter',
      say: 'Add a wire from a14 (E) to the top − rail.',
      need: [{ is: 'joined', a: 'transistor.E', b: '-' }],
      at: ['transistor.E', '-'],
      onTheWay: true,
    },
    {
      title: 'Connect an LED to the collector',
      say: 'Place a resistor from the top + rail to a20.\nPlace an LED in c20 (+) and c21 (−).\nAdd a wire from a21 to a16 (C).',
      need: [{ is: 'light', ways: [['+', 'transistor.C']], ohms: [220, 1000] }],
      at: ['led.+|c20', 'led.-|c21', 'transistor.C', '+'],
      onTheWay: true,
    },
    {
      title: 'Connect a button to the base',
      say: 'Place a push button across the middle gap, with its legs in columns 5 and 7.\nAdd a wire from a5 to the top + rail.\nPlace a 10 kΩ resistor from a7 to a15 (B).',
      need: [{ is: 'between', part: 'resistor', ways: [['transistor.B', 'button']], value: [4700, 47000] }],
      at: ['button.side|e5', 'button.side|f5', 'button.side|e7', 'button.side|f7', 'transistor.B', '+'],
      onTheWay: true,
    },
    {
      title: 'Press the button',
      say: 'Press the button.\nA small current into the base switches the larger current through the LED.',
      need: [{ is: 'pressed', through: 'transistor' }],
      at: ['button'],
    },
  ],
} satisfies Lesson;
