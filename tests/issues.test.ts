import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Simulation } from '../src/app/simulation';
import type { Store } from '../src/app/store';
import type { Tools } from '../src/app/tools/tools';
import type { Problem } from '../src/engine/sim/simulator';
import { Bench, rail } from './helpers/bench';

/** As much of an element as the list touches. */
class Node {
  hidden = false;
  disabled = false;
  textContent = '';
  innerHTML = '';
  className = '';
  id = '';
  style = {};
  dataset: Record<string, string> = {};
  children: Node[] = [];
  clicked: (() => void) | null = null;
  classList = { contains: () => false, add: () => {}, remove: () => {}, toggle: () => {} };
  append(...nodes: Node[]): void {
    this.children.push(...nodes);
  }
  replaceChildren(...nodes: Node[]): void {
    this.children = nodes;
  }
  addEventListener(_: string, fn: () => void): void {
    this.clicked = fn;
  }
  setAttribute(): void {}
}

const nodes = new Map<string, Node>();
const node = (selector: string): Node => {
  if (!nodes.has(selector)) nodes.set(selector, new Node());
  return nodes.get(selector)!;
};

let issues: typeof import('../src/ui/issues');
beforeAll(async () => {
  vi.stubGlobal('document', {
    querySelector: node,
    querySelectorAll: () => [],
    getElementById: () => null,
    createElement: () => new Node(),
    addEventListener: () => {},
    body: new Node(),
  });
  vi.stubGlobal('window', { addEventListener: () => {} });
  issues = await import('../src/ui/issues');
});

describe('the problems button', () => {
  const problem: Problem = { partId: 'u', message: 'No power. VCC is pin 14, GND is pin 7.' };
  const backwards: Problem = { partId: 'led', message: 'LED is in backwards.', hint: true };
  const nowhere: Problem = { wireId: 'w0', message: 'The wire ends at a15.', hint: true };

  it('says how many problems and how many hints there are', () => {
    const { countText } = issues;
    expect(countText([problem])).toBe('1 problem');
    expect(countText([problem, problem])).toBe('2 problems');
    expect(countText([backwards])).toBe('1 hint');
    expect(countText([backwards, nowhere])).toBe('2 hints');
    expect(countText([problem, backwards, nowhere])).toBe('1 problem, 2 hints');
  });

  it('lists each with what it’s about, and a click selects that: a part, or a wire', () => {
    const { doc } = new Bench()
      .wire('a15', rail('T-', 14))
      .part('led', 'led-red', ['a10', 'a11'])
      .chip('u', '74LS00', 20, false);
    const sim = { isOn: true, result: { problems: [problem] } };
    const select = vi.fn();
    const list = new issues.Issues({ doc } as Store, { select } as unknown as Tools, sim as unknown as Simulation);
    list.refresh();
    expect(node('#probs').hidden).toBe(false);
    expect(node('#probs-n').textContent).toBe('1 problem');
    sim.result.problems = [backwards, nowhere, { message: 'The top + rail isn’t connected to power.', hint: true }];
    list.refresh();
    expect(node('#probs-n').textContent).toBe('3 hints');
    // Hints alone aren't a warning.
    expect(node('#probs .ic').dataset.ic).toBe('help');
    const rows = node('#menu-probs').children;
    expect(rows).toHaveLength(3);
    rows[0].clicked!();
    rows[1].clicked!();
    expect(select.mock.calls).toEqual([
      [{ kind: 'part', id: 'led' }, true],
      [{ kind: 'wire', id: 'w0' }, true],
    ]);
    expect(rows.map((r) => r.disabled)).toEqual([false, false, true]);
    sim.result.problems = [];
    list.refresh();
    expect(node('#probs').hidden).toBe(true);
  });
});
