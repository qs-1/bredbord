// The desk's game screen for the phone app: the picture a Pico draws, as big as it fits above the app's
// buttons, over the desk (which isn't drawn meanwhile). The keys come in as the desk's `key` messages.
import type { Simulation } from './app/simulation';

const W = 160;
const H = 128;

export class GameScreen {
  private readonly box = document.createElement('div');
  private readonly canvas = document.createElement('canvas');
  private readonly g: CanvasRenderingContext2D;
  private readonly image = new ImageData(W, H);
  private part: string | null = null;
  private seq = -1;
  private frame = 0;

  constructor(private readonly sim: Simulation) {
    this.box.className = 'game';
    this.box.hidden = true;
    this.canvas.width = W;
    this.canvas.height = H;
    this.g = this.canvas.getContext('2d')!;
    this.box.append(this.canvas);
    document.body.append(this.box);
  }

  get open(): boolean {
    return this.part !== null;
  }

  /** Shows what the Pico behind part `id` (itself, or the one driving a screen) draws; null closes it. */
  show(id: string | null, bottom = 0): void {
    this.part = id;
    this.box.hidden = id === null;
    this.box.style.bottom = `${Math.max(0, bottom)}px`;
    this.seq = -1;
    cancelAnimationFrame(this.frame);
    if (id !== null) this.draw();
  }

  private draw(): void {
    const pico = this.part === null ? null : this.sim.picoOf(this.part);
    const got = pico ? this.sim.picoFrame(pico) : null;
    if (got && got.seq !== this.seq) {
      this.seq = got.seq;
      this.image.data.set(got.rgba);
      this.g.putImageData(this.image, 0, 0);
    } else if (!got && this.seq !== -2) {
      this.seq = -2;
      this.g.clearRect(0, 0, W, H);
    }
    this.frame = requestAnimationFrame(() => this.draw());
  }
}
