// The Code panel: opens on the right in place of the parts panel, with the Code editor (src/code) in it.
// The editor is big, so it's fetched apart from the desk: in a quiet moment once something on the desk can
// be programmed, or when it's opened, with a small < > moving if that takes a while.

import type { Simulation } from '../app/simulation';
import type { Store } from '../app/store';
import { programmable } from '../code/programs';
import type { CodeRequest, CodeState } from '../code/protocol';
import { CodeSession } from '../code/session';
import type { CodeView } from '../code/view';
import type { Id } from '../engine/circuit';
import { $, el } from './dom';
import { enhanceSelects } from './menus';
import { icon } from './px';
import { readSetting, writeSetting } from './settings';

const fetchView = () => import('../code/view');

export class CodePanel {
  private readonly root = $('#codep');
  private readonly work = $('#work');
  private readonly session: CodeSession;
  private view: CodeView | null = null;
  private loading: Promise<void> | null = null;
  private fetched = false;
  /** What came before the view was there to show it. */
  private latest: CodeState | null = null;

  constructor(
    private readonly store: Store,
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
    if (this.fetched || !this.store.doc.parts.some((p) => programmable(p))) return;
    this.fetched = true;
    // If it can't be had now, opening the panel tries again and says so.
    const fetch = (): void => void fetchView().catch(() => {});
    if ('requestIdleCallback' in window) requestIdleCallback(fetch);
    else setTimeout(fetch, 1000);
  }

  private show(state: CodeState): void {
    this.latest = state;
    this.view?.show(state);
    enhanceSelects(this.root);
  }

  private async load(): Promise<void> {
    const wait = el('div', 'code-wait');
    wait.setAttribute('role', 'status');
    wait.setAttribute('aria-label', 'Loading');
    wait.append(icon('chevl'), icon('chevr'));
    this.root.append(wait);
    try {
      const { CodeView } = await fetchView();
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
    } finally {
      wait.remove();
    }
  }
}
