// How each module looks, by the part's id, and putting it on the desk. What a module is made of is in kit.ts.

import * as THREE from 'three';
import { BOARD_HEIGHT as H } from '../../engine/breadboard';
import type { Id } from '../../engine/circuit';
import type { ModuleDef } from '../../engine/parts';
import type { Piece } from '../batcher';
import { owned } from '../geometry';
import { setSpillLights, type SpillLight } from '../grounding';
import { boxObstacle, type Obstacle } from '../routing';
import { cached, centroid, placement } from '../solids';
import { BATTERY_2AA, BATTERY_4AA, BATTERY_9V, BATTERY_COIN } from './battery';
import { BME280 } from './bme280';
import { CRYSTAL, OSCILLATOR } from './crystal';
import { ACTIVE_BUZZER, PASSIVE_BUZZER } from './buzzer';
import { SPEAKER } from './speaker';
import { DHT11, DHT22 } from './dht';
import { DS3231 } from './ds3231';
import { HCSR04 } from './hcsr04';
import { IR_REMOTE } from './ir';
import { JOYSTICK } from './joystick';
import { KEYPAD } from './keypad';
import type { Going, LensLed, Lie, Live, ModuleModel, Room, Shape } from './kit';
import { LCD_1602_I2C } from './lcd-1602-i2c';
import { MATRIX } from './max7219';
import { MPU6050 } from './mpu6050';
import { DC_MOTOR } from './motor';
import { ENCODER } from './encoder';
import { FOUR_DIGITS } from './four-digits';
import { OLED } from './oled';
import { PHOTORESISTOR } from './photoresistor';
import { PIR } from './pir';
import { PIXEL_PANEL, PIXEL_RING, PIXEL_STICK, PIXEL_STRIP } from './pixels';
import { RELAY } from './relay';
import { RGB_LED } from './rgb-led';
import { SERVO } from './servo';
import { SOIL_SENSOR } from './soil-sensor';
import { STEPPER } from './stepper';
import { THERMISTOR } from './thermistor';
import { TILT_SWITCH } from './tilt-switch';
import { to220 } from './to220';
import { to92 } from './to92';
import { CLOCK_DISPLAY } from './tm1637';
import { USB_SERIAL } from './usb-serial';
import { RFID } from './rfid';
import { SOUND_SENSOR } from './sound-sensor';
import { WATER_SENSOR } from './water-sensor';

export const MODULE_VIEWS: Readonly<Record<string, ModuleModel>> = {
  'oled-ssd1306': OLED,
  'lcd-1602-i2c': LCD_1602_I2C,
  'sensor-mpu6050': MPU6050,
  'sensor-bme280': BME280,
  'sensor-ds3231': DS3231,
  'sensor-hcsr04': HCSR04,
  'sensor-dht22': DHT22,
  'sensor-dht11': DHT11,
  'sensor-ds18b20': to92('18B20', '2034C4', '+817AB'),
  'sensor-tmp36': to92('TMP36', 'GT9Z', '#2218'),
  'sensor-lm35': to92('LM35', 'DZ', '35A9'),
  'sensor-thermistor': THERMISTOR,
  'sensor-light': PHOTORESISTOR,
  'sensor-pir': PIR,
  'sensor-sound': SOUND_SENSOR,
  'rfid-rc522': RFID,
  'sensor-water': WATER_SENSOR,
  'sensor-soil': SOIL_SENSOR,
  'tilt-switch': TILT_SWITCH,
  IRLZ44N: to220('IRLZ44N'),
  L7805: to220('L7805'),
  LD1117V33: to220('LD1117', 'V33'),
  'servo-sg90': SERVO,
  'battery-9v': BATTERY_9V,
  'battery-2aa': BATTERY_2AA,
  'battery-4aa': BATTERY_4AA,
  'battery-coin': BATTERY_COIN,
  'motor-dc': DC_MOTOR,
  'stepper-28byj48': STEPPER,
  'relay-5v': RELAY,
  'buzzer-active': ACTIVE_BUZZER,
  'buzzer-passive': PASSIVE_BUZZER,
  'speaker-8ohm': SPEAKER,
  'pixels-ws2812-8': PIXEL_STICK,
  'pixels-ws2812-16': PIXEL_RING,
  'pixels-ws2812-64': PIXEL_PANEL,
  'pixels-ws2812-30': PIXEL_STRIP,
  'rgb-led': RGB_LED,
  'rgb-led-ca': RGB_LED,
  'digits-4-cc': FOUR_DIGITS,
  'digits-4-ca': FOUR_DIGITS,
  'matrix-max7219': MATRIX,
  tm1637: CLOCK_DISPLAY,
  'keypad-4x4': KEYPAD,
  'joystick-ky023': JOYSTICK,
  'encoder-ky040': ENCODER,
  'sensor-ir': IR_REMOTE,
  oscillator: OSCILLATOR,
  crystal: CRYSTAL,
  'usb-serial': USB_SERIAL,
};

