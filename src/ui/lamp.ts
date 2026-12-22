// The desk lamp's switch. With it off, what's lit on the board is what lights the desk. Only the desk goes
// dark: the panels round it stay as they are.

import type { View } from '../view/view';
import { $ } from './dom';
import { readFlag, writeFlag } from './settings';

export function bindLamp(view: View): void {
  const button = $<HTMLButtonElement>('#lamp');
  const show = (): void => {
    const off = !view.lampOn;
    button.classList.toggle('on', off);
    button.setAttribute('aria-pressed', String(off));
  };
  const toggle = (): void => {
    view.setLamp(!view.lampOn);
    writeFlag('lampOff', !view.lampOn);
    show();
  };
  if (readFlag('lampOff', false)) view.setLamp(false, true);
  show();
  button.addEventListener('click', toggle);
  window.addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() !== 'o' || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if ((e.target as HTMLElement | null)?.closest?.('input, select, textarea, [contenteditable]')) return;
    // A question on screen (the #ask box) comes first.
    if ($('#ask').classList.contains('open')) return;
    toggle();
  });
}
