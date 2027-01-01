#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
out="$PWD/../../.build/score"
python3 package.py "$out"
(
    cd model
    blood test
    blood build --target ios-sim-arm64 --emit staticlib -o "$out/libphone.a"
    blood build --target watchos-sim-arm64 --emit staticlib -o "$out/watchscore.a"
)

compile() {
    local sdk="$1" target="$2" lib="$3" bundle="$4" name
    shift 4
    name="$(basename "$bundle")"
    xcrun --sdk "$sdk" swiftc -parse-as-library -target "arm64-apple-$target-simulator" \
        -sdk "$(xcrun --sdk "$sdk" --show-sdk-path)" -import-objc-header Bridge.h \
        Shared.swift "$@" "$out/$lib.a" -o "$out/$bundle/${name%.*}"
    codesign -f -s - "$out/$bundle"
}

compile iphonesimulator ios17.4 libphone Score.app/PlugIns/Matches.appex Widgets.swift -application-extension -Xlinker -e -Xlinker _NSExtensionMain
symbols="$(xcrun nm "$out/Score.app/PlugIns/Matches.appex/Matches")"
grep -Eq ' U _NSExtensionMain$' <<< "$symbols"
grep -Eq ' T _main$' <<< "$symbols"
compile iphonesimulator ios17.4 libphone Score.app App.swift
codesign --verify --deep "$out/Score.app"
compile watchsimulator watchos10.4 watchscore Wrist.app App.swift
