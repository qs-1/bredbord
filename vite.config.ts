import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { isPhone } from './middleware';

/**
 * Addresses Vercel handles itself (vercel.json), done the same way in development: /app without its
 * slash goes on to /app/, and a shared link, /c/<code>, is served the shared-circuit page, and /privacy its page.
 */
const appSlash: Plugin = {
  name: 'app-slash',
  configureServer(server) {
    server.middlewares.use(redirect);
  },
  configurePreviewServer(server) {
    server.middlewares.use(redirect);
  },
};
/** The addresses middleware.ts sends phones from. */
const PHONE_PAGES = /^\/(community|mine|account|about|edit|app)\/?$|^\/c(\/.*)?$|^\/u\/.+/;

function redirect(req: IncomingMessage, res: ServerResponse, next: () => void): void {
  const [path, query] = (req.url ?? '').split(/(?=\?)/);
  // Phones: the phone version of the site (public/m/), as middleware.ts does on Vercel.
  if (PHONE_PAGES.test(path) && isPhone(req.headers['user-agent'] ?? null)) {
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
  for (const page of ['/privacy', '/community', '/account', '/mine'])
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
  plugins: [appSlash],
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
