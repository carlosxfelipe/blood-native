# Build a Blood app with Expo Application Services

Use this with a Blood Native Expo app. Plasma uses a separate build command. The setup command writes local configuration only. It never logs in, uploads a project, signs an app or submits a build.

## Prepare the project

From the app directory, review the plan and apply it.

```sh
npx blood-native eas
npx blood-native eas --apply
```

Review the two files before committing them. The command preserves unrelated package scripts and refuses to replace custom profiles or a different post-install script. If your app already has a configuration, keep it and add the settings below by hand.

| Profile | Android | iOS |
| --- | --- | --- |
| preview | Internal APK | Simulator app |
| production | Store app bundle | Store build |

Both [profiles](https://docs.expo.dev/build/eas-json/) set `env.BLOOD_ENGINE` to `native`. Set `ios.simulator` to true in the preview profile only. Android uses `android.buildType` values `apk` and `app-bundle` respectively. The Blood library targets arm64.

Set the [post-install hook](https://docs.expo.dev/build-reference/npm-hooks/) in package.json to `"eas-build-post-install": "blood-native eas --worker"`. If you have an existing hook, run both commands in the order your build requires. This requires a version of the Blood Native package that includes the worker command. The worker checks Blood 0.0.30 before the native build. On a clean worker it downloads the pinned installer, checks its SHA-256 and installs the compiler. Allow access to GitHub releases. Configure the Android NDK on custom Android workers.

## Check installed packages

From the app directory, run `npx blood-native expo-audit --versions` after installing dependencies. Add `--json` for the SDK version and a list of packages with their installed version, expected range and status.

This reads the installed Expo SDK’s `bundledNativeModules.json` and compares direct dependencies, including development and optional packages, against that map. It looks in the app’s `node_modules` and parent workspaces. Missing required packages and version mismatches exit with status 1. An absent optional package is reported as `optional`. Packages outside the map are skipped.

The check reads [`expo.install.exclude`](https://docs.expo.dev/versions/latest/config/package-json/#installexclude) from the app’s `package.json`. A name such as `react-native` marks any version mismatch as `excluded` without failing the check. Like Expo CLI, this uses `semver.subset` for range rules such as `@expo/ui@^58.2.0`. A split range with `||` or a prerelease recommendation can still produce a mismatch. Installed versions are checked with `includePrerelease` enabled. An exact version must match the SDK recommendation exactly. Missing required packages still fail.

The check runs offline, leaves files alone and does not evaluate app configuration. Use [Expo CLI](https://docs.expo.dev/more/expo-cli/) for its full install check and fixes.

## Check before uploading

Run from the app directory. The first command checks every build profile. Use the second for a single target when your project also has JavaScript profiles or shared base profiles.

```sh
npx blood-native eas --check
npx blood-native eas --check --profile preview
```

The check reads local JSON without running scripts, writing files or contacting Expo. It follows [profile inheritance](https://docs.expo.dev/build/eas-json/) and applies platform environment overrides. It checks that both platforms set `BLOOD_ENGINE` to `native`, validates `ios.simulator` and `android.buildType` when present, and requires a post-install script. A custom script gets a reminder to confirm it runs the worker. A failed check exits with status 1.

These checks cover the Blood Native settings above. EAS still validates the full schema, remote environment, credentials and actual build.

## Build when ready

Confirm your bundle ID, Android package name, project ownership and permissions. Run `eas init` if you still need to link your project. The following commands upload your project and can use paid build minutes.

```sh
eas build --profile preview --platform android
eas build --profile preview --platform ios
```

Use the production profile only after configuring distribution credentials. With the default `auto` engine, changed Blood code runs from the JavaScript bundle when its source hash differs from the native library. Build a new binary when you add or change a native dependency, update the native library or runtime, or ship Blood changes in native-only mode. To deliver compatible JavaScript and asset changes, configure [Expo Updates](MODULES.md#activate-an-expo-update) separately. Test download, explicit restart and rollback in a release build before choosing a distribution channel.

The configuration and installer have been exercised locally. Hosted builds, store signing and submissions still need validation with a linked project.
