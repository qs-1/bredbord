// Builds the pages the phone app shows (embed/*.html) into self-contained files for it: the desk, the
// schematic and the Code editor, in mobile/assets/, with their scripts, styles and fonts inside.
// The app opens them from its own storage, where a page can't fetch other files, so nothing may be left outside.
//
//   node scripts/build-embed.mjs
import { copyFile, readFile, writeFile, rm, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, createServer } from 'vite';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, '.cache', 'embed-build');

async function buildPage(entry, targetRel) {
  const target = join(root, targetRel);
  await rm(out, { recursive: true, force: true });
  const result = await build({
    root,
    configFile: false,
    logLevel: 'warn',
    define: { __BUILD_ID__: JSON.stringify(Date.now().toString(36)) },
    build: {
      outDir: out,
      emptyOutDir: true,
      // Fonts and anything else a stylesheet points at go into it as data.
      assetsInlineLimit: Number.MAX_SAFE_INTEGER,
      cssCodeSplit: false,
      modulePreload: false,
      chunkSizeWarningLimit: 4000,
      rollupOptions: { input: join(root, entry), output: { codeSplitting: false } },
    },
  });

  const files = (Array.isArray(result) ? result : [result]).flatMap((r) => r.output ?? []);
  const page = files.find((f) => f.fileName.endsWith('.html'));
  if (!page) throw new Error('The build made no page');
  let html = String(page.source);

  const fileFor = (ref) => files.find((f) => ref.endsWith(f.fileName));
  html = html.replace(/<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g, (_, href) => {
    const css = fileFor(href);
    if (!css) throw new Error(`No stylesheet for ${href}`);
    return `<style>${String(css.source)}</style>`;
  });
  html = html.replace(/<script type="module"[^>]*src="([^"]+)"[^>]*><\/script>/g, (_, src) => {
    const js = fileFor(src);
    if (!js) throw new Error(`No script for ${src}`);
    // A closing script tag inside the code would end the element early.
    return `<script type="module">${js.code.replaceAll('</script', '<\\/script')}</script>`;
  });
  if (/(src|href)="\/assets\//.test(html)) throw new Error('Something is still outside the page');

  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, html);
  await rm(out, { recursive: true, force: true });
  const kb = Math.round((await readFile(target)).length / 1024);
  console.log(`${targetRel} written (${kb} KB)`);
}

await buildPage('embed/index.html', 'mobile/assets/desk.html');
await buildPage('embed/schematic.html', 'mobile/assets/schematic.html');
await buildPage('embed/code.html', 'mobile/assets/code.html');

// The pixel icons are drawn once, in src/ui/px.ts; the app gets a copy of the drawings.
const px = await readFile(join(root, 'src', 'ui', 'px.ts'), 'utf8');
const from = px.indexOf('export const PX = {');
const to = px.indexOf('\n}', from);
if (from < 0 || to < 0) throw new Error("Couldn't find the icons in src/ui/px.ts");
const icons = join(root, 'mobile', 'src', 'generated', 'px.ts');
await mkdir(dirname(icons), { recursive: true });
await writeFile(
  icons,
  `// Copied from src/ui/px.ts by scripts/build-embed.mjs. Don't edit: change the icons there.\n${px.slice(from, to)}\n} as const;\n`,
);
console.log('mobile/src/generated/px.ts written');

// What looks like a password in a program, asked about before a circuit is shared, on both.
await writeFile(
  join(root, 'mobile', 'src', 'generated', 'secrets.ts'),
  `// Copied from src/app/secrets.ts by scripts/build-embed.mjs. Don't edit: change it there.\n${await readFile(join(root, 'src', 'app', 'secrets.ts'), 'utf8')}`,
);
console.log('mobile/src/generated/secrets.ts written');

