import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import { repository } from '../tools/project.mjs'

function app(t: TestContext, fail = false, preload: string[] = []) {
  const root = mkdtempSync(join(tmpdir(), 'power app '))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const bin = join(root, 'node_modules/expo/bin')
  mkdirSync(bin, { recursive: true })
  mkdirSync(join(root, 'screens'))
  writeFileSync(join(root, 'package.json'), JSON.stringify({ 'blood-native': { app: 'screens' } }))
  writeFileSync(join(root, 'screens/package.blood'), 'Package { name: "power" }')
  writeFileSync(join(bin, '../package.json'), '{}')
  writeFileSync(join(bin, 'cli'), `
    const fs = require('node:fs')
    fs.appendFileSync('calls', process.argv.slice(2).join(' '))
    if (process.argv[3] === 'expo-battery' && fs.existsSync('screens/battery.blood')) fs.unlinkSync('screens/battery.blood')
    if (process.env.FAIL_INSTALL) process.exit(1)
    const pkg = process.argv[3]
    fs.mkdirSync('node_modules/' + pkg, { recursive: true })
    fs.writeFileSync('node_modules/' + pkg + '/index.js', '')
    fs.writeFileSync('node_modules/' + pkg + '/package.json', '{}')
    const app = JSON.parse(fs.readFileSync('package.json', 'utf8'))
    app.dependencies = { ...app.dependencies, [pkg]: '*' }
    fs.writeFileSync('package.json', JSON.stringify(app))
  `)
  const add = (name = 'battery', ...args: string[]) => spawnSync(process.execPath,
    [...preload, join(repository, 'packages/blood-native/bin/blood-native.mjs'), 'add', name, '--project', root, ...args],
    { encoding: 'utf8', env: { ...process.env, FAIL_INSTALL: fail ? '1' : '' } })
  return { add, file: join(root, 'screens/battery.blood'), calls: join(root, 'calls') }
}

test('dry run and unknown packages leave the app alone', (t) => {
  const { add, file, calls } = app(t)
  const plan = add('battery', '--dry-run')
  assert.equal(plan.status, 0, plan.stderr)
  assert.match(plan.stdout, /expo install expo-battery/)
  assert.match(plan.stdout, /battery.blood/)
  const unknown = add('other')
  assert.equal(unknown.status, 1)
  assert.match(unknown.stderr, /Usage:/)
  assert.ok(!existsSync(file) && !existsSync(calls))
})

test('add uses the local Expo CLI once and respects the app namespace', (t) => {
  const { add, file, calls } = app(t)
  const first = add()
  assert.equal(first.status, 0, first.stderr)
  assert.match(readFileSync(file, 'utf8'), /^namespace power/)
  const again = add()
  assert.equal(again.status, 0, again.stderr)
  assert.match(again.stdout, /Keep .*battery.blood/)
  assert.equal(readFileSync(calls, 'utf8'), 'install expo-battery')
})

test('a binding with Windows line endings is not a local edit', (t) => {
  const { add, file } = app(t)
  add()
  const windows = readFileSync(file, 'utf8').replaceAll('\n', '\r\n')
  writeFileSync(file, windows)
  const again = add()
  assert.equal(again.status, 0, again.stderr)
  assert.equal(readFileSync(file, 'utf8'), windows)
})

test('local edits stop the install', (t) => {
  const { add, file, calls } = app(t)
  writeFileSync(file, 'keep this')
  assert.equal(add().status, 1)
  assert.equal(readFileSync(file, 'utf8'), 'keep this')
  assert.ok(!existsSync(calls))
})

test('an Expo failure leaves no binding', (t) => {
  const { add, file, calls } = app(t, true)
  assert.equal(add().status, 1)
  assert.ok(existsSync(calls) && !existsSync(file))
})

test('a binding removed during installation is restored', (t) => {
  const { add, file } = app(t)
  assert.equal(add().status, 0)
  const expected = readFileSync(file, 'utf8')
  rmSync(join(file, '../../node_modules/expo-battery'), { recursive: true })
  const again = add()
  assert.equal(again.status, 0, again.stderr)
  assert.equal(readFileSync(file, 'utf8'), expected)
})

