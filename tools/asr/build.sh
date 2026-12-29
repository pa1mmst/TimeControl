#!/bin/sh
# Собрать распознавалку голосовых команд (доска #78): Linux, нужны git, gcc, cargo.
#   sh tools/asr/build.sh <куда>
# Кладёт в <куда> программу asr и модели; всё проверяется по контрольным суммам, версия
# tinyasr закреплена. Ключ Anthropic (anthropic.key) кладут туда же отдельно, руками.
set -eu
out=${1:?"usage: build.sh <dir>"}
here=$(cd "$(dirname "$0")" && pwd)
commit=c2e03f26442ab2e4b9e14c3919a85eede2f86d84
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
git -C "$work" init -q src
cd "$work/src"
git fetch -q --depth 1 https://github.com/dkaraush/tinyasr "$commit"
git checkout -q FETCH_HEAD
[ "$(git rev-parse HEAD)" = "$commit" ]
sha256sum -c - <<'SUMS'
5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53  models/en-ru-uk.tzf.gz
7f2dcfcf16abd076769291aff538afa48ae08697c1ec69b90c7b9896f28b2e20  models/en-es-it-pt.tzf.gz
4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13  models/silero_vad.onnx.gz
SUMS
cargo build --release --offline --features c-api  # чужих библиотек у неё нет
mkdir -p "$out"
# Статически: программа не зависит от версии glibc на сервере.
gcc -O2 -Wall -static -Iinclude "$here/asr.c" target/release/libtinyasr.a \
    -o "$out/asr.new" -lpthread -lm
for m in en-ru-uk.tzf en-es-it-pt.tzf silero_vad.onnx; do
    gunzip -c "models/$m.gz" > "$out/$m.new"
    mv "$out/$m.new" "$out/$m"
done
mv "$out/asr.new" "$out/asr"
ls -l "$out"
