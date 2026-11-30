#!/bin/sh
set -eu
root=$(git rev-parse --show-toplevel)
dir="$root/.agents/skills/verify-balance-rebuild"
cache="${XDG_CACHE_HOME:-$HOME/.cache}/full-frills-balance/tlc-1.7.4"
jar="$cache/tla2tools.jar"
expected=936a262061c914694dfd669a543be24573c45d5aa0ff20a8b96b23d01e050e88
mkdir -p "$cache"
if [ ! -f "$jar" ]; then
  temp=$(mktemp "$cache/tla2tools.XXXXXX")
  trap 'rm -f "$temp"' EXIT HUP INT TERM
  curl -fsSL --max-time 120 -o "$temp" https://github.com/tlaplus/tlaplus/releases/download/v1.7.4/tla2tools.jar
  actual=$(shasum -a 256 "$temp" | cut -d ' ' -f 1)
  [ "$actual" = "$expected" ] || { echo 'TLC checksum mismatch' >&2; exit 1; }
  mv "$temp" "$jar"
  trap - EXIT HUP INT TERM
fi
actual=$(shasum -a 256 "$jar" | cut -d ' ' -f 1)
[ "$actual" = "$expected" ] || { echo "TLC checksum mismatch: $jar" >&2; exit 1; }
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT HUP INT TERM
cp "$dir/BalanceRebuild.tla" "$dir/BalanceRebuild.cfg" "$scratch/"
(cd "$scratch" && java -XX:+UseParallelGC -cp "$jar" tlc2.TLC -workers 1 -config BalanceRebuild.cfg BalanceRebuild.tla)
cd "$root"
bunx --no-install jest --runInBand --runTestsByPath src/services/__tests__/RebuildQueueService.test.ts --testNamePattern='retains a newer revision when a stale claim finishes'
