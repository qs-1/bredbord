// The switches by the desk. With the lamp off, what's lit on the board is what lights the desk; only the desk goes
// dark, and the panels round it stay as they are. Muted, nothing on the desk makes a sound. And the electricity in
// the wires, shown or not, with the key to its colours beside the buttons.

import { isMuted, setMuted } from '../app/pico/host';
import { isPace, type Seeing } from '../app/seeing';
import type { View } from '../view/view';
import { $ } from './dom';
import { readFlag, readSetting, writeFlag, writeSetting } from '../app/settings';
import { VoltKey } from './volt-key';

/** A button, and its key, for something that's on or off. */
function bind(id: string, letter: string, isOn: () => boolean, flip: () => void): void {
  const button = $<HTMLButtonElement>(id);
  const show = (): void => {
    button.classList.toggle('on', isOn());
    button.setAttribute(button.role === 'checkbox' ? 'aria-checked' : 'aria-pressed', String(isOn()));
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
    // A question on screen comes first.
    if (document.querySelector('.modal.open')) return;
    toggle();
  });
}

/** `seeing` on the workbench alone: Play has no switch for it. */
export function bindSwitches(view: View, seeing?: Seeing): void {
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
  if (!seeing) return;
  const pace = readSetting('markPace');
  if (isPace(pace)) seeing.setPace(pace);
  new VoltKey($('#volt-key'), seeing, (chosen) => writeSetting('markPace', chosen));
  seeing.set(readFlag('electricity', false));
  bind(
    '#electricity',
    'e',
    () => seeing.isOn,
    () => {
      seeing.set(!seeing.isOn);
      writeFlag('electricity', seeing.isOn);
    },
  );
}
