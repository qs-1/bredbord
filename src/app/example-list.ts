// The built-in examples' names and what they are, in order: the examples menu (example.ts), Community's
// From Bredbord row (its pictures are public/examples/<n>.jpg), and the phone app's list
// (mobile/src/examples.ts), which follow the same order. Opened from a link as /app/?example=<n>.

export const EXAMPLE_LIST: readonly { title: string; description: string }[] = [
  { title: 'NAND gate', description: 'Two buttons, one gate, one LED. The place to start' },
  { title: '555 clock', description: 'A blinking LED from the classic timer chip' },
  { title: '4-bit counter', description: 'Counts to fifteen in binary, then starts again' },
  { title: '4-bit register', description: 'Holds a number until it is told to change' },
  { title: '8-bit computer clock', description: 'Free running, or one step at a time' },
];
