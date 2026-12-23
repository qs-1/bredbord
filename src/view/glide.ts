// How the camera and what's on the desk get from one place to another: gently off, gently to rest. One that changes
// its mind halfway (T pressed twice) sets off the other way at the speed it had, so it swings round and never jerks.

/** A number on its way somewhere. `speed` is how fast it was going when it set off, per whole glide. */
export interface Glide {
  readonly from: number;
  readonly to: number;
  readonly speed: number;
}

/** Where it is, `t` (0 to 1) of the way through its time. */
export const glideAt = ({ from, to, speed }: Glide, t: number): number =>
  from + (to - from) * t * t * (3 - 2 * t) + speed * t * (1 - t) ** 2;

/** How fast it's going there, per whole glide. */
export const glideSpeed = ({ from, to, speed }: Glide, t: number): number =>
  (to - from) * 6 * t * (1 - t) + speed * (1 - t) * (1 - 3 * t);
