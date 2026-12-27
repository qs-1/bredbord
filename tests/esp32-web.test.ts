// The web page a program on the ESP32 serves, asked for over the board's own network.

import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { EXAMPLES } from '../src/code/esp32/examples';
import { NoAnswer, readAnswer, type WebAnswer, type WebRequest } from '../src/engine/sim/esp32/web';
import { policyFor, withLocation } from '../src/ui/board-page';
import { Rig, useEsp32 } from './helpers/rig';

vi.setConfig({ testTimeout: 120_000 });
beforeAll(useEsp32);

const words = (a: WebAnswer): string => new TextDecoder().decode(a.body);
async function ask(rig: Rig, request: Partial<WebRequest> & { path: string }): Promise<WebAnswer | NoAnswer> {
  let got: WebAnswer | NoAnswer | null = null;
  rig.sim
    .webOf('mcu')!
    .ask({ method: 'GET', ...request })
    .then(
      (a) => (got = a),
      (e: NoAnswer) => (got = e),
    );
  for (const end = rig.sim.time + 25; !got && rig.sim.time < end; await null) rig.run(0.001);
  return got!;
}

describe('a page served by the board', () => {
  it('comes over the network, and its links work the board', async () => {
    const rig = new Rig('esp32', EXAMPLES.find((e) => e.title === 'Web page')!.source, []).start();
    await rig.until('On the network at http://10.0.2.15', 20);
    expect(rig.sim.webOf('mcu')!.joined).toBe(true);
    const page = (await ask(rig, { path: '/' })) as WebAnswer;
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toBe('text/html');
    expect(words(page)).toContain('<h1>The LED is off</h1>');
    expect(words((await ask(rig, { path: '/on' })) as WebAnswer)).toContain('<h1>The LED is on</h1>');
    expect(words((await ask(rig, { path: '/off' })) as WebAnswer)).toContain('<h1>The LED is off</h1>');
    // Nobody's at another port, and nobody's there at all once it's off.
    expect(await ask(rig, { path: '/', port: 81 })).toMatchObject({ why: 'refused' });
  });

  it('gets a form’s fields and says where to go next', async () => {
    const rig = new Rig(
      'esp32',
      `import network, socket, time
w = network.WLAN(network.STA_IF)
w.active(True)
w.connect('Bredbord', 'breadboard')
while not w.isconnected(): time.sleep_ms(50)
s = socket.socket()
s.bind(('', 8080))
s.listen(2)
print('re' + 'ady')
while True:
    c, a = s.accept()
    f = c.makefile('rwb')
    first = f.readline()
    n = 0
    while True:
        line = f.readline()
        if line in (b'', b'\\r\\n'): break
        if line.lower().startswith(b'content-length'): n = int(line.split(b':')[1])
    body = f.read(n)
    print(first, body)
    f.write(b'HTTP/1.1 303 See Other\\r\\nLocation: /done\\r\\nContent-Length: 0\\r\\n\\r\\n')
    c.close()
`,
      [],
    ).start();
    await rig.until('ready', 20);
    const body = new TextEncoder().encode(`name=${'x'.repeat(3000)}`);
    const answer = (await ask(rig, { method: 'POST', path: '/set', port: 8080, body })) as WebAnswer;
    expect(answer.status).toBe(303);
    expect(answer.headers.get('location')).toBe('/done');
    expect(rig.serial).toContain(`b'POST /set HTTP/1.1\\r\\n' b'name=${'x'.repeat(3000)}'`);
  });
});

describe('reading what a board answers', () => {
  const bytes = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0));
  const read = (text: string, over = false): [number, string] | null => {
    const a = readAnswer(bytes(text), over);
    return a && [a.status, words(a)];
  };
  it('knows when it has all of it', () => {
    expect(read('HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nhel')).toBe(null);
    expect(read('HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\nhello')).toEqual([200, 'hello']);
    expect(read('HTTP/1.0 404 Not Found\n\nno')).toBe(null);
    expect(read('HTTP/1.0 404 Not Found\n\nno', true)).toEqual([404, 'no']);
    expect(read('HTTP/1.1 204 No Content\r\n\r\n')).toEqual([204, '']);
    expect(read('HTT')).toBe(null);
  });
  it('takes a page in pieces, and one with nothing before it', () => {
    const chunked = 'HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n4\r\nWiki\r\n6\r\npedia \r\n';
    expect(read(chunked)).toBe(null);
    expect(read(`${chunked}0\r\n\r\n`)).toEqual([200, 'Wikipedia ']);
    expect(read('<h1>Hi</h1>')).toBe(null);
    expect(read('<h1>Hi</h1>', true)).toEqual([200, '<h1>Hi</h1>']);
  });
});

it('lets nothing from the web into somebody else’s page', () => {
  expect(policyFor(true)).toContain('img-src data: blob: https:;');
  const shut = policyFor(false);
  expect(shut).not.toMatch(/http|\*|'self'(?!$)/);
  expect(shut).toMatch(/^default-src 'none'; /);
  // A frame can't take itself off to another site either: the desk's own page says so.
  for (const page of ['app', 'play', 'embed'])
    expect(readFileSync(`${page}/index.html`, 'utf8')).toMatch(/Content-Security-Policy" content="frame-src 'self'/);
});

it('gives a page’s scripts the board’s address', () => {
  const same = (code: string): void => expect(withLocation(code)).toBe(code);
  expect(withLocation("window.location.href = '/on'")).toBe("__board.location.href = '/on'");
  expect(withLocation("location='/?led='+x; document.location.reload()")).toBe(
    "__board.location='/?led='+x; __board.location.reload()",
  );
  expect(withLocation('`ws://${location.host}/ws ${ {a: location} } location`')).toBe(
    '`ws://${__board.location.host}/ws ${ {a: __board.location} } location`',
  );
  same("alert('Your location'); // location\n/* location */ x");
  same('const location = 1; a.location = 2; b = {location: 3}; mylocation; location2');
  expect(withLocation('/* a */location.reload()')).toBe('/* a */__board.location.reload()');
  expect(withLocation('// a\nlocation.reload()')).toBe('// a\n__board.location.reload()');
});
