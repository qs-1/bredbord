// Phones get the phone version of the site (public/m/, the phone app's screens built for the web) at the
// site's own addresses: Community, My circuits, a circuit's page, a profile, the account and the desk.
// The landing page at / stays the same for everyone, and the desk the phone version shows in a frame
// (/embed/) isn't sent anywhere. Search engines and link previews keep the pages they read now, and a
// shared circuit's link shows that circuit's name, maker and picture in a chat (WhatsApp, Discord and so on).
// Run by Vercel before anything is served; vite.config.ts does the same while developing.

export const config = {
  matcher: ['/community', '/mine', '/c', '/c/:path*', '/u/:path*', '/account', '/app', '/app/', '/about', '/edit'],
};

/** Something reading the page to index it or to show its link in a chat, not a person. */
export const isReader = (userAgent: string | null): boolean =>
  /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|whatsapp|telegram|cardyb|mastodon|iframely/i.test(
    userAgent ?? '',
  );

/** A phone (not a tablet, which gets the full site), and not a crawler or a link preview. */
export function isPhone(userAgent: string | null): boolean {
  if (!userAgent || isReader(userAgent)) return false;
  return /Mobi|iPhone|iPod/i.test(userAgent);
}

/** The desk with a lesson on it, which the phone version doesn't have: a phone gets the site's own desk for it. */
export const isLesson = (address: string): boolean => /\/app\/?\?(.*&)?lesson=/.test(address);

/** What a chat shows of a shared circuit. */
export interface Preview {
  title: string;
  maker: string | null;
  description: string;
  /** Its picture's address; null without one. */
  picture: string | null;
}

const escape = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The shared circuit's page with that circuit in its preview tags, in place of the ones for any circuit. */
export function withPreview(html: string, p: Preview, address: string): string {
  const about = p.description.replace(/\s+/g, ' ').trim();
  const by = p.maker ? `By ${p.maker} on Bredbord` : 'On Bredbord';
  const tag = (kind: 'property' | 'name', key: string, value: string): string =>
    `<meta ${kind}="${key}" content="${escape(value)}" />`;
  const tags = [
    tag('property', 'og:type', 'website'),
    tag('property', 'og:site_name', 'Bredbord'),
    tag('property', 'og:url', address),
    tag('property', 'og:title', p.title),
    tag('property', 'og:description', about ? `${by}. ${about}` : `${by}. Open it on the 3D breadboard and try it.`),
    tag('name', 'twitter:card', p.picture ? 'summary_large_image' : 'summary'),
  ];
  if (p.picture)
    tags.push(
      tag('property', 'og:image', p.picture),
      // As pictures are taken now (src/view/picture.ts). One from before is smaller, in the same shape. Some are WebP
      // and some JPEG, which the picture's own answer says, so no type is given here.
      tag('property', 'og:image:width', '1200'),
      tag('property', 'og:image:height', '900'),
      tag('property', 'og:image:alt', p.title),
    );
  return html
    .replace(/\s*<meta\s+(?:property="og:|name="twitter:)[^>]*>/g, '')
    .replace(/<title>[^<]*<\/title>/, () => `<title>${escape(p.title)} – Bredbord</title>`)
    .replace('</head>', () => `${tags.join('\n')}\n</head>`);
}

declare const process: { env: Record<string, string | undefined> };

/**
 * The circuit a link opens, as anyone with the link may see it: null for one that's private, hidden or
 * gone. Asks for its details only, never the circuit itself, which can be large.
 */
async function previewOf(code: string): Promise<Preview | null> {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) return null;
  const read = async <T>(path: string): Promise<T | null> => {
    const res = await fetch(`${url}/rest/v1/${path}`, { headers: { apikey: key }, signal: AbortSignal.timeout(2500) });
    return res.ok ? (((await res.json()) as T[])[0] ?? null) : null;
  };
  const c = await read<{
    title: string;
    description: string;
    picture_path: string | null;
    updated_at: string;
    owner: string;
  }>(`rpc/circuit_by_link?code=${code}&select=title,description,picture_path,updated_at,owner`);
  if (!c) return null;
  const maker = await read<{ username: string }>(`profiles?id=eq.${c.owner}&select=username`).catch(() => null);
  return {
    title: c.title,
    maker: maker?.username ?? null,
    description: c.description,
    // The time in the address makes a chat fetch the picture again after it changes.
    picture: c.picture_path
      ? `${url}/storage/v1/object/public/pictures/${c.picture_path}?v=${encodeURIComponent(c.updated_at)}`
      : null,
  };
}

export default async function middleware(request: Request): Promise<Response | undefined> {
  const agent = request.headers.get('user-agent');
  if (isReader(agent)) {
    const code = /^\/c\/([A-Za-z0-9_-]{4,64})\/?$/.exec(new URL(request.url).pathname)?.[1];
    if (!code) return undefined;
    // Anything that goes wrong leaves the page as it is, with the tags for any circuit.
    try {
      const preview = await previewOf(code);
      if (!preview) return undefined;
      const page = await fetch(new URL('/c/index.html', request.url), { signal: AbortSignal.timeout(2500) });
      if (!page.ok) return undefined;
      return new Response(withPreview(await page.text(), preview, request.url.split('?')[0]), {
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public, max-age=0, must-revalidate' },
      });
    } catch {
      return undefined;
    }
  }
  if (!isPhone(agent) || isLesson(request.url)) return undefined;
  // Shown in place of the page asked for; the address stays as it is, and the screens read it.
  return new Response(null, {
    headers: { 'x-middleware-rewrite': new URL('/m/index.html', request.url).toString() },
  });
}