test('a drive without hard links can still install a binding', (t) => {
  const shim = `
    import fs from 'node:fs'
    import { syncBuiltinESMExports } from 'node:module'
    fs.linkSync = () => { throw Object.assign(new Error('no hard links'), { code: 'ENOTSUP' }) }
    syncBuiltinESMExports()
  `
  const { add, file } = app(t, false, ['--import', 'data:text/javascript,' + encodeURIComponent(shim)])
  const result = add()
  assert.equal(result.status, 0, result.stderr)
  assert.match(readFileSync(file, 'utf8'), /^namespace power/)
})

test('a broken reinstall restores the existing binding and a manifest alone is insufficient', (t) => {
  const { add, file } = app(t)
  assert.equal(add().status, 0)
  const expected = readFileSync(file, 'utf8')
  rmSync(join(file, '../../node_modules/expo-battery/index.js'))
  const cli = join(file, '../../node_modules/expo/bin/cli')
  writeFileSync(cli, "require('node:fs').unlinkSync('screens/battery.blood'); process.exit(1)")
  assert.equal(add().status, 1)
  assert.equal(readFileSync(file, 'utf8'), expected)
})

test('a repaired install can supply a new entry point', (t) => {
  const { add, file } = app(t)
  const root = join(file, '../..')
  const pkg = join(root, 'node_modules/expo-battery')
  mkdirSync(pkg)
  writeFileSync(join(root, 'package.json'), JSON.stringify({
    'blood-native': { app: 'screens' }, dependencies: { 'expo-battery': '*' },
  }))
  writeFileSync(join(root, 'node_modules/expo/bin/cli'), `
    const fs = require('node:fs')
    fs.writeFileSync('node_modules/expo-battery/package.json', JSON.stringify({ main: 'battery.js' }))
    fs.writeFileSync('node_modules/expo-battery/battery.js', '')
  `)
  const result = add()
  assert.equal(result.status, 0, result.stderr)
  assert.ok(existsSync(file))
})

for (const [key, dependency, module, method, event, field] of [
  ['updates', 'expo-updates', 'ExpoUpdates', 'checkForUpdateAsync', 'fetchUpdateAsync', 'isRollBackToEmbedded: bool'],
  ['network', 'expo-network', 'ExpoNetwork', 'getNetworkStateAsync', 'onNetworkStateChanged', 'isConnected: bool'],
  ['accelerometer', 'expo-sensors', 'ExponentAccelerometer', 'isAvailableAsync', 'accelerometerDidUpdate', 'z: f64'],
] as const) {
  test(key + ' previews, installs once and keeps user edits', (t) => {
    const { add, file, calls } = app(t)
    const binding = join(file, '..', key + '.blood')
    const plan = add(key, '--dry-run')
    assert.equal(plan.status, 0, plan.stderr)
    assert.match(plan.stdout, new RegExp(dependency))
    assert.ok(!existsSync(binding) && !existsSync(calls))
    const first = add(key)
    assert.equal(first.status, 0, first.stderr)
    const source = readFileSync(binding, 'utf8')
    assert.match(source, /^namespace power/)
    assert.ok(source.includes(`"${module}", "${method}"`))
    assert.ok(source.includes(event) && source.includes(field))
    assert.equal(add(key).status, 0)
    writeFileSync(binding, 'mine')
    assert.equal(add(key).status, 1)
    assert.equal(readFileSync(binding, 'utf8'), 'mine')
    assert.equal(readFileSync(calls, 'utf8'), 'install ' + dependency)
  })
}

