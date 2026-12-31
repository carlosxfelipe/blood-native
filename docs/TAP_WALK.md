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
