// The buttons at the top left of the desk that say how it's looked at: 2D, 3D and the schematic, Fit, and zoom. Fit
// and zoom act on the schematic while it's open.

import type { SceneSync } from '../app/scene-sync';
import { writeSetting } from '../app/settings';
import { ZOOM_STEP } from '../app/tools/tools';
import type { View } from '../view/view';
import { $ } from './dom';
import { Gizmo } from './gizmo';
import type { SchematicView } from './schematic-view';

export type SchematicButtons = Pick<SchematicView, 'isOpen' | 'toggle' | 'close' | 'fit' | 'zoom'>;

export class ViewButtons {
  constructor(
    private readonly view: View,
    sync: SceneSync,
    private readonly schematic: SchematicButtons,
  ) {
    const sch = schematic;
    $('#fit').addEventListener('click', () => (sch.isOpen ? sch.fit() : view.fit(sync.boardsBox())));
    $('#desk').append(new Gizmo(view).root);
    view.onMode((is2D) => writeSetting('view', is2D ? '2d' : '3d'));
    $('#zoom-in').addEventListener('click', () => (sch.isOpen ? sch.zoom(0.7) : view.zoom(ZOOM_STEP)));
    $('#zoom-out').addEventListener('click', () => (sch.isOpen ? sch.zoom(1 / 0.7) : view.zoom(1 / ZOOM_STEP)));
    document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((b) =>
      b.addEventListener('click', () => {
        sch.close();
        view.set2D(b.dataset.view === '2d');
      }),
    );
    $('#schematic').addEventListener('click', () => sch.toggle());
    view.onCameraChange(() => this.refresh());
  }

  refresh(): void {
    const sch = this.schematic.isOpen;
    const s = $('#schematic');
    s.classList.toggle('on', sch);
    s.setAttribute('aria-pressed', String(sch));
    document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((b) => {
      const on = !sch && (b.dataset.view === '2d') === this.view.is2D;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    });
  }
}
