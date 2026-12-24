// The app's side of the ESP32s on the desk: where the core, the boot ROM and MicroPython are fetched from. They're in
// public/esp32/, put there by native/esp32/build.sh.

import { driversFor } from '../../code/pico/drivers';
import { kept, unpacked } from '../../code/kept';
import { setEsp32Files } from '../../engine/sim/esp32/chip';
import { version } from './version.json';

const files = new Map<string, Promise<ArrayBuffer>>();
function get(name: string): Promise<ArrayBuffer> {
  let got = files.get(name);
  if (!got) {
    // The phone app's desk is a file on the phone, so it asks the site for them.
    const at = new URL(
      `${import.meta.env.BASE_URL}esp32/${name}.gzip?${version}`,
      location.protocol === 'file:' ? 'https://bredbord.vercel.app' : location.href,
    );
    got = kept('esp32', at.href, version).then((r) => unpacked(r.body!));
    files.set(name, got);
    // Tried again next time.
    got.catch(() => files.delete(name));
  }
  return got;
}
let core: Promise<WebAssembly.Module> | null = null;

setEsp32Files({
  drivers: driversFor,
  core: () =>
    (core ??= get('core.wasm')
      .then((bytes) => WebAssembly.compile(bytes))
      .catch((err: unknown) => {
        core = null;
        throw err;
      })),
  rom: async () => new Uint8Array(await get('rom.elf')),
  firmware: async () => new Uint8Array(await get('micropython.bin')),
});
