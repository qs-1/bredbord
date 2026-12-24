// The oscilloscope's card: its screen, Run/Stop, Single and Auto, the time base or the frequencies it shows, each
// channel on or off with its scale, the trigger, and two folds: how each channel is shown, and what's measured of it.

import type { ScopeDoc } from '../engine/circuit';
import {
  channelChange,
  channelNumber,
  channelOf,
  channelsOf,
  DEFAULT_TRIGGER,
  formatFrequency,
  formatTime,
  formatVolts,
  SCOPE_DIV_Y,
  SCOPE_LEVEL_MAX,
  SCOPE_SPANS,
  SCOPE_TIMEBASES,
  SCOPE_VOLTS_PER_DIV,
  usualFft,
  type Measurements,
  type ScopeChannel,
} from '../engine/scope';
import { formatStrength } from '../engine/spectrum';
import { CHANNEL_PRINT } from '../view/scope';
import { checkbox, choice, numberField, select, valueSelect, type Card, type InspectorDeps } from './card';
import { el, setText } from './dom';

const MEASUREMENTS: readonly [string, (m: Measurements) => string][] = [
  ['Frequency', (m) => (Number.isFinite(m.frequency) ? formatFrequency(m.frequency) : 'None')],
  ['Period', (m) => (Number.isFinite(m.period) ? formatTime(m.period) : 'None')],
  ['Peak to peak', (m) => formatVolts(m.pp)],
  ['Average', (m) => formatVolts(m.mean)],
  ['RMS', (m) => formatVolts(m.rms)],
  ['Duty', (m) => (Number.isFinite(m.duty) ? `${Math.round(m.duty * 100)} %` : 'None')],
];

/** A spot of a channel's colour, as it's printed on the scope. */
function swatch(name: ScopeChannel): HTMLElement {
  const spot = el('span', 'chs');
  spot.style.background = CHANNEL_PRINT[name];
  return spot;
}
const called = (name: ScopeChannel): string => `Channel ${channelNumber(name)}`;

/**
 * Fills the card. Returns a function that stops copying the scope's screen, to call when the card
 * goes, or null if there's no screen to copy.
 */
