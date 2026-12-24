#!/usr/bin/env bash
# Builds what an ESP32 on the desk runs on, into public/esp32/ (see README.md).
#
#   build.sh [work folder]     .cache/esp32 unless it's given
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$here/../.." && pwd)
mkdir -p "${1:-$root/.cache/esp32}"
work=$(cd "${1:-$root/.cache/esp32}" && pwd)
out=$root/public/esp32

sim=458f461d3ac5a7b7b91a54ca6d6ca82326ffcbb7
rom_release=20241011
rom=920b70635440517866aab2230964a570d2cf2b676658d93c52fbac108c1cca31
python=ESP32_GENERIC-20260824-v1.29.0.bin
python_sum=e67ad6015a0a504c1fec9aa9bbf589d0432ed28e62546f4f8dd8a147f8bd95f6

# esp32sim as it was at that commit, with the changes in esp32sim.patch.
[ -d "$work/esp32sim" ] || git clone -q -c core.autocrlf=false https://github.com/mikroverk/esp32sim "$work/esp32sim"
git -C "$work/esp32sim" checkout -q --force "$sim"
git -C "$work/esp32sim" clean -fdq
git -C "$work/esp32sim" apply "$here/esp32sim.patch"

rm -rf "$work/native"
mkdir -p "$work/native"
cp -r "$here/Cargo.toml" "$here/Cargo.lock" "$here/build.rs" "$here/src" "$work/native/"
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$work/target}"
export RUSTFLAGS="-Cllvm-args=-inline-threshold=2000"
(cd "$work/esp32sim" && RUSTFLAGS='' cargo test -q -p esp32 -p esp-periph -p xtensa-lx7 -p emu-core --lib -- --skip pie)
(cd "$work/native" && cargo build --release --locked --target wasm32-unknown-unknown)

fetch() { # url, file, its SHA-256
  [ -f "$2" ] || curl -fsSL --retry 5 -o "$2" "$1"
  echo "$3 *$2" | sha256sum -c --quiet -
}
fetch "https://micropython.org/resources/firmware/$python" "$work/$python" "$python_sum"
if [ ! -f "$work/esp32_rev300_rom.elf" ]; then
  curl -fsSL --retry 5 "https://github.com/espressif/esp-rom-elfs/releases/download/$rom_release/esp-rom-elfs-$rom_release.tar.gz" |
    tar xz -C "$work" --wildcards --strip-components=0 '*esp32_rev300_rom.elf'
fi
echo "$rom *$work/esp32_rev300_rom.elf" | sha256sum -c --quiet -

mkdir -p "$out"
gzip -9nc "$CARGO_TARGET_DIR/wasm32-unknown-unknown/release/bredbord_esp32.wasm" >"$out/core.wasm.gzip"
gzip -9nc "$work/$python" >"$out/micropython.bin.gzip"
gzip -9nc "$work/esp32_rev300_rom.elf" >"$out/rom.elf.gzip"
# Browsers keep them till this changes.
echo "{ \"version\": \"$(cat "$out"/*.gzip | sha256sum | cut -c1-12)\" }" >"$root/src/app/esp32/version.json"
ls -l "$out"
