#!/bin/sh
# The Vita app's portable parts (src/core, and media/h264_sps.h) on this PC: the vault core against the
# golden vaults, the sites' readers against saved answers, and both fed broken input (fuzz_test.c).
set -e
cd "$(dirname "$0")/.."
out="${TMPDIR:-/tmp}/lv-vita-test"
fixtures=../src-tauri/tests/fixtures
# build NAME SOURCES...: tests/NAME_test.c with the sources named, into $out-NAME
build() {
  name=$1; shift
  ${CC:-cc} -std=c11 -D_DEFAULT_SOURCE -O2 -Wall -Wextra -Wno-unused-parameter -Wno-missing-field-initializers \
    -o "$out-$name" "tests/${name}_test.c" "$@" -lm
}
build core src/core/vault.c src/core/lvcrypt.c && "$out-core" "$fixtures"
build booru src/core/booru.c src/core/json.c && "$out-booru"
build manga src/core/manga.c src/core/json.c && "$out-manga"
build discover src/core/discover.c src/core/json.c && "$out-discover"
build conv src/core/conv.c src/core/json.c && "$out-conv"
build favmerge src/core/favmerge.c && "$out-favmerge"
build fuzz src/core/booru.c src/core/manga.c src/core/json.c src/core/vault.c src/core/lvcrypt.c && "$out-fuzz" "$fixtures"
