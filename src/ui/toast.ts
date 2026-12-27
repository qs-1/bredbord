// A short message at the top of the desk.

import { $ } from './dom';

let timer = 0;

/** Says something for a moment, a longer one for as long as it takes to read. */
export function toast(message: string, ms = Math.max(2400, 50 * message.length)): void {
  const node = $('#toast');
  node.textContent = message;
  node.classList.add('show');
  window.clearTimeout(timer);
  timer = window.setTimeout(() => node.classList.remove('show'), ms);
}
