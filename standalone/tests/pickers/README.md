# Pick files and images

Use these methods from a foreground Blood app. The separate Expo target keeps its existing packages. These hosts use the system picker for each selection, without a photo library scan or a storage permission.

| Call | Arguments |
| --- | --- |
| `documentPicker.pick` | `[]` or `[{"type":["text/*","application/pdf"],"multiple":true,"selectionLimit":3}]` |
| `imagePicker.pick` | `[]` or `[{"multiple":true,"selectionLimit":3}]` |
| `imagePicker.capture` | `[]` |
| `documentScanner.scan` (opt-in, iOS only) | `[]` |

Ask once per user action with a view task, then clear the request flag in the message handler. Leaving the view cancels the request. Here the app defines a `Picked` message accepting a reply.

```blood
if s.choosing {
    v.call("photo", "imagePicker", "pick", "[]") { move reply => .Picked(move reply) }
}
```

A successful reply has status 200. Parse `reply.body` as JSON. Check `canceled` before reading the assets.

```json
{"canceled":false,"assets":[{"name":"notes.txt","uri":"file:///…/Picks/…/random.txt","size":42,"mimeType":"text/plain"}]}
```

Images include width, height, fileName, fileSize and type. Dimensions refer to the stored image in pixels. Treat names and MIME information as untrusted display metadata. Each imported file gets a random destination inside the app cache. Cache URLs are temporary and local to the app. Images keep the provider representation, which can include location metadata.

Cancelling in the system picker returns `{"canceled":true,"assets":null}`. An invalid request returns 400. A second concurrent picker returns 409. More than ten items or a combined size above 32 MiB returns 413. An import failure returns 422. A missing system picker or window returns 503. When a request is cancelled from Blood, its result is dropped. Android may leave the system chooser visible until the user closes it.

## Camera and scanned text

For a single photo, set `{"kits":["pickers"],"permissions":{"camera":"Take a receipt photo."}}` in `plasma.json`. Call `ExpoCamera.requestCameraPermissionsAsync` with `[]` after a user action and check `granted` before calling `imagePicker.capture`. A successful capture returns one JPEG asset in the same format as `imagePicker.pick`. Android uses the system camera with temporary access to one cache file. iOS presents the system camera and saves the resulting JPEG in the app cache. Neither adapter adds the photo to a shared library. A missing grant returns 403 and an unavailable camera returns 503 after permission checks.

For the iOS scanner prototype, explicitly include `scanner` in `kits` and provide the camera purpose. This includes `pickers`. Omitting `kits` keeps the scanner off. After obtaining permission, call `documentScanner.scan` with `[]`. VisionKit collects the pages and Vision reads them locally in scan order. Each page is one string, with an empty string for a page with no recognised text. The adapter neither stores the pages nor logs their contents. Keep replies out of app logs and recordings.

```json
{"canceled":false,"pages":["FIRST SAMPLE PAGE","SECOND SAMPLE PAGE"]}
```

Cancelling returns `{"canceled":true,"pages":null}`. Unsupported scanners return 503 after permission checks. A failed scan returns 422. The optional method is absent on Android and on iOS builds without the scanner kit.

## Scope

The aliases `ExpoDocumentPicker.getDocumentAsync` and `ExponentImagePicker.launchImageLibraryAsync` support the options above and `allowsMultipleSelection`. The document filter accepts a single MIME string or an array. Wildcards include `*/*`, `image/*`, `audio/*`, `video/*` and `text/*`. The image picker selects still images. Every selection copies to cache. The aliases do not provide editing, camera launch, video selection, base64, EXIF export or recovery after process death. Other options may be ignored.

iOS presents UIDocumentPickerViewController or PHPickerViewController. Android uses ACTION_OPEN_DOCUMENT for documents and the platform photo picker for images on Android 13 or later, with the document chooser on earlier versions.

The API shape follows Expo's [document picker](https://github.com/expo/expo/tree/ba99e9a0cd1faeda4fa1ae4607d0ab3e8bbc62f7/packages/expo-document-picker) and [image picker](https://github.com/expo/expo/tree/ba99e9a0cd1faeda4fa1ae4607d0ab3e8bbc62f7/packages/expo-image-picker). These native implementations use platform SDKs directly.

## Checks

On a Mac with Xcode, JAVA_HOME and ANDROID_HOME, run `standalone/tests/pickers/run.sh`. The host tests exercise options, file size limits, duplicate names, symlink refusal, image dimensions and cleanup. The script also compiles the Android adapter and typechecks the iOS adapter. It does not operate a device picker.

On both devices, select two files with matching names and confirm distinct URLs. Cancel a second request, confirm no stale reply, then reopen the picker. Select a photo and verify pixel dimensions. Navigate away during a large import and confirm that no callback changes the next page. Check that no broad media permission prompt appears.

Run the [sample](sample/src/main.blood) on an iOS simulator with `BLOOD_APP=standalone/tests/pickers/sample standalone/ios/run.sh SIMULATOR_UDID`. On Android, find the device serial with `adb devices` and pass it as the first argument, for example `BLOOD_APP=standalone/tests/pickers/sample standalone/android/run.sh emulator-5586`.

For iPhone hardware, build with `PLASMA_IOS_PLATFORM=iphoneos BLOOD_APP=standalone/tests/pickers/sample standalone/ios/run.sh`. This produces `.build/standalone/device/Tour.app` and exits before installation. Use an Apple development profile matching your team, device and bundle identifier, embed it as `embedded.mobileprovision`, sign the bundle with the corresponding development identity and entitlements, then install it with Xcode’s Devices and Simulators window.

The sample displays only the reply status. On a fresh install, expect 403 before you allow the camera. On a supported device, allow camera access, take a photo, then repeat and cancel. On iOS scan two pages of fake text and repeat with cancellation. The host test generates two fake pages and checks recognised text and order. A simulator without a camera cannot test successful hardware capture.
