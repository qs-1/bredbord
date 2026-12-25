// The lessons, in order: what the list of them says about each. The lesson itself (its circuit and steps) is in a
// file of its own, fetched when it's opened (load.ts).

export interface LessonInfo {
  /** What it goes by in a link: /app/?lesson=light. Never changed. */
  id: string;
  title: string;
  /** What it gets you to, in a sentence. */
  goal: string;
  /** About how long it takes. */
  minutes: number;
  /** How many steps it has. */
  steps: number;
  /** What it teaches, for somebody deciding whether to start it. */
  about: string;
}

export const LESSONS: readonly LessonInfo[] = [
  {
    id: 'light',
    title: 'A light',
    goal: 'Light an LED.',
    minutes: 4,
    steps: 4,
    about:
      'How a breadboard joins what’s plugged into it, what + and − are, why an LED needs a resistor, and what makes a circuit a circuit.',
  },
  {
    id: 'button',
    title: 'A button',
    goal: 'Make a light come on only while a button is held down.',
    minutes: 4,
    steps: 4,
    about: 'What a push button does inside, and why current has to have a way all round before anything happens.',
  },
  {
    id: 'brightness',
    title: 'How bright',
    goal: 'Pick a resistor for just the brightness you want.',
    minutes: 5,
    steps: 3,
    about: 'What volts, amps and ohms are, and how to work out the right resistor for an LED with one division.',
  },
  {
    id: 'two-lights',
    title: 'Two lights',
    goal: 'Join two LEDs in a row, then side by side, and see what’s different.',
    minutes: 6,
    steps: 5,
    about: 'Why one dead bulb used to put out a whole string of lights, and why the lights in a house don’t do that.',
  },
  {
    id: 'dimmer',
    title: 'A dimmer',
    goal: 'Turn a knob to make a light brighter and darker.',
    minutes: 5,
    steps: 4,
    about: 'What a potentiometer is, and how it gives any voltage between 0 and 5 V.',
  },
  {
    id: 'fade',
    title: 'A light that fades',
    goal: 'Make a light go out slowly after you let go of a button.',
    minutes: 4,
    steps: 3,
    about: 'How a capacitor stores a little electricity and gives it back, and what sets how long that takes.',
  },
  {
    id: 'transistor',
    title: 'A transistor as a switch',
    goal: 'Switch a light with a current far smaller than its own.',
    minutes: 7,
    steps: 5,
    about:
      'The three legs of a transistor, and how a tiny current through one of them lets a big one through the others.',
  },
  {
    id: 'blink',
    title: 'A light that blinks',
    goal: 'Make a light blink by itself with a 555 timer.',
    minutes: 9,
    steps: 6,
    about:
      'How to read the pins of a chip, and how a 555 fills and empties a capacitor over and over to make a steady beat.',
  },
  {
    id: 'lock',
    title: 'A lock made of logic',
    goal: 'Make a green light come on only when two switches are both set right.',
    minutes: 9,
    steps: 5,
    about:
      'What a NAND gate is, how two of them decide something, and why a whole computer can be made of nothing else.',
  },
  {
    id: 'nano',
    title: 'A light in code',
    goal: 'Blink a light from a program on an Arduino Nano.',
    minutes: 8,
    steps: 4,
    about: 'How a program turns a pin on and off, and how to change what a circuit does without touching a wire.',
  },
];

export const lessonInfo = (id: string): LessonInfo | undefined => LESSONS.find((l) => l.id === id);
