// A circuit's picture as a file: how large it is, and what kind.

/** The size of a circuit's picture. */
export const PICTURE = { width: 1200, height: 900 } as const;

/** The most an account takes, in bytes: the limit of the pictures bucket (supabase/migrations). */
export const MOST_BYTES = 262_144;

/** Tried in turn until the picture is small enough. The first is nearly always enough. */
const QUALITIES = [0.8, 0.65, 0.5, 0.3];

/** How many bytes a data URL holds. */
const bytesOf = (url: string): number => Math.floor(((url.length - url.indexOf(',') - 1) * 3) / 4);

/** Whether this browser makes WebP: Safari doesn't, and gives a PNG in its place, several times as large. */
let webp: boolean | undefined;
function makesWebp(): boolean {
  if (webp === undefined) {
    const one = document.createElement('canvas');
    one.width = one.height = 1;
    webp = one.toDataURL('image/webp').startsWith('data:image/webp');
  }
  return webp;
}

/** What's on a canvas as a data URL: WebP, or JPEG in a browser that can't make that. */
export function pictureFile(canvas: HTMLCanvasElement): string {
  const type = makesWebp() ? 'image/webp' : 'image/jpeg';
  let url = '';
  for (const quality of QUALITIES) {
    url = canvas.toDataURL(type, quality);
    if (bytesOf(url) <= MOST_BYTES) break;
  }
  return url;
}
