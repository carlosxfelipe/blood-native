## Run it with Expo

Choose Expo if you want to preview a project in Expo Go or use Expo modules. During development Expo Go runs the app as JavaScript. For a standalone native build without Expo, use [Plasma](/guide/plasma/).

### Create a project

Install the [build tools](https://github.com/erkamyaman/blood-native#readme) first. Then run the following commands.

```sh
npx blood-native doctor
npx blood-native new my-app
cd my-app
npx expo start
```

These commands install the npm release. For features missing from your installed version, use the [source checkout instructions](https://github.com/erkamyaman/blood-native#start-with-expo).

### Open the app

Scan the QR code with Expo Go. Open `src/main.blood` to edit your screen. See [Expo modules](/guide/expo-modules/) to call platform services from your app.

### Test a release update

A configured release build can download compatible JavaScript and assets. [Try the local update and rollback test](https://github.com/erkamyaman/blood-native/tree/main/packages/blood-native/tests/updates) to see both restart prompts. With the default `auto` engine, changed Blood code runs from the JavaScript bundle when its source hash differs from the native library. Build a new binary when you add or change a native dependency, update the native library or runtime, or ship Blood changes in native-only mode.
