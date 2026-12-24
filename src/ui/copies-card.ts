// The part of the card for something copied that's being put down: how many of it, in a row or a grid, and how far apart.

import type { Tools } from '../app/tools/tools';
import { stepper, type Card } from './card';

/** What it's called when it isn't one part: "2 parts and 3 wires". */
export function groupTitle({ parts, wires }: { parts: readonly unknown[]; wires: readonly unknown[] }): string {
  const some = (n: number, what: string): string => (n ? `${n} ${what}${n === 1 ? '' : 's'}` : '');
  return [some(parts.length, 'part'), some(wires.length, 'wire')].filter(Boolean).join(' and ');
}

/**
 * The four numbers. All of them are there from the start, how far apart too, though there may be only one: on a phone
 * the card stands on the bottom of the desk, and a row more would move the button being tapped from under the finger.
 */
export function copiesRows(tools: Tools, card: Card): void {
  const { copying } = tools;
  const row = (
    which: 'along' | 'apart' | 'down' | 'downApart',
    label: string,
    tips: { label: string; less: string; more: string; keys?: readonly [string, string] },
    off: () => boolean = () => false,
  ): void => {
    const range = {
      ...tips,
      get max() {
        return copying.most[which];
      },
      get off() {
        return off();
      },
    };
    card.row(
      label,
      stepper(
        card.live,
        () => copying.grid[which],
        range,
        (n) => tools.setCopies(which, n),
      ),
    );
  };
  row('along', 'Copies', { label: 'How many copies', less: 'One fewer', more: 'One more', keys: ['[', ']'] });
  const nearer = { less: 'Closer together', more: 'Further apart' };
  row('apart', 'Holes apart', { label: 'Holes from one copy to the next', ...nearer }, () => copying.grid.along === 1);
  row('down', 'Rows', { label: 'How many rows of copies', less: 'One row fewer', more: 'One row more' });
  row('downApart', 'Rows apart', { label: 'Holes from one row to the next', ...nearer }, () => copying.grid.down === 1);
}
