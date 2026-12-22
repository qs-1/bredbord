// The lamp switch on the landing page's picture of the desk. The first time the picture is properly in
// view the lamp goes off by itself, which shows what the switch is for; after that it's yours.

import { PX } from '../ui/px';

const figure = document.querySelector<HTMLElement>('.lit figure');
const button = figure?.querySelector('button');
if (figure && button) {
  const icon = button.querySelector('svg')!;
  icon.innerHTML = PX.lamp
    .flatMap((row, y) => [...row].map((c, x) => (c === '#' ? `<rect x="${x}" y="${y}" width="1" height="1"/>` : '')))
    .join('');
  const word = button.querySelector('span')!;
  const set = (off: boolean): void => {
    figure.classList.toggle('dark', off);
    button.setAttribute('aria-pressed', String(off));
    // The name stays the same for a screen reader, which hears pressed or not; the word on it says what it does next.
    button.setAttribute('aria-label', 'Lights off');
    word.textContent = off ? 'Lights on' : 'Lights off';
  };
  set(false);
  const seen = new IntersectionObserver(
    ([entry]) => {
      if (!entry.isIntersecting) return;
      seen.disconnect();
      const dark = figure.querySelector<HTMLImageElement>('img.off')!;
      // Only once the dark picture is really there, or it would fade to nothing.
      void dark
        .decode()
        .then(() => setTimeout(() => !touched && set(true), 900))
        .catch(() => {});
    },
    { threshold: 0.65 },
  );
  let touched = false;
  seen.observe(figure);
  button.addEventListener('click', () => {
    touched = true;
    set(!figure.classList.contains('dark'));
  });
}
