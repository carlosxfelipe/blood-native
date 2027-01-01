#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
xcrun --sdk macosx swiftc -D WITH_Scanner standalone/ios/Pickers.swift standalone/tests/pickers/main.swift -o "$work/tests"
"$work/tests"
xcrun --sdk iphonesimulator swiftc -sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" -target arm64-apple-ios17.4-simulator -import-objc-header packages/blood-native/ios/blood_app.h -typecheck standalone/ios/{Wire,Storage,Modules,Pickers}.swift
xcrun --sdk iphonesimulator swiftc -D WITH_Scanner -sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" -target arm64-apple-ios17.4-simulator -import-objc-header packages/blood-native/ios/blood_app.h -typecheck standalone/ios/{Wire,Storage,Modules,Pickers}.swift
"${JAVA_HOME:?Set JAVA_HOME}/bin/javac" --release 11 -classpath "${ANDROID_HOME:?Set ANDROID_HOME}/platforms/android-36/android.jar" -d "$work" standalone/android/src/dev/bloodnative/tour/{Engine,Pickers}.java
