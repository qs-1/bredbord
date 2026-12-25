import type { Lesson } from '../lesson';
import { start } from '../start';

export default {
  start: start(),
  parts: ['NE555', 'resistor', 'cap-electrolytic', 'cap-ceramic', 'led'],
  steps: [
    {
      say: 'Put a 555 timer on the board. Chips go over the gap in the middle, so that no two pins are joined.',
      why: 'The notch marks the end with pin 1, at the bottom left. The pins are counted from there along the bottom, and back along the top: 8 is right above 1.',
      need: [{ is: 'put', part: 'NE555' }],
      hint: 'It’s called NE555 in the list. Move it over the board till its pins are on the lit holes, and click.',
      at: ['f12', 'f13', 'f14', 'f15', 'e12', 'e13', 'e14', 'e15'],
    },
    {
      say: 'Give it power: pin 8 (VCC) to a + row and pin 1 (GND) to a − row.',
      why: 'VCC and GND are what nearly every chip calls its + and its −. Without them it does nothing.',
      need: [
        { is: 'joined', a: 'NE555.VCC', b: '+' },
        { is: 'joined', a: 'NE555.GND', b: '-' },
      ],
      hint: 'Two wires. Point at a pin to see its number and name.',
      at: ['NE555.VCC', 'NE555.GND', '+', '-'],
      onTheWay: true,
    },
    {
      say: 'Join pin 4 (RESET) to a + row, and pin 2 (TRIG) to pin 6 (THR) with a wire over the chip.',
      why: 'RESET at 0 V would hold it still. TRIG and THR are how it watches a voltage: below a third of the 5 V it turns on, above two thirds it turns off.',
      need: [
        { is: 'joined', a: 'NE555.RESET', b: '+' },
        { is: 'joined', a: 'NE555.TRIG', b: 'NE555.THR' },
      ],
      hint: 'Pin 4 is the last one at the bottom, and there’s a + row at the bottom too.',
      at: ['NE555.RESET', 'NE555.TRIG', 'NE555.THR', '+'],
      onTheWay: true,
    },
    {
      say: 'Now a 10 µF capacitor from pin 2 to a − row, its + leg at pin 2.',
      why: 'The voltage it watches is the one on this capacitor. It goes up as the capacitor fills and down as it empties.',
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
      hint: 'The electrolytic one. Click it to set it to 10 µF.',
      at: ['NE555.TRIG', '-'],
      onTheWay: true,
    },
    {
      say: 'Two resistors: 1 kΩ from a + row to pin 7 (DIS), and 47 kΩ from pin 7 to pin 6.',
      why: 'The capacitor fills through both, slowly, till the 555 sees two thirds of 5 V. Then pin 7 empties it down to one third, and so on for ever.',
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
      hint: 'Pins 6 and 7 are side by side: put the 47 kΩ from pin 7 to the lit hole further along, and a wire from there to pin 6.',
      at: ['NE555.DIS', 'NE555.THR', 'c19', '+'],
      onTheWay: true,
    },
    {
      say: 'Now see it: a resistor of 220 Ω to 1 kΩ and an LED in line, from pin 3 (OUT) to a − row.',
      why: 'OUT goes up while the capacitor fills and down while it empties. A bigger capacitor makes it slower. Nearly everything with a clock in it has a beat like this one, only faster.',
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
      hint: 'The LED goes in the two lit holes side by side, + on the left. The resistor goes from pin 3 to its + leg’s column, and a wire from its − leg’s column to −.',
      at: ['NE555.OUT', 'led.+|h20', 'led.-|h21', '-'],
    },
  ],
} satisfies Lesson;
