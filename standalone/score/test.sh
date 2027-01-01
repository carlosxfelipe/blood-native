#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
phone="${1:?Pass the iPhone simulator UDID}"
watch="${2:?Pass its paired Watch simulator UDID}"
out="$PWD/../../.build/score"
check() {
    local device="$1" app="$2" identifier="$3" data result
    xcrun simctl install "$device" "$out/$app.app"
    data="$(xcrun simctl get_app_container "$device" "$identifier" data)"
    result="$data/Documents/score-test"
    rm -f "$result"
    xcrun simctl launch --terminate-running-process "$device" "$identifier" --score-test
    for _ in {1..60}; do
        if grep -qs '^passed$' "$result"; then
            echo "$app passed"
            return
        fi
        sleep 1
    done
    echo "$app did not report a passing result" >&2
    return 1
}
check "$watch" Wrist dev.bloodnative.score.watchkitapp
check "$phone" Score dev.bloodnative.score
