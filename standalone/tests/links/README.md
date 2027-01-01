# Check links and open app settings

Run `standalone/plasma run ios standalone/tests/links "$IOS_UDID"` or `standalone/plasma run android standalone/tests/links "$ANDROID_SERIAL"` from the repository root. Run `maestro --device "$IOS_UDID" test standalone/tests/links/flow.yaml` or substitute the emulator serial.

The flow checks a relative URL and an unregistered scheme, then asks the system to show settings. Confirm the system settings screen is frontmost. Leave all permissions unchanged.
