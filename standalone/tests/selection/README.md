# Check text selection on a phone

Build the same sample on both simulators from the repository root.

```sh
BLOOD_APP=standalone/tests/selection standalone/ios/run.sh booted
BLOOD_APP=standalone/tests/selection standalone/android/run.sh emulator-5586
```

Use the emulator serial shown by `adb devices`. Tap the end of abcde and type one digit at a time.

1. Type 1. The label reads `abcde1 (1)` and the field selects bc.
2. Type 2. The label reads `a2de1 (2)` and the caret moves between d and e.
3. Type 3. The label reads `a2d3e1 (3)`.

A selection command must leave the text intact and never increment the edit count. The Blood library tests also cover stale edits within one frame and UTF-16 boundaries.
