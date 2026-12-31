// Renderer, camera, lighting and the desk. Renders only when something changed, so an idle
// workbench costs no GPU time on a laptop.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { PITCH } from '../engine/breadboard';
import { Desk } from './desk';
import { FlatCamera } from './flat-camera';
import { glideAt, glideSpeed, type Glide } from './glide';
import { Grounding, GROUNDING, groundUniforms } from './grounding';
import { holeFlat, setHoleDepth } from './holes';
import { BOARD_LAYER, Lens } from './lens';
import { LIGHT_DIRECTION } from './materials';
import { PICTURE, pictureFile } from './picture';
import { disposeStudio, studio } from './studio';
import { setTextureLimits } from './textures';
import { meet } from './warm';

const ANGLED = new THREE.Vector3(0, 0.82, 0.57).normalize();
const TOP_DOWN = new THREE.Vector3(0, 1, 0.002).normalize();
const TOP_ANGLE = Math.acos(TOP_DOWN.y);
/** The furthest down towards the edge of the desk the camera goes in 3D, from straight above. */
const LOWEST = Math.PI * 0.46;

/** How much of the view, across and up, what's on the desk can be moved out to the edge of in 2D, and no further. */
const KEPT_IN_VIEW = 0.2;
/** How much smaller than fitting the view everything can get in 2D. */
const SMALLEST = 3;
/** How long a wheel's notch takes to zoom most of the way, ms. */
const GLIDE_MS = 50;

/** How much of the uncovered canvas a fitted box may span, across and up: a margin of 6% on each side. */
const FIT_FILL = 0.88;

/**
 * Looking down, the view loses its perspective: flat from this close to straight down (the cosine of
 * the tilt from vertical, here 4°), with full perspective back by FLAT_FROM (18°), so tilting out of
 * the top view brings the perspective back gradually and the top view itself has none.
 */
const FLAT_AT = Math.cos(THREE.MathUtils.degToRad(4));
const FLAT_FROM = Math.cos(THREE.MathUtils.degToRad(18));

/** How much of the lamp's shadows on the desk and the boards goes, seen flat. */
const FLAT_SHADE = 0.5;

/**
 * Mostly one strong light from above, little fill: shapes get shading and shadows, and lit LEDs and segments stand out
 * against a scene that isn't evenly bright all over.
 */
const LAMP_ON = { background: 0xe9e7e1, sky: 0xffffff, ground: 0xcfcac0, hemi: 0.1, env: 0.56, key: 1.62 };

/**
 * The room with the desk lamp off: enough light left to see the parts by, so what's lit on the board is
 * what lights it. How much of each light stays, and how much further the LEDs' own light goes.
 */
const LAMP_OFF = { background: 0x353230, hemi: 0.35, env: 0.17, key: 0.06, spill: 1.9 };
const LAMP_MS = 520;
/** How far off the lamp is for its shadows, mm: its light comes in all one way, so it only has to be clear of everything. */
const LAMP_FAR = 800;

/** Moving frames timed before the view is called slow, and how long the middle one of them has to take, ms. */
const SLOW_FRAMES = 50;
const SLOW_MS = 42;

/** The most pixels the view is drawn across or up for a circuit's picture, unless the screen has more. */
const MOST_ACROSS = 4096;

/**
 * How the view is set up. The workbench takes the defaults; the landing page draws the board on a
 * see-through canvas over the page, with no desk under it (only its shadow) and no camera controls.
 */
export interface ViewOptions {
  /** Draw on a transparent canvas, with a shadow-catching floor in place of the desk. */
  transparent?: boolean;
  /** Orbit, pan and zoom with the mouse and keyboard. */
  interactive?: boolean;
  /** Low graphics: simpler wires and never more than one pixel drawn per screen pixel. */
  low?: boolean;
  /** Draw nothing until warmUp: start-up builds the desk under the loader. */
  held?: boolean;
}

interface Point {
  x: number;
  y: number;
}

/** Fingers closer than this many pixels are taken as this far apart, so a wobble doesn't zoom a long way. */
const MIN_SPAN = 60;

/** The magnifier shown over a finger: its width in CSS pixels, how much it magnifies, and how far above the finger it sits. */
const LOUPE = { size: 150, zoom: 1.7, lift: 124 };
/** It magnifies more where it takes more to have two holes this far apart in it, px, up to so many times. */
const LOUPE_HOLES_APART = 17;
const LOUPE_MOST = 4;

/** How far the camera is from what it looks at, and from which way (it goes round it, not through it), and what that is. */
const WAYS = ['radius', 'phi', 'theta', 'x', 'y', 'z'] as const;
type Ways<T> = Record<(typeof WAYS)[number], T>;

/** Something under way: `start` is the first frame it's drawn in, so one that took long to get ready doesn't leap. */
interface Timed {
  start: number | null;
  duration: number;
  /** How far through its time it has got, 0 to 1. */
  t: number;
}

interface Tween extends Timed {
  ways: Ways<Glide>;
  /** Where that leaves the camera, from what it'll look at. */
  to: THREE.Spherical;
  toTarget: THREE.Vector3;
}

/** The desk going from 3D to 2D or back. */
interface Turning extends Timed {
  way: Glide;
}

/** How long that takes, ms. */
const TURN_MS = 520;

/** Whether whoever is looking has asked for less movement on the screen. */
const lessMotion = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** How far through its time something is in the frame drawn now. */
function advance(timed: Timed, now: number): number {
  timed.start ??= now;
  return (timed.t = THREE.MathUtils.clamp((now - timed.start) / timed.duration, 0, 1));
}

/**
 * A glide from `from` to `to`, off at the speed this one had. Going the same way that's no faster than it can still
 * stop at `to` from: a second press as it arrived took the camera round past where it was going, and back.
 */
const carryOn = (from: number, to: number, was: Glide | undefined, then: Timed | null, duration: number): Glide => {
  const speed = was && then ? (glideSpeed(was, then.t) * duration) / then.duration : 0;
  const most = 3 * Math.abs(to - from);
  return { from, to, speed: speed * (to - from) > 0 ? THREE.MathUtils.clamp(speed, -most, most) : speed };
};

/** Told when the view goes to 2D or back. */
type ModeListener = (is2D: boolean) => void;
/** Told how far over the desk is, 0 (3D) to 1 (2D), as it goes, and when it's there. */
type TurnListener = (turned: number, done: boolean) => void;

/**
 * Where the magnifier goes for a finger at `at`: above it, or beside it when that would go off the top. All of it
 * stays on the desk, for a finger right at the edge of a phone.
 */
export function loupeSpot(
  at: Point,
  desk: { left: number; right: number; top: number },
): { left: number; top: number } {
  const half = LOUPE.size / 2;
  let x = at.x;
  let y = at.y - LOUPE.lift;
  if (y - half < desk.top) {
    y = at.y;
    x = at.x + (at.x + LOUPE.lift + half > desk.right ? -LOUPE.lift : LOUPE.lift);
  }
  x = Math.max(desk.left + half, Math.min(desk.right - half, x));
  return { left: x - half, top: Math.max(desk.top, y - half) };
}

/**
 * Calls `draw` each time the page is back in sight. Android throws away what was drawn once its app has been
 * out of sight for ten seconds or so, and the view only draws when asked: the desk stayed blank until touched.
 */
