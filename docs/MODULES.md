# Typed Expo modules

Turn the methods and events your app uses into Blood functions. The compiler checks argument order, message constructors and result handling. The host keeps its existing [module contract](GUIDE.md#expo-modules). No extra JavaScript runs in the app.

## Choose a binding

Run `npx blood-native add --list` to see the recipe names and npm packages. Try `npx blood-native add gyroscope --dry-run`, then remove the flag to install and generate the file. The CLI leaves edited bindings alone. Each recipe exposes specific native methods. Check the [contracts](../packages/blood-native/tools/recipes) for the exact calls and result types.

Run `npx blood-native expo-audit` to match direct `expo-*` entries in `dependencies` and `optionalDependencies` to recipes and see which packages have no recipe. Add `--json` for scripts. The command reads only `package.json`. It cannot verify runtime compatibility.

In CI, run `npx blood-native expo-audit --check camera network` with the recipes you generate. The check exits with code 1 if a dependency is undeclared or a selected file is missing, different or a symlink. It leaves edits alone. Add `--json` to see each file and dependency status. This checks source files and declarations without installing packages or opening a simulator.

| Recipe | Supported operations |
| --- | --- |
| updates | Check build readiness, download an update or rollback and explicitly request a restart |
| localization | Ordered language tags and calendar, time zone and 24-hour clock preferences |
| battery, network | Battery level and connectivity, with change events |
| accelerometer, gyroscope, magnetometer, barometer | Availability and readings while subscribed |
| clipboard | Whether text or an image is available |
| brightness, screen-orientation, keep-awake | Brightness, orientation and lock, awake state |
| device | Device type and uptime |
| local-authentication, secure-store | Biometric hardware, enrollment and support for protected storage |
| location | Whether location services are enabled |
| mail-composer, sms, store-review | Whether the system action is available |
| speech | Whether speech is active |
| camera | Check and request camera and microphone access |
| calendar, contacts | Check and request calendar or contact access |
| image-picker | Check and request camera and media library access. Pass false for read access or true for write only |
| location-permissions | Check and request foreground or background access |
| notification-permissions, notification-request | Check and request notification access |
| notification-schedule, notification-dismiss | Schedule an interval reminder, cancel a pending one or dismiss a delivered one by ID |
| pedometer, device-motion | Check availability and permissions, request access, listen for steps or device orientation |
| keep-awake-tags | Keep the screen awake and release it by tag |
| application | Read the installation time in milliseconds since the Unix epoch |
| screen-capture | Prevent or allow screen capture for the app |
| image-cache | Clear the memory or disk cache and check the returned boolean |
| video-cache | Check picture-in-picture support, read cache size, set a size limit or clear the cache |
| haptics | Trigger selection, impact or notification feedback and handle completion |
| badge | Read and set the app badge count |
| splash-screen | Hide the splash screen |
| display-brightness | Set brightness from 0 to 1 |
| orientation-lock | Apply an Expo orientation lock by its numeric value |
| review-prompt | Ask the store to show its review prompt |

Run `npx blood-native add localization` to install `expo-localization`. Call `device_locales` to get a `Vec<DeviceLocale>` in preference order. Each record has a `languageTag` such as `tr-TR`. Call `device_calendars` for a `Vec<DeviceCalendar>` with `calendar`, `timeZone` and `uses24hourClock`. Check for an empty list before reading the first preference. Use a new call key to refresh settings after returning to the app. Your app supplies the translations.

A capability check never grants permission. Test the actual interaction on a device. The compiler test generates every recipe together. It does not exercise every native package on a phone.

## Activate an Expo update

[Run the local update and rollback test](../packages/blood-native/tests/updates/README.md) with a release build and a loopback server.

The Updates recipe is missing from `blood-native@0.2.2`. If you use that version, follow the [source checkout instructions](../README.md#start-with-expo) first.

Run `npx blood-native add updates` in an app configured for [Expo Updates](https://docs.expo.dev/versions/latest/sdk/updates/). Use a release build with the same runtime version as the update. With the default `auto` engine, changed Blood code runs from the JavaScript bundle when its source hash differs from the native library. Build a new binary when you add or change a native dependency, update the native library or runtime, or ship Blood changes in native-only mode.

1. Call `update_status` to read `enabled`, `runtimeVersion` and `embedded`. If the module is missing or disabled, keep the current screen usable.
2. On a user request, call `check_for_update`. Check both `isAvailable` and `isRollBackToEmbedded`. A rollback restores the version shipped with the app.
3. Offer `fetch_update` when either flag is true. Read the fetch result again. An available update can change between requests. If neither `isNew` nor `isRollBackToEmbedded` is true, skip the restart.
4. Save the user’s work. Ask them to confirm the specific action. Only then call `activate_update(mut v, "restart", rollback)` with a result handler. Pass `false` for a new update or `true` to restore the embedded version. A restart can end the current session before the handler runs.

Use separate keys and remove each call after its reply. The host records one pending fetch per session. Read `pending` and `rollback` through `update_status`. The flags cover downloads made through this binding. Automatic downloads at launch are outside that record. Another fetch replaces it. A cancelled or failed fetch cannot arm a restart. The host rejects a mismatched confirmation and consumes a matching request even if the native restart fails. Expo can still apply a downloaded update on the next app launch.

## Media and screen capture

Run `npx blood-native add video-cache` for [Expo Video](https://docs.expo.dev/versions/latest/sdk/video/). Call `video_cache_bytes` for current usage. Use `set_video_cache_bytes` with a `u32` limit in bytes. Release every player before changing the limit or calling `clear_video_cache`. Give each action its own key and remove the call after receiving its result. The `image-cache` recipe returns `.Ok(false)` when clearing did not complete. Handle that separately from a missing module.

The `screen-capture` recipe calls the native methods directly. Use one owner for the app. Call `prevent_screen_capture` before showing the protected view, handle failure and call `allow_screen_capture` when leaving. Do not mix this pair with Expo's JavaScript capture hooks. The hooks keep their own list of active keys. Test both transitions on each target device.

## Haptic feedback

Run `npx blood-native add haptics`. Use `cmds.haptic(.Success)` for simple feedback. For a completion message or a soft or rigid impact, start one of these calls in `draw` after a tap and remove it when the answer arrives.

| Call | Argument after the key |
| --- | --- |
| `haptic_selection` | None |
| `haptic_impact` | `.light`, `.medium`, `.heavy`, `.soft` or `.rigid` |
| `haptic_notification` | `.success`, `.warning` or `.error` |

The lowercase enum cases match the native strings in `expo-haptics` 58.0.8. An `.Ok` result means the module finished the call. A device can suppress vibration, so keep a visible cue and test on hardware.

## Handle permissions

Configure [Expo permissions](https://docs.expo.dev/guides/permissions/) and rebuild the app before requesting access. Installing a binding does not set usage descriptions. Use `get_camera_permission` to check first. Call `request_camera_permission` only after a user chooses a camera feature. A successful call can return a denial. Read `granted` and `canAskAgain` before deciding whether to offer another request or direct the user to Settings. Ask for foreground location before background access.

A completed review request does not guarantee that the store showed a prompt. Run actions once per user intent and handle missing modules and failed calls.

## Local reminders

Use `request_notifications_permission` with `NotificationOptions {}` for alerts. Set `allowBadge` or `allowSound` to true if needed. On iOS leaving all three false asks for the system defaults. On Android configure a notification channel before requesting permission.

After access is granted, pass a unique ID, `ReminderContent { title: "Tea", body: "Ready?" }` and `ReminderInterval { seconds: 120 }` to `schedule_notification`. Use a positive interval and keep the default `type`. For repeating reminders set `repeats` to true and use at least 60 seconds. Save the returned ID. Use `cancel_scheduled_notification` for a pending reminder and `dismiss_notification` for one already delivered. Scheduling does not guarantee a visible foreground alert.

## Add battery support

From an app with its dependencies installed, run these commands with a CLI built from this checkout.

```sh
npx blood-native add battery --dry-run
npx blood-native add battery
```

The first command prints the plan without writing files. The second runs the app’s local Expo CLI to install `expo-battery` if needed. It creates `battery.blood` in the app’s source folder with `battery_level`, `battery_changes` and `BatteryReading`. Read charging and power saver state with `battery_state` and `low_power_mode`. Subscribe to `charging_changes` and `power_mode_changes` for updates. It leaves your screen alone. See the [example screen](../examples/power/src/main.blood) for how to use them.

Run it again to check what’s already there. If you edited the file, the command stops before installing anything. If Expo fails it may have changed your dependency files. Check the diff before retrying. Rebuild a custom development client if it lacks the native module.

Battery is the first built-in package. For other modules, [write a contract](#write-a-contract).

Thanks to [Venule’s library installer](https://github.com/samar-58/venule/blob/d8afc055c9406637b480e7125943c72d31ba0b18/tools/cli/src/libraries.ts#L393) for the idea of protecting local edits and [Bone Native’s feature selection](https://github.com/tuancookiez-hub/bone-native/blob/5835911f503a6eb320366f8878659f6c2e7d33bf/tools/features.py) for the optional dependency model.

## Network and motion

Check sensor availability and permission before listening. `pedometer_changes` reports steps during a subscription. `device_motion_changes` reports orientation in degrees. Remove the listeners when the session ends. If you used `activate_keep_awake`, call `deactivate_keep_awake` with the same tag before leaving the screen. Removing a completed call does not release its tag.

Run `npx blood-native add network` to install `expo-network`. Ask for `network_state` when the screen opens and listen with `network_changes`. Both return a `NetworkReading` on success. Its `isConnected` flag tells you whether the phone has a connection. A connected phone can still fail to reach your server. Keep a retry action and handle failed requests.

Run `npx blood-native add accelerometer` to install `expo-sensors`. Check `accelerometer_available` first. While the screen is open, use `acceleration_changes` to get `x`, `y` and `z` in g. Test on a phone and keep a touch control for devices without a sensor. Check your build's motion permission settings.

Both commands support `--dry-run`. Use the same message pattern as the battery example below and give each listener its own key. Treat missing or malformed readings as unknown.

Thanks to the authors of [Venule](https://github.com/samar-58/venule) and [Bone Native](https://github.com/tuancookiez-hub/bone-native) for showing how other Blood apps handle device features. These recipes use Expo's native modules.

## Try the battery example

[`examples/power`](../examples/power) is a runnable battery example built from the generated bindings. From a checkout with dependencies installed, run its simulated tests:

```sh
node packages/blood-native/bin/blood-native.mjs test --project examples/power
```

The example tests the initial reading, a change event arriving before an older answer, an unavailable module, a failed read and a malformed result. Tests use a fake screen and simulated replies. Its [screen](../examples/power/src/main.blood) and [generated bindings](../examples/power/src/battery.blood) live in the example.

To try it on a phone, install the workspace dependencies once and start the example from its own folder:

```sh
npm install
cd examples/power
npx expo start
```

Open the project in Expo Go, or use a development build with `expo-battery` installed. A device that reports a negative battery level shows **Unknown**. If a module isn't included in Expo Go, make a development build with the module installed.

## Calendar events

[`examples/calendar`](../examples/calendar) lists the events of one day with `expo-calendar`. The package is optional: add it only to an app that shows a calendar, because it declares calendar permissions. The calendar recipe covers permissions. The example also uses JavaScript to calculate the start and end of the day.

## Write a contract

[The sample](../packages/blood-native/tools/recipes/battery.json) uses the native module name from [ExpoBattery](https://github.com/expo/expo/blob/main/packages/expo-battery/src/ExpoBattery.ts) and the event name from [Expo’s battery library](https://github.com/expo/expo/blob/main/packages/expo-battery/src/Battery.ts). Check these names against your installed version. The `module` command reads JSON locally. It does not inspect installed packages or add native permissions.

Each binding has a Blood name in `as`, one native `method` or `event`, an optional array of positional `args` types and a `returns` type. Use `namespace` at the top level if your app uses a namespace other than `app`. Choose names unique across your app.

```json
{
  "module": "ExpoBattery",
  "bindings": [
    { "method": "getBatteryLevelAsync", "as": "battery_level", "returns": "f64" },
    { "event": "Expo.batteryLevelDidChange", "as": "battery_changes", "returns": "BatteryReading" }
  ]
}
```

For a custom contract, run `npx blood-native module battery.json > src/custom.blood` in an app without the built-in battery bindings. Declare named response types such as `BatteryReading` in your app. The built-in recipes supply their own records. Give the output its own file. Shell redirection truncates an existing file even if generation fails. In PowerShell, write the file with `| Out-File -Encoding ascii src/custom.blood` instead of `>`.

Declare the record in your app. Blood derives the JSON codec at compile time. Match field names to the native payload.

```blood
@derive(Eq, std.Json)
pub struct BatteryReading { pub batteryLevel: f64 }
```

Inside `draw`, pass the view, a stable task key, any positional arguments and a closure that turns the result into a message.

```blood
battery_level(mut v, "power") { move result => .Power(move result) }
battery_changes(mut v, "changes") { move result => .Changed(move result) }
```

The generated `BatteryLevelResult` and `BatteryChangesResult` each have four cases.

| Case | Meaning |
| --- | --- |
| `.Ok(value)` | A typed value. Check domain constraints such as the range of a battery reading in the app. |
| `.Missing` | The host reported status 404, for example when the module is absent. If you add its package, build the app again. A reload is not enough. |
| `.Failed(reason)` | The host reported another failure. Avoid displaying sensitive details. |
| `.Invalid` | An otherwise successful response could not be decoded. |

Supported types are `bool`, `i32`, `u32`, `f64`, `str` and named records deriving `Eq` and `std.Json`. Results also accept one list of named records such as `Vec<DeviceLocale>`. For methods that return no value, use `"returns": "void"`. The success case is `.Ok` with no payload. Events still require a value type. Arguments use JSON encoding. The existing host sends strings as raw text and other values as JSON. A `str` return therefore accepts any successful body as text. Use a record when the distinction matters. Keep using `v.call` for other shapes and `cmds.call` for commands that need no answer.

Removing a task ignores its late answers and removes an event listener. A native promise already running may finish. Grant permissions through the module’s own API, and handle denial in the app.
