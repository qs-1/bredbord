// The key to the wires' colours while the electricity shows: which colour is what voltage, what grey means, and how
// fast the marks go. And what's said of a wire that's pointed at.

import { describeSwitching } from '../app/tools/describe';
import { isPace, type Pace, type Seeing, type WireReading } from '../app/seeing';
import { scaleMarks } from '../engine/electricity';
import { NOTHING_COLOR, VOLT_COLORS } from '../view/wire-look';
import { choice, formatAmount, type Option } from './card';
import { el } from './dom';

const PACE_NAMES: readonly Option<Pace>[] = [
  ['slow', 'Slow'],
  ['normal', 'Normal'],
  ['fast', 'Fast'],
];

/** A voltage on the scale: 5 V, 1.65 V, −9 V. */
export const markText = (volts: number): string => `${Number(volts.toFixed(2))} V`.replace('-', '−');

/** Less than this in a wire counts as nothing, amps: what a meter's own megohms let through. */
const NO_AMPS = 1e-6;

/** What there is in a wire, for a card: one line of it. */
export function wireReads({ volts, amps, average, unseen }: WireReading): string {
  if (!Number.isFinite(volts)) return 'On nothing, so it has no voltage';
  if (unseen) return describeSwitching(unseen);
  const v = formatAmount(volts, 'V');
  const mean = average ? ' on average' : '';
  if (Number.isNaN(amps)) return `${v}${mean}, amps can’t be told`;
  return `${v}, ${Math.abs(amps) < NO_AMPS ? 'no current' : formatAmount(Math.abs(amps), 'A')}${mean}`;
}

export class VoltKey {
  constructor(
    private readonly root: HTMLElement,
    private readonly seeing: Seeing,
    private readonly chose: (pace: Pace) => void,
  ) {
    seeing.onChange(() => this.draw());
    this.draw();
  }

  private draw(): void {
    const { root, seeing } = this;
    root.hidden = !seeing.isOn;
    if (root.hidden) return;
    if (!seeing.isShown) return root.replaceChildren(el('div', 'off', 'Shows while the power is on'));
    const scale = el('div', 'scale');
    scale.style.background = `linear-gradient(to right, ${VOLT_COLORS.join(', ')})`;
    const marks = el('div', 'marks');
    marks.append(...scaleMarks(seeing.scale).map((v) => el('span', '', markText(v))));
    const nothing = el('div', 'on-nothing');
    const grey = el('i');
    grey.style.background = NOTHING_COLOR;
    nothing.append(grey, 'On nothing');
    const pace = choice(PACE_NAMES, seeing.markPace, (chosen) => {
      if (!isPace(chosen)) return;
      seeing.setPace(chosen);
      this.chose(chosen);
      this.draw();
    });
    pace.setAttribute('role', 'group');
    pace.setAttribute('aria-label', 'How fast the current’s marks move');
    pace.dataset.tip = 'How fast the marks move';
    root.replaceChildren(scale, marks, nothing, pace);
  }
}
