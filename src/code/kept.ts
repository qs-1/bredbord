// Big files the site serves already packed (.gzip), kept by the browser so they're fetched once.

/**
 * The file at `url`, from the browser's store called `name` if it's been here before. Its address has `version` in it;
 * files of any other version are thrown out.
 */
export async function kept(name: string, url: string, version: string): Promise<Response> {
  // Only pages from a server have the store; the phone app's has to rely on the browser's own cache.
  const store = 'caches' in globalThis ? await caches.open(name).catch(() => null) : null;
  const had = await store?.match(url);
  if (had) return had;
  const fresh = await fetch(url);
  // A dev server answers with the app's page for a file that isn't there.
  if (!fresh.ok || fresh.headers.get('content-type')?.startsWith('text/html')) throw new Error(`${url} is missing`);
  if (store) {
    for (const old of await store.keys()) if (!old.url.includes(version)) void store.delete(old);
    await store.put(url, fresh.clone()).catch(() => {});
  }
  return fresh;
}

export const unpacked = (body: ReadableStream<Uint8Array<ArrayBuffer>>): Promise<ArrayBuffer> =>
  new Response(body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
