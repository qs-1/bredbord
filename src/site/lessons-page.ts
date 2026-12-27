// /lessons, and each lesson's own page. What they say is in the page already (lessons-html.ts); this puts in how
// far somebody has got, as it's kept in this browser.

import './lessons.css';
import { lessonInfo } from '../lessons/list';
import { readProgress } from '../lessons/progress';
import { startSite } from './site';

startSite();

/** How far somebody is, or null for a lesson that hasn't been begun. */
function far(id: string): { text: string; going: boolean } | null {
  const [info, kept] = [lessonInfo(id), readProgress()[id]];
  if (!info || !kept) return null;
  const going = kept.done > 0 && kept.done < info.steps.length && !!kept.circuit;
  if (going) return { text: `Step ${kept.done + 1} of ${info.steps.length}`, going };
  return kept.finished ? { text: 'Done', going } : null;
}

function paint(): void {
  for (const a of document.querySelectorAll<HTMLAnchorElement>('[data-lesson]')) {
    // Straight to the desk: the page a lesson has of its own is for links to it, and for search engines.
    a.href = `/app/?lesson=${a.dataset.lesson}`;
    const info = lessonInfo(a.dataset.lesson!);
    const is = far(a.dataset.lesson!);
    a.classList.toggle('done', is?.text === 'Done');
    a.querySelector('[data-far]')!.textContent = is?.text ?? `${info?.steps.length} steps`;
  }
  const start = document.querySelector<HTMLElement>('[data-start]');
  const is = start && far(start.dataset.start!);
  if (start) start.textContent = !is ? 'Start' : is.going ? 'Resume' : 'Start again';
}

paint();
// Back here from the desk, the page may be shown as it was left.
window.addEventListener('pageshow', paint);
