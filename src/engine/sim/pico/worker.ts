// The thread a Pico has to itself: see apart.ts.

import { PicoApart, type ToPico } from './apart';

// A turn is over once any news from the circuit has been heard: a message to itself comes after those waiting.
const { port1, port2 } = new MessageChannel();
let next: (() => void) | null = null;
port1.onmessage = () => {
  const fn = next;
  next = null;
  fn?.();
};
const scope = self as unknown as {
  postMessage(m: unknown, give: Transferable[]): void;
  onmessage: ((e: MessageEvent<ToPico>) => void) | null;
};
const pico = new PicoApart(
  (m, give) => scope.postMessage(m, give),
  (fn) => {
    next = fn;
    port2.postMessage(0);
  },
);
scope.onmessage = ({ data }) => void pico.hear(data);
