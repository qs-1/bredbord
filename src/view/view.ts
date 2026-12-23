// Renderer, camera, lighting and the desk. Renders only when something changed, so an idle
// workbench costs no GPU time on a laptop.

import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Desk } from './desk';
import { FlatCamera } from './flat-camera';
import { Grounding, GROUNDING, groundUniforms } from './grounding';
import { holeFlat, setHoleDepth } from './holes';
import { BOARD_LAYER, Lens } from './lens';
import { LIGHT_DIRECTION, type Theme } from './materials';
import { disposeStudio, studio } from './studio';
import { setMaxAnisotropy } from './textures';

const ANGLED = new THREE.Vector3(0, 0.82, 0.57).normalize();
const TOP_DOWN = new THREE.Vector3(0, 1, 0.002).normalize();

/** How much of the uncovered canvas a fitted box may span, across and up: a margin of 6% on each side. */
const FIT_FILL = 0.88;

/**
 * Looking down, the view loses its perspective: flat from this close to straight down (the cosine of
 * the tilt from vertical, here 4°), with full perspective back by FLAT_FROM (18°), so tilting out of
 * the top view brings the perspective back gradually and the top view itself has none.
 */
const FLAT_AT = Math.cos(THREE.MathUtils.degToRad(4));
const FLAT_FROM = Math.cos(THREE.MathUtils.degToRad(18));

const SCENE_THEMES: Record<
  Theme,
  { background: number; sky: number; ground: number; hemi: number; env: number; key: number }
> = {
  // Mostly one strong light from above, little fill: shapes get shading and shadows, and lit LEDs
  // and segments stand out against a scene that isn't evenly bright all over.
  light: { background: 0xe9e7e1, sky: 0xffffff, ground: 0xcfcac0, hemi: 0.1, env: 0.56, key: 1.62 },
  dark: { background: 0x132a24, sky: 0xeeeeee, ground: 0x12201c, hemi: 0.28, env: 0.34, key: 1.85 },
};

/**
 * The room with the desk lamp off: enough light left to see the parts by, so what's lit on the board is
 * what lights it. How much of each light stays, and how much further the LEDs' own light goes.
 */
const LAMP_OFF = { background: 0x353230, hemi: 0.35, env: 0.17, key: 0.06, spill: 1.9 };
const LAMP_MS = 520;
/** How far off the lamp is for its shadows, mm: its light comes in all one way, so it only has to be clear of everything. */
const LAMP_FAR = 800;

/**
 * While the camera moves, a scene too big for the graphics to keep up with is drawn at a lower
 * resolution, down to this fraction of the full one; the frame after it stops is sharp again.
 */
const MIN_MOTION_SCALE = 0.55;
/** How long after the camera's last move it counts as still. */
const STILL_MS = 350;
/** Moving frames timed before the view is called slow, and how long the middle one of them has to take, ms. */
const SLOW_FRAMES = 50;
const SLOW_MS = 42;
/** Frames timed before deciding whether to draw moving frames coarser or finer. */
const TIMED_FRAMES = 10;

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

/** The magnifier shown over a finger: its width in CSS pixels, how much it magnifies, and how far above the finger it sits. */
/** Fingers closer than this many pixels are taken as this far apart, so a wobble doesn't zoom a long way. */
const MIN_SPAN = 60;

const LOUPE = { size: 150, zoom: 1.7, lift: 124 };

interface Tween {
  /** Where the camera is from what it looks at: it goes round it, not through it. */
  from: THREE.Spherical;
  to: THREE.Spherical;
  fromTarget: THREE.Vector3;
  toTarget: THREE.Vector3;
  start: number;
  duration: number;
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
  private theme: Theme = 'light';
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
  /** Whether the camera's moves may be drawn coarser when frames are slow (an experimental setting). */
  lowResWhileMoving = false;
  /** Fraction of the full resolution drawn while the camera moves, learnt from how long frames take. */
  private motionScale = 1;
  /** The most pixels drawn per screen pixel: 2 on High, 1 on Low. */
  private maxRatio = 2;
  private lastMove = -Infinity;
  private lastFrameAt = 0;
  private timed: number[] = [];
  private pace: number[] = [];
  /** Called once if the view can't keep up while it moves on High. */
  onSlow: (() => void) | null = null;
  /** No going finer again before this, after having to go coarser. */
  private holdScaleUntil = 0;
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
    setMaxAnisotropy(r.capabilities.getMaxAnisotropy());

    const s = this.scene;
    if (!transparent) s.background = this.background;
    s.fog = new THREE.Fog(this.background, 1500, 4500);
    this.bakeEnvironment();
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
    this.setTheme('light');

