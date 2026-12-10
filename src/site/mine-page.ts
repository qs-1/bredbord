// /mine: My circuits, every one, private ones too: kept in this browser, and in your account when
// signed in. Your profile (/u/<you>) is your public page and shows only what others see, so nothing is
// listed twice. Signed out, it says they're kept in this browser (Sign in is in the top bar's menu).

import { startSite, h } from './site';
import { onAccountChange } from '../community/account';
import { showMyCircuits } from './my-circuits';

const account = startSite();

let shown = false;
onAccountChange((a) => {
  // Before the sign-in is read, the profile this browser kept counts as signed in, so nothing flickers.
  const signedIn = !!a.profile && (!!a.session || !a.ready);
  document
    .getElementById('mine-in')!
    .replaceChildren(...(signedIn || !a.ready ? [] : [h('span', {}, 'Kept in this browser')]));
  if (!a.ready && !signedIn) return;
  if (shown) return;
  shown = true;
  showMyCircuits(account);
  document.body.classList.add('ready');
});
