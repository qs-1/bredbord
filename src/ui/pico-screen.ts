// A Pico's screen shown big over the app, to play on: its picture scaled up with the pixels kept sharp,
// and every key going to the Pico until it's closed. It takes the whole screen where the browser lets it.
// Esc is a key like the others (Doom's menu uses it), so it closes from its button or a click beside it;
// where Esc can't be had from the browser, it goes back to a dialog first.

import type { Id } from '../engine/circuit';
import type { Simulation } from '../app/simulation';
import { TFT_H as SCREEN_H, TFT_W as SCREEN_W } from '../engine/sim/tft';
import { keyName } from '../engine/sim/pico/program';
import { el } from './dom';

export function openPicoScreen(sim: Simulation, pico: Id): void {
  const program = sim.picoProgram(pico);
  const canvas = el('canvas', 'pico-big');
  canvas.width = SCREEN_W;
  canvas.height = SCREEN_H;
  const close = el('button', 'btn', 'Close');
  // Offered while the circuit can't keep up, and only done if taken: the desk behind stops being drawn.
  const rest = el('button', 'btn', 'Running slow: pause the 3D desk to speed up');
  rest.hidden = true;
  rest.addEventListener('click', () => sim.setDeskResting(true));
  const bar = el('div', 'dlg-b');
  bar.append(rest, close);
  const head = el('h3', '', program?.name || 'Raspberry Pi Pico');
  const dlg = el('div', 'dlg pico-dlg');
  dlg.setAttribute('role', 'dialog');
  dlg.setAttribute('aria-modal', 'true');
  dlg.append(head, canvas);
  if (program?.keys.length) {
    const list = el('div', 'pico-keys');
    for (const { code, does } of program.keys) {
      const key = el('span');
      key.append(el('kbd', '', keyName(code)), document.createTextNode(does));
      list.append(key);
    }
    dlg.append(list);
  }
  dlg.append(bar);
  const modal = el('div', 'modal');
  modal.append(dlg);
  document.body.append(modal);
  (document.activeElement as HTMLElement | null)?.blur();
  requestAnimationFrame(() => modal.classList.add('open'));
  const keyboard = (navigator as { keyboard?: { lock?(keys: string[]): Promise<void>; unlock?(): void } }).keyboard;
  modal
    .requestFullscreen?.()
    .then(() => keyboard?.lock?.(['Escape']))
    .catch(() => {});

  const g = canvas.getContext('2d')!;
  const image = g.createImageData(SCREEN_W, SCREEN_H);
  let seq = -1;
  let frame = 0;
  const draw = (): void => {
    sim.setDeskCovered(document.fullscreenElement === modal);
    const f = sim.picoFrame(pico);
    if (f && f.seq !== seq) {
      seq = f.seq;
      image.data.set(f.rgba);
      g.putImageData(image, 0, 0);
    }
    rest.hidden = sim.deskResting || !sim.isOn || sim.isPaused || sim.speed >= 0.8;
    frame = requestAnimationFrame(draw);
  };
  draw();

  // Caught before the app's shortcuts see them; a key the Pico takes does nothing else.
  const key = (down: boolean) => (e: KeyboardEvent) => {
    e.stopPropagation();
    if (sim.picoKey(pico, e.code, down, true)) e.preventDefault();
  };
  const onDown = key(true);
  const onUp = key(false);
  window.addEventListener('keydown', onDown, true);
  window.addEventListener('keyup', onUp, true);
  const shut = (): void => {
    cancelAnimationFrame(frame);
    sim.setDeskCovered(false);
    window.removeEventListener('keydown', onDown, true);
    window.removeEventListener('keyup', onUp, true);
    keyboard?.unlock?.();
    if (document.fullscreenElement === modal) void document.exitFullscreen();
    modal.remove();
  };
  close.addEventListener('click', shut);
  modal.addEventListener('pointerdown', (e) => {
    if (e.target === modal) shut();
  });
}
