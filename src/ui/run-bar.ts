// Running the circuit from the bar: Power, Pause, Step, and the clock with its speeds. The workbench has it, and so
// has a circuit that's only played (src/play).

import { formatClock } from '../app/clock-text';
import type { Simulation } from '../app/simulation';
import type { Tools } from '../app/tools/tools';
import { $, setText } from './dom';
import { icon } from './px';

/** The phone layout is on (see app/index.html). */
const PHONE = document.documentElement.classList.contains('phone');

/**
 * How much of the foot of the desk its controls take, px: on a phone they stand over it while the circuit's on (their
 * height and the room under them, in styles.css).
 */
export const stripRoom = (on: boolean): number => (PHONE && on ? 58 : 0);

/** A speed the circuit really runs at, in two figures: 0.42, 0.081, 0.0035. */
const formatSpeed = (x: number): string => (x >= 0.1 ? x.toFixed(2) : String(Number(x.toPrecision(2))));

export class RunBar {
  constructor(
    tools: Tools,
    private readonly sim: Simulation,
  ) {
    $('#power').addEventListener('click', () => tools.toggleRunning());
    $('#pause').addEventListener('click', () => tools.togglePause());
    $('#step').addEventListener('click', () => tools.step());
    document.querySelectorAll<HTMLButtonElement>('[data-speed]').forEach((b) =>
      b.addEventListener('click', () => {
        sim.timeScale = Number(b.dataset.speed);
        this.refresh();
      }),
    );
  }

  refresh(): void {
    const sim = this.sim;
    const on = sim.isOn;
    $('#app').classList.toggle('running', on);
    const power = $('#power');
    setText($('#power-l'), on ? 'Power off' : 'Power on');
    power.dataset.tip = on ? 'Turn the circuit off' : 'Turn the circuit on';
    const paused = on && sim.isPaused;
    const pause = $<HTMLButtonElement>('#pause');
    pause.disabled = !on;
    pause.classList.toggle('on', paused && !PHONE);
    pause.dataset.tip = paused ? 'Carry on' : 'Pause';
    // On a phone the strip says what a tap does, as the app's does.
    if (PHONE && pause.dataset.paused !== String(paused)) {
      pause.dataset.paused = String(paused);
      pause.replaceChildren(icon(paused ? 'play' : 'pause'), paused ? 'Carry on' : 'Pause');
    }
    $<HTMLButtonElement>('#step').disabled = !paused;
    const scale = sim.timeScale;
    const clock = $('#clock');
    const slow = sim.behind;
    clock.classList.toggle('slow', scale !== 1 && !slow);
    clock.classList.toggle('behind', slow);
    let short = '';
    document.querySelectorAll<HTMLElement>('[data-speed]').forEach((b) => {
      const cur = Number(b.dataset.speed) === scale;
      b.setAttribute('aria-checked', String(cur));
      if (cur) short = b.dataset.short ?? '';
    });
    const real = scale * sim.speed;
    setText($('#speed-l'), slow ? `${formatSpeed(real)}×` : short);
    const behind = $('#behind');
    behind.hidden = !slow;
    if (slow)
      setText(behind, `The circuit is too busy to keep up. It runs at about ${Math.round(sim.speed * 100)} % of this.`);
    clock.dataset.tip = slow ? 'Running slower than asked' : 'Circuit time and speed';
    this.refreshClock();
  }

  refreshClock(): void {
    setText($('#time'), formatClock(this.sim.isOn ? this.sim.sincePowerOn : 0));
  }
}
