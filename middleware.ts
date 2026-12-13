// Phones get the phone version of the site (public/m/, the phone app's screens built for the web) at the
// site's own addresses: Community, My circuits, a circuit's page, a profile, the account and the desk.
// The landing page at / stays the same for everyone, and the desk the phone version shows in a frame
// (/embed/) isn't sent anywhere. Search engines and link previews keep the pages they read now.
// Run by Vercel before anything is served; vite.config.ts does the same while developing.

export const config = {
  matcher: [
    '/community',
    '/mine',
    '/c',
    '/c/:path*',
    '/u/:path*',
    '/account',
    '/app',
    '/app/',
    '/about',
    '/edit',
  ],
};

/** A phone (not a tablet, which gets the full site), and not a crawler or a link preview. */
export function isPhone(userAgent: string | null): boolean {
  if (!userAgent) return false;
  if (/bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|whatsapp|telegram/i.test(userAgent)) return false;
  return /Mobi|iPhone|iPod/i.test(userAgent);
}

export default function middleware(request: Request): Response | undefined {
  if (!isPhone(request.headers.get('user-agent'))) return undefined;
  // Shown in place of the page asked for; the address stays as it is, and the screens read it.
  return new Response(null, {
    headers: { 'x-middleware-rewrite': new URL('/m/index.html', request.url).toString() },
  });
}