// The parts, with the same pictures as the parts panel on the website (src/ui/pictures.ts), so the
// app shows parts exactly as the site does.
const vite = await createServer({
  root,
  configFile: false,
  logLevel: 'error',
  server: { middlewareMode: true },
  appType: 'custom',
});
const { PART_LIST } = await vite.ssrLoadModule('/src/engine/parts.ts');
const { PICTURES, pictureSVG } = await vite.ssrLoadModule('/src/ui/pictures.ts');
const { CATALOGUE, SECTIONS } = await vite.ssrLoadModule('/src/ui/catalogue.ts');
const { partPictureBody } = await vite.ssrLoadModule('/src/ui/part-picture.ts');
await vite.close();

const parts = Object.fromEntries(
  PART_LIST.map((d) => [
    d.id,
    {
      kind: d.kind,
      // A module's letters on a schematic, when they aren't U.
      ref: d.ref,
      title: d.title,
      subtitle: d.subtitle,
      // The app loads the mono font under its own name.
      svg: `<svg viewBox="0 0 64 48">${partPictureBody(d.id)}</svg>`.replaceAll(
        'Atkinson Hyperlegible Mono,monospace',
        'AtkinsonHyperlegibleMono_400Regular',
      ),
    },
  ]),
);
// Boards and instruments aren't parts, but have tiles on the panel too.
const svg = (body) =>
  `<svg viewBox="0 0 64 48">${body}</svg>`.replaceAll(
    'Atkinson Hyperlegible Mono,monospace',
    'AtkinsonHyperlegibleMono_400Regular',
  );
// The app shows the PNGs made from these below, so the drawings themselves aren't written.
const noSvg = (key, value) => (key === 'svg' ? undefined : value);
const tiles = Object.fromEntries(
  ['bb', 'core', 'half', 'halfCore', 'mini', 'rail', 'bench', 'probe', 'meter', 'scope', 'scope4'].map((k) => [
    k,
    svg(PICTURES[k]),
  ]),
);
await writeFile(
  join(root, 'mobile', 'src', 'generated', 'parts.ts'),
  `// Made by scripts/build-embed.mjs from src/engine/parts.ts. Don't edit.\n` +
    `export const PARTS: Record<string, { kind: string; ref?: string; title: string; subtitle: string }> = ${JSON.stringify(parts, noSvg, 2)};\n`,
);
console.log(`mobile/src/generated/parts.ts written (${PART_LIST.length} parts)`);

// The parts panel's tiles, in its sections, for the app's parts sheet: what each tile tells the desk
// (src/embed.ts) and its picture.
const sendOf = (p) =>
  p.kind === 'part'
    ? { type: 'place', part: p.part }
    : p.kind === 'led'
      ? { type: 'place', part: 'led-red' }
      : p.kind === 'board'
        ? { type: 'board', board: p.type }
        : p.kind === 'desk'
          ? { type: 'carry', what: p.what }
          : { type: 'probe' };
const catalogue = CATALOGUE.map((c) => ({
  id: c.id,
  name: c.name,
  sub: c.sub,
  section: c.section,
  keywords: c.keywords,
  send: sendOf(c.pick),
  svg: pictureSVG(c.pic)
    .replace(' aria-hidden="true"', '')
    .replaceAll('Atkinson Hyperlegible Mono,monospace', 'AtkinsonHyperlegibleMono_400Regular'),
}));
await writeFile(
  join(root, 'mobile', 'src', 'generated', 'catalogue.ts'),
  `// Made by scripts/build-embed.mjs from src/ui/catalogue.ts (the website's parts panel). Don't edit.\n` +
    `export const SECTIONS = ${JSON.stringify(SECTIONS)} as const;\n\n` +
    `export interface Tile {\n  id: string;\n  name: string;\n  sub: string;\n  section: (typeof SECTIONS)[number];\n  keywords: string;\n  send: { type: string; [key: string]: string };\n}\n\n` +
    `export const CATALOGUE: Tile[] = ${JSON.stringify(catalogue, noSvg, 2)};\n`,
);
console.log(`mobile/src/generated/catalogue.ts written (${catalogue.length} tiles)`);

