// The page's own button beside each `<select>` (menus.ts makes them), for whoever sets a select by script. On its own
// as menus.ts needs a page as soon as it's loaded, and a card's pieces are used where there's none.

/** What a select shows. */
export const ddText = (s: HTMLSelectElement): string => s.options[s.selectedIndex]?.text ?? '';
export const dropdowns = new WeakMap<HTMLSelectElement, HTMLButtonElement>();

/** Shows a select's current choice on its button (after it was set by script). */
export function syncSelect(s: HTMLSelectElement): void {
  const b = dropdowns.get(s);
  const v = b?.querySelector('.v');
  if (v) v.textContent = ddText(s);
}
