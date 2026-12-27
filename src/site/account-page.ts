// /account: once Settings, now only the admin's moderation (open reports, hidden circuits and blocked accounts). Name,
// picture and deleting the account are Edit profile, on your own page: anyone else coming here (an old
// link, a bookmark) goes there with it open. Signed out, it goes to /mine.

import { startSite, button, h, toast } from './site';
import {
  blockedAccounts,
  handleReports,
  hiddenCircuits,
  openReports,
  setBlocked,
  setHidden,
  type Report,
} from '../community/community';
import { onAccountChange } from '../community/account';

startSite();

onAccountChange((a) => {
  if (!a.ready) return;
  if (!a.session || !a.profile) return location.replace('/mine');
  if (!a.profile.is_admin) return location.replace(`/u/${encodeURIComponent(a.profile.username)}?settings`);
  document.body.classList.add('ready');
});

// ---- moderation, for the admin: open reports, hidden circuits and blocked accounts ----

let modFor: string | null = null;
onAccountChange((a) => {
  const id = a.profile?.is_admin ? a.profile.id : null;
  if (id === modFor) return;
  modFor = id;
  document.getElementById('mod')!.hidden = !id;
  if (id) void loadModeration();
});

const line = (text: string): HTMLElement => h('p', { className: 'note' }, text);
const failed = (): void => toast('That didn’t work. Try again');

/** Blocks whoever made it, at the second press. */
function blockButton(maker: { id: string; username: string } | null | undefined): HTMLElement[] {
  if (!maker) return [];
  const b = button('Block', 'btn bad', () => {
    if (b.textContent === 'Block') b.textContent = `Block ${maker.username}?`;
    else void setBlocked(maker.id, true).then(() => loadModeration(), failed);
  });
  return [b];
}

async function loadModeration(): Promise<void> {
  const reportsBox = document.getElementById('reports')!;
  const hiddenBox = document.getElementById('hidden')!;
  void loadBlocked();
  try {
    const [reports, hidden] = await Promise.all([openReports(), hiddenCircuits()]);
    // One row per circuit, with its reasons and how many.
    const by = new Map<string, { c: NonNullable<Report['circuit']>; reasons: string[] }>();
    for (const r of reports) {
      if (!r.circuit || r.circuit.hidden) continue;
      const e = by.get(r.circuit.id) ?? { c: r.circuit, reasons: [] };
      e.reasons.push(r.reason || 'no reason');
      by.set(r.circuit.id, e);
    }
    reportsBox.replaceChildren(
      ...(by.size
        ? [...by.values()].map(({ c, reasons }) => {
            const title = c.title.trim() || 'Untitled circuit';
            const counts = [...new Set(reasons)].map((x) => `${x} × ${reasons.filter((y) => y === x).length}`);
            const row = h(
              'div',
              { className: 'arow' },
              h(
                'span',
                { className: 'grow' },
                h('a', { href: `/c/${c.link_code}`, target: '_blank', rel: 'noopener' }, title),
                h('span', { className: 'val' }, ` by ${c.maker?.username ?? 'someone'}, ${counts.join(', ')}`),
              ),
              button('Dismiss', 'btn', () => handleReports(c.id).then(() => row.remove(), failed)),
              button('Hide', 'btn bad', () =>
                setHidden(c.id, true)
                  .then(() => handleReports(c.id))
                  .then(() => void loadModeration(), failed),
              ),
              ...blockButton(c.maker),
            );
            return row;
          })
        : [line('No reports to look at.')]),
    );
    hiddenBox.replaceChildren(
      ...(hidden.length
        ? hidden.map((c) => {
            const row = h(
              'div',
              { className: 'arow' },
              h(
                'span',
                { className: 'grow' },
                c.title.trim() || 'Untitled circuit',
                h('span', { className: 'val' }, ` by ${c.maker?.username ?? 'someone'}`),
              ),
              button('Unhide', 'btn', () =>
                setHidden(c.id, false).then(() => {
                  row.remove();
                  toast('It’s back');
                }, failed),
              ),
              ...blockButton(c.maker && { id: c.owner, username: c.maker.username }),
            );
            return row;
          })
        : [line('Nothing is hidden.')]),
    );
  } catch {
    reportsBox.replaceChildren(line('Couldn’t load reports. Reload the page to try again.'));
    hiddenBox.replaceChildren();
  }
}

/** On its own: a database without the block yet still shows the rest. */
async function loadBlocked(): Promise<void> {
  const box = document.getElementById('blocked')!;
  try {
    const blocked = await blockedAccounts();
    box.replaceChildren(
      ...(blocked.length
        ? blocked.map((b) => {
            const row = h(
              'div',
              { className: 'arow' },
              h('span', { className: 'grow' }, b.username ?? 'A deleted account'),
              button('Unblock', 'btn', () => setBlocked(b.id, false).then(() => row.remove(), failed)),
            );
            return row;
          })
        : [line('Nobody is blocked.')]),
    );
  } catch {
    box.replaceChildren(line('Couldn’t load blocked accounts. Reload the page to try again.'));
  }
}
