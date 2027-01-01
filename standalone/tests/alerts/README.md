# Alert round trip

Run `standalone/plasma run ios standalone/tests/alerts "$IOS_UDID"` or `standalone/plasma run android standalone/tests/alerts "$ANDROID_SERIAL"` from the repository root. Then run `maestro --device "$IOS_UDID" test standalone/tests/alerts/flow.yaml` or use the Android serial. The flow expects English system labels.

On Android, pressing Back must leave the result unchanged even though Remove is the first choice. Both platforms should display the two choices, dismiss a notice with OK and respond to a second question. Remove only changes the on-screen text.
