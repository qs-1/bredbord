// What the desk's page can show before the 3D desk is built: the parts panel, the wire colour and the
// account button. None of it needs the desk, so main.ts paints it while the desk loads, and the desk's
// UI takes over the same objects when it's ready (the tiles start picking parts up then).

import { AccountUI } from './account-ui';
import { $ } from './dom';
import { Library } from './library';
import { WIRE_CSS, wireIcon } from './px';

let library: Library | null = null;
let account: AccountUI | null = null;
let toast: ((message: string, ms?: number) => void) | null = null;

/** The parts panel, made once. */
export function earlyLibrary(): Library {
  return (library ??= new Library());
}

/** The account button, made once; its messages go to the desk's toasts once the desk gives them. */
export function earlyAccount(toastTo?: (message: string, ms?: number) => void): AccountUI {
  if (toastTo) toast = toastTo;
  return (account ??= new AccountUI($('.bar1'), (m, ms) => toast?.(m, ms), true));
}

/** Paints everything here, as the desk loads. The wire tool starts red, as the desk's tools do. */
export function paintEarly(): void {
  earlyLibrary();
  earlyAccount();
  const ic = $('#wire-ic');
  if (!ic.dataset.color) {
    ic.dataset.color = 'red';
    ic.innerHTML = wireIcon(WIRE_CSS.red);
  }
}