export function whenBackInSight(draw: () => void): void {
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) draw();
  });
}

export class View {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera = new FlatCamera(32, 1, 2, 9000);
  readonly controls: OrbitControls;
  /** Boards, parts and wires. */
  readonly world = new THREE.Group();
  /** Hover markers, ghosts and previews. */
  readonly overlay = new THREE.Group();
  /** `lastRender`: the time of the frame last drawn, as its callbacks were given it; `took`: how long that was, ms. */
  readonly stats = { fps: 0, calls: 0, triangles: 0, lastRender: 0, took: 0 };

  private readonly key = new THREE.DirectionalLight(0xffffff, 2.3);
  private readonly hemi = new THREE.HemisphereLight();
  private readonly background = new THREE.Color();
  private readonly desk: Desk | null;
  /** Soft shadows and the LEDs' light, painted ahead; not on the landing page, whose board turns over. */
  private readonly grounding: Grounding | null;
  private readonly lens = new Lens();
  private dirty = true;
  private continuous = 0;
  private tween: Tween | null = null;
  /**
   * 2D: the desk as a plan, seen flat from straight above. Nothing tilts or turns it, a drag with any button moves
   * it, and what's on it can't be lost off the side.
   */
  private flat = false;
  /** Which way the camera looked from before 2D, for going back to. */
  private angle = ANGLED.clone();
  private readonly modeListeners = new Set<ModeListener>();
  private readonly turnListeners = new Set<TurnListener>();
  /** How far from 3D (0) to 2D (1) the desk is, and what takes it there. */
  private turned = 0;
  private turning: Turning | null = null;
  /** Everything on the desk, to be kept in view in 2D. */
  private readonly contents = new THREE.Box3();
  /** What's left of a wheel's zoom, as the log of it, and the spot on the screen it's about. */
  private glide: { at: Point; left: number; then: number } | null = null;
  /** The zooms the wheel has made since it last rested, to be taken back if it was no wheel. */
  private glided: { at: Point; by: number }[] = [];
  /** Whether the wheel zooms: not while something under the pointer wants it. */
  private wheelZooms = true;
  /** How far on the desk lamp is, 0 to 1, and where it's heading. */
  private lamp = 1;
  private lampTo = 1;
  private lampAt = 0;
  private readonly lampListeners = new Set<(on: boolean) => void>();
  /** While a picture is being taken from above: the camera moves, but nothing is told. */
  private capturing = false;
  /** While a picture is being framed: the area to frame is the 4:3 middle of the canvas, with no panels over it. */
  private framing = false;
  private frames = 0;
  private windowStart = performance.now();
  /** The most pixels drawn per screen pixel: 2 on High, 1 on Low. */
  private maxRatio = 2;
  private lastFrameAt = 0;
  private pace: number[] = [];
  /** Called once if the view can't keep up while it moves on High. */
  onSlow: (() => void) | null = null;
  private readonly cameraListeners = new Set<() => void>();
  private loupe: { canvas: HTMLCanvasElement; at: Point | null } | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    options: ViewOptions = {},
  ) {
    const transparent = options.transparent ?? false;
    this.held = options.held ?? false;
    this.maxRatio = options.low ? 1 : 2;
    setHoleDepth(!options.low);
    // Keep edge smoothing on even when Low was saved. A WebGL context cannot enable it later, so otherwise
    // switching back to High leaves the editor jagged until the next reload.
    const r = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      alpha: transparent,
      powerPreference: 'high-performance',
    });
    r.setPixelRatio(Math.min(window.devicePixelRatio, this.maxRatio));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.NeutralToneMapping;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    // The light never moves, so shadows only need redrawing when the circuit changes.
    r.shadowMap.autoUpdate = false;
    this.renderer = r;
    setTextureLimits(r.capabilities.getMaxAnisotropy(), r.capabilities.maxTextureSize);

    const s = this.scene;
    if (!transparent) s.background = this.background;
    s.fog = new THREE.Fog(this.background, 1500, 4500);
    this.bakeEnvironment();
    whenBackInSight(() => this.invalidate());
    // A phone takes the graphics card's memory back from an app left in the background. three.js
    // rebuilds what it can on its own; what was drawn on the card itself (the room's reflections, the
    // desk's light and shadows) has to be drawn again, and the view only draws when asked.
    canvas.addEventListener('webglcontextrestored', () => {
      this.bakeEnvironment();
      this.desk?.redrawAll();
      this.grounding?.lost();
      this.invalidateShadows();
    });

    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    this.key.shadow.radius = 2;
    s.add(this.hemi, this.key, this.key.target);
    this.setShadowBounds(new THREE.Box3(new THREE.Vector3(-90, 0, -30), new THREE.Vector3(90, 10, 30)));

    if (transparent) {
      this.desk = null;
      // Only the shadows land on the page; the floor itself isn't drawn.
      const floor = new THREE.Mesh(
        new THREE.PlaneGeometry(4000, 4000).rotateX(-Math.PI / 2),
        new THREE.ShadowMaterial({ opacity: 0.16 }),
      );
      floor.receiveShadow = true;
      s.add(floor);
    } else {
      this.desk = new Desk(r, s, this.key, this.hemi);
    }
    const grounding = transparent ? null : new Grounding(r, s, GROUNDING[options.low ? 'low' : 'high']);
    this.grounding = grounding?.works ? grounding : null;
    s.add(this.world, this.overlay, this.lens.disc);
    for (const lit of [this.key, this.hemi]) lit.layers.enable(BOARD_LAYER);
    this.hemi.color.setHex(LAMP_ON.sky);
    this.hemi.groundColor.setHex(LAMP_ON.ground);
    this.light();

    const c = (this.controls = new OrbitControls(this.camera, canvas));
    c.enableDamping = true;
    c.dampingFactor = 0.14;
    c.zoomToCursor = true;
    c.screenSpacePanning = false;
    c.minDistance = 25;
    c.maxDistance = 2500;
    c.maxPolarAngle = LOWEST;
    c.mouseButtons = { LEFT: null, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.ROTATE };
    // Fingers are read by Tools: one pans or moves things, two pan, pinch and twist (see touchMove).
    c.touches = { ONE: null, TWO: null } as unknown as typeof c.touches;
    // The arrow keys nudge what's selected (see Tools), so they don't pan the camera.
    if (!(options.interactive ?? true)) c.enabled = false;
    // Zooming to the cursor moves the camera down the line from it through the spot under the cursor.
    // The controls find that line by unprojecting through the camera, which in the flat top view runs
    // straight down instead; take it from the spot on the plane the flat view matches perspective on.
    const zooming = c as unknown as {
      _updateZoomParameters(x: number, y: number): void;
      _dollyDirection: THREE.Vector3;
    };
    const updateZoom = zooming._updateZoomParameters.bind(c);
    zooming._updateZoomParameters = (x, y) => {
      updateZoom(x, y);
      const spot = this.focusPoint({ x, y });
      if (spot) zooming._dollyDirection.copy(spot).sub(this.camera.position).normalize();
    };
    c.addEventListener('change', () => {
      if (this.flat && !this.tween && !this.capturing) this.keepInView();
      this.syncProjection();
      this.invalidate();
      if (this.capturing) return;
      for (const fn of this.cameraListeners) fn();
    });
    this.camera.position.set(0, 240, 170);
    c.target.set(0, 8.5, 0);
    c.update();

    new ResizeObserver(() => this.resize()).observe(canvas.parentElement!);
    this.resize();
    requestAnimationFrame(this.frame);
  }

  get lampOn(): boolean {
    return this.lampTo === 1;
  }

  /** Called when the desk lamp is switched on or off, with which. */
  onLamp(fn: (on: boolean) => void): void {
    this.lampListeners.add(fn);
  }

  /** Switches the desk lamp. It fades, unless `now` or the reader has asked for less motion. */
  setLamp(on: boolean, now = false): void {
    this.lampTo = on ? 1 : 0;
    this.lampAt = performance.now();
    if (now || lessMotion()) this.lamp = this.lampTo;
    this.light();
    for (const fn of this.lampListeners) fn(on);
  }

  /** Sets every light in the scene for how far on the lamp is. */
  private light(): void {
    // Light is added up in even steps but seen in ratios, so the fade is squared to look steady.
    const k = this.lamp * this.lamp;
    const at = (off: number): number => off + (1 - off) * k;
    this.background.setHex(LAMP_OFF.background).lerp(new THREE.Color(LAMP_ON.background), k);
    (this.scene.fog as THREE.Fog).color.copy(this.background);
    this.hemi.intensity = LAMP_ON.hemi * at(LAMP_OFF.hemi);
    this.key.intensity = LAMP_ON.key * at(LAMP_OFF.key);
    this.scene.environmentIntensity = LAMP_ON.env * at(LAMP_OFF.env);
    groundUniforms.uSpill.value = LAMP_OFF.spill + (1 - LAMP_OFF.spill) * k;
    this.desk?.redrawAll();
    this.invalidate();
  }

  /** The soft room light that parts reflect, drawn once on the graphics card. */
  private bakeEnvironment(): void {
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const old = this.scene.environment;
    const room = studio();
    this.scene.environment = pmrem.fromScene(room, 0.02).texture;
    disposeStudio(room);
    old?.dispose();
    pmrem.dispose();
  }

  /** The view as it is now, drawn afresh so the canvas can be copied from (for a circuit's picture). */
  snapshot(): HTMLCanvasElement {
    // Pictures are taken at full detail even on Low graphics, then the view goes back to how it was. In a small
    // window or on a phone that's more detail than the screen has, so that the picture isn't a small one made larger.
    const ratio = this.renderer.getPixelRatio();
    const { clientWidth: w, clientHeight: h } = this.canvas;
    const sharp = PICTURE.width / Math.min(w, (h * PICTURE.width) / PICTURE.height);
    const screen = Math.min(window.devicePixelRatio, 2);
    // Out of sight there's no size to go by.
    const full = w && h ? Math.max(screen, Math.min(sharp, MOST_ACROSS / Math.max(w, h))) : screen;
    if (ratio < full) this.renderer.setPixelRatio(full);
    // Never of things halfway over between 2D and 3D.
    this.turnTo(1);
    this.grounding?.step(this.scene, { all: true });
    this.lens.hide();
    this.draw();
    if (ratio < full) {
      // The canvas keeps the full-size drawing until the next frame; copy it before shrinking back.
      const copy = document.createElement('canvas');
      copy.width = this.canvas.width;
      copy.height = this.canvas.height;
      copy.getContext('2d')!.drawImage(this.canvas, 0, 0);
      this.renderer.setPixelRatio(ratio);
      this.invalidate();
      return copy;
    }
    return this.canvas;
  }

  /** The middle of the view as a circuit's picture: a WebP or a JPEG, as a data URL (see picture.ts). */
  picture(): string {
    const from = this.snapshot();
    const { width: w, height: h } = PICTURE;
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const scale = Math.max(w / from.width, h / from.height);
    const sw = w / scale;
    const sh = h / scale;
    const g = out.getContext('2d')!;
    g.imageSmoothingQuality = 'high';
    g.drawImage(from, (from.width - sw) / 2, (from.height - sh) / 2, sw, sh, 0, 0, w, h);
    return pictureFile(out);
  }

  /**
   * The same picture, but of what's in `area` (the boards) in 2D and as large as fits, whatever the camera is
   * looking at: from straight above in 3D there'd be nothing of the instruments but their lids. `area` is asked
   * once they lie as they do there. The view goes back to how it was.
   */
  pictureAbove(area: () => THREE.Box3): string {
    if (area().isEmpty()) return this.picture();
    this.turnTo(1);
    const { flat } = this;
    const position = this.camera.position.clone();
    const target = this.controls.target.clone();
    const tween = this.tween;
    // A circuit's own picture is always taken with the lamp on, so a page of them matches.
    const lamp = this.lamp;
    this.lamp = 1;
    this.light();
    this.tween = null;
    this.capturing = true;
    this.framing = true;
    try {
      this.setMode(true, false);
      this.fit(area(), false);
      return this.picture();
    } finally {
      this.setMode(flat, false);
      this.framing = false;
      this.lamp = lamp;
      this.light();
      this.camera.position.copy(position);
      this.controls.target.copy(target);
      this.controls.update();
      this.capturing = false;
      this.tween = tween;
      this.invalidate();
      // What went by the view going to 2D and back did so with the camera still over the picture.
      if (!flat) for (const fn of this.cameraListeners) fn();
    }
  }

  /** Ask for a redraw on the next frame. */
  invalidate(): void {
    this.dirty = true;
  }

  /** Ask for the shadow map to be redrawn too (after the circuit changed). */
  invalidateShadows(): void {
    this.renderer.shadowMap.needsUpdate = true;
    this.grounding?.invalidate();
    this.dirty = true;
  }

  /**
   * The instruments tip over with the view: `lay` puts them where they're going (null if there are none). Their soft
   * shadows go over with them, and all that's left to do at the end is `redrawLamp`.
   */
  turnShadows(lay: (() => void) | null): void {
    if (this.grounding) this.grounding.turnOver(this.flat, this.towards(this.turned), lay);
    else lay?.();
  }

  /** Ask for the lamp's shadows on things to be redrawn, where the soft ones round them needn't be. */
  redrawLamp(): void {
    this.renderer.shadowMap.needsUpdate = true;
    this.dirty = true;
  }

  /** How much of the way to 2D or 3D, whichever it's going to, the desk has come when it's `turned` this far. */
  private towards(turned: number): number {
    return this.flat ? turned : 1 - turned;
  }

  /** A different circuit is on the desk now, not the old one changed. */
  newCircuit(): void {
    this.grounding?.forget();
  }

  onCameraChange(fn: () => void): void {
    this.cameraListeners.add(fn);
  }

  /** Lets the left mouse button pan (while Space is held). */
  setLeftButtonPans(on: boolean): void {
    this.controls.mouseButtons = { ...this.controls.mouseButtons, LEFT: on ? THREE.MOUSE.PAN : null };
  }

  /** Pans the view by a pointer move of (dx, dy) pixels, exactly as a middle-button drag does. */
  panBy(dx: number, dy: number): void {
    const c = this.controls as unknown as { _pan(x: number, y: number): void };
    c._pan(dx * this.controls.panSpeed, dy * this.controls.panSpeed);
    this.controls.update();
  }

  /** The scroll wheel zooms, unless something under the cursor wants it (a knob to turn). In 2D Tools reads it. */
  setWheelZooms(on: boolean): void {
    this.wheelZooms = on;
    this.controls.enableZoom = on && !this.flat;
  }

  /**
   * Moves the desk by exactly (dx, dy) pixels, as two fingers on a trackpad do: their own glide is glide enough.
   * Returns how far it went, which is less where that would take everything out of view.
   */
  slideBy(dx: number, dy: number): [number, number] {
    if (!this.takeOver()) return [0, 0];
    const { target } = this.controls;
    const was = target.clone();
    this.shift(dx, dy);
    this.controls.update();
    const perPixel = this.mmPerPixel();
    return [(was.x - target.x) / perPixel, (was.z - target.z) / perPixel];
  }

  /**
   * Zooms in (factor > 1) or out about a spot on the screen (client pixels), which stays where it is. `glides`: a
   * wheel's notch, eased over a few frames; a pinch comes in steps small enough already.
   */
  zoomAt(at: Point, factor: number, glides = false): void {
    if (!this.takeOver()) return;
    if (glides) {
      const left = (this.glide?.left ?? 0) + Math.log(factor);
      this.glide = { at, left, then: this.glide?.then ?? performance.now() };
      return this.invalidate();
    }
    this.glide = null;
    this.scaleAbout(at, factor);
  }

  /** Lets go of a glide the camera is on, as it's being moved by hand; false while it's still turning to be above. */
  private takeOver(): boolean {
    if (!this.tween) return true;
    if (this.camera.position.clone().sub(this.controls.target).normalize().y < FLAT_AT) return false;
    this.tween = null;
    this.hold();
    return true;
  }

  /** The wheel starts to turn after a rest. */
  startGlides(): void {
    this.glided = [];
  }

  /** Takes back what the wheel has zoomed since it last rested. */
  undoGlides(): void {
    this.glide = null;
    for (const { at, by } of this.glided.reverse()) this.scaleAbout(at, Math.exp(-by));
    this.glided = [];
  }

  private scaleAbout(at: Point, factor: number): void {
    const pivot = this.focusPoint(at);
    if (!pivot) return;
    const { target } = this.controls;
    const distance = this.camera.position.distanceTo(target);
    const k = this.reach(distance / factor) / distance;
    this.camera.position.sub(pivot).multiplyScalar(k).add(pivot);
    target.sub(pivot).multiplyScalar(k).add(pivot);
    this.controls.update();
  }

  /** The nearest distance to this one the camera may be at from what it looks at. */
  private reach(distance: number): number {
    const { minDistance, maxDistance } = this.controls;
    let most = maxDistance;
    if (this.flat && !this.contents.isEmpty()) {
      const { x, z } = this.contents.getSize(new THREE.Vector3());
      const up = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2);
      most = Math.min(most, SMALLEST * Math.max(z / 2 / up, x / 2 / (up * this.visibleArea().aspect), 60));
    }
    return THREE.MathUtils.clamp(distance, minDistance, most);
  }

  /** Slides the camera and what it looks at by a move of (dx, dy) pixels, at the scale of what it looks at. */
  private shift(dx: number, dy: number): void {
    const cam = this.camera;
    const { target } = this.controls;
    const perPixel = this.mmPerPixel();
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrix, 0);
    right.y = 0;
    right.normalize();
    const ahead = new THREE.Vector3().crossVectors(cam.up, right).normalize();
    const by = right.multiplyScalar(-dx * perPixel).addScaledVector(ahead, dy * perPixel);
    cam.position.add(by);
    target.add(by);
    cam.updateMatrixWorld();
  }

  /** How far across the desk a pixel is, where the camera looks at it. */
  mmPerPixel(distance = this.camera.position.distanceTo(this.controls.target)): number {
    return (2 * distance * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2)) / (this.canvas.clientHeight || 1);
  }

  /** Slides the view back as far as it takes for some of what's on the desk to be in it. */
  private keepInView(): void {
    const { target } = this.controls;
    const kept = this.withinView(target, this.mmPerPixel());
    this.camera.position.add(kept.clone().sub(target));
    target.copy(kept);
  }

  /** The nearest spot to `target` to look at in 2D with some of what's on the desk in view. */
  private withinView(target: THREE.Vector3, perPixel: number): THREE.Vector3 {
    if (this.contents.isEmpty()) return target.clone();
    const { covered, left, below, above } = this.visibleArea();
    const { min, max } = this.contents;
    const [w, h] = [this.canvas.clientWidth * perPixel, this.canvas.clientHeight * perPixel];
    const hold = (at: number, near: number, far: number, low: number, high: number): number => {
      const kept = (far - near) * KEPT_IN_VIEW;
      // Its near side no further on than where the far edge of the view leaves it that much room, and the other way.
      return THREE.MathUtils.clamp(at, low + kept - far, high - kept - near);
    };
    const x = hold(target.x, -w / 2 + left * perPixel, w / 2 - covered * perPixel, min.x, max.x);
    const z = hold(target.z, -h / 2 + above * perPixel, h / 2 - below * perPixel, min.z, max.z);
    return new THREE.Vector3(x, target.y, z);
  }

  /**
   * Two fingers moved from `from` to `to` (client pixels): the view pans with their midpoint, zooms by
   * how far apart they've gone, and turns about the vertical by how much they've twisted, all around
   * the spot under the fingers, so it stays under them. `twist` false leaves the turn out, as 2D always does, and
   * `pinch` false the zoom.
   */
  touchMove(from: readonly [Point, Point], to: readonly [Point, Point], twist: boolean, pinch = true): void {
    if (this.flat && !this.takeOver()) return;
    const mid = (p: readonly [Point, Point]): Point => ({ x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 });
    const span = (p: readonly [Point, Point]): number => Math.hypot(p[1].x - p[0].x, p[1].y - p[0].y);
    const angle = (p: readonly [Point, Point]): number => Math.atan2(p[1].y - p[0].y, p[1].x - p[0].x);
    const m0 = mid(from);
    const m1 = mid(to);
    const c = this.controls;
    const cam = this.camera;
    // Pan as a one-finger drag does: by the midpoint's move, at the scale of what the camera looks at.
    // (Following the exact spot under the fingers throws the view about when it's near the horizon.)
    this.shift(m1.x - m0.x, m1.y - m0.y);
    const distance = cam.position.distanceTo(c.target);
    // Zoom and twist round the spot between the fingers, kept near what the camera looks at.
    const pivot = this.groundPoint(m1) ?? c.target.clone();
    const reach = pivot.distanceTo(c.target);
    if (reach > distance * 0.6) pivot.lerp(c.target, 1 - (distance * 0.6) / reach);
    const opened = pinch ? Math.max(MIN_SPAN, span(to)) / Math.max(MIN_SPAN, span(from)) : 1;
    const k = this.reach(distance / opened) / distance;
    cam.position.sub(pivot).multiplyScalar(k).add(pivot);
    c.target.sub(pivot).multiplyScalar(k).add(pivot);
    if (twist && !this.flat) {
      // Screen y points down, so a clockwise twist has a positive angle, which swings the camera
      // anticlockwise (seen from above) round the spot: the desk turns clockwise on screen, with the fingers.
      const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), angle(to) - angle(from));
      cam.position.sub(pivot).applyQuaternion(turn).add(pivot);
      c.target.sub(pivot).applyQuaternion(turn).add(pivot);
    }
    c.update();
    this.invalidate();
  }

  /** Stops the camera gliding on from an earlier drag (two fingers take over from one). */
  stopGliding(): void {
    const c = this.controls as unknown as { _panOffset: THREE.Vector3; _sphericalDelta: THREE.Spherical };
    c._panOffset.set(0, 0, 0);
    c._sphericalDelta.set(0, 0, 0);
  }

  /**
   * Keeps the projection in step with where the camera is: flat when it looks straight down, and the
   * near plane pushed out as it backs off (depth precision goes with the near plane, and pushing it out
   * keeps thin layers, an instrument's front panel over its case, from flickering through each other).
   */
  private syncProjection(): void {
    const cam = this.camera;
    const offset = cam.position.clone().sub(this.controls.target);
    const distance = offset.length();
    if (!(distance > 0)) return;
    const near = THREE.MathUtils.clamp(distance / 60, 2, 40);
    // On the way between 2D and 3D it flattens bit by bit from the start, not all at once near the top.
    const above = THREE.MathUtils.smoothstep(offset.y / distance, FLAT_FROM, FLAT_AT);
    const flat = 1 - (1 - above) * (1 - this.turned);
    const nearMoved = Math.abs(near - cam.near) > 0.5;
    // A flat view's size on screen goes with `focus`, so it follows every zoom exactly.
    const focusMoved = flat > 0 && cam.focus !== distance;
    if (!nearMoved && !focusMoved && flat === cam.flat) return;
    if (nearMoved) cam.near = near;
    cam.flat = flat;
    holeFlat.value = flat;
    // Seen flat, the lamp's long shadows only muddle the wiring and make the boards look as if they hover.
    groundUniforms.uShade.value = 1 - flat * FLAT_SHADE;
    cam.focus = distance;
    cam.updateProjectionMatrix();
  }

  /** The point on the level of what the camera looks at, under a spot on the screen (client pixels). */
  private groundPoint(at: Point): THREE.Vector3 | null {
    const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.controls.target.y);
    return this.rayFrom(this.toNdc(at)).intersectPlane(plane, new THREE.Vector3());
  }

  /**
   * The point under a spot on the screen (client pixels) on the plane through what the camera looks
   * at, square to the view: where the flat and perspective pictures agree.
   */
  private focusPoint(at: Point): THREE.Vector3 | null {
    const target = this.controls.target;
    const normal = this.camera.position.clone().sub(target).normalize();
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(normal, target);
    return this.rayFrom(this.toNdc(at)).intersectPlane(plane, new THREE.Vector3());
  }

  private toNdc(at: Point): THREE.Vector2 {
    const r = this.canvas.getBoundingClientRect();
    return new THREE.Vector2(((at.x - r.left) / r.width) * 2 - 1, -((at.y - r.top) / r.height) * 2 + 1);
  }

  /**
   * Shows a magnified circle of the view around `at` (client pixels), above it, for aiming a finger
   * at a hole the finger itself covers; null takes it away.
   */
  setLoupe(at: Point | null): void {
    if (!at) {
      if (this.loupe) {
        this.loupe.at = null;
        this.loupe.canvas.hidden = true;
      }
      return;
    }
    if (!this.loupe) {
      const canvas = document.createElement('canvas');
      canvas.className = 'loupe';
      canvas.hidden = true;
      document.body.append(canvas);
      this.loupe = { canvas, at: null };
    }
    this.loupe.at = at;
    this.loupe.canvas.hidden = false;
    const { left, top } = loupeSpot(at, this.canvas.getBoundingClientRect());
    Object.assign(this.loupe.canvas.style, { left: `${left}px`, top: `${top}px` });
    this.invalidate();
  }

  /** The line of sight through a point on the screen (normalised device coordinates). */
  rayFrom(ndc: THREE.Vector2): THREE.Ray {
    const cam = this.camera;
    if (cam.flat <= 0) {
      const raycaster = new THREE.Raycaster();
      raycaster.setFromCamera(ndc, cam);
      return raycaster.ray;
    }
    // A flattened camera's lines of sight don't all start at the camera; take this one from the near
    // plane to the far one.
    cam.updateMatrixWorld();
    const from = new THREE.Vector3(ndc.x, ndc.y, -1).unproject(cam);
    const to = new THREE.Vector3(ndc.x, ndc.y, 1).unproject(cam);
    return new THREE.Ray(from, to.sub(from).normalize());
  }

  /** Fits the key light's shadow camera around everything on the desk. */
  setShadowBounds(box: THREE.Box3): void {
    this.contents.copy(box);
    if (box.isEmpty()) return;
    const sphere = box.getBoundingSphere(new THREE.Sphere());
    const r = sphere.radius + 40;
    const cam = this.key.shadow.camera;
    cam.left = -r;
    cam.right = r;
    cam.top = r;
    cam.bottom = -r;
    cam.near = LAMP_FAR - r;
    cam.far = LAMP_FAR + r;
    cam.updateProjectionMatrix();
    // Kept clear of its own shadow by about one of the map's dots. Any more and the light gets in under a part:
    // its shadow would start a little way off, with a bright line between them.
    const dot = (2 * r) / this.key.shadow.mapSize.x;
    this.key.shadow.normalBias = dot;
    this.key.shadow.bias = (-dot * 0.6) / (2 * r);
    this.key.target.position.copy(sphere.center);
    this.key.position.copy(sphere.center).addScaledVector(LIGHT_DIRECTION, LAMP_FAR);
    this.grounding?.setBounds(box);
    this.invalidateShadows();
  }

  /**
   * Frames `box` in the part of the canvas no panel or dock covers, as close as it fits: each of its
   * corners, seen from where the camera will be, within FIT_FILL of the edges.
   */
  fit(box: THREE.Box3, animate = true, top = this.flat): void {
    if (box.isEmpty()) return;
    const dir = top ? TOP_DOWN : ANGLED;
    const { aspect, visible } = this.visibleArea();
    // How far off the line of sight a point may be, per mm away from the camera: up and across.
    const up = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2) * visible * FIT_FILL;
    const across = up * aspect;
    const right = new THREE.Vector3(0, 1, 0).cross(dir).normalize();
    const upward = dir.clone().cross(right).normalize();
    const corners = [0, 1, 2, 3, 4, 5, 6, 7].map(
      (i) =>
        new THREE.Vector3(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z),
    );
    const center = box.getCenter(new THREE.Vector3());
    // Each corner as (across, up, toward the camera) from the centre. The top view is flat: there,
    // nearer doesn't look bigger.
    const local = (): [number, number, number][] =>
      corners.map((p) => {
        const q = p.clone().sub(center);
        return [q.dot(right), q.dot(upward), top ? 0 : q.dot(dir)];
      });
    // The nearest the camera can be with every corner in view, looking at the centre.
    const nearest = (): number =>
      Math.max(...local().map(([x, y, z]) => z + Math.max(Math.abs(x) / across, Math.abs(y) / up)));
    let distance = nearest();
    // In perspective the near side looks bigger than the far one, so what's in view isn't centred on
    // the box's centre: move the centre to the middle of it, and come closer, a few times over.
    for (let i = 0; i < 3; i++) {
      const seen = local().map(([x, y, z]) => [x / (distance - z), y / (distance - z)]);
      const mid = (k: 0 | 1): number => (Math.min(...seen.map((s) => s[k])) + Math.max(...seen.map((s) => s[k]))) / 2;
      center.addScaledVector(right, mid(0) * distance).addScaledVector(upward, mid(1) * distance);
      distance = nearest();
    }
    this.lookFrom(center, dir, distance, animate);
    this.fitted = { box: box.clone(), ...this.heading() };
  }

  /** What fit() last framed, and where that put the camera. */
  private fitted: { box: THREE.Box3; target: THREE.Vector3; dir: THREE.Vector3; distance: number } | null = null;

  /** Something came to cover part of the canvas, or went: frames the same again, unless it's been moved since. */
  refit(): void {
    const [was, is] = [this.fitted, this.heading()];
    if (
      was &&
      was.target.distanceTo(is.target) < 0.5 &&
      was.dir.distanceTo(is.dir) < 0.002 &&
      Math.abs(was.distance - is.distance) < 0.5
    )
      this.fit(was.box, !lessMotion());
  }

  /**
   * Looks straight at a flat face (an instrument's front panel), `width` by `height` mm, from the
   * side `normal` points to, close enough that it just fills the part of the view not under a panel.
   */
  frameFace(center: THREE.Vector3, normal: THREE.Vector3, width: number, height: number, animate = true): void {
    const { aspect, visible } = this.visibleArea();
    const t = Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2) * visible;
    const distance = Math.max(height / 2 / t, width / 2 / (t * aspect)) * 1.12;
    this.lookFrom(center, normal.clone().normalize(), distance, animate);
  }

  /** Pixels down the right of the canvas hidden behind a panel; framing centres in what's left. */
  coveredRight: () => number = () => 0;

  /** Pixels along the bottom of the canvas hidden behind the dock. */
  coveredBottom: () => number = () => 0;

  /** Pixels down the left of the canvas, and along its top, that a lesson's panel is over. */
  coveredLeft: () => number = () => 0;
  coveredTop: () => number = () => 0;

  /** The shape of the part of the canvas not behind a panel or the dock, and how much is hidden on each side. */
  private visibleArea(): {
    aspect: number;
    covered: number;
    left: number;
    below: number;
    above: number;
    visible: number;
  } {
    const w = this.canvas.clientWidth || 1;
    const h = this.canvas.clientHeight || 1;
    // A picture keeps the 4:3 middle of the canvas (see `picture`), whatever panels the app has up.
    if (this.framing)
      return { aspect: 4 / 3, covered: 0, left: 0, below: 0, above: 0, visible: Math.min(1, (w * 3) / 4 / h) };
    const covered = THREE.MathUtils.clamp(this.coveredRight(), 0, w / 2);
    const below = THREE.MathUtils.clamp(this.coveredBottom(), 0, h * 0.6);
    // However much is hidden, a quarter of the desk is left to look at.
    const left = THREE.MathUtils.clamp(this.coveredLeft(), 0, w * 0.75 - covered);
    const above = THREE.MathUtils.clamp(this.coveredTop(), 0, h * 0.75 - below);
    const tall = h - below - above;
    return { aspect: (w - covered - left) / tall, covered, left, below, above, visible: tall / h };
  }

  /**
   * Puts the camera `distance` from `center` in direction `dir`, then slides it sideways so that
   * `center` lands in the middle of the visible part of the canvas rather than behind a panel.
   */
  private lookFrom(center: THREE.Vector3, dir: THREE.Vector3, distance: number, animate: boolean): void {
    const { covered, left, below, above } = this.visibleArea();
    const perPixel =
      (2 * distance * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2)) / (this.canvas.clientHeight || 1);
    const right = new THREE.Vector3(0, 1, 0).cross(dir);
    const target = center.clone();
    if (right.lengthSq() > 1e-12) {
      right.normalize();
      target.addScaledVector(right, ((covered - left) / 2) * perPixel);
      // Up the screen: the middle of what's left above the dock.
      target.addScaledVector(dir.clone().cross(right).normalize(), ((above - below) / 2) * perPixel);
    }
    const pos = target.clone().addScaledVector(dir, distance);
    if (animate) this.animateTo(pos, target);
    else {
      this.camera.position.copy(pos);
      this.controls.target.copy(target);
      this.controls.update();
      this.invalidate();
    }
  }

  /** Goes to where `at` is in the middle of what's not behind a panel, seen from the same side and as far away as now. */
  centreOn(at: THREE.Vector3): void {
    const { dir, distance } = this.heading();
    this.lookFrom(at, dir, distance, !lessMotion());
  }

  /** Moves the camera towards (factor < 1) or away from (factor > 1) what it's looking at, or on its way to. */
  zoom(factor: number): void {
    const { target, dir, distance } = this.heading();
    this.glideTo(target, dir, this.reach(distance * factor), 220);
  }

  /** Goes to look at `target` from so far that way: in 2D at a spot it may stay at, or it would jump there at the end. */
  private glideTo(target: THREE.Vector3, dir: THREE.Vector3, distance: number, duration: number): void {
    const at = this.flat ? this.withinView(target, this.mmPerPixel(distance)) : target;
    const from = at.clone().addScaledVector(dir, distance);
    if (duration) return this.animateTo(from, at, duration);
    this.tween = null;
    this.camera.position.copy(from);
    this.controls.target.copy(at);
    this.hold();
    this.controls.update();
    this.invalidate();
  }

  /** What the camera looks at, from which way and how far: where it's going, if it's on its way somewhere. */
  private heading(): { target: THREE.Vector3; dir: THREE.Vector3; distance: number } {
    const { tween } = this;
    const target = (tween?.toTarget ?? this.controls.target).clone();
    const dir = tween
      ? new THREE.Vector3().setFromSpherical(tween.to)
      : this.camera.position.clone().sub(this.controls.target);
    const distance = dir.length();
    return { target, dir: dir.normalize(), distance };
  }

  get is2D(): boolean {
    return this.flat;
  }

  /** False on the way to 2D or 3D. */
  get settled(): boolean {
    return !this.turning;
  }

  /** Called when the view goes to 2D or back to 3D. */
  onMode(fn: ModeListener): void {
    this.modeListeners.add(fn);
  }

  /** Called in every frame on the way there, before it's drawn. */
  onTurn(fn: TurnListener): void {
    this.turnListeners.add(fn);
  }

  /** Goes to 2D, or back to 3D as it was last seen: the same middle, as near. */
  set2D(on: boolean, animate = !lessMotion()): void {
    if (on === this.flat) return;
    const { target, dir, distance } = this.heading();
    // Turned to look straight down already, 3D would look no different from 2D.
    if (on) this.angle.copy(dir.y > 0.985 ? ANGLED : dir);
    this.setMode(on, animate);
    // No further off than 2D goes, or the next zoom, even out, would leap in to there.
    this.glideTo(target, on ? TOP_DOWN : this.angle, this.reach(distance), animate ? TURN_MS : 0);
  }

  toggle2D(): void {
    this.set2D(!this.flat);
  }

  private setMode(on: boolean, animate: boolean): void {
    if (on === this.flat) return;
    this.flat = on;
    this.glide = null;
    this.hold();
    const { turning } = this;
    const way = carryOn(this.turned, on ? 1 : 0, turning?.way, turning, TURN_MS);
    this.turning = { way, start: null, duration: TURN_MS, t: 0 };
    for (const fn of this.modeListeners) fn(on);
    if (!animate) this.turnTo(1);
  }

  /** Draws the desk this far (0 to 1) through its way to 2D or 3D. */
  private turnTo(t: number): void {
    if (!this.turning) return;
    const done = t >= 1;
    this.turned = THREE.MathUtils.clamp(glideAt(this.turning.way, t), 0, 1);
    if (done) this.turning = null;
    this.grounding?.tip(done ? 1 : this.towards(this.turned));
    for (const fn of this.turnListeners) fn(this.turned, done);
    this.syncProjection();
    this.invalidate();
  }

  /** Sets what the mouse can do to the camera, and in 2D holds it straight above with the back of the desk up. */
  private hold(): void {
    const c = this.controls;
    const held = this.flat && !this.tween;
    c.enableRotate = !this.flat;
    c.enableZoom = this.wheelZooms && !this.flat;
    c.mouseButtons = { ...c.mouseButtons, RIGHT: this.flat ? THREE.MOUSE.PAN : THREE.MOUSE.ROTATE };
    // On its way there it isn't above yet.
    c.minPolarAngle = held ? TOP_ANGLE : 0;
    c.maxPolarAngle = held ? TOP_ANGLE : LOWEST;
    c.minAzimuthAngle = held ? 0 : -Infinity;
    c.maxAzimuthAngle = held ? 0 : Infinity;
  }

  /**
   * Looks at the same spot from as far, in 3D, from the side `from` points to: from the edge of the desk, or from
   * straight above with the back of the desk up. 2D is seen from there already.
   */
  lookFromSide(from: THREE.Vector3): void {
    const above = from.y > 0.5;
    if (above && this.flat) return;
    const { target, distance } = this.heading();
    const dir = above ? TOP_DOWN : new THREE.Vector3().setFromSphericalCoords(1, LOWEST, Math.atan2(from.x, from.z));
    const animate = !lessMotion();
    this.setMode(false, animate);
    // Or what's left of a drag's own glide would take it on past there.
    this.stopGliding();
    this.glideTo(target, dir, distance, animate ? TURN_MS : 0);
  }

  /** Turns the camera round what it's looking at, by so many radians about the vertical and up or down. */
  turn(across: number, up: number): void {
    if (this.flat) return;
    this.tween = null;
    const { target, minPolarAngle, maxPolarAngle } = this.controls;
    const at = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(target));
    at.theta += across;
    at.phi = THREE.MathUtils.clamp(at.phi + up, minPolarAngle, maxPolarAngle);
    at.makeSafe();
    this.camera.position.setFromSpherical(at).add(target);
    this.controls.update();
  }

  /** Lets the board be seen at a spot that something stands in front of; null once nobody's pointing there. */
  peek(at: THREE.Vector3 | null): void {
    this.lens.look(at);
  }

  animateTo(pos: THREE.Vector3, target: THREE.Vector3, duration = 450): void {
    const around = (p: THREE.Vector3, of: THREE.Vector3): THREE.Spherical =>
      new THREE.Spherical().setFromVector3(p.clone().sub(of));
    const from = around(this.camera.position, this.controls.target);
    const to = around(pos, target);
    // The short way round.
    to.theta -= 2 * Math.PI * Math.round((to.theta - from.theta) / (2 * Math.PI));
    const was = this.tween;
    const places = (s: THREE.Spherical, { x, y, z }: THREE.Vector3): Ways<number> => ({
      radius: s.radius,
      phi: s.phi,
      theta: s.theta,
      x,
      y,
      z,
    });
    const [a, b] = [places(from, this.controls.target), places(to, target)];
    const ways = Object.fromEntries(
      WAYS.map((w) => [w, carryOn(a[w], b[w], was?.ways[w], was, duration)]),
    ) as Ways<Glide>;
    this.tween = { ways, to, toTarget: target.clone(), start: null, duration, t: 0 };
    this.hold();
    this.invalidate();
  }

  /** Renders continuously for `ms` while slowly orbiting, and reports the frame rate. */
  async measure(ms = 3000): Promise<{ fps: number; calls: number; triangles: number }> {
    this.continuous++;
    this.controls.autoRotate = true;
    this.controls.autoRotateSpeed = 2;
    const start = performance.now();
    let frames = 0;
    await new Promise<void>((resolve) => {
      const tick = (): void => {
        frames++;
        if (performance.now() - start < ms) requestAnimationFrame(tick);
        else resolve();
      };
      requestAnimationFrame(tick);
    });
    this.controls.autoRotate = false;
    this.continuous--;
    return {
      fps: Math.round((frames * 1000) / (performance.now() - start)),
      calls: this.stats.calls,
      triangles: this.stats.triangles,
    };
  }

  /** Set from start-up until the shaders are compiled (warmUp): nothing is drawn till then. */
  private held = false;

  /** Set while something over the desk is moving (the app's cards): nothing is drawn till it rests. */
  private hushed = false;

  /**
   * Stops drawing (the circuit still runs) while the app moves a card over the desk: drawn every frame
   * while a circuit runs, the desk left the phone too little to move the card smoothly.
   */
  hush(on: boolean): void {
    this.hushed = on;
    if (!on) this.invalidate();
  }

  /** Set while something covers the whole desk: nothing is drawn. */
  private resting = false;

  /** Stops drawing the desk (what's on screen stays) or starts again. */
  rest(on: boolean): void {
    if (this.resting === on) return;
    this.resting = on;
    if (!on) this.invalidate();
  }

  /**
   * Compiles every shader the scene needs, off the page's own thread where the browser can (as the
   * landing page does), then lets the desk be drawn. Compiling them on the first frame instead stalls
   * the whole browser, the loader's animation included.
   */
  async warmUp(): Promise<void> {
    try {
      await Promise.all([
        this.desk?.warmUp(this.scene),
        this.grounding?.warmUp(this.scene, this.camera),
        this.renderer.compileAsync(this.scene, this.camera),
      ]);
      meet(this.renderer);
    } catch {
      // They're compiled on the first frame instead.
    } finally {
      this.held = false;
      this.invalidate();
    }
  }

  /**
   * Compiles the shaders for things that aren't in the scene yet, lit as they would be there. Browsers do it
   * off the page's own thread, so the desk can be used meanwhile.
   */
  async precompile(things: THREE.Object3D): Promise<void> {
    try {
      await this.renderer.compileAsync(things, this.camera, this.scene);
      meet(this.renderer);
    } catch {
      // They're compiled when they're first drawn instead.
    }
  }

  private readonly frame = (now: number): void => {
    requestAnimationFrame(this.frame);
    if (this.held || this.hushed || this.resting) return;
    let moving = false;
    if (this.turning) {
      this.turnTo(advance(this.turning, now));
      moving = true;
    }
    if (this.tween) {
      const t = advance(this.tween, now);
      const { ways } = this.tween;
      const at = (w: (typeof WAYS)[number]): number => glideAt(ways[w], t);
      this.controls.target.set(at('x'), at('y'), at('z'));
      this.camera.position
        .setFromSphericalCoords(at('radius'), Math.max(TOP_ANGLE, at('phi')), at('theta'))
        .add(this.controls.target);
      if (t >= 1) {
        this.tween = null;
        this.hold();
      }
      moving = true;
    }
    if (this.glide) {
      const g = this.glide;
      const step = Math.abs(g.left) < 0.002 ? g.left : g.left * (1 - Math.exp(-Math.max(1, now - g.then) / GLIDE_MS));
      this.glide = step === g.left ? null : { at: g.at, left: g.left - step, then: now };
      this.scaleAbout(g.at, Math.exp(step));
      this.glided.push({ at: g.at, by: step });
      moving = true;
    }
    moving = this.controls.update() || moving;
    // Zooming a canvas with no size (a collapsed window) can leave the camera nowhere; start over.
    if (!Number.isFinite(this.camera.position.lengthSq()) || !Number.isFinite(this.controls.target.lengthSq())) {
      this.camera.position.set(0, 240, 170);
      this.controls.target.set(0, 8.5, 0);
      this.controls.update();
      moving = true;
    }
    if (this.lamp !== this.lampTo) {
      const step = Math.min(1, Math.max(0, now - this.lampAt) / LAMP_MS);
      this.lampAt = now;
      this.lamp += Math.sign(this.lampTo - this.lamp) * Math.min(step, Math.abs(this.lampTo - this.lamp));
      this.light();
    }
    if (this.setRatio()) this.dirty = true;
    // Soft shadows are painted a little each frame; the desk itself waits for the finished picture.
    if (this.grounding?.step(this.scene, { moving, wait: !!this.turning })) this.dirty = true;
    if (this.lens.step(now)) this.dirty = true;
    if (!moving && !this.dirty && this.continuous === 0) return;
    this.dirty = false;
    if (this.onSlow && this.maxRatio > 1) this.watchPace(now, moving);
    this.lastFrameAt = now;
    const from = performance.now();
    this.draw();
    this.stats.took = performance.now() - from;
    this.stats.calls = this.renderer.info.render.calls;
    this.stats.triangles = this.renderer.info.render.triangles;
    this.stats.lastRender = now;
    this.frames++;
    if (now - this.windowStart >= 500) {
      this.stats.fps = (this.frames * 1000) / (now - this.windowStart);
      this.frames = 0;
      this.windowStart = now;
    }
  };

  /** Low graphics draws one pixel per screen pixel at most (a phone's screen has two or three). */
  setLow(on: boolean): void {
    this.maxRatio = on ? 1 : 2;
    setHoleDepth(!on);
    this.grounding?.setQuality(GROUNDING[on ? 'low' : 'high']);
    if (this.setRatio()) this.resize();
    this.invalidate();
  }

  /** Draws as many pixels as this screen has and the graphics allow. Returns whether that changed anything. */
  private setRatio(): boolean {
    const ratio = Math.min(window.devicePixelRatio, this.maxRatio);
    if (Math.abs(this.renderer.getPixelRatio() - ratio) < 1e-3) return false;
    this.renderer.setPixelRatio(ratio);
    return true;
  }

  /**
   * Whether this graphics card keeps up. Only frames drawn one straight after another as the view moves
   * count, and not while shadows are being painted, which takes some of each frame for a moment.
   */
  private watchPace(now: number, moving: boolean): void {
    const gap = now - this.lastFrameAt;
    // Nor on the way between 2D and 3D: going to Low there would cut it short.
    if (!moving || gap > 250 || this.grounding?.busy || this.turning) return;
    this.pace.push(gap);
    if (this.pace.length < SLOW_FRAMES) return;
    const middle = this.pace.sort((a, b) => a - b)[SLOW_FRAMES >> 1];
    this.pace = [];
    if (middle < SLOW_MS) return;
    const tell = this.onSlow;
    this.onSlow = null;
    tell?.();
  }

  private resize(): void {
    const parent = this.canvas.parentElement!;
    const w = parent.clientWidth;
    const h = parent.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    // Straight away, as a canvas is blank once its size changes; but not while the loader covers it.
    if (!this.held) this.draw();
    this.invalidate();
  }

  private draw(): void {
    this.desk?.prepare(this.scene);
    this.grounding?.paintSpill();
    this.uploadScreens();
    if (this.loupe?.at) this.drawLoupe(this.loupe.canvas, this.loupe.at);
    this.lens.prepare(this.renderer, this.scene, this.camera);
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * Screens painted on canvases (an LCD's text, a meter's or a scope's display) change while a circuit
   * runs. Sent to the graphics card in the middle of a frame, on some phones (seen on an Android WebView)
   * that frame draws everything else a shade different from the next, so wires flicker as an LCD
   * types. Sent on their own just before the frame, every frame comes out the same. Likewise a picture that a
   * shader reads something from, which its material says is `sent`.
   */
  private uploadScreens(): void {
    this.scene.traverseVisible((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (!m || Array.isArray(m)) return;
      for (const t of [m.map, m.emissiveMap, m.userData.sent as THREE.Texture | undefined]) {
        if (!t || !((t as THREE.CanvasTexture).isCanvasTexture || t === m.userData.sent)) continue;
        const sent = this.renderer.properties.get(t) as { __version?: number };
        if (sent.__version !== t.version) this.renderer.initTexture(t);
      }
    });
  }

  /**
   * Draws the magnified spot into a corner of the canvas, copies it into the loupe, and leaves the
   * frame to draw over it: the copy has to be taken before the frame is shown.
   */
  private drawLoupe(target: HTMLCanvasElement, at: Point): void {
    const r = this.canvas.getBoundingClientRect();
    const w = r.width;
    const h = r.height;
    if (!w || !h) return;
    const size = LOUPE.size;
    const zoom = THREE.MathUtils.clamp((LOUPE_HOLES_APART * this.mmPerPixel()) / PITCH, LOUPE.zoom, LOUPE_MOST);
    const cam = this.camera.clone();
    cam.setViewOffset(
      w * zoom,
      h * zoom,
      (at.x - r.left) * zoom - size / 2,
      (at.y - r.top) * zoom - size / 2,
      size,
      size,
    );
    const g = this.renderer;
    const viewport = g.getViewport(new THREE.Vector4());
    g.setViewport(0, 0, size, size);
    g.setScissor(0, 0, size, size);
    g.setScissorTest(true);
    g.render(this.scene, cam);
    g.setScissorTest(false);
    g.setViewport(viewport);
    const ratio = g.getPixelRatio();
    const px = Math.round(size * ratio);
    // Both: a new canvas is 300 × 150, and at 2× the width is already right.
    if (target.width !== px || target.height !== px) {
      target.width = px;
      target.height = px;
    }
    // The viewport's origin is the canvas's bottom-left corner.
    target.getContext('2d')!.drawImage(this.canvas, 0, this.canvas.height - px, px, px, 0, 0, px, px);
  }
}
