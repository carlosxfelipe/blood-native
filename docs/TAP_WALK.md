# Find a failing tap sequence

Use `native.walk_taps` in a Blood test when you can describe what should stay true but do not know which sequence breaks it. The walk checks the first draw, taps a randomly chosen recordable control, then checks the screen again. A seed makes the choices repeatable for a deterministic app and environment.

## Try the counter

Save this as `examples/counter/src/walk_tests.blood`. The wrapper enables recording only during this test. Run `npx blood-native test --project examples/counter` from the repository root.

```blood
namespace app

priv fn start_counter() -> State { State {} }

priv fn record_counter(s: State, mut v: native.View<Msg>) {
    v.record_interactions()
    draw(s, mut v)
}

priv fn check_counter(t: native.Test<State, Msg>) -> str {
    if !t.has("screen/count") { return "Missing count" }
    if t.text("screen/count") != "${t.app.state.count}" { return "Stale count" }
    ""
}

test "the counter always displays its state" {
    for platform in [native.Platform.Ios, .Android] {
        let walk = native.walk_taps<State, Msg>(
            start_counter, record_counter, on, native.Env { platform }, 42, 16, check_counter,
        )
        if !walk.problem.is_empty() {
            let _ = dbg(walk.problem.clone())
            let _ = dbg(std.json.encode(walk.recording))
        }
        assert walk.problem.is_empty()
        assert walk.explored == 16
    }
}
```

To try a failure, add `if t.app.state.count != 0 { return "Count changed" }` before the empty string in `check_counter`. The first tap now breaks the rule. Remove this line after the experiment.

## Read a result

- Return an empty string when the check passes. Give each failure a distinct, stable message. A structure or press error takes priority over the custom check. Use a fresh initial state on each call.
- The walk uses the current screen’s `t.taps()`. Call `v.record_interactions()` before drawing controls and use `v.exclude_from_recording(key)` to skip a subtree. Without recordable controls the walk stops. Check `explored` to catch a test that never tapped anything.
- `explored` counts original taps up to the requested limit or 64, whichever is lower. The walk stops at the first problem. It only taps. It does not type, wait for timers, or supply module replies.
- On failure, the walk removes chunks and individual taps. Every attempt starts fresh and must reach the same problem message through available controls. `probes` counts attempts. `limited` means the walk ran out of its 128 attempts. Even a completed reduction may leave a shorter sequence undiscovered.
- `recording` holds the reduced steps on failure or all taps on success. For a valid tree, replay them with `t.travel(start_counter(), walk.recording)` on a fresh test in the same environment. A [replay trace](REPLAY.md) can express a text expectation. Keep custom checks in Blood if they also read app state.

## Check the screen after a tap and its undo

From a checkout with npm dependencies and Google Chrome installed, run:

```sh
npm run shots -- --round-trip examples/counter .shots More Less
```

This builds the browser preview once. Chrome opens a fresh page at 320×568, 393×852 and 430×932 in light and dark mode. Each run saves the first screen and one PNG per tap. Use exact, unique text for each tap. The preview reads exported files locally and blocks external requests.

With `--round-trip`, at least one frame must change and the final PNG must match the first one byte for byte. Use a deterministic screen without clocks or ongoing animations. Omit the flag to capture a flow that ends on a different screen. The images show the browser renderer. Check native controls on each target separately.

## Replay the reduced steps

Keep the recording when you want to check a fix without rerunning the search. Add this second test below the first one. It models a rule that fails on the first count change, saves the reduced steps, then replays them with the real counter rule.

```blood
priv fn frozen_counter(t: native.Test<State, Msg>) -> str {
    if t.app.state.count != 0 { "Count changed" } else { "" }
}

test "the saved taps still update the displayed count" {
    for platform in [native.Platform.Ios, .Android] {
        let env = native.Env { platform }
        let walk = native.walk_taps<State, Msg>(start_counter, record_counter, on, env, 42, 16, frozen_counter)
        assert walk.problem == "Count changed"
        let saved = std.json.encode(walk.recording)
        let steps = std.json.decode<native.Recorder>(saved)?
        let before = native.replay_taps<State, Msg>(start_counter, record_counter, on, env, steps, frozen_counter)
        assert before == .Some("Count changed")
        let after = native.replay_taps<State, Msg>(start_counter, record_counter, on, env, steps, check_counter)
        assert after == .Some("")
        let trace = steps.trace(native.TraceGoal { path: "screen/count", text: "0", platform })
        assert !trace.is_empty()
    }
}
```

Use the same initial state, environment and recording wrapper on replay. The active prefix ends at the recording cursor. A replay returns `.Some("")` on success or `.Some(message)` for a failure at the end, including a structure error. It returns `.None` for an invalid prefix, a non-tap action, a control that is no longer recordable, or an earlier failure that prevents completing the sequence. Treat this as an incomplete replay.

The two export formats serve different purposes. Keep `saved` for Blood's `replay_taps`. For the [replay CLI](REPLAY.md), use `trace`, which includes the platform and a visible text expectation. The example sets the expected count to zero to reproduce the frozen counter rule. A nonzero result is deliberate here. Use synthetic view keys and text, and review a trace before sharing it.

From the repository root, try the Android trace produced by the example with Blood 0.0.30.

```sh
printf '%s\n' '{"version":1,"steps":[["tap","screen/buttons/more"]],"platform":"Android","expect":["screen/count","0"]}' \
  | node packages/blood-native/bin/blood-native.mjs replay - --project examples/counter
```

The command exits 1 and reports that the counter shows 1 instead of 0. Change the expected text to `"1"` and rerun it to check the passing case.

## Check the size of a list window

Use `t.drawn_rows("rows")` in a headless test to count the row containers in a list or measured feed. A row with several children counts once. The count includes buffered rows and, during a long jump, both the starting and destination windows. Missing paths, empty lists and ordinary scroll views return zero. Pair the count with `t.has` for a row that must be present.

For example, a list of one million 50-point rows with 900 points of top padding and a 400-point viewport can check the middle of its data like this.

```blood
t.scroll_to("rows", 25_000_900.0)
assert t.has("rows/500000") && t.has("rows/500007")
assert t.drawn_rows("rows") <= 17
```

The [headless list tests](../blood/native/list_tests.blood) check both iOS and Android configurations. Choose a bound for your own row height, viewport and lookahead. This measures the Blood view tree. Use a device to measure frame time or memory.

## High-resolution preview captures

With Chrome installed, run `npm run shots -- --store --locale en-US --locale de-DE examples/counter .shots More`. This captures the initial screen and each tap in light and dark mode at 1320×2868, 1080×1920 and 2064×2752 pixels. The browser uses phone and tablet viewports with 3× or 2× scaling. Each PNG is checked against its requested dimensions.

Repeat `--locale` to change the browser locale. Apps supply their own translations. These are browser previews. Check native screens and store requirements separately before submitting. Add `--round-trip` and an undo tap to check that the screen returns to its starting state.

Use `--landscape` to include rotated sizes too. Add `--gallery` to write `comparison.html` alongside the PNGs. Open it locally and choose a step to compare every captured size, locale and theme at that step. Click any capture to view the full resolution.

## Catch rows that run off the screen

Run `npm run shots -- --check-layout --gallery --landscape examples/counter .shots More`. The command checks each step and exits with an error after writing the gallery if content overflows horizontally. The report names the PNG and shows the required and available CSS widths. It checks the app frame and visible overflow in text, screens and views. A one-pixel difference is ignored for rounding. Inspect intentional overflow and clipped content manually.

Run `node scripts/check-shot-layout.mjs` with Chrome to check the long-word regression and the intentional scroll case.
