## Run it with Plasma

Plasma builds a native app from your Blood code. Open the [setup guide](https://github.com/erkamyaman/blood-native/tree/main/standalone#try-tour) to install the matching Blood compiler and platform tools. Then get the source.

```sh
git clone https://github.com/erkamyaman/blood-native.git
cd blood-native
export PATH="$PWD/standalone:$PATH"
```

### iOS

On an Apple silicon Mac, open an iPhone simulator in Xcode. With one simulator running, start Tour.

```sh
plasma doctor ios
plasma run ios examples/tour
```

### Android

Start an ARM64 emulator. Replace `emulator-5580` with the serial from `adb devices`.

```sh
plasma doctor android
plasma run android examples/tour emulator-5580
```

### Keep the count after an edit

With one simulator open, create a copy of Counter and start Watch. Substitute `android` for `ios` to use an Android emulator.

```sh
plasma create --minimal firstapp
plasma watch ios firstapp --keep-state
```

Tap **More** twice. Change the button label in `firstapp/src/main.blood` and save. The rebuilt app should show the new label and a count of 2. [Watch](https://github.com/erkamyaman/blood-native/tree/main/standalone#rebuild-on-save) stores JSON-compatible state in the app cache for this session. Use test data.

### Desktop

Follow the [desktop setup guide](https://github.com/erkamyaman/blood-native/tree/main/standalone/desktop#run-from-the-repository-root). From the repository root, run `python standalone/desktop/build.py examples/counter` on Windows or `plasma desktop examples/counter` in Bash on macOS or Linux. To use native Wayland on Linux, install the [GTK 4 dependencies](https://github.com/erkamyaman/blood-native/tree/main/standalone/desktop#run-directly-on-wayland) and run `/usr/bin/python3 standalone/desktop/build.py examples/counter --backend wayland`.
