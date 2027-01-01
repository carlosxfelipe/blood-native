#!/bin/bash
set -euo pipefail
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT
cp "$(dirname "$0")/../plasma" "$tmp/"
cd "$tmp"
export ANDROID_HOME="$tmp/android sdk" PATH="$tmp:$PATH"
unset ANDROID_SERIAL
mkdir -p "$ANDROID_HOME/platform-tools"
cat > run <<'SH'
#!/bin/bash
printf '%s %s\n' "$1" "$3"
SH
cat > "$ANDROID_HOME/platform-tools/adb" <<'SH'
#!/bin/bash
[ "$*" = "devices -l" ] || exit 1
cat android.txt
SH
cat > xcrun <<'SH'
#!/bin/bash
[ "$*" = "simctl list devices booted -j" ] || exit 1
cat ios.json
SH
chmod +x run xcrun "$ANDROID_HOME/platform-tools/adb"
cat > android.txt <<'DATA'
List of devices attached
usb-phone device model:Phone
emulator-5500 offline
emulator-5502 unauthorized
DATA
printf '%s\n' '{"devices":{"com.apple.CoreSimulator.SimRuntime.watchOS-27-3":[{"state":"Booted","udid":"watch"}]}}' >ios.json
for target in ios android; do
  test "$(./plasma devices "$target" --json)" = '[]'
  if ./plasma run "$target" >report 2>&1; then exit 1; fi
  grep -F 'No running' report
done
echo 'emulator-5534 device product:sdk model:Pixel_7 transport_id:2' >>android.txt
./plasma devices android | grep -F 'Pixel 7'
test "$(./plasma run android)" = 'android emulator-5534'
echo 'emulator-5536 device' >>android.txt
if ./plasma run android >report 2>&1; then exit 1; fi
grep -F emulator-5534 report
grep -F emulator-5536 report
test "$(ANDROID_SERIAL=emulator-5536 ./plasma run android .)" = 'android emulator-5536'
test "$(ANDROID_SERIAL=emulator-5536 ./plasma run android . emulator-5534)" = 'android emulator-5534'
cat >ios.json <<'DATA'
{"devices":{"com.apple.CoreSimulator.SimRuntime.watchOS-27-3":[{"state":"Booted","udid":"watch"}],"com.apple.CoreSimulator.SimRuntime.iOS-27-3":[{"state":"Shutdown","udid":"off"},{"state":"Booted","isAvailable":false,"udid":"gone"},{"state":"Booted","name":"iPhone Air","udid":"air"}]}}
DATA
./plasma devices ios --json | python3 -c 'import json,sys; assert json.load(sys.stdin)==[dict(id="air",name="iPhone Air")]'
test "$(./plasma run ios)" = 'ios air'
rm ios.json
if ./plasma devices ios --json >report 2>&1; then exit 1; fi
if ./plasma devices ios --bogus >report 2>&1; then exit 1; fi
echo 'Passed Plasma device discovery and selection'
