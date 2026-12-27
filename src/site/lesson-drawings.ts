// The drawing on each lesson's card: the part it's about, as it's drawn in the desk's parts list.

import { chipPicture, PICTURES } from '../ui/pictures';

const beside = (left: string, right: string): string =>
  `<g transform="translate(-11)">${left}</g><g transform="translate(11)">${right}</g>`;
const green = PICTURES.led.replace('#c42b21', '#1f7f3b').replace('#e2362a', '#2fa84f');

const DRAWINGS: Readonly<Record<string, string>> = {
  light: PICTURES.led,
  button: PICTURES.push,
  brightness: PICTURES.res,
  'two-lights': beside(PICTURES.led, green),
  dimmer: PICTURES.pot,
  fade: PICTURES.elec,
  transistor: PICTURES.npn,
  blink: chipPicture('NE555', 8),
  lock: chipPicture('74LS00', 14),
  nano: PICTURES.nano,
};

export function lessonDrawing(id: string): string {
  const drawing = DRAWINGS[id];
  if (!drawing) throw new Error(`The lesson ${id} has no drawing`);
  return `<svg viewBox="0 0 64 48" aria-hidden="true">${drawing}</svg>`;
}
