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
mkdir "$scratch/full" "$scratch/minimal"
cp -R "$artifact" "$scratch/full/"
cp -R "$fixture/src" "$fixture/plasma.name" "$scratch/minimal/"
echo '{"kits":[]}' > "$scratch/minimal/plasma.json"
if [ "$1" = android ]; then
  cp -R "$scratch/minimal" "$scratch/receivers"
  echo '{"kits":[],"widget":true,"permissions":{"notifications":"Notify me."}}' > "$scratch/receivers/plasma.json"
  standalone/plasma build --compact android "$scratch/receivers"
  python3 "$fixture/entries.py" "$artifact"
  test -s .build/android/symbols/mapping.txt
fi
standalone/plasma build --compact "$1" "$scratch/minimal"
python3 "$fixture/measure.py" "$scratch/full/${artifact##*/}" "$artifact" --minimal
