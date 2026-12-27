// The lessons, in order. The lesson itself (its circuit and steps) is in a file of its own, fetched when it's opened
// (load.ts).

export interface LessonInfo {
  /** What it goes by in a link: /app/?lesson=light. Never changed. */
  id: string;
  title: string;
  /** What it's listed under. */
  group: 'Basics' | 'Next steps';
  /** What's built, for search engines and a chat that shows a link to it. */
  goal: string;
  /** What its steps are called. */
  steps: readonly string[];
}

export const LESSONS: readonly LessonInfo[] = [
  {
    id: 'light',
    title: 'Light an LED',
    group: 'Basics',
    goal: 'Light an LED with a resistor on a breadboard.',
    steps: ['Turn on the power', 'Add an LED', 'Add a resistor', 'Connect it to ground'],
  },
  {
    id: 'button',
    title: 'Push button',
    group: 'Basics',
    goal: 'Turn an LED on with a push button.',
    steps: ['Add a push button', 'Connect the LED to the button', 'Connect the button to ground', 'Press the button'],
  },
  {
    id: 'brightness',
    title: 'Ohm’s law',
    group: 'Basics',
    goal: 'Choose a resistor for an LED.',
    steps: ['Dim the LED', 'Make it brighter', 'Calculate a value'],
  },
  {
    id: 'two-lights',
    title: 'Series and parallel',
    group: 'Basics',
    goal: 'Connect two LEDs in series, then in parallel.',
    steps: [
      'Add a second LED',
      'Connect it to ground',
      'Remove the second LED',
      'Connect two LEDs in parallel',
      'Remove one LED',
    ],
  },
  {
    id: 'dimmer',
    title: 'Potentiometer',
    group: 'Basics',
    goal: 'Dim an LED with a potentiometer.',
    steps: ['Add a potentiometer', 'Connect the outer legs', 'Connect an LED to the middle leg', 'Turn the knob'],
  },
  {
    id: 'fade',
    title: 'Capacitor',
    group: 'Next steps',
    goal: 'Fade an LED out with a capacitor.',
    steps: ['Press the button', 'Add a capacitor', 'Press the button again'],
  },
  {
    id: 'transistor',
    title: 'Transistor',
    group: 'Next steps',
    goal: 'Switch an LED with an NPN transistor.',
    steps: [
      'Add a transistor',
      'Connect the emitter',
      'Connect an LED to the collector',
      'Connect a button to the base',
      'Press the button',
    ],
  },
  {
    id: 'blink',
    title: '555 timer',
    group: 'Next steps',
    goal: 'Blink an LED with a 555 timer.',
    steps: [
      'Add a 555 timer',
      'Connect power',
      'Connect reset, trigger and threshold',
      'Add a capacitor',
      'Add the timing resistors',
      'Connect an LED to the output',
    ],
  },
  {
    id: 'lock',
    title: 'NAND gates',
    group: 'Next steps',
    goal: 'Test a NAND gate, then make an AND gate from two.',
    steps: [
      'Add two switches',
      'Connect the switches to power',
      'Connect the inputs',
      'Connect an LED to the output',
      'Make an AND gate',
    ],
  },
  {
    id: 'nano',
    title: 'Blink with Arduino',
    group: 'Next steps',
    goal: 'Blink an LED from code on an Arduino Nano.',
    steps: ['Connect an LED', 'Upload the code', 'Make it blink', 'Change the speed'],
  },
];

export const lessonInfo = (id: string): LessonInfo | undefined => LESSONS.find((l) => l.id === id);
