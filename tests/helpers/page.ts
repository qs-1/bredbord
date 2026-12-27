// Enough of a page for labels and screens to be drawn on, for a test that builds the desk without a browser: what's
// drawn isn't looked at.

/** Takes anything that's done to it, and is nothing much. */
export const pen: unknown = new Proxy(() => pen, {
  get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : k === 'data' ? new Uint8ClampedArray(4) : pen),
  set: () => true,
});

export function usePage(): void {
  Object.assign(globalThis, {
    document: { documentElement: {}, createElement: () => ({ width: 1, height: 1, style: {}, getContext: () => pen }) },
    getComputedStyle: () => ({ getPropertyValue: () => 'sans-serif' }),
  });
}