export function scopeCard(deps: InspectorDeps, scope: ScopeDoc, card: Card): (() => void) | null {
  const { tools: t, sync, sim } = deps;
  const id = scope.id;

  const screen = el('canvas', 'screen');
  const source = sync.scopes.screen(id);
  let stop: (() => void) | null = null;
  if (source) {
    screen.width = source.width;
    screen.height = source.height;
    const copy = (): void => void screen.getContext('2d')?.drawImage(source, 0, 0);
    copy();
    sync.scopes.onDraw(id, copy);
    stop = () => sync.scopes.onDraw(id, null);
  }
  card.body.append(screen);

  const buttons = el('div', 'grp cardgrp');
  const run = el('button');
  run.addEventListener('click', () => t.pressScope(id, 'run'));
  const single = el('button', '', 'Single');
  single.addEventListener('click', () => t.pressScope(id, 'single'));
  const auto = el('button', '', 'Auto');
  auto.dataset.tip = 'Pick settings that show what’s on the inputs';
  auto.addEventListener('click', () => t.pressScope(id, 'auto'));
  buttons.append(run, single, auto);
  const runLabel = (): void => setText(run, sync.scopes.runState(id) === 'run' ? 'Stop' : 'Run');
  runLabel();
  card.live(runLabel);
  card.body.append(buttons);

  const names = channelsOf(scope);
  const channels = names.map((name) => [name, called(name)] as const);
  const { fft } = scope;
  const shows = choice(
    [
      ['waves', 'Waves'],
      ['fft', 'Frequencies'],
    ],
    fft ? 'fft' : 'waves',
    (v) => t.setScope(id, { fft: v === 'fft' ? usualFft(scope) : undefined }),
  );
  shows.dataset.tip = 'Frequencies: what a signal is made of, and how strong each is (FFT)';
  card.row('Screen shows', shows);
  if (fft) {
    card.row(
      'Signal from',
      select(channels, fft.source, (v) => t.setScope(id, { fft: { source: v } }), 'Signal from'),
    );
    card.row(
      'Up to',
      valueSelect(SCOPE_SPANS, fft.top, formatFrequency, (v) => t.setScope(id, { fft: { top: v } }), 'Up to'),
    );
    card.row(
      'Across',
      choice(
        [
          ['linear', 'Linear'],
          ['log', 'Log'],
        ],
        fft.log ? 'log' : 'linear',
        (v) => t.setScope(id, { fft: { log: v === 'log' } }),
      ),
    );
    card.row(
      'Height',
      choice(
        [
          ['db', 'dBV'],
          ['volts', 'Volts'],
        ],
        fft.volts ? 'volts' : 'db',
        (v) => t.setScope(id, { fft: { volts: v === 'volts' } }),
      ),
    );
    card.reading('Strongest', () => {
      const peak = sync.scopes.peak(id);
      return peak ? `${formatFrequency(peak.hz)}, ${formatStrength(peak.rms, !!fft.volts)}` : 'None';
    });
  } else
    card.row(
      'Time',
      valueSelect(
        SCOPE_TIMEBASES,
        scope.timebase,
        (v) => `${formatTime(v / 10)} a division`,
        (v) => t.setScope(id, { timebase: v }),
        'Time a division',
      ),
    );

  for (const name of names) {
    const { on, voltsPerDiv } = channelOf(scope, name);
    const row = el('div', 'chrow');
    row.append(
      swatch(name),
      valueSelect(
        SCOPE_VOLTS_PER_DIV,
        voltsPerDiv,
        (v) => `${formatVolts(v)} a division`,
        (v) => t.setScope(id, channelChange(name, { voltsPerDiv: v })),
        `${called(name)} volts a division`,
      ),
    );
    card.row(
      checkbox(on, called(name), (now) => t.setScope(id, channelChange(name, { on: now }))),
      row,
    );
  }

  const trigger = scope.trigger ?? DEFAULT_TRIGGER;
  card.row(
    'Trigger on',
    select(channels, trigger.source, (v) => t.setScope(id, { trigger: { source: v } }), 'Trigger on'),
  );
  card.row(
    'Edge',
    choice(
      [
        ['rise', 'Rising'],
        ['fall', 'Falling'],
      ],
      trigger.edge,
      (v) => t.setScope(id, { trigger: { edge: v } }),
    ),
  );
  const level = numberField(
    card.live,
    () => t.scopeLevel(id),
    { min: -SCOPE_LEVEL_MAX, max: SCOPE_LEVEL_MAX, step: 0.1, unit: 'V', label: 'Trigger level' },
    (v) => t.setScope(id, { trigger: { level: v } }),
  );
  const middle = el('button', 'btn', '50 %');
  middle.dataset.tip = 'Set the level to the middle of the signal';
  middle.addEventListener('click', () => t.pressScope(id, 'level'));
  level.append(middle);
  card.row('Level', level);
  card.row(
    'No trigger',
    choice(
      [
        ['auto', 'Keep drawing'],
        ['normal', 'Wait'],
      ],
      trigger.mode === 'normal' ? 'normal' : 'auto',
      (v) => t.setScope(id, { trigger: { mode: v } }),
    ),
  );

  card.fold('Position and coupling', (into) => {
    for (const name of names) {
      const { offset, ac, flipped } = channelOf(scope, name);
      const head = el('div', 'chhead');
      head.append(swatch(name), document.createTextNode(called(name)));
      into.append(head);
      const most = SCOPE_DIV_Y / 2;
      card.row(
        'Position',
        numberField(
          card.live,
          () => offset,
          { min: -most, max: most, step: 0.2, unit: 'div', label: `${called(name)} position` },
          (v) => t.setScope(id, channelChange(name, { offset: v })),
        ),
        into,
      );
      card.row(
        'Coupling',
        choice(
          [
            ['dc', 'DC'],
            ['ac', 'AC'],
          ],
          ac ? 'ac' : 'dc',
          (v) => t.setScope(id, channelChange(name, { ac: v === 'ac' })),
        ),
        into,
      );
      card.row(
        'Upside down',
        choice(
          [
            ['no', 'No'],
            ['yes', 'Yes'],
          ],
          flipped ? 'yes' : 'no',
          (v) => t.setScope(id, channelChange(name, { flipped: v === 'yes' })),
        ),
        into,
      );
    }
  });

  card.fold('Measurements', (into) => {
    const table = el('table', 'meas');
    const head = el('tr');
    head.append(
      el('th'),
      ...names.map((name) => {
        // Four of them only have room for a number, with its colour.
        const th = el('th', '', names.length > 2 ? '' : called(name));
        if (names.length > 2) {
          th.append(swatch(name), document.createTextNode(` ${channelNumber(name)}`));
          th.setAttribute('aria-label', called(name));
        }
        return th;
      }),
    );
    table.append(head);
    const cells: [ScopeChannel, HTMLElement, (m: Measurements) => string][] = [];
    for (const [name, read] of MEASUREMENTS) {
      const tr = el('tr');
      tr.append(el('td', '', name));
      for (const name of names) {
        const td = el('td', '', 'None');
        tr.append(td);
        cells.push([name, td, read]);
      }
      table.append(tr);
    }
    const off = el('div', 'cnote', 'Turn the power on to measure');
    into.append(table, off);
    const update = (): void => {
      off.hidden = sim.isOn;
      table.hidden = !sim.isOn;
      const m = sync.scopes.measurements(id);
      for (const [name, cell, read] of cells) {
        const x = m?.[name];
        setText(cell, x ? read(x) : 'None');
      }
    };
    update();
    card.live(update);
  });
  return stop;
}
