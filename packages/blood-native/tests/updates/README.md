# Local Expo Updates round trip

This fixture checks a release build on the iOS Simulator with a private loopback server. It exports the same screen twice so the only way to display **Updated** is to launch the downloaded update. The server sees that update ID on the next check and sends a rollback directive. The screen must wait for a tap before restarting each time.

Use a Mac with Xcode, CocoaPods, Maestro and the [repository prerequisites](../../../../CONTRIBUTING.md). Start with a booted simulator and set `UDID` to its identifier. The flow clears the test app’s data. Keep the fixture’s HTTP configuration out of shipping apps.

From the repository root, create a disposable project with a local tarball.

```sh
fixture="$PWD/packages/blood-native/tests/updates"
work=$(mktemp -d)
npm pack --workspace blood-native --pack-destination "$work"
mkdir "$work/app"
cp -R examples/power/assets examples/power/metro.config.js examples/power/src examples/power/package.json "$work/app/"
cp "$fixture/app.json" "$work/app/"
cp "$fixture/main.blood" "$work/app/src/"
cd "$work/app"
npm pkg set name=ota-demo dependencies.expo-updates=58.0.25
npm pkg delete dependencies.expo-battery
npm install --ignore-scripts --no-audit --no-fund "$work"/blood-native-*.tgz
npx blood-native add updates
npx expo prebuild --platform ios --no-install
(cd ios && pod install)
npx expo export -p ios --output-dir "$work/export"
xcodebuild -workspace ios/UpdateDemo.xcworkspace -scheme UpdateDemo \
  -sdk iphonesimulator -configuration Release -destination "platform=iOS Simulator,id=$UDID" \
  -derivedDataPath "$work/dd" CODE_SIGNING_ALLOWED=NO ONLY_ACTIVE_ARCH=YES ARCHS=arm64
xcrun simctl install "$UDID" "$work/dd/Build/Products/Release-iphonesimulator/UpdateDemo.app"
```

Run the server and test in the same shell. Wait for the URL before starting Maestro. Leave the server running between the download and the rollback so it retains the update ID.

```sh
node "$fixture/server.mjs" "$work/export" &
server=$!
maestro --device "$UDID" test "$fixture/flow.yaml"
kill "$server"
xcrun simctl uninstall "$UDID" dev.bloodnative.updatetest
```

The iPhone 17e simulator on iOS 27.3 completed the download, explicit restart and rollback with Expo 58.1.5 and expo-updates 58.0.25.

The server implements only this [Expo Updates protocol](https://docs.expo.dev/technical-specs/expo-updates-1/) test on port 23873. It reads the Expo export and serves the manifest, assets and rollback directive. No cloud account is needed.
