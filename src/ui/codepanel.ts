// The Code panel: opens on the right in place of the parts panel, with the Code editor (src/code) in it.
// The editor is loaded the first time it's opened.

import type { Simulation } from '../app/simulation';
import type { Store } from '../app/store';
import type { CodeRequest, CodeState } from '../code/protocol';
import { CodeSession } from '../code/session';
import type { CodeView } from '../code/view';
import type { Id } from '../engine/circuit';
import { $, el } from './dom';
import { enhanceSelects } from './menus';
import { readSetting, writeSetting } from './settings';

export class CodePanel {
  private readonly root = $('#codep');
  private readonly work = $('#work');
  private readonly session: CodeSession;
  private view: CodeView | null = null;
  private loading: Promise<void> | null = null;
  /** What came before the view was there to show it. */
  private latest: CodeState | null = null;

  constructor(
    store: Store,
    sim: Simulation,
    private readonly toast: (text: string) => void,
    private readonly onToggle: () => void,
  ) {
    this.session = new CodeSession(store, sim, (state) => this.show(state));
  }

  get isOpen(): boolean {
    return this.session.isOpen;
  }

  open(part?: Id): void {
    this.work.classList.add('coding');
    this.session.open(part);
    this.loading ??= this.load();
    void this.loading.then(() => this.isOpen && this.view?.focus());
    this.onToggle();
  }

  close(): void {
    this.session.close();
    this.work.classList.remove('coding');
    this.onToggle();
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  refresh(): void {
    this.session.refresh();
  }

  private show(state: CodeState): void {
    this.latest = state;
    this.view?.show(state);
    enhanceSelects(this.root);
  }

  private async load(): Promise<void> {
    try {
      const { CodeView } = await import('../code/view');
      const box = el('div');
      this.root.append(box);
      this.view = new CodeView(box, {
        send: (request: CodeRequest) => this.session.handle(request),
        theme: readSetting('codeTheme'),
        onTheme: (id) => writeSetting('codeTheme', id),
        onClose: () => this.close(),
      });
      if (this.latest) this.show(this.latest);
    } catch {
      // Offline, say: the next time it's opened it tries again.
      this.loading = null;
      this.toast('The code editor didn’t load. Check your connection and open it again');
      this.close();
    }
  }
}
