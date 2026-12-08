/** Circuit time with four digits whatever it is (9.999 s, 99.99 s, 999.9 s), so the clock keeps one width. */
export function formatClock(t: number): string {
  return `${t < 10 ? t.toFixed(3) : t < 100 ? t.toFixed(2) : t < 1000 ? t.toFixed(1) : Math.round(t)} s`;
}
