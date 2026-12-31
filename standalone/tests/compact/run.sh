#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
case "${1:-}" in
  ios) artifact=.build/standalone/device/Tour.app ;;
  ios-sim) artifact=.build/standalone/Tour.app ;;
  android) artifact=.build/android/Tour.apk ;;
  *) echo 'Expected ios, ios-sim or android' >&2; exit 2 ;;
esac
fixture=standalone/tests/compact
scratch="$(mktemp -d)"
trap 'rm -rf "$scratch"' EXIT
unset PLASMA_MEDIA3
PLASMA_COMPACT=0 standalone/build "$1" "$fixture"
cp -R "$artifact" "$scratch/"
standalone/plasma build --compact "$1" "$fixture"
python3 "$fixture/measure.py" "$scratch/${artifact##*/}" "$artifact"