// Every picture above as a PNG in the app's assets, drawn here once: the app shows these, since building
// an SVG on the phone each time one appears was slow enough to show. Named by what's drawn, so a picture
// the parts list and a part share is one file.
const { Resvg } = await import('@resvg/resvg-js');
const { createHash } = await import('node:crypto');
const { readdir } = await import('node:fs/promises');
const fontDir = join(root, 'mobile', 'node_modules', '@expo-google-fonts', 'atkinson-hyperlegible-mono');
const fontFiles = [
  join(fontDir, '400Regular', 'AtkinsonHyperlegibleMono_400Regular.ttf'),
  join(fontDir, '500Medium', 'AtkinsonHyperlegibleMono_500Medium.ttf'),
];
const imageDir = join(root, 'mobile', 'assets', 'parts');
await mkdir(imageDir, { recursive: true });
for (const f of await readdir(imageDir)) await rm(join(imageDir, f));
const pngs = new Map();
const png = (markup) => {
  const plain = markup
    .replaceAll('AtkinsonHyperlegibleMono_400Regular', 'Atkinson Hyperlegible Mono')
    .replace(/^<svg(?![^>]*xmlns=)/, '<svg xmlns="http://www.w3.org/2000/svg"');
  const name = `${createHash('sha1').update(plain).digest('hex').slice(0, 10)}.png`;
  if (!pngs.has(name)) {
    let image;
    try {
      image = new Resvg(plain, {
        fitTo: { mode: 'width', value: 256 },
        font: { fontFiles, loadSystemFonts: false, defaultFontFamily: 'Atkinson Hyperlegible Mono' },
      }).render();
    } catch (e) {
      throw new Error(`Couldn't draw ${JSON.stringify(plain.slice(0, 120))}: ${e.message}`);
    }
    pngs.set(name, image.asPng());
  }
  return name;
};
const partImages = Object.fromEntries([
  ...Object.entries(parts).map(([id, p]) => [id, png(p.svg)]),
  ...Object.entries(tiles).map(([id, markup]) => [id, png(markup)]),
]);
const tileImages = Object.fromEntries(catalogue.map((t) => [t.id, png(t.svg)]));
for (const [name, bytes] of pngs) await writeFile(join(imageDir, name), bytes);
// The examples' pictures, the ones the website shows.
const exampleDir = join(root, 'mobile', 'assets', 'examples');
await mkdir(exampleDir, { recursive: true });
const examples = (await readdir(join(root, 'public', 'examples'))).sort((a, b) => parseInt(a) - parseInt(b));
for (const f of examples) await copyFile(join(root, 'public', 'examples', f), join(exampleDir, f));
const requireMap = (map) =>
  `{\n${Object.entries(map)
    .map(([id, name]) => `  ${JSON.stringify(id)}: require('../../assets/parts/${name}'),`)
    .join('\n')}\n}`;
await writeFile(
  join(root, 'mobile', 'src', 'generated', 'images.ts'),
  `// Made by scripts/build-embed.mjs: the pictures in parts.ts and catalogue.ts as PNGs. Don't edit.\n` +
    `import type { ImageSourcePropType } from 'react-native';\n\n` +
    `/** Each part's picture, and the boards' and instruments' tiles, by id. */\n` +
    `export const PART_IMAGES: Record<string, ImageSourcePropType> = ${requireMap(partImages)};\n\n` +
    `/** The parts list's tiles, by tile id. */\n` +
    `export const TILE_IMAGES: Record<string, ImageSourcePropType> = ${requireMap(tileImages)};\n\n` +
    `/** The examples', in their order. */\n` +
    `export const EXAMPLE_IMAGES: number[] = [\n${examples.map((f) => `  require('../../assets/examples/${f}'),\n`).join('')}];\n`,
);
console.log(`mobile/assets/parts written (${pngs.size} pictures)`);
