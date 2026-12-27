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
import { readSetting, writeSetting } from '../app/settings';

const fetchView = () => import('../code/view');

/** The panel's narrowest, and what it leaves of the desk, in px. */
const MIN_WIDTH = 360;
const MIN_DESK = 320;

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
    /** To read only: then most who come by never open it, so nothing is fetched till they do. */
    private readonly readOnly = false,
  ) {
    this.session = new CodeSession(store, sim, (state) => this.show(state), readOnly);
    this.setWidth(Number(readSetting('codeWidth')) || 0);
    this.root.append(this.grip());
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
    this.work.classList.remove('coding', 'code-full');
    this.view?.setFull(false);
    this.onToggle();
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  refresh(): void {
    this.session.refresh();
    if (this.fetched || this.readOnly || !this.store.doc.parts.some((p) => programmable(p))) return;
    this.fetched = true;
    // If it can't be had now, opening the panel tries again and says so.
    const fetch = (): void => void fetchView().catch(() => {});
    if ('requestIdleCallback' in window) requestIdleCallback(fetch);
    else setTimeout(fetch, 1000);
  }

  /** How wide it is; 0 for as it comes. A window too small for it makes it narrower (styles.css). */
  private setWidth(px: number): void {
    if (px) this.work.style.setProperty('--code-w', `${Math.round(Math.max(MIN_WIDTH, px))}px`);
    else this.work.style.removeProperty('--code-w');
  }

  /** The edge to drag it wider or narrower by; a double-click puts it back. */
  private grip(): HTMLElement {
    const grip = el('div', 'code-grip');
    grip.addEventListener('pointerdown', (e) => {
      const x0 = e.clientX;
      const from = this.root.offsetWidth;
      let width = 0;
      grip.setPointerCapture(e.pointerId);
      this.work.classList.add('code-sizing');
      const move = (ev: PointerEvent): void => {
        width = Math.min(this.work.clientWidth - MIN_DESK, from + x0 - ev.clientX);
        this.setWidth(width);
      };
      const end = (): void => {
        grip.removeEventListener('pointermove', move);
        this.work.classList.remove('code-sizing');
        if (width) writeSetting('codeWidth', String(Math.round(width)));
      };
      grip.addEventListener('pointermove', move);
      grip.addEventListener('lostpointercapture', end, { once: true });
    });
    grip.addEventListener('dblclick', () => {
      this.setWidth(0);
      writeSetting('codeWidth', '');
    });
    return grip;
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
        onFull: (full) => this.work.classList.toggle('code-full', full),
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
