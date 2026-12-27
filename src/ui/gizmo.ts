// The little model of the desk in the corner: which way it's seen from. Clicking a side looks from there, and dragging
// it turns the desk. The board in the middle lies as the real ones do. Its three ways have the colours they have in
// any 3D program (across red, up green, front to back blue), only quieter, as what's bright here is the circuit.

import * as THREE from 'three';
import type { View } from '../view/view';
import { el } from './dom';

/** Half its width, how far out its sides are, and half a side's button, px. */
const HALF = 42;
const REACH = 30;
const BUTTON = 9;
/** A board on it, as a share of its reach: across, and front to back. */
const BOARD = { x: 0.6, z: 0.24 } as const;
/** How far one drag across it turns the desk, radians a pixel. */
const TURN = 0.012;

const [ACROSS, UP, DEEP] = ['#ad5147', '#54784a', '#4a6f9c'];
const SIDES = [
  { from: new THREE.Vector3(0, 1, 0), letter: 'T', name: 'From above', color: UP },
  { from: new THREE.Vector3(0, 0, 1), letter: 'F', name: 'From the front', color: DEEP },
  { from: new THREE.Vector3(1, 0, 0), letter: 'R', name: 'From the right', color: ACROSS },
  { from: new THREE.Vector3(0, 0, -1), letter: 'B', name: 'From behind', color: DEEP },
  { from: new THREE.Vector3(-1, 0, 0), letter: 'L', name: 'From the left', color: ACROSS },
] as const;

export class Gizmo {
  /** The room there is for it beside the card (styles.css), with the ball at its right end. */
  readonly root = el('div', 'gizmo');
  private readonly ball = el('div', 'ball');
  private readonly canvas = el('canvas');
  private readonly sides: { from: THREE.Vector3; color: string; button: HTMLButtonElement }[] = [];
  private readonly turned = new THREE.Quaternion();
  private readonly v = new THREE.Vector3();

  constructor(private readonly view: View) {
    const { root, ball } = this;
    ball.setAttribute('role', 'group');
    ball.setAttribute('aria-label', 'Look from');
    ball.dataset.tipBeside = '';
    ball.append(this.canvas);
    root.append(ball);
    for (const side of SIDES) {
      // Filled one way and only outlined the other.
      const button = el('button', side.from.x + side.from.y + side.from.z < 0 ? 'back' : '', side.letter);
      button.style.setProperty('--way', side.color);
      button.dataset.tip = side.name;
      button.setAttribute('aria-label', side.name);
      // From the keyboard; the mouse's are in `press`.
      button.addEventListener('click', (e) => e.detail === 0 && view.lookFromSide(side.from));
      ball.append(button);
      this.sides.push({ from: side.from, color: side.color, button });
    }
    ball.addEventListener('pointerdown', (e) => this.press(e));
    ball.addEventListener('contextmenu', (e) => e.preventDefault());
    view.onCameraChange(() => this.draw());
    // In 2D there's no turning the desk.
    const show = (is2D: boolean): void => void (root.inert = is2D);
    view.onMode(show);
    show(view.is2D);
    this.draw();
  }

  /**
   * A press on a side looks from it; one that's dragged turns the desk instead, wherever it began. The right button
   * turns it too, as it does on the desk.
   */
  private press(e: PointerEvent): void {
    if (e.button !== 0 && e.button !== 2) return;
    e.preventDefault();
    const { ball } = this;
    const side = e.button === 0 && this.sides.find((s) => s.button === e.target);
    let [x, y] = [e.clientX, e.clientY];
    let far = 0;
    const move = (m: PointerEvent): void => {
      const [dx, dy] = [m.clientX - x, m.clientY - y];
      [x, y] = [m.clientX, m.clientY];
      far += Math.abs(dx) + Math.abs(dy);
      if (far > 3) this.view.turn(-dx * TURN, -dy * TURN);
    };
    const listening = new AbortController();
    const { signal } = listening;
    const end = (): void => {
      listening.abort();
      ball.classList.remove('turning');
    };
    const up = (): void => {
      end();
      if (side && far <= 3) this.view.lookFromSide(side.from);
    };
    ball.setPointerCapture(e.pointerId);
    ball.classList.add('turning');
    ball.addEventListener('pointermove', move, { signal });
    ball.addEventListener('pointerup', up, { signal });
    ball.addEventListener('pointercancel', end, { signal });
  }

  private draw(): void {
    const { canvas, view, turned, v } = this;
    const ratio = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== HALF * 2 * ratio) canvas.width = canvas.height = HALF * 2 * ratio;
    const g = canvas.getContext('2d')!;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    g.clearRect(0, 0, HALF * 2, HALF * 2);
    turned.copy(view.camera.quaternion).invert();
    const at = (x: number, y: number, z: number): [number, number, number] => {
      v.set(x, y, z).applyQuaternion(turned);
      return [HALF + v.x * REACH, HALF - v.y * REACH, v.z];
    };
    const line = (points: readonly [number, number, number][], close: boolean): void => {
      g.beginPath();
      points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      if (close) g.closePath();
    };
    // Light under dark, so it shows on the desk with the lamp on or off.
    const stroke = (width: number, color = '#57524a'): void => {
      g.strokeStyle = 'rgba(251, 250, 247, 0.55)';
      g.lineWidth = width + 2;
      g.stroke();
      g.strokeStyle = color;
      g.lineWidth = width;
      g.stroke();
    };
    const { x, z } = BOARD;
    line([at(-x, 0, -z), at(x, 0, -z), at(x, 0, z), at(-x, 0, z)], true);
    g.fillStyle = 'rgba(251, 250, 247, 0.8)';
    g.fill();
    stroke(1);
    line([at(-x, 0, 0), at(x, 0, 0)], false);
    stroke(1);
    for (const { from, color, button } of this.sides) {
      const edge = from.y ? 0 : from.x ? x : z;
      const tip = at(from.x, from.y, from.z);
      // From the board's edge out to the button.
      line([at(from.x * edge, 0, from.z * edge), at(from.x * 0.72, from.y * 0.72, from.z * 0.72)], false);
      stroke(1.5, color);
      button.style.transform = `translate(${(tip[0] - BUTTON).toFixed(1)}px, ${(tip[1] - BUTTON).toFixed(1)}px)`;
      button.style.zIndex = String(10 + Math.round(tip[2] * 5));
      button.classList.toggle('far', tip[2] < -0.25);
    }
  }
}
