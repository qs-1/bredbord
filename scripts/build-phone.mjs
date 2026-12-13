// Builds the phone version of the website into public/m/: the phone app's screens (mobile/), built for
// the web. Phones are sent there from the site's own addresses (/community, /mine, /c/<code>, /u/<name>,
// /account, /app/) by middleware.ts on Vercel and by vite.config.ts here; the desk in it is the site's
// own /embed/ page, in a frame. mobile/ isn't in this repository, so the build is kept in it: run this,
// and commit public/m/, whenever the app's screens change.
//
//   npm run build:phone
import { spawnSync } from 'node:child_process';
import { rm, readdir, stat } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'm');

await rm(out, { recursive: true, force: true });
const run = spawnSync(`npx expo export -p web --output-dir "${out}" --clear`, {
  cwd: join(root, 'mobile'),
  stdio: 'inherit',
  shell: true,
  env: { ...process.env, EXPO_PUBLIC_SITE_PAGES: '1' },
});
if (run.status !== 0) process.exit(run.status ?? 1);
// Only the app's own pages and their files: Expo's list of what it built isn't needed on the site.
await rm(join(out, 'metadata.json'), { force: true });

async function size(dir) {
  let n = 0;
  for (const e of await readdir(dir, { withFileTypes: true }))
    n += e.isDirectory() ? await size(join(dir, e.name)) : (await stat(join(dir, e.name))).size;
  return n;
}
console.log(`public/m: ${((await size(out)) / 1048576).toFixed(1)} MB`);
