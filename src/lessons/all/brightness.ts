import type { Lesson } from '../lesson';
import { start } from '../start';

export default {
  start: start(
    [
      ['resistor', 'T+10 a11', { value: 220 }],
      ['led-red', 'c11 c12'],
    ],
    [['a12', 'T-11', 'black']],
  ),
  parts: ['resistor', 'led'],
  steps: [
    {
      say: 'The resistor in this circuit is 220 Ω, and about 15 mA goes through the LED. Click the resistor and set it to 10 kΩ on its card.',
      why: 'Ω, the ohm, says how hard it is for current to get through. 10 kΩ is 10,000 ohms, so far less gets through: about a third of a milliamp (mA), a thousandth of an amp.',
      need: [
        { is: 'amps', value: [0.0001, 0.0005] },
        { is: 'lit', count: 1 },
      ],
      hint: 'Click the striped part on the left. Its card has a list of values.',
      at: ['resistor'],
    },
    {
      say: 'Now make it bright again. Pick a value that lets at least 9 mA through.',
      why: 'Less resistance, more current, more light. An LED like this one is happy with up to about 20 mA, and burns out at much more.',
      need: [{ is: 'amps', value: [0.009, 0.045] }],
      hint: 'Try one of the smallest values in the list.',
      at: ['resistor'],
    },
    {
      say: 'You can work it out too. The LED keeps about 1.7 of the 5 volts, which leaves 3.3 V for the resistor. For 5 mA that’s 3.3 ÷ 0.005 = 660 Ω. Set it to 680 Ω, the nearest that’s sold.',
      why: 'That’s Ohm’s law: the current is the voltage divided by the resistance. With it you can pick the resistor for any light.',
      need: [{ is: 'amps', value: [0.004, 0.006] }],
      hint: 'Pick Other… at the end of the list and type 680.',
      at: ['resistor'],
    },
  ],
} satisfies Lesson;