/** Off row a of a full breadboard, for one beside the board whose board isn't known. */
const USUAL_FACING = 13.3;

function lieOf(pins: readonly THREE.Vector3[], facing = USUAL_FACING): Lie {
  const [first, last] = [pins[0], pins[pins.length - 1]];
  const rail = Math.abs(last.x - first.x) < 0.1;
  return {
    out: Math.round(Math.abs(facing) * 10) / 10,
    crossed: (rail ? last.z - first.z : last.x - first.x) * facing < 0,
    ...(rail && { rail }),
  };
}

/** What it's drawn as: one that lies behind the board can have a look of its own there. */
export const lookOf = (def: ModuleDef, facing = USUAL_FACING): ModuleModel => {
  const look = MODULE_VIEWS[def.id];
  return (facing < 0 && look.far) || look;
};

/** The frame its shapes are drawn in, which for one beside the board is on the desk at the board's edge. */
function framed(def: ModuleDef, pins: readonly THREE.Vector3[], facing?: number): THREE.Matrix4 {
  const matrix = standing(def, pins, facing);
  return MODULE_VIEWS[def.id].lead
    ? matrix.multiply(new THREE.Matrix4().makeTranslation(0, -H, lieOf(pins, facing).out))
    : matrix;
}

/**
 * Where it stands: its first pin to its left along the row. One across the channel stands with its middle over it,
 * its first pins along the front.
 */
function standing(def: ModuleDef, pins: readonly THREE.Vector3[], facing = USUAL_FACING): THREE.Matrix4 {
  const { across } = def;
  if (MODULE_VIEWS[def.id].lead) {
    const { x, z } = centroid(pins);
    return new THREE.Matrix4().makeRotationY(facing < 0 ? Math.PI : 0).setPosition(x, H, z);
  }
  const front = across ? pins[across.legs.filter((leg) => leg <= across.pins / 2).length - 1] : pins[pins.length - 1];
  // Half way between its ends: a relay has more legs towards one of them than the other.
  const middle = new THREE.Box3().setFromPoints([...pins]).getCenter(new THREE.Vector3());
  return placement(pins[0], front, middle);
}

/** The control of a module that a ray meets first, by name, or null. */
export function moduleControlAt(
  def: ModuleDef,
  pins: readonly THREE.Vector3[],
  ray: THREE.Ray,
  facing?: number,
  around: Readonly<Record<string, number>> = {},
): string | null {
  const { controls } = lookOf(def, facing);
  if (!controls) return null;
  const local = ray.clone().applyMatrix4(framed(def, pins, facing).invert());
  let [name, near]: [string | null, number] = [null, Infinity];
  const at = new THREE.Vector3();
  for (const { name: control, room, sets } of controls) {
    if (sets && around[sets.key] === sets.to) continue;
    const box = new THREE.Box3(
      new THREE.Vector3(room.x0, room.bottom ?? 0, room.z0),
      new THREE.Vector3(room.x1, room.top, room.z1),
    );
    const far = local.intersectBox(box, at)?.distanceTo(local.origin) ?? Infinity;
    if (far < near) [name, near] = [control, far];
  }
  return name;
}

/** What a click on one of its controls sets round it, for one that isn't pressed. */
export function controlSets(def: ModuleDef, name: string): Record<string, number> | null {
  const sets = MODULE_VIEWS[def.id].controls?.find((c) => c.name === name)?.sets;
  return sets ? { [sets.key]: sets.to } : null;
}

export function modulePieces(
  def: ModuleDef,
  pins: readonly THREE.Vector3[],
  facing?: number,
  value = def.speed?.usual ?? 0,
): Piece[] {
  const look = lookOf(def, facing);
  const { shapes, lead, marked } = look;
  const id = look === MODULE_VIEWS[def.id] ? def.id : `${def.id}-far`;
  const pieces = (of: readonly Shape[], matrix: THREE.Matrix4, which = ''): Piece[] =>
    of.map(({ name, geometry, material }) => {
      const key = `${id}-${name}${which}`;
      return {
        key,
        geometry: cached(key, geometry),
        material: typeof material === 'function' ? material() : material,
        matrix,
      };
    });
  const own = pieces(shapes, framed(def, pins, facing));
  if (marked) own.push(...pieces(marked(value), framed(def, pins, facing), `-${value}`));
  if (!lead) return own;
  const lie = lieOf(pins, facing);
  return [
    ...own,
    ...pieces(
      lead.shapes(lie),
      standing(def, pins, facing),
      `-${lie.out}${lie.crossed ? '-x' : ''}${lie.rail ? '-r' : ''}`,
    ),
  ];
}