test('list and generate all typed Expo recipes together', async (t) => {
  const { add, file } = app(t)
  const cli = join(repository, 'packages/blood-native/bin/blood-native.mjs')
  const list = spawnSync(process.execPath, [cli, 'add', '--list'], { encoding: 'utf8' })
  assert.equal(list.status, 0, list.stderr)
  const recipes = list.stdout.trim().split('\n').map(line => line.trim().split(/\s+/))
  assert.equal(new Set(recipes.map(([key]) => key)).size, 42)
  for (const [key, dependency] of recipes) {
    const result = add(key)
    assert.equal(result.status, 0, result.stderr)
    const source = readFileSync(join(file, '..', key + '.blood'), 'utf8')
    assert.ok(source.startsWith('namespace power\n'))
    assert.ok(!source.includes('undefined'))
    const spec = JSON.parse(readFileSync(join(repository, 'packages/blood-native/tools/recipes', key + '.json'), 'utf8'))
    for (const entry of spec.bindings) {
      assert.ok(source.includes('pub fn ' + entry.as + '<'))
      assert.ok(source.includes('"' + spec.module + '", "' + (entry.method ?? entry.event) + '"'))
    }
    assert.ok(dependency.startsWith('expo-'))
  }
  const { cpSync } = await import('node:fs')
  const dir = join(file, '../..')
  cpSync(join(repository, 'blood/native'), join(dir, 'native'), { recursive: true })
  writeFileSync(join(dir, 'screens/package.blood'), 'Package { name: "power", deps: [Dep { name: "native", source: .Path { path: "../native" } }] }')
  writeFileSync(join(dir, 'workspace.blood'), 'Workspace { members: ["screens", "native"], toolchain: "0.0.30" }')
  for (const [key] of recipes) {
    assert.ok(existsSync(join(dir, 'screens', key + '.blood')), 'Missing binding for ' + key)
  }
  writeFileSync(join(dir, 'screens/access_tests.blood'), String.raw`namespace power

struct UpdateProbe { step: str = "check" }

@derive(Eq)
enum UpdateMsg { Check(CheckForUpdateResult), Fetch(FetchUpdateResult), Restart, Activated(ActivateUpdateResult) }

priv fn receive_update(mut s: UpdateProbe, move msg: UpdateMsg, mut _: native.Cmds<UpdateMsg>) {
    s.step = match move msg {
        .Restart => "restart"
        .Activated(r) => if r is .Ok { "accepted" } else { "failed" }
        .Check(r) => match move r {
            .Ok(info) => if info.isRollBackToEmbedded { "rollback" } else if info.isAvailable { "fetch" } else { "current" }
            .Invalid => "invalid"
            _ => "unavailable"
        }
        .Fetch(r) => match move r {
            .Ok(info) => if info.isRollBackToEmbedded { "rollback" } else if info.isNew { "downloaded" } else { "unchanged" }
            _ => "failed"
        }
    }
}

priv fn draw_update(s: UpdateProbe, mut v: native.View<UpdateMsg>) {
    if s.step == "check" {
        check_for_update(mut v, "check") { move r => .Check(move r) }
    } else if s.step == "fetch" {
        fetch_update(mut v, "fetch") { move r => .Fetch(move r) }
    } else if s.step == "downloaded" {
        v.button("confirm", "Restart", .Restart, native.Style {})
    } else if s.step == "restart" {
        activate_update(mut v, "activate", false) { move r => .Activated(move r) }
    }
    v.text("step", s.step, native.Style {})
}

test "Expo updates distinguish downloads, rollbacks and failed checks" {
    for platform in [native.Platform.Ios, .Android] {
        let env = native.Env { platform }
        let t = native.Test.open_in<UpdateProbe, UpdateMsg>(UpdateProbe {}, env, draw_update, receive_update)
        assert t.called("ExpoUpdates", "checkForUpdateAsync") == "[]"
        assert t.called("ExpoUpdates", "fetchUpdateAsync") == ""
        let available = if platform == .Ios {
            r#"{"isAvailable":true,"isRollBackToEmbedded":false,"manifest":{"id":"new"}}"#
        } else {
            r#"{"isAvailable":true,"isRollBackToEmbedded":false,"manifestString":"{}"}"#
        }
        t.reply("ExpoUpdates", 200, available)
        assert t.called("ExpoUpdates", "fetchUpdateAsync") == "[]"
        t.reply("ExpoUpdates", 200, r#"{"isNew":true,"isRollBackToEmbedded":false}"#)
        assert t.text("step") == "downloaded"
        assert t.called("ExpoUpdates", "activateUpdate") == ""
        t.tap("confirm")
        assert t.called("ExpoUpdates", "activateUpdate") == "[false]"
        t.reply("ExpoUpdates", 500, "restart failed")
        assert t.text("step") == "failed"
        let rollback = native.Test.open_in<UpdateProbe, UpdateMsg>(UpdateProbe {}, env, draw_update, receive_update)
        rollback.reply("ExpoUpdates", 200, r#"{"isAvailable":false,"isRollBackToEmbedded":true}"#)
        assert rollback.text("step") == "rollback"
        assert rollback.called("ExpoUpdates", "fetchUpdateAsync") == ""
        let bad = native.Test.open_in<UpdateProbe, UpdateMsg>(UpdateProbe {}, env, draw_update, receive_update)
        bad.reply("ExpoUpdates", 200, "{}")
        assert bad.text("step") == "invalid"
        assert bad.called("ExpoUpdates", "fetchUpdateAsync") == ""
    }
}

struct LocaleProbe { text: str = "" }

@derive(Eq)
enum LocaleMsg { Locales(DeviceLocalesResult), Calendars(DeviceCalendarsResult) }

priv fn on_locale(mut s: LocaleProbe, move msg: LocaleMsg, mut _: native.Cmds<LocaleMsg>) {
    s.text = match move msg {
        .Locales(r) => match move r {
            .Ok(items) => if items.len() == 0 { "empty" } else { items[0].languageTag.clone() }
            _ => "invalid"
        }
        .Calendars(r) => match move r {
            .Ok(items) => if items.len() == 0 { "empty" } else { items[0].timeZone.clone() }
            _ => "invalid"
        }
    }
}

priv fn draw_locale(s: LocaleProbe, mut v: native.View<LocaleMsg>) {
    device_locales(mut v, "languages") { move r => .Locales(move r) }
    device_calendars(mut v, "calendars") { move r => .Calendars(move r) }
    v.text("locale", s.text, native.Style {})
}

test "localization retains language order and decodes calendar settings" {
    for env in [native.Env {}, native.Env { platform: .Android }] {
        let t = native.Test.open_in<LocaleProbe, LocaleMsg>(LocaleProbe {}, env, draw_locale, on_locale)
        t.reply("ExpoLocalization", 200, r#"[{"languageTag":"tr-TR","regionCode":"TR"},{"languageTag":"de-DE"}]"#)
        assert t.text("locale") == "tr-TR"
        t.reply("ExpoLocalization", 200, r#"[{"calendar":"gregory","timeZone":"Europe/Istanbul","uses24hourClock":true}]"#)
        assert t.text("locale") == "Europe/Istanbul"
        let bad = native.Test.open_in<LocaleProbe, LocaleMsg>(LocaleProbe {}, env, draw_locale, on_locale)
        bad.reply("ExpoLocalization", 200, "[]")
        assert bad.text("locale") == "empty"
        bad.reply("ExpoLocalization", 200, "{}")
        assert bad.text("locale") == "invalid"
    }
}

struct AccessState { label: str = "" }

@derive(Eq)
enum AccessMsg { Camera(GetCameraPermissionResult), Splash(HideSplashResult) }

priv fn receive_access(mut s: AccessState, move msg: AccessMsg, mut _: native.Cmds<AccessMsg>) {
    s.label = match move msg {
        .Camera(r) => match move r {
            .Ok(info) => if info.granted { "allowed" } else if info.canAskAgain { "retry" } else { "settings" }
            .Missing => "missing"
            .Invalid => "invalid"
            .Failed(reason) => move reason
        }
        .Splash(r) => match move r {
            .Ok => "hidden"
            .Missing => "missing"
            .Invalid => "invalid"
            .Failed(reason) => move reason
        }
    }
}

priv fn draw_access(s: AccessState, mut v: native.View<AccessMsg>) {
    get_camera_permission(mut v, "check") { move r => .Camera(move r) }
    hide_splash(mut v, "hide") { move r => .Splash(move r) }
    v.text("label", s.label, native.Style {})
}

test "denied access and a completed action" {
    let t = native.Test.open<AccessState, AccessMsg>(AccessState {}, draw_access, receive_access)
    assert t.called("ExpoCamera", "getCameraPermissionsAsync") == "[]"
    t.reply("ExpoCamera", 200, "{\"status\":\"denied\",\"granted\":false,\"canAskAgain\":false,\"expires\":\"never\"}")
    assert t.text("label") == "settings"
    t.reply("ExpoSplashScreen", 200, "null")
    assert t.text("label") == "hidden"
}

test "invalid permission and failed action" {
    let t = native.Test.open<AccessState, AccessMsg>(AccessState {}, draw_access, receive_access)
    t.reply("ExpoCamera", 200, "{}")
    assert t.text("label") == "invalid"
    t.reply("ExpoSplashScreen", 500, "failed")
    assert t.text("label") == "failed"
}
`)
  writeFileSync(join(dir, 'screens/reminder_tests.blood'), String.raw`namespace power

struct ReminderState { phase: str = "ask" }

@derive(Eq)
enum ReminderMsg {
    Access(RequestNotificationsPermissionResult)
    Scheduled(ScheduleNotificationResult)
    Cancelled(CancelScheduledNotificationResult)
    Dismissed(DismissNotificationResult)
}

priv fn receive_reminder(mut s: ReminderState, move msg: ReminderMsg, mut _: native.Cmds<ReminderMsg>) {
    s.phase = match move msg {
        .Access(r) => if r is .Ok(info) && info.granted { "schedule" } else { "denied" }
        .Scheduled(r) => if r is .Ok(id) && id == "tea" { "cancel" } else { "failed" }
        .Cancelled(r) => if r is .Ok { "dismiss" } else { "failed" }
        .Dismissed(r) => if r is .Ok { "done" } else { "failed" }
    }
}

priv fn draw_reminder(s: ReminderState, mut v: native.View<ReminderMsg>) {
    if s.phase == "ask" {
        request_notifications_permission(mut v, "ask", NotificationOptions { allowSound: true }) { move r => .Access(move r) }
    } else if s.phase == "schedule" {
        let content = ReminderContent { title: "Tea", body: "Ready?" }
        schedule_notification(mut v, "schedule", "tea", content, ReminderInterval { seconds: 120 }) { move r => .Scheduled(move r) }
    } else if s.phase == "cancel" {
        cancel_scheduled_notification(mut v, "cancel", "tea") { move r => .Cancelled(move r) }
    } else if s.phase == "dismiss" {
        dismiss_notification(mut v, "dismiss", "tea") { move r => .Dismissed(move r) }
    }
    v.text("phase", s.phase, native.Style {})
}

test "a denied reminder never schedules" {
    let t = native.Test.open<ReminderState, ReminderMsg>(ReminderState {}, draw_reminder, receive_reminder)
    t.reply("ExpoNotificationPermissionsModule", 200, "{\"status\":\"denied\",\"granted\":false,\"canAskAgain\":false}")
    assert t.text("phase") == "denied"
    assert t.called("ExpoNotificationScheduler", "scheduleNotificationAsync") == ""
}

test "schedule, cancel pending and dismiss delivered by identifier" {
    for platform in [native.Platform.Ios, .Android] {
        let t = native.Test.open_in<ReminderState, ReminderMsg>(ReminderState {}, native.Env { platform }, draw_reminder, receive_reminder)
        assert t.called("ExpoNotificationPermissionsModule", "requestPermissionsAsync") == "[{\"allowAlert\":true,\"allowBadge\":false,\"allowSound\":true}]"
        t.reply("ExpoNotificationPermissionsModule", 200, "{\"status\":\"granted\",\"granted\":true,\"canAskAgain\":true}")
        assert t.called("ExpoNotificationScheduler", "scheduleNotificationAsync") == "[\"tea\",{\"title\":\"Tea\",\"body\":\"Ready?\"},{\"type\":\"timeInterval\",\"seconds\":120,\"repeats\":false}]"
        t.reply("ExpoNotificationScheduler", 200, "tea")
        assert t.called("ExpoNotificationScheduler", "cancelScheduledNotificationAsync") == "[\"tea\"]"
        t.reply("ExpoNotificationScheduler", 200, "null")
        assert t.called("ExpoNotificationPresenter", "dismissNotificationAsync") == "[\"tea\"]"
        t.reply("ExpoNotificationPresenter", 200, "null")
        assert t.text("phase") == "done"
    }
}
`)
  writeFileSync(join(dir, 'screens/walk_tests.blood'), String.raw`namespace power

struct Walk { active: bool = true, steps: f64 = 0.0, orientation: i32 = 0 }

@derive(Eq)
enum WalkMsg { Stop, Steps(PedometerChangesResult), Motion(DeviceMotionChangesResult), Wake(ActivateKeepAwakeResult), Sleep(DeactivateKeepAwakeResult) }

priv fn receive_walk(mut s: Walk, move msg: WalkMsg, mut _: native.Cmds<WalkMsg>) {
    match move msg {
        .Stop => s.active = false
        .Steps(r) => { if r is .Ok(value) { s.steps = value.steps } }
        .Motion(r) => { if r is .Ok(value) { s.orientation = value.orientation } }
        .Wake(_) => {}
        .Sleep(_) => {}
    }
}

priv fn draw_walk(s: Walk, mut v: native.View<WalkMsg>) {
    if s.active {
        activate_keep_awake(mut v, "start", "walk") { move r => .Wake(move r) }
        pedometer_changes(mut v, "steps") { move r => .Steps(move r) }
        device_motion_changes(mut v, "motion") { move r => .Motion(move r) }
    } else {
        deactivate_keep_awake(mut v, "end", "walk") { move r => .Sleep(move r) }
    }
    v.button("stop", "Stop", .Stop, native.Style {})
    let steps = s.steps.to_i32()
    let orientation = s.orientation
    v.text("readings", "$steps $orientation", native.Style {})
}

test "stop a walk, release its tag and unsubscribe both sensors" {
    for platform in [native.Platform.Ios, .Android] {
        let t = native.Test.open_in<Walk, WalkMsg>(Walk {}, native.Env { platform }, draw_walk, receive_walk)
        assert t.called("ExpoKeepAwake", "activate") == "[\"walk\"]"
        t.reply("ExpoKeepAwake", 200, "true")
        t.emit("ExponentPedometer", "Exponent.pedometerUpdate", "{\"steps\":24}")
        t.emit("ExponentDeviceMotion", "deviceMotionDidUpdate", "{\"orientation\":-90,\"interval\":0.2}")
        assert t.text("readings") == "24 -90"
        t.tap("stop")
        assert t.called("ExpoKeepAwake", "deactivate") == "[\"walk\"]"
        assert t.screen.subscriptions.len() == 0
    }
}
`)
  writeFileSync(join(dir, 'screens/haptics_tests.blood'), String.raw`namespace power

struct Feedback { phase: str = "ready" }

@derive(Eq)
enum FeedbackMsg { Tap, Selected(HapticSelectionResult), Impact(HapticImpactResult), Notice(HapticNotificationResult) }

priv fn receive_feedback(mut s: Feedback, move msg: FeedbackMsg, mut _: native.Cmds<FeedbackMsg>) {
    s.phase = match move msg {
        .Tap => "select"
        .Selected(r) => if r is .Ok { "impact" } else { "ready" }
        .Impact(r) => if r is .Ok { "notice" } else { "ready" }
        .Notice(r) => if r is .Ok { "done" } else { "ready" }
    }
}

priv fn draw_feedback(s: Feedback, mut v: native.View<FeedbackMsg>) {
    if s.phase == "select" {
        haptic_selection(mut v, "choose") { move r => .Selected(move r) }
    } else if s.phase == "impact" {
        haptic_impact(mut v, "impact", .rigid) { move r => .Impact(move r) }
    } else if s.phase == "notice" {
        haptic_notification(mut v, "notice", .warning) { move r => .Notice(move r) }
    }
    v.button("tap", "Try", .Tap, native.Style {})
    v.text("phase", s.phase, native.Style {})
}

test "haptics start on a tap, recover from a missing module and encode native style names" {
    assert std.json.encode(HapticNotice.error) == "\"error\""
    assert std.json.encode(HapticImpact.soft) == "\"soft\""
    for platform in [native.Platform.Ios, .Android] {
        let t = native.Test.open_in<Feedback, FeedbackMsg>(Feedback {}, native.Env { platform }, draw_feedback, receive_feedback)
        assert t.called("ExpoHaptics", "selectionAsync") == ""
        t.tap("tap")
        assert t.called("ExpoHaptics", "selectionAsync") == "[]"
        t.reply("ExpoHaptics", 404, "unavailable")
        assert t.text("phase") == "ready"
        assert t.called("ExpoHaptics", "impactAsync") == ""
        t.tap("tap")
        t.reply("ExpoHaptics", 200, "null")
        assert t.called("ExpoHaptics", "impactAsync") == "[\"rigid\"]"
        t.reply("ExpoHaptics", 200, "null")
        assert t.called("ExpoHaptics", "notificationAsync") == "[\"warning\"]"
        t.reply("ExpoHaptics", 200, "null")
        assert t.text("phase") == "done"
    }
}
`)
  writeFileSync(join(dir, 'screens/media_tests.blood'), String.raw`namespace power

struct MediaProbe { step: str = "open" }

@derive(Eq)
enum MediaMsg { Advance(str) }

priv fn media_on(mut s: MediaProbe, move msg: MediaMsg, mut _: native.Cmds<MediaMsg>) {
    match move msg { .Advance(step) => s.step = move step }
}

priv fn media_draw(s: MediaProbe, mut v: native.View<MediaMsg>) {
    if s.step == "open" {
        installation_time_ms(mut v, "installed") { move r =>
            .Advance(if r is .Ok(ms) && ms == 1700000000000.0 { "prevent" } else { "failed" })
        }
    } else if s.step == "prevent" {
        prevent_screen_capture(mut v, "prevent") { move r => .Advance(if r is .Ok { "allow" } else { "failed" }) }
    } else if s.step == "allow" {
        allow_screen_capture(mut v, "allow") { move r => .Advance(if r is .Ok { "size" } else { "failed" }) }
    } else if s.step == "size" {
        video_cache_bytes(mut v, "size") { move r =>
            .Advance(if r is .Ok(bytes) && bytes > 0.0 { "clear" } else { "failed" })
        }
    } else if s.step == "clear" {
        clear_video_cache(mut v, "clear") { move r => .Advance(if r is .Ok { "limit" } else { "failed" }) }
    } else if s.step == "limit" {
        set_video_cache_bytes(mut v, "limit", 1048576) { move r => .Advance(if r is .Ok { "memory" } else { "failed" }) }
    } else if s.step == "memory" {
        clear_image_memory_cache(mut v, "memory") { move r => .Advance(if r is .Ok(true) { "disk" } else { "failed" }) }
    } else if s.step == "disk" {
        clear_image_disk_cache(mut v, "disk") { move r => .Advance(if r is .Ok(true) { "done" } else { "failed" }) }
    }
    v.text("step", s.step, native.Style {})
}

test "native media commands preserve timestamps, restore capture and handle unavailable caches" {
    for platform in [native.Platform.Ios, .Android] {
        let env = native.Env { platform }
        let t = native.Test.open_in<MediaProbe, MediaMsg>(MediaProbe {}, env, media_draw, media_on)
        assert t.called("ExpoApplication", "getInstallationTimeAsync") == "[]"
        t.reply("ExpoApplication", 200, "1700000000000")
        assert t.called("ExpoScreenCapture", "preventScreenCapture") == "[]"
        t.reply("ExpoScreenCapture", 200, "null")
        assert t.called("ExpoScreenCapture", "allowScreenCapture") == "[]"
        t.reply("ExpoScreenCapture", 200, "null")
        assert t.called("ExpoVideo", "getCurrentVideoCacheSize") == "[]"
        t.reply("ExpoVideo", 200, "4294967296")
        assert t.called("ExpoVideo", "clearVideoCacheAsync") == "[]"
        t.reply("ExpoVideo", 200, "null")
        assert t.called("ExpoVideo", "setVideoCacheSizeAsync") == "[1048576]"
        t.reply("ExpoVideo", 200, "null")
        assert t.called("ExpoImage", "clearMemoryCache") == "[]"
        t.reply("ExpoImage", 200, "true")
        assert t.called("ExpoImage", "clearDiskCache") == "[]"
        t.reply("ExpoImage", 200, "false")
        assert t.text("step") == "failed"
        let denied = native.Test.open_in<MediaProbe, MediaMsg>(MediaProbe { step: "prevent" }, env, media_draw, media_on)
        denied.reply("ExpoScreenCapture", 500, "unsupported")
        assert denied.called("ExpoScreenCapture", "allowScreenCapture") == ""
        assert denied.text("step") == "failed"
    }
}
`)
  const check = spawnSync(process.env.BLOOD ?? 'blood', ['test', 'power'], { cwd: dir, encoding: 'utf8' })
  assert.equal(check.status, 0, check.stdout + check.stderr || check.error?.message)
})

test('battery supports charging and power saver events without reinstalling a declared module', (t) => {
  const { add, file, calls } = app(t)
  assert.equal(add().status, 0)
  const manifest = join(file, '../../package.json')
  const data = JSON.parse(readFileSync(manifest, 'utf8'))
  for (const field of ['dependencies', 'optionalDependencies']) {
    writeFileSync(manifest, JSON.stringify({ ...data, dependencies: {}, [field]: { 'expo-battery': '' } }))
    assert.match(add('battery', '--dry-run').stdout, /Keep expo-battery/)
  }
  assert.equal(readFileSync(calls, 'utf8'), 'install expo-battery')
  const source = readFileSync(file, 'utf8')
  for (const key of ['getBatteryStateAsync', 'isLowPowerModeEnabledAsync', 'Expo.batteryStateDidChange', 'Expo.powerModeDidChange']) {
    assert.ok(source.includes('"' + key + '"'))
  }
})
