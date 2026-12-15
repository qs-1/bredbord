#!/usr/bin/env bash
# Builds the Arduino compiler that runs in the browser (see README.md) from the sources in sources.txt.
#
#   build.sh <stage> <work folder>     stages, in order: fetch native wasm pack
#
# `native` is an ordinary avr-gcc for this machine: it makes the C library and the Arduino libraries, and is
# what the browser's compiler is checked against. `wasm` needs Emscripten (emcc) on the path.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
stage=$1
mkdir -p "$2"
work=$(cd "$2" && pwd)
src=$work/src
native=$work/native
jobs=$(nproc)
# Each part's messages together, so a log can be read.
export MAKEFLAGS=--output-sync=target
common=(--target=avr --disable-nls --disable-werror --disable-shared)
gcc_flags=("${common[@]}" --enable-languages=c,c++ --disable-libssp --disable-lto --disable-plugin --disable-libcc1
  --disable-bootstrap --without-zstd --without-isl --with-avrlibc --enable-checking=release)

fetch() {
  mkdir -p "$src"
  while read -r sum name url; do
    curl -fsSL --retry 5 -o "$work/$name" "$url"
    echo "$sum  $work/$name" | sha256sum -c -
    tar xf "$work/$name" -C "$src"
    rm "$work/$name"
  done <"$here/sources.txt"
  for lib in gmp mpfr mpc; do mv "$src/$lib"-* "$src/gcc-14.3.0/$lib"; done
}

build_native() {
  export PATH=$native/bin:$PATH
  mkdir -p "$work/b-binutils" "$work/b-gcc" "$work/b-libc"
  (cd "$work/b-binutils" && "$src"/binutils-*/configure "${common[@]}" --prefix="$native" --disable-gdb --disable-gprofng &&
    make -j"$jobs" MAKEINFO=true && make install MAKEINFO=true) >"$work/native-binutils.log" 2>&1
  (cd "$work/b-gcc" && "$src"/gcc-14.3.0/configure "${gcc_flags[@]}" --prefix="$native" &&
    make -j"$jobs" MAKEINFO=true && make install MAKEINFO=true) >"$work/native-gcc.log" 2>&1
  (cd "$work/b-libc" && "$src"/avr-libc-2.2.1/configure --host=avr --build="$("$src"/gcc-14.3.0/config.guess)" \
    --prefix="$native" && make -j"$jobs" && make install) >"$work/native-libc.log" 2>&1
  rm -rf "$work/b-binutils" "$work/b-gcc" "$work/b-libc"
}

build_wasm() {
  export PATH=$native/bin:$PATH
  local host=wasm32-unknown-emscripten build
  build=$("$src"/gcc-14.3.0/config.guess)
  # One run of a command-line program: files go in and out of its own memory.
  local link="-Os -sMODULARIZE -sEXPORT_ES6 -sENVIRONMENT=web,worker,node -sALLOW_MEMORY_GROWTH -sSTACK_SIZE=8MB"
  link+=" -sINVOKE_RUN=0 -sEXIT_RUNTIME=0 -sFORCE_FILESYSTEM -sEXPORTED_RUNTIME_METHODS=FS,callMain"
  export CFLAGS=-Os CXXFLAGS=-Os CC_FOR_BUILD=gcc CXX_FOR_BUILD=g++ CFLAGS_FOR_BUILD=-O1 CXXFLAGS_FOR_BUILD=-O1
  # Emscripten declares it without having it, so GNU's own one clashes. Nothing here calls it.
  export ac_cv_func_psignal=yes
  mkdir -p "$work/w-binutils" "$work/w-gcc" "$work/wasm"
  (cd "$work/w-binutils" && emconfigure "$src"/binutils-*/configure "${common[@]}" --build="$build" --host=$host \
    --disable-gdb --disable-gprofng --disable-libctf --disable-plugins --without-zstd --without-system-zlib &&
    emmake make -k -j"$jobs" MAKEINFO=true configure-host &&
    emmake make -k -j"$jobs" MAKEINFO=true LDFLAGS="$link" all-gas all-ld) >"$work/wasm-binutils.log" 2>&1
  (cd "$work/w-gcc" && emconfigure "$src"/gcc-14.3.0/configure "${gcc_flags[@]}" --build="$build" --host=$host \
    --with-stage1-ldflags= --with-boot-ldflags= &&
    emmake make -k -j"$jobs" MAKEINFO=true LDFLAGS="$link" TARGET-gcc=cc1plus all-gcc) >"$work/wasm-gcc.log" 2>&1
  cp "$work/w-gcc/gcc/cc1plus" "$work/wasm/cc1plus.mjs"
  cp "$work/w-gcc/gcc/cc1plus.wasm" "$work/wasm/"
  cp "$work/w-binutils/gas/as-new" "$work/wasm/as.mjs"
  cp "$work/w-binutils/gas/as-new.wasm" "$work/wasm/as.wasm"
  cp "$work/w-binutils/ld/ld-new" "$work/wasm/ld.mjs"
  cp "$work/w-binutils/ld/ld-new.wasm" "$work/wasm/ld.wasm"
}

case $stage in
  fetch) fetch ;;
  native) build_native ;;
  wasm) build_wasm ;;
  pack) PATH=$native/bin:$PATH node "$here/pack.mjs" "$work" ;;
  *) echo "No stage called $stage" >&2; exit 1 ;;
esac
