// Edit profile, from your picture and name on your own page: your name and your picture, kept together
// on Save, and Delete account, quietly at the foot of it (confirmDelete). These are the website's only
// settings: the desk's own are in its menu.

import { button, dialog, h, pic } from './site';
import {
  PICTURES,
  changeName,
  cleanName,
  deleteAccount,
  getAccount,
  nameProblem,
  setPicture,
} from '../community/account';

export function editProfile(): void {
  const me = getAccount().profile;
  if (!me) return;
  let picture = me.picture;
  let working = false;

  dialog(
    (close) => {
      const input = h('input', {
        className: 'inp',
        value: me.username,
        maxLength: 20,
        autocomplete: 'off',
        spellcheck: false,
      });
      input.setAttribute('aria-label', 'Name');
      const err = h('p', { className: 'acct-err', hidden: true });
      err.setAttribute('role', 'alert');
      const fail = (text: string): void => {
        working = false;
        save.disabled = false;
        save.textContent = 'Save';
        err.textContent = text;
        err.hidden = false;
      };

      const now = h('span', { className: 'me', innerHTML: pic(picture) });
      const grid = h('div', { className: 'acct-pics' });
      grid.setAttribute('role', 'radiogroup');
      grid.setAttribute('aria-label', 'Picture');
      const choices = PICTURES.map((id) => {
        const c = h('button', { className: 'choice', type: 'button', innerHTML: pic(id) });
        c.setAttribute('role', 'radio');
        c.setAttribute('aria-label', id);
        c.addEventListener('click', () => {
          picture = id;
          now.innerHTML = pic(id);
          paint();
        });
        return c;
      });
      const paint = (): void =>
        choices.forEach((c, i) => {
          const on = PICTURES[i] === picture;
          c.classList.toggle('on', on);
          c.setAttribute('aria-checked', String(on));
        });
      paint();
      grid.append(...choices);

      const save = button('Save', 'primary', () => {
        const name = cleanName(input.value);
        const bad = nameProblem(name);
        if (bad) return fail(bad);
        working = true;
        save.disabled = true;
        save.textContent = 'Saving…';
        err.hidden = true;
        Promise.all([
          name !== me.username ? changeName(name) : null,
          picture !== me.picture ? setPicture(picture) : null,
        ]).then(
          () => {
            working = false;
            close();
          },
          (e: unknown) => fail(e instanceof Error ? e.message : 'That didn’t work. Try again'),
        );
      });
      input.addEventListener('keydown', (e) => e.key === 'Enter' && save.click());

      return [
        h('h3', {}, 'Edit profile'),
        h('div', { className: 'pe-top' }, now, h('label', {}, h('span', { className: 'flabel' }, 'Name'), input)),
        h('div', { className: 'flabel' }, 'Picture'),
        grid,
        err,
        h(
          'div',
          { className: 'dlg-b' },
          button('Delete account', 'linkb bad', () => {
            close();
            confirmDelete();
          }),
          h('span', { className: 'grow' }),
          button('Cancel', 'btn', close),
          save,
        ),
      ];
    },
    () => working,
    'pe',
  );
}

export function confirmDelete(): void {
  let working = false;
  dialog(
    (close) => {
      const err = h('p', { className: 'acct-err', hidden: true });
      err.setAttribute('role', 'alert');
      const go = button('Delete account', 'primary bad', () => {
        working = true;
        go.disabled = true;
        go.textContent = 'Deleting…';
        deleteAccount().then(
          () => {
            close();
            location.href = '/community';
          },
          (e: unknown) => {
            working = false;
            go.disabled = false;
            go.textContent = 'Delete account';
            err.textContent = e instanceof Error ? e.message : 'The account wasn’t deleted. Try again';
            err.hidden = false;
          },
        );
      });
      return [
        h('h3', {}, 'Delete your account?'),
        h(
          'p',
          {},
          'Your name, picture, likes and every circuit kept in your account, private ones too, are deleted straight away. This can’t be undone. Circuits in this browser stay here.',
        ),
        err,
        h('div', { className: 'dlg-b' }, h('span', { className: 'grow' }), button('Cancel', 'btn', close), go),
      ];
    },
    () => working,
  );
}
