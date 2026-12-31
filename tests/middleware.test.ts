import { afterEach, describe, expect, it, vi } from 'vitest';
import middleware, { isPhone, isReader, withPreview } from '../middleware';

const PAGE = `<html><head>
    <title>A shared circuit – Bredbord</title>
    <meta name="robots" content="noindex" />
    <meta property="og:title" content="A circuit on Bredbord" />
    <meta name="twitter:card" content="summary" />
  </head><body><main id="page"></main></body></html>`;
const CIRCUIT = {
  title: 'Adder',
  description: 'Adds two\nnumbers',
  picture_path: 'me/one.jpg',
  updated_at: '2026-12-22T10:00:00+00:00',
  owner: 'me',
};
const WHATSAPP = 'WhatsApp/2.24.1 A';
const PHONE = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/143.0 Mobile Safari/537.36';
const DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0 Safari/537.36';

/** Answers what the middleware asks for: the circuit, its maker and the page. */
function answer(circuit: object | null | 'down'): ReturnType<typeof vi.fn> {
  const fetch = vi.fn(async (to: string | URL) => {
    const url = String(to);
    if (url.endsWith('/c/index.html')) return new Response(PAGE);
    if (circuit === 'down') throw new Error('offline');
    if (url.includes('circuit_by_link')) return Response.json(circuit ? [circuit] : []);
    return Response.json([{ username: 'ben' }]);
  });
  vi.stubGlobal('fetch', fetch);
  vi.stubEnv('VITE_SUPABASE_URL', 'https://db.test');
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'key');
  return fetch;
}
const visit = (path: string, agent: string): Promise<Response | undefined> =>
  middleware(new Request(`https://bredbord.test${path}`, { headers: { 'user-agent': agent } }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('link previews', () => {
  it('shows a chat the circuit, its maker and its picture', async () => {
    const fetch = answer(CIRCUIT);
    const html = await (await visit('/c/abcd1234', WHATSAPP))!.text();
    expect(html).toContain('<title>Adder – Bredbord</title>');
    expect(html).toContain('<meta property="og:title" content="Adder" />');
    expect(html).toContain('content="By ben on Bredbord. Adds two numbers"');
    expect(html).toContain(
      'content="https://db.test/storage/v1/object/public/pictures/me/one.jpg?v=2026-12-22T10%3A00%3A00%2B00%3A00"',
    );
    expect(html).toContain('content="summary_large_image"');
    // Some pictures are WebP and some JPEG, so it doesn't say which.
    expect(html).toContain('<meta property="og:image:width" content="1200" />');
    expect(html).not.toContain('og:image:type');
    expect(html).not.toContain('A circuit on Bredbord');
    // Still out of search engines, still the page itself, and the circuit's document isn't asked for.
    expect(html).toContain('noindex');
    expect(html).toContain('<main id="page">');
    expect(String(fetch.mock.calls[0][0])).toContain('select=title,description,picture_path,updated_at,owner');
  });

  it('leaves the page as it is for a circuit that is private or gone, and when the account can’t be reached', async () => {
    answer(null);
    expect(await visit('/c/abcd1234', WHATSAPP)).toBeUndefined();
    answer('down');
    expect(await visit('/c/abcd1234', WHATSAPP)).toBeUndefined();
  });

  it('keeps what people write from being read as part of the page', () => {
    const html = withPreview(
      PAGE,
      { title: '"><script>x</script> $& $1', maker: null, description: '', picture: null },
      'https://bredbord.test/c/a',
    );
    expect(html).not.toContain('<script>');
    expect(html).toContain('&quot;&gt;&lt;script&gt;x&lt;/script&gt; $&amp; $1');
    expect(html).toContain('content="summary"');
    expect(html).not.toContain('og:image');
  });

  it('asks for nothing on any other visit', async () => {
    const fetch = answer(CIRCUIT);
    expect(await visit('/c/abcd1234', DESKTOP)).toBeUndefined();
    expect(await visit('/community', WHATSAPP)).toBeUndefined();
    const phone = await visit('/c/abcd1234', PHONE);
    expect(phone!.headers.get('x-middleware-rewrite')).toBe('https://bredbord.test/m/index.html');
    expect(fetch).not.toHaveBeenCalled();
  });

  it('tells readers from phones', () => {
    for (const agent of [WHATSAPP, 'TelegramBot (like TwitterBot)', 'Mozilla/5.0 (compatible; Discordbot/2.0)'])
      expect([isReader(agent), isPhone(agent)]).toEqual([true, false]);
    expect([isReader(PHONE), isPhone(PHONE)]).toEqual([false, true]);
    expect([isReader(null), isPhone(null)]).toEqual([false, false]);
  });
});
