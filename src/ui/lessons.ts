// Which lesson is up on the desk, if any. The panel it's done in, the lesson and what checks it are only
// fetched when one is opened (lesson-panel.ts), so a desk without one is no slower for them.

import { lessonInfo } from '../lessons/list';
import { loadLesson } from '../lessons/load';
import { keepProgress, readProgress } from '../lessons/progress';
import { $ } from './dom';
import type { LessonHost, LessonPanel } from './lesson-panel';
import type { Library } from './library';

type Host = Pick<LessonHost, 'store' | 'tools' | 'sync' | 'sim' | 'toast' | 'open'> & {
  library: Library;
  phone: boolean;
  /** Frames the circuit in what's left of the desk. */
  fit(): void;
};

/** Room between the panel and what's framed beside it, pixels. */
const GAP = 8;

/** The lesson in the address, so that the page can be loaded again, or sent to somebody. */
function putInAddress(id: string | null): void {
  const url = new URL(location.href);
  if (url.searchParams.get('lesson') === id) return;
  if (id) url.searchParams.set('lesson', id);
  else url.searchParams.delete('lesson');
  history.replaceState(history.state, '', url);
}

export class Lessons {
  /** The lesson that's up. */
  up: string | null = null;
  private panel: LessonPanel | null = null;

  constructor(private readonly host: Host) {
    // On a phone, Back goes to the step of the history from before (see back.ts), which has the address of then.
    window.addEventListener('popstate', () => {
      if (this.panel) putInAddress(this.panel.finished ? null : this.up);
    });
  }

  /** Puts a lesson's panel up, at the step it's at; null takes it away. */
  async show(id: string | null): Promise<void> {
    // One that's done isn't in the address: loading the page again would begin it anew.
    putInAddress(id && (readProgress()[id]?.done ?? 0) < (lessonInfo(id)?.steps.length ?? 0) ? id : null);
    if (id === this.up) {
      this.wait(false);
      return;
    }
    this.up = id;
    this.panel?.destroy();
    this.panel = null;
    this.host.library.lesson = null;
    this.sized();
    const info = id && lessonInfo(id);
    if (!info) return;
    const got = await Promise.all([import('./lesson-panel'), loadLesson(info.id)]).catch(() => null);
    if (this.up !== id) return;
    const lesson = got?.[1];
    if (!got || !lesson) {
      this.up = null;
      this.host.toast('Couldn’t load that lesson. Check the connection and try again');
      return;
    }
    const { store, tools, sync, sim, toast, open, library, phone } = this.host;
    this.panel = new got[0].LessonPanel(
      {
        ...{ store, tools, sync, sim, toast, open },
        did: (done, finished) => {
          keepProgress(info.id, { done, ...(finished ? { finished } : {}) });
          putInAddress(finished ? null : info.id);
        },
        close: () => {
          keepProgress(info.id, { shut: true });
          void this.show(null);
        },
        sized: () => this.sized(),
      },
      info,
      lesson,
      readProgress()[info.id]?.done ?? 0,
    );
    $('#desk').append(this.panel.root);
    library.lesson = lesson.parts;
    // Its parts are to be seen. A phone hasn't the room: there it's the board, and a part's card is its name till it's tapped.
    if (phone) $('#work').dataset.card = 'peek';
    else $('#work').classList.remove('collapsed');
    this.sized();
    this.host.fit();
    this.look();
  }

  /** While another circuit is on its way onto the desk, what's there isn't this lesson's to look at. */
  wait(on: boolean): void {
    if (this.panel) this.panel.still = on;
  }

  look(): void {
    this.panel?.look();
  }

  key(key: string, shift: boolean): boolean {
    return this.panel?.key(key, shift) ?? false;
  }

  /** There's a step still to do. */
  get going(): boolean {
    return !!this.panel && !this.panel.finished;
  }

  /** Pixels of the desk's left that the panel is over, or on a phone, of its top. */
  get left(): number {
    return this.panel && !this.host.phone && !this.panel.folded ? this.edge('offsetLeft', 'offsetWidth') : 0;
  }

  get top(): number {
    return this.panel && this.host.phone && !this.panel.folded ? this.edge('offsetTop', 'offsetHeight') : 0;
  }

  private edge(from: 'offsetLeft' | 'offsetTop', size: 'offsetWidth' | 'offsetHeight'): number {
    const { root } = this.panel!;
    return root[from] + root[size] + GAP;
  }

  private sized(): void {
    $('#work').style.setProperty('--lw', `${this.left}px`);
  }
}
