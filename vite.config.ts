import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { isLesson, isPhone } from './middleware';
import { lessonInfo, LESSONS } from './src/lessons/list';
import { lessonPage, lessonsPage } from './src/site/lessons-html';

/**
 * Addresses Vercel handles itself (vercel.json), done the same way in development: /app without its
 * slash goes on to /app/, and a shared link, /c/<code>, is served the shared-circuit page, and /privacy its page.
 */
const appSlash: Plugin = {
  name: 'app-slash',
  configureServer(server) {
    // In development a lesson's page is made as it's asked for, from the page of them all.
    server.middlewares.use((req, _res, next) => {
      const [path] = (req.url ?? '').split('?');
      if (lessonInfo(LESSON.exec(path)?.[1] ?? '')) req.url = '/lessons/index.html';
      next();
    });
    server.middlewares.use(redirect);
  },
  configurePreviewServer(server) {
    server.middlewares.use(redirect);
  },
};
/** The page of lessons, and a page for each that a search engine finds by what it teaches: /lessons/light. */
const LESSON = /^\/lessons\/([a-z-]+)\/?$/;
let outDir = 'dist';
const lessonPages: Plugin = {
  name: 'lesson-pages',
  configResolved(config) {
    outDir = resolve(config.root, config.build.outDir);
  },
  transformIndexHtml: {
    order: 'pre',
    handler(html, { path, originalUrl }) {
      if (path !== '/lessons/index.html') return html;
      const lesson = lessonInfo(LESSON.exec((originalUrl ?? '').split('?')[0])?.[1] ?? '');
      return lesson ? lessonPage(html, lesson) : lessonsPage(html);
    },
  },
  // From the built page, with its links to the built scripts and styles in it.
  writeBundle() {
    const html = readFileSync(resolve(outDir, 'lessons/index.html'), 'utf8');
    for (const lesson of LESSONS) writeFileSync(resolve(outDir, `lessons/${lesson.id}.html`), lessonPage(html, lesson));
  },
};

/** The pages with a desk on them. What a board serves is shown in a frame there and takes the page's rules on. */
const DESKS = /^\/(app|play|embed)\//;
/**
 * The other built pages only run scripts that came with them, so that nothing somebody wrote in a title or a description
 * could ever run as one. What's written into the page itself is known by its hash. Google's is the sign-in.
 */
const ownScripts: Plugin = {
  name: 'own-scripts',
  apply: 'build',
  transformIndexHtml: {
    order: 'post',
    handler(html, { path }) {
      if (DESKS.test(path)) return html;
      const inPage = [...html.matchAll(/<script(?![^>]*\ssrc=)[^>]*>([\s\S]*?)<\/script>/g)].map(
        ([, code]) => `'sha256-${createHash('sha256').update(code).digest('base64')}'`,
      );
      // The pages to fetch ahead are said by a script (site.ts), and the home page's 3D models unpack in WebAssembly.
      const more = "'inline-speculation-rules' 'wasm-unsafe-eval' https://accounts.google.com";
      const policy = ["script-src 'self'", ...inPage, more].join(' ');
      return html.replace(
        /<meta charset="utf-8" \/>/,
        `$&\n    <meta http-equiv="Content-Security-Policy" content="${policy}; worker-src 'self' blob:; object-src 'none'; base-uri 'none'" />`,
      );
    },
  },
};

/** The addresses middleware.ts sends phones from. */
const PHONE_PAGES = /^\/(community|mine|account|about|edit|app)\/?$|^\/c(\/.*)?$|^\/u\/.+/;

function redirect(req: IncomingMessage, res: ServerResponse, next: () => void): void {
  const [path, query] = (req.url ?? '').split(/(?=\?)/);
  // Phones: the phone version of the site (public/m/), as middleware.ts does on Vercel.
  if (PHONE_PAGES.test(path) && !isLesson(req.url ?? '') && isPhone(req.headers['user-agent'] ?? null)) {
    req.url = '/m/index.html';
    return next();
  }
  if (/^\/c\/[^/]+\/?$/.test(path)) {
    req.url = `/c/index.html${query ?? ''}`;
    return next();
  }
  if (/^\/u\/[^/]+\/?$/.test(path)) {
    req.url = `/u/index.html${query ?? ''}`;
    return next();
  }
  const lesson = LESSON.exec(path)?.[1];
  if (lesson) {
    req.url = `/lessons/${lesson}.html`;
    return next();
  }
  for (const page of ['/privacy', '/community', '/lessons', '/account', '/mine'])
    if (path === page || path === `${page}/`) {
      req.url = `${page}/index.html${query ?? ''}`;
      return next();
    }
  if (path !== '/app') return next();
  res.statusCode = 308;
  res.setHeader('Location', `/app/${query ?? ''}`);
  res.end();
}

export default defineConfig({
  plugins: [appSlash, lessonPages, ownScripts],
  server: { port: 5173, strictPort: true },
  test: { include: ['tests/**/*.test.ts'] },
  // Changes with every build, so caches of what the 3D models look like (part thumbnails) start afresh.
  define: { __BUILD_ID__: JSON.stringify(Date.now().toString(36)) },
  // The landing page at /, the workbench at /app/, a shared link's page at /c/<code>, what it's played in at
  // /play/, /privacy, and the desk on its own at /embed/.
  build: {
    rollupOptions: {
      input: {
        main: 'index.html',
        app: 'app/index.html',
        shared: 'c/index.html',
        privacy: 'privacy/index.html',
        community: 'community/index.html',
        lessons: 'lessons/index.html',
        person: 'u/index.html',
        account: 'account/index.html',
        mine: 'mine/index.html',
        // A circuit that's played, in a frame over its page.
        play: 'play/index.html',
        // The desk on its own, for the phone app.
        embed: 'embed/index.html',
        // The phone site's schematic and Code editor, each in a frame.
        embedSchematic: 'embed/schematic.html',
        embedCode: 'embed/code.html',
      },
    },
  },
});