/** What turns on one, at rest, for the preview of one that isn't on the desk yet. */
export function moduleAtRest(def: ModuleDef, pins: readonly THREE.Vector3[], facing?: number): THREE.Object3D | null {
  const { lead, live, solid } = lookOf(def, facing);
  if (!live || !(lead || solid)) return null;
  const still = live();
  still.update({ state: null, around: {}, lights: [], pressed: new Set() });
  const { object } = still;
  object.traverse((o) => o instanceof THREE.Mesh && owned(o.geometry));
  const frame = new THREE.Group().add(object);
  frame.applyMatrix4(framed(def, pins, facing));
  return frame;
}

export function moduleObstacles(def: ModuleDef, pins: readonly THREE.Vector3[], facing?: number): Obstacle[] {
  const { rooms, lead } = lookOf(def, facing);
  const box = new THREE.Box3();
  const solid = (of: readonly Room[], matrix: THREE.Matrix4): Obstacle[] =>
    of.map(({ x0, x1, z0, z1, top, bottom = 0 }) => {
      box.min.set(x0, bottom, z0);
      box.max.set(x1, top, z1);
      const { min, max } = box.applyMatrix4(matrix);
      return boxObstacle(min.x, max.x, min.z, max.z, max.y, min.y);
    });
  return [...solid(rooms, framed(def, pins, facing)), ...(lead ? solid(lead.rooms, standing(def, pins, facing)) : [])];
}

export interface ModuleItem extends Going {
  id: Id;
  def: string;
  /** Where it stands on the desk. */
  matrix: THREE.Matrix4;
}

/** What moves and lights up on the modules on the desk. */
export class ModuleViews {
  readonly group = new THREE.Group();
  private readonly views = new Map<Id, { look: ModuleModel; live: Live; frame: THREE.Group }>();

  /** Brings them all up to date. `changed` if anything looks different, `shades` if its shadow is to be painted again too. */
  update(items: readonly ModuleItem[]): { changed: boolean; shades: boolean } {
    let changed = false;
    let shades = false;
    // Whether the light they throw is to be worked out again: not for a motor turning in the dark.
    let relit = false;
    const seen = new Set<Id>();
    for (const item of items) {
      const near = MODULE_VIEWS[item.def];
      // One that lies behind the board stands in a frame turned half round.
      const look = item.matrix.elements[0] < 0 && near?.far ? near.far : near;
      if (!look?.live) continue;
      seen.add(item.id);
      let view = this.views.get(item.id);
      if (view && view.look !== look) {
        this.drop(item.id);
        view = undefined;
      }
      if (!view) {
        const frame = new THREE.Group();
        frame.matrixAutoUpdate = false;
        view = { look, live: look.live(), frame };
        frame.add(view.live.object);
        this.group.add(frame);
        this.views.set(item.id, view);
        changed = relit = shades = true;
      }
      if (!view.frame.matrix.equals(item.matrix)) {
        view.frame.matrix.copy(item.matrix);
        view.frame.matrixWorldNeedsUpdate = true;
        changed = relit = shades = true;
      }
      const now = view.live.update(item);
      if (now) {
        changed = true;
        if (view.live.lights) relit = true;
        if (now === 'moved') shades = true;
      }
    }
    for (const id of this.views.keys())
      if (!seen.has(id)) {
        this.drop(id);
        changed = relit = shades = true;
      }
    if (relit) setSpillLights(this.lights(), 'modules');
    return { changed, shades };
  }

  /** The LEDs with a lens on module `id`, as they were when it was last brought up to date. */
  leds(id: Id): readonly LensLed[] {
    return this.views.get(id)?.live.leds?.() ?? [];
  }

  private lights(): SpillLight[] {
    return [...this.views.values()].flatMap(({ live, frame }) =>
      (live.lights?.() ?? []).map((light) => ({ ...light, at: light.at.clone().applyMatrix4(frame.matrix) })),
    );
  }

  private drop(id: Id): void {
    const view = this.views.get(id)!;
    this.group.remove(view.frame);
    view.live.dispose();
    this.views.delete(id);
  }
}
