// While the power is on and something is wrong, or the circuit does nothing for a reason that shows: a small
// "2 problems" or "1 hint" button at the bottom left of the desk. It opens a list above it; clicking a line
// selects the part or wire it's about and brings it into view.

import type { Simulation } from '../app/simulation';
import type { Store } from '../app/store';
import type { Tools } from '../app/tools/tools';
import type { Id } from '../engine/circuit';
import { PARTS } from '../engine/parts';
import type { Problem } from '../engine/sim/simulator';
import { $, el } from './dom';
import { closeMenus } from './menus';
import { pxSVG } from './px';
import { partRef, supplyRef, wireRef } from './refs';

/** "2 problems", "1 hint", or both. */
export function countText(problems: readonly Problem[]): string {
  const hints = problems.filter((p) => p.hint).length;
  const wrong = problems.length - hints;
  const count = (n: number, what: string): string[] => (n ? [`${n} ${what}${n === 1 ? '' : 's'}`] : []);
  return [...count(wrong, 'problem'), ...count(hints, 'hint')].join(', ');
}

export class Issues {
  private readonly root = $('#probs');
  private readonly count = $('#probs-n');
  private readonly icon = $('#probs .ic');
  private readonly menu = $('#menu-probs');
  private shown = '';

  constructor(
    private readonly store: Store,
    private readonly tools: Tools,
    private readonly sim: Simulation,
  ) {}

  refresh(): void {
    const problems: readonly Problem[] = this.sim.isOn ? this.sim.result.problems : [];
    this.root.hidden = problems.length === 0;
    const key = JSON.stringify(problems.map((p) => [p.partId, p.wireId, p.message]));
    if (key === this.shown) return;
    this.shown = key;
    this.count.textContent = countText(problems);
    // Hints alone are no warning.
    const icon = problems.every((p) => p.hint) ? 'help' : 'warn';
    if (this.icon.dataset.ic !== icon) {
      this.icon.dataset.ic = icon;
      this.icon.innerHTML = pxSVG(icon);
    }
    if (!problems.length) {
      if (this.menu.classList.contains('open')) closeMenus();
      return;
    }
    const doc = this.store.doc;
    this.menu.replaceChildren(
      ...problems.map((p) => {
        const id = p.wireId ?? p.partId;
        const kind = doc.wires.some((x) => x.id === p.wireId)
          ? 'wire'
          : doc.parts.some((x) => x.id === id)
            ? 'part'
            : doc.supplies?.some((x) => x.id === id)
              ? 'supply'
              : null;
        const b = el('button', 'prob');
        b.append(el('b', '', p.message), el('span', '', this.owner(p)));
        if (id && kind)
          b.addEventListener('click', () => {
            closeMenus();
            this.tools.select({ kind, id }, true);
          });
        else b.disabled = true;
        if (p.gone !== 'burnt' || this.tools.playOnly) return b;
        const row = el('div', 'probrow');
        row.append(b, this.renew('Put in a new one', p.partId));
        return row;
      }),
    );
    const burnt = new Set(problems.flatMap((p) => (p.gone === 'burnt' ? [p.partId] : [])));
    if (burnt.size > 1 && !this.tools.playOnly) this.menu.append(this.renew('Replace all'));
  }

  /** A button that replaces a burnt-out part, or without one all of them. */
  private renew(text: string, id?: Id): HTMLElement {
    const b = el('button', 'renew', text);
    b.dataset.key = 'B';
    b.dataset.tip = id ? 'A new part here, set the same' : 'New parts for all that are burnt out';
    b.addEventListener('click', () => {
      closeMenus();
      this.tools.replaceBurnt(id);
    });
    return b;
  }

  /** The part or wire a problem is about: its reference name and what it is. */
  private owner(problem: Problem): string {
    const doc = this.store.doc;
    if (problem.wireId && doc.wires.some((x) => x.id === problem.wireId))
      return `${wireRef(doc, problem.wireId)}, wire`;
    const part = problem.partId ? doc.parts.find((x) => x.id === problem.partId) : undefined;
    if (part) {
      const def = PARTS[part.def];
      const what = def?.kind === 'dip' ? def.id : def?.kind === 'led' ? 'LED' : (def?.title ?? part.def);
      return `${partRef(doc, part.id)}, ${what}`;
    }
    if (problem.partId && doc.supplies?.some((x) => x.id === problem.partId))
      return `${supplyRef(doc, problem.partId)}, bench supply`;
    return 'The whole circuit';
  }
}
