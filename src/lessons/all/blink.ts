import type { Lesson } from '../lesson';
import { start } from '../start';

export default {
  start: start(),
  parts: ['NE555', 'resistor', 'cap-electrolytic', 'cap-ceramic', 'led'],
  steps: [
    {
      title: 'Add a 555 timer',
      say: 'Place an NE555 across the middle gap, with pin 1 in f12.',
      need: [{ is: 'put', part: 'NE555' }],
      at: ['f12', 'f13', 'f14', 'f15', 'e12', 'e13', 'e14', 'e15'],
    },
    {
      title: 'Connect power',
      say: 'Add a wire from a12 (pin 8, VCC) to the top + rail.\nAdd a wire from j12 (pin 1, GND) to the bottom − rail.',
      need: [
        { is: 'joined', a: 'NE555.VCC', b: '+' },
        { is: 'joined', a: 'NE555.GND', b: '-' },
      ],
      at: ['NE555.VCC', 'NE555.GND', '+', '-'],
      onTheWay: true,
    },
    {
      title: 'Connect reset, trigger and threshold',
      say: 'Add a wire from j15 (pin 4, RESET) to the bottom + rail.\nAdd a wire from g13 (pin 2, TRIG) to d14 (pin 6, THR).',
      need: [
        { is: 'joined', a: 'NE555.RESET', b: '+' },
        { is: 'joined', a: 'NE555.TRIG', b: 'NE555.THR' },
      ],
      at: ['NE555.RESET', 'NE555.TRIG', 'NE555.THR', '+'],
      onTheWay: true,
    },
    {
      title: 'Add a capacitor',
      say: 'Place a 10 µF electrolytic capacitor from j13 (+) to the bottom − rail.',
      need: [
        {
          is: 'between',
          part: 'capacitor',
          ways: [
            ['NE555.TRIG', '-'],
            ['NE555.THR', '-'],
          ],
          value: [4.7e-6, 47e-6],
        },
      ],
      at: ['NE555.TRIG', '-'],
      onTheWay: true,
    },
    {
      title: 'Add the timing resistors',
      say: 'Place a 1 kΩ resistor from the top + rail to a13 (pin 7, DIS).\nPlace a 47 kΩ resistor from b13 to b19.\nAdd a wire from a19 to a14.',
      need: [
        { is: 'between', part: 'resistor', ways: [['NE555.DIS', '+']], value: [1000, 10000] },
        {
          is: 'between',
          part: 'resistor',
          ways: [
            ['NE555.DIS', 'NE555.THR'],
            ['NE555.DIS', 'NE555.TRIG'],
          ],
          value: [10000, 100000],
        },
      ],
      at: ['NE555.DIS', 'NE555.THR', 'c19', '+'],
      onTheWay: true,
    },
    {
      title: 'Connect an LED to the output',
      say: 'Place a resistor from j14 (pin 3, OUT) to j20.\nPlace an LED in h20 (+) and h21 (−).\nAdd a wire from j21 to the bottom − rail.\nThe LED blinks about three times every two seconds.',
      need: [
        {
          is: 'light',
          ways: [
            ['NE555.OUT', '-'],
            ['+', 'NE555.OUT'],
          ],
          ohms: [220, 1000],
        },
        { is: 'blinks', every: [0.2, 4] },
      ],
      at: ['NE555.OUT', 'led.+|h20', 'led.-|h21', '-'],
    },
  ],
} satisfies Lesson;