    const c = (this.controls = new OrbitControls(this.camera, canvas));
    c.enableDamping = true;
    c.dampingFactor = 0.14;
    c.zoomToCursor = true;
    c.screenSpacePanning = false;
    c.minDistance = 25;
    c.maxDistance = 2500;
    c.maxPolarAngle = Math.PI * 0.46;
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
      this.syncProjection();
      this.lastMove = performance.now();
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

  setTheme(theme: Theme): void {
    this.theme = theme;
    this.hemi.color.setHex(SCENE_THEMES[theme].sky);
    this.hemi.groundColor.setHex(SCENE_THEMES[theme].ground);
    this.desk?.setTheme(theme);
    this.light();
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
    if (now || matchMedia('(prefers-reduced-motion: reduce)').matches) this.lamp = this.lampTo;
    this.light();
    for (const fn of this.lampListeners) fn(on);
  }

  /** Sets every light in the scene for how far on the lamp is. */
  private light(): void {
    const t = SCENE_THEMES[this.theme];
    // Light is added up in even steps but seen in ratios, so the fade is squared to look steady.
    const k = this.lamp * this.lamp;
    const at = (off: number): number => off + (1 - off) * k;
    this.background.setHex(LAMP_OFF.background).lerp(new THREE.Color(t.background), k);
    (this.scene.fog as THREE.Fog).color.copy(this.background);
    this.hemi.intensity = t.hemi * at(LAMP_OFF.hemi);
    this.key.intensity = t.key * at(LAMP_OFF.key);
    this.scene.environmentIntensity = t.env * at(LAMP_OFF.env);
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
    // Pictures are taken at full detail even on Low graphics, then the view goes back to how it was.
    const ratio = this.renderer.getPixelRatio();
    const full = Math.min(window.devicePixelRatio, 2);
    if (ratio < full) this.renderer.setPixelRatio(full);
    this.grounding?.step(this.scene, true);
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

  /** A small JPEG of the middle of the view (480 by 360), as a circuit's picture. */
  picture(): string {
    const from = this.snapshot();
    const w = 480;
    const h = 360;
    const out = document.createElement('canvas');
    out.width = w;
    out.height = h;
    const scale = Math.max(w / from.width, h / from.height);
    const sw = w / scale;
    const sh = h / scale;
    out.getContext('2d')!.drawImage(from, (from.width - sw) / 2, (from.height - sh) / 2, sw, sh, 0, 0, w, h);
    return out.toDataURL('image/jpeg', 0.8);
  }

  /**
   * The same picture, but of `box` (the boards) seen from straight above and as large as fits, whatever
   * the camera is looking at. The camera goes back to where it was, and nothing else hears of the move.
   */
  pictureAbove(box: THREE.Box3): string {
    if (box.isEmpty()) return this.picture();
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
      this.fit(box, false, true);
      return this.picture();
    } finally {
      this.framing = false;
      this.lamp = lamp;
      this.light();
      this.camera.position.copy(position);
      this.controls.target.copy(target);
      this.controls.update();
      this.capturing = false;
      this.tween = tween;
      this.invalidate();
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

  /** The scroll wheel zooms, unless something under the cursor wants it (a knob to turn). */
  setWheelZooms(on: boolean): void {
    this.controls.enableZoom = on;
  }

  /**
   * Two fingers moved from `from` to `to` (client pixels): the view pans with their midpoint, zooms by
   * how far apart they've gone, and turns about the vertical by how much they've twisted, all around
   * the spot under the fingers, so it stays under them. `twist` false leaves the turn out.
   */
  touchMove(from: readonly [Point, Point], to: readonly [Point, Point], twist: boolean): void {
    const mid = (p: readonly [Point, Point]): Point => ({ x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 });
    const span = (p: readonly [Point, Point]): number => Math.hypot(p[1].x - p[0].x, p[1].y - p[0].y);
    const angle = (p: readonly [Point, Point]): number => Math.atan2(p[1].y - p[0].y, p[1].x - p[0].x);
    const m0 = mid(from);
    const m1 = mid(to);
    const c = this.controls;
    const cam = this.camera;
    // Pan as a one-finger drag does: by the midpoint's move, at the scale of what the camera looks at.
    // (Following the exact spot under the fingers throws the view about when it's near the horizon.)
    const distance = cam.position.distanceTo(c.target);
    const perPixel = (2 * distance * Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2)) / (this.canvas.clientHeight || 1);
    const right = new THREE.Vector3().setFromMatrixColumn(cam.matrix, 0);
    right.y = 0;
    right.normalize();
    const ahead = new THREE.Vector3().crossVectors(cam.up, right).normalize();
    const shift = right.multiplyScalar(-(m1.x - m0.x) * perPixel).addScaledVector(ahead, (m1.y - m0.y) * perPixel);
    cam.position.add(shift);
    c.target.add(shift);
    cam.updateMatrixWorld();
    // Zoom and twist round the spot between the fingers, kept near what the camera looks at.
    const pivot = this.groundPoint(m1) ?? c.target.clone();
    const reach = pivot.distanceTo(c.target);
    if (reach > distance * 0.6) pivot.lerp(c.target, 1 - (distance * 0.6) / reach);
    const want = THREE.MathUtils.clamp(
      distance / (Math.max(MIN_SPAN, span(to)) / Math.max(MIN_SPAN, span(from))),
      c.minDistance,
      c.maxDistance,
    );
    const k = want / distance;
    cam.position.sub(pivot).multiplyScalar(k).add(pivot);
    c.target.sub(pivot).multiplyScalar(k).add(pivot);
    if (twist) {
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
    const flat = THREE.MathUtils.smoothstep(offset.y / distance, FLAT_FROM, FLAT_AT);
    const nearMoved = Math.abs(near - cam.near) > 0.5;
    // A flat view's size on screen goes with `focus`, so it follows every zoom exactly.
    const focusMoved = flat > 0 && cam.focus !== distance;
    if (!nearMoved && !focusMoved && flat === cam.flat) return;
    if (nearMoved) cam.near = near;
    cam.flat = flat;
    holeFlat.value = flat;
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
    const r = this.canvas.getBoundingClientRect();
    const half = LOUPE.size / 2;
    // Above the finger; beside it when that would go off the top.
    let x = at.x;
    let y = at.y - LOUPE.lift;
    if (y - half < r.top) {
      y = at.y;
      x = at.x + (at.x + LOUPE.lift + half > r.right ? -LOUPE.lift : LOUPE.lift);
    }
    Object.assign(this.loupe.canvas.style, { left: `${x - half}px`, top: `${y - half}px` });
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
  fit(box: THREE.Box3, animate = true, top = this.isTopView()): void {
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

  /** The shape of the part of the canvas not behind a panel or the dock, and how much is hidden. */
  private visibleArea(): { aspect: number; covered: number; below: number; visible: number } {
    const w = this.canvas.clientWidth || 1;
    const h = this.canvas.clientHeight || 1;
    // A picture keeps the 4:3 middle of the canvas (see `picture`), whatever panels the app has up.
    if (this.framing) return { aspect: 4 / 3, covered: 0, below: 0, visible: Math.min(1, (w * 3) / 4 / h) };
    const covered = THREE.MathUtils.clamp(this.coveredRight(), 0, w / 2);
    const below = THREE.MathUtils.clamp(this.coveredBottom(), 0, h / 2);
    return { aspect: (w - covered) / (h - below), covered, below, visible: (h - below) / h };
  }

  /**
   * Puts the camera `distance` from `center` in direction `dir`, then slides it sideways so that
   * `center` lands in the middle of the visible part of the canvas rather than behind a panel.
   */
  private lookFrom(center: THREE.Vector3, dir: THREE.Vector3, distance: number, animate: boolean): void {
    const { covered, below } = this.visibleArea();
    const perPixel =
      (2 * distance * Math.tan(THREE.MathUtils.degToRad(this.camera.fov) / 2)) / (this.canvas.clientHeight || 1);
    const right = new THREE.Vector3(0, 1, 0).cross(dir);
    const target = center.clone();
    if (right.lengthSq() > 1e-12) {
      right.normalize();
      target.addScaledVector(right, (covered / 2) * perPixel);
      // Up the screen: the middle of what's left above the dock.
      target.addScaledVector(dir.clone().cross(right).normalize(), -(below / 2) * perPixel);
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

  /** Moves the camera towards (factor < 1) or away from (factor > 1) what it's looking at. */
  zoom(factor: number): void {
    const target = this.controls.target.clone();
    const offset = this.camera.position.clone().sub(target);
    const distance = THREE.MathUtils.clamp(
      offset.length() * factor,
      this.controls.minDistance,
      this.controls.maxDistance,
    );
    this.animateTo(target.clone().addScaledVector(offset.normalize(), distance), target, 220);
  }

  isTopView(): boolean {
    return this.camera.position.clone().sub(this.controls.target).normalize().y > 0.985;
  }

  setTopView(on: boolean): void {
    if (on === this.isTopView()) return;
    const target = this.controls.target.clone();
    const distance = this.camera.position.distanceTo(target);
    this.animateTo(target.clone().addScaledVector(on ? TOP_DOWN : ANGLED, distance), target);
  }

  toggleTopView(): void {
    this.setTopView(!this.isTopView());
  }

  /** Looks at the same spot from as far, from the side `from` points to: from the edge of the desk, or from above. */
  lookFromSide(from: THREE.Vector3): void {
    if (from.y > 0.5) return this.setTopView(true);
    const { target, maxPolarAngle } = this.controls;
    const distance = this.camera.position.distanceTo(target);
    const dir = new THREE.Vector3().setFromSphericalCoords(1, maxPolarAngle, Math.atan2(from.x, from.z));
    this.animateTo(target.clone().addScaledVector(dir, distance), target);
  }

  /** Turns the camera round what it's looking at, by so many radians about the vertical and up or down. */
  turn(across: number, up: number): void {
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
    this.tween = {
      from,
      to,
      fromTarget: this.controls.target.clone(),
      toTarget: target.clone(),
      start: performance.now(),
      duration,
    };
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
      await this.renderer.compileAsync(this.scene, this.camera);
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
    } catch {
      // They're compiled when they're first drawn instead.
    }
  }

  private readonly frame = (now: number): void => {
    requestAnimationFrame(this.frame);
    if (this.held || this.hushed || this.resting) return;
    let moving = false;
    if (this.tween) {
      const tw = this.tween;
      const t = Math.min(1, (now - tw.start) / tw.duration);
      const k = t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2;
      const between = (key: 'radius' | 'phi' | 'theta'): number => THREE.MathUtils.lerp(tw.from[key], tw.to[key], k);
      this.controls.target.lerpVectors(tw.fromTarget, tw.toTarget, k);
      this.camera.position
        .setFromSphericalCoords(between('radius'), between('phi'), between('theta'))
        .add(this.controls.target);
      if (t >= 1) this.tween = null;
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
    if (moving) this.lastMove = now;
    if (this.lamp !== this.lampTo) {
      const step = Math.min(1, Math.max(0, now - this.lampAt) / LAMP_MS);
      this.lampAt = now;
      this.lamp += Math.sign(this.lampTo - this.lamp) * Math.min(step, Math.abs(this.lampTo - this.lamp));
      this.light();
    }
    const inMotion = this.lowResWhileMoving && now - this.lastMove < STILL_MS;
    if (this.setScale(inMotion ? this.motionScale : 1)) this.dirty = true;
    // Soft shadows are painted a little each frame; the desk itself waits for the finished picture.
    if (this.grounding?.step(this.scene, false, moving)) this.dirty = true;
    if (this.lens.step(now)) this.dirty = true;
    if (!moving && !this.dirty && this.continuous === 0) return;
    this.dirty = false;
    if (inMotion) this.timeMovingFrame(now);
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
    if (this.setScale(1)) this.resize();
    this.invalidate();
  }

  /** Draws at `scale` of the full resolution from now on. Returns whether that changed anything. */
  private setScale(scale: number): boolean {
    const ratio = Math.min(window.devicePixelRatio, this.maxRatio) * scale;
    if (Math.abs(this.renderer.getPixelRatio() - ratio) < 1e-3) return false;
    this.renderer.setPixelRatio(ratio);
    return true;
  }

  /**
   * Times frames drawn one after another while the camera moves. When they're slower than the
   * screen can show, later moving frames are drawn coarser; when there's room, finer again.
   */
  private timeMovingFrame(now: number): void {
    const gap = now - this.lastFrameAt;
    // A pause in between (nothing changed for a while) says nothing about how long a frame takes.
    if (gap > 100) return;
    this.timed.push(gap);
    if (this.timed.length < TIMED_FRAMES) return;
    const average = this.timed.reduce((a, b) => a + b, 0) / this.timed.length;
    this.timed = [];
    if (average > 26 && this.motionScale > MIN_MOTION_SCALE) {
      this.motionScale = Math.max(MIN_MOTION_SCALE, this.motionScale * 0.85);
      this.holdScaleUntil = now + 3000;
    } else if (average < 18 && this.motionScale < 1 && now > this.holdScaleUntil) {
      this.motionScale = Math.min(1, this.motionScale / 0.85);
    }
  }

  /**
   * Whether this graphics card keeps up. Only frames drawn one straight after another as the view moves
   * count, and not while shadows are being painted, which takes some of each frame for a moment.
   */
  private watchPace(now: number, moving: boolean): void {
    const gap = now - this.lastFrameAt;
    if (!moving || gap > 250 || this.grounding?.busy) return;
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
   * types. Sent on their own just before the frame, every frame comes out the same.
   */
  private uploadScreens(): void {
    this.scene.traverseVisible((o) => {
      const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
      if (!m || Array.isArray(m)) return;
      for (const t of [m.map, m.emissiveMap]) {
        if (!t || !(t as THREE.CanvasTexture).isCanvasTexture) continue;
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
    const zoom = LOUPE.zoom;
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
