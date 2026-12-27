// Play: a circuit from Community or a shared link, running, for somebody to try and look at. It opens in a frame over
// the circuit's page (src/shared/shared.ts), which has the circuit and tells it here (messages.ts). This part is small
// and shows at once: the bar, what the circuit is, and what it's waiting for. The desk (player.ts) comes after it.

import '../styles.css';
import './play.css';
import { loadFonts } from '../fonts';
import { nextPaint, startLoading, webglAvailable, type Failure } from '../loading';
import { paintIcons, snapPixels } from '../ui/px';
import { showAbout } from './about';
import { isFrom, type FromPlayer, type PlayedCircuit, type ToPlayer } from './messages';

/** By then it isn't the circuit but the connection that's slow, and it says so. */
const SLOW_MS = 10_000;

const GONE: Record<'missing' | 'offline', Failure> = {
  missing: {
    title: 'This circuit isn’t available',
    text: 'Its maker may have deleted it or made it private.',
    final: true,
  },
  offline: { title: 'Couldn’t load this circuit', text: 'Check your connection and try again.' },
};

const post = (m: FromPlayer): void => window.parent.postMessage(m, location.origin);

function start(): void {
  snapPixels();
  paintIcons();
  const loading = startLoading();
  const back = (): void => post({ type: 'back' });
  const again = (): void => post({ type: 'again' });
  document.getElementById('back')!.addEventListener('click', back);
  if (!webglAvailable()) {
    loading.fail('3d', back, again);
    // The page holds a wait over this until it hears from it.
    return post({ type: 'ready' });
  }

  // Asked for now, so it's on its way while the circuit is.
  const player = import('./player');
  player.catch(() => {});
  const slow = window.setTimeout(() => loading.say('Still loading. The connection is slow'), SLOW_MS);
  let failed = false;
  const fail = (why: Failure): void => {
    if (failed) return;
    failed = true;
    window.clearTimeout(slow);
    loading.fail(why, back, again);
  };

  let about: PlayedCircuit | null = null;
  let opened = false;
  const open = async (doc: unknown): Promise<void> => {
    if (opened) return;
    opened = true;
    try {
      // The labels printed on the parts are drawn as they're built, so the fonts have to be in.
      const [{ openPlayer, sizeOf }] = await Promise.all([player, loadFonts()]);
      window.clearTimeout(slow);
      loading.say(sizeOf(doc));
      await nextPaint();
      const played = openPlayer(doc, () => about);
      if ('error' in played)
        return fail({ title: 'This circuit can’t be opened here', text: `${played.error}.`, final: true });
      await played.ready;
      loading.done();
      played.begin();
    } catch (error) {
      console.error(error);
      fail({
        title: 'The desk didn’t finish loading',
        text: 'Part of it couldn’t be downloaded. Check your connection and try again.',
      });
    }
  };

  window.addEventListener('message', (e) => {
    if (!isFrom(e, window.parent)) return;
    const m = e.data as ToPlayer;
    if (m.type === 'about') showAbout((about = m.about));
    else if (m.type === 'gone') fail(GONE[m.why]);
    else if (m.type === 'circuit') void open(m.doc);
  });
  post({ type: 'ready' });
}

// On its own there's no circuit to play: they're found in Community.
if (window.parent === window) location.replace('/community');
else start();
