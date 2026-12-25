// The app itself. main.ts loads the fonts first and only then imports this, because canvas text is drawn
// as the scene is built.
import { SceneSync } from './app/scene-sync';
import { Simulation } from './app/simulation';
import { LiveSound } from './app/live/live';
import { Seeing } from './app/seeing';
import { Store } from './app/store';
import { benchDoc } from './app/bench';
import { runStressTest } from './app/stress';
import { Tools } from './app/tools/tools';
import { UI } from './ui/ui';
import { readSetting } from './app/settings';
import { bindSwitches } from './ui/switches';
import { sample } from './view/sample';
import { View } from './view/view';
import { startWireStyle } from './view/wires';

startWireStyle(readSetting('wireStyle') === 'classic' ? 'classic' : 'tidy');
const canvas = document.querySelector<HTMLCanvasElement>('#viewport')!;
// Held: under the loader until the circuit is in and its shaders are compiled (view.warmUp).
const view = new View(canvas, { low: readSetting('wireQuality') === 'fast', held: true });
const store = new Store();
const sync = new SceneSync(view, store);
const sim = new Simulation(store, sync, view);
sim.live = new LiveSound();
const tools = new Tools(view, store, sync, sim, canvas);
const seeing = new Seeing(store, sync, view, sim);
const ui = new UI(store, tools, view, sync, sim, seeing);
bindSwitches(view, seeing);
// In 2D or 3D as it was last left. Before it has been switched, 2D where fingers do the work: there's no turning the
// desk with one while building with another.
const was = readSetting('view');
view.set2D(was ? was === '2d' : matchMedia('(pointer: coarse)').matches, false);
view.fit(sync.boardsBox(), false);

/**
 * Settles once a circuit asked for in the address is on the desk (straight away when none is) and the
 * shaders for what's there are compiled, so the desk shows ready to draw.
 */
export const ready = ui.opened.then(() => view.warmUp());

// Then the shaders for everything that isn't on it, once there's a quiet moment: a big circuit opened later
// shows straight away.
void ready.then(() => {
  const warm = (): void => void view.precompile(sample());
  if ('requestIdleCallback' in window) requestIdleCallback(warm, { timeout: 3000 });
  else setTimeout(warm, 1000);
});

// Handy from the browser console while developing.
Object.assign(window, {
  bb: { view, store, sync, sim, seeing, tools, ui, stress: () => runStressTest(store, sync, view), benchDoc },
});
