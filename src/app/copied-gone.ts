// Says that what was copied has made way for a circuit, on the pages of the website that keep circuits with no desk to
// paste on. It can go as another message is up, or as the page is left for the next one: it's said after both.

import { whenCopiedDropped } from './copied';

const SAYS = 'The browser is full. What you copied on the desk had to make room for a circuit';
/** Longer than a message of the site's is up, ms. */
const AFTER = 2600;
/** In the tab's own storage, from when it goes till it has been said. */
const UNSAID = 'bredbord/copied-gone';

function unsaid(is?: boolean): boolean {
  try {
    if (is) sessionStorage.setItem(UNSAID, '1');
    else if (is === false) sessionStorage.removeItem(UNSAID);
    return sessionStorage.getItem(UNSAID) !== null;
  } catch {
    return false;
  }
}

export function tellOfCopied(toast: (text: string, ms?: number) => void): void {
  const say = (): void => {
    unsaid(false);
    toast(SAYS, 9000);
  };
  if (unsaid()) say();
  whenCopiedDropped(() => {
    unsaid(true);
    setTimeout(say, AFTER);
  });
}
