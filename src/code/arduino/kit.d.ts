// The compiler's three programs, as Emscripten wraps them (native/avr).
declare module '*.mjs' {
  const make: (options: object) => Promise<import('./toolchain').Tool>;
  export default make;
}
