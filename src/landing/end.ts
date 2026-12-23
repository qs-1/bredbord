// The links along the bottom of the landing page, the logo in small in its pixel capitals, and the Examples heading; and on a phone,
// the menu at the top left that holds Community and My circuits.

import { pixelText } from '../ui/pixel-text';

document
  .querySelectorAll<SVGSVGElement>('.foot svg[data-px], .made svg[data-px]')
  .forEach((svg) => pixelText(svg, svg.dataset.px ?? ''));

const bar = document.querySelector<HTMLElement>('.top');
const menu = bar?.querySelector<HTMLButtonElement>('.menu');
if (bar && menu) {
  /** Where the page was when it opened: the tail of a smooth scroll still running mustn't close it. */
  let from = 0;
  const open = (on: boolean): void => {
    from = scrollY;
    bar.classList.toggle('open', on);
    menu.setAttribute('aria-expanded', String(on));
  };
  menu.addEventListener('click', () => open(!bar.classList.contains('open')));
  document.addEventListener('pointerdown', (e) => {
    if (!bar.contains(e.target as Node)) open(false);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') open(false);
  });
  addEventListener(
    'scroll',
    () => {
      if (bar.classList.contains('open') && Math.abs(scrollY - from) > 40) open(false);
    },
    { passive: true },
  );
}
