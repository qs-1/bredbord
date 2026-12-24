// The two switches by the desk. With the lamp off, what's lit on the board is what lights the desk; only the desk goes
// dark, and the panels round it stay as they are. Muted, nothing on the desk makes a sound.

import { isMuted, setMuted } from '../app/pico/host';
import type { View } from '../view/view';
import { $ } from './dom';
import { readFlag, writeFlag } from '../app/settings';

/** A button, and its key, for something that's on or off. */
function bind(id: string, letter: string, isOn: () => boolean, flip: () => void): void {
  const button = $<HTMLButtonElement>(id);
  const show = (): void => {
    button.classList.toggle('on', isOn());
    button.setAttribute('aria-pressed', String(isOn()));
  };
  const toggle = (): void => {
    flip();
    show();
  };
  show();
  button.addEventListener('click', toggle);
  window.addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() !== letter || e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if ((e.target as HTMLElement | null)?.closest?.('input, select, textarea, [contenteditable]')) return;
    // A question on screen (the #ask box) comes first.
    if ($('#ask').classList.contains('open')) return;
    toggle();
  });
}

export function bindSwitches(view: View): void {
  if (readFlag('lampOff', false)) view.setLamp(false, true);
  bind(
    '#lamp',
    'o',
    () => !view.lampOn,
    () => {
      view.setLamp(!view.lampOn);
      writeFlag('lampOff', !view.lampOn);
    },
  );
  setMuted(readFlag('muted', false));
  bind('#mute', 'm', isMuted, () => {
    setMuted(!isMuted());
    writeFlag('muted', isMuted());
  });
}
