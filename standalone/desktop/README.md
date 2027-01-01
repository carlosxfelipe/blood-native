# Plasma desktop

Run the same Blood app on macOS, Windows and Linux. Blood handles state and events in a native shared library. Python renders the controls with Tk or GTK 4. Only open trusted projects because the build runs local native code.

## Run from the repository root

Install Blood 0.0.30 and Python 3.13 with Tk. Check that `blood --version` works and `python -m tkinter` opens a window. On Windows install LLVM and Visual Studio Build Tools with the C++ workload and Windows SDK. On Linux install clang and the Tk package for your Python version, and use a graphical session. On macOS install Xcode command line tools and a Tk-enabled Python.

```sh
python standalone/desktop/build.py examples/counter
python standalone/desktop/build.py standalone/desktop/form
```

Use python3 if needed. With Bash you can also run `standalone/plasma desktop examples/counter`. Close the first window before starting the next app.

## Run directly on Wayland

On Linux, `--backend wayland` opens a GTK 4 window on the compositor. Auto mode chooses it when `WAYLAND_DISPLAY` is set and `DISPLAY` is absent. A session with both variables keeps using Tk on XWayland unless you request Wayland. Use `--backend tk` to force the original host.

On Ubuntu install Blood, clang and the system GTK bindings. Use the system Python for the following commands.

```sh
sudo apt install python3-gi gir1.2-gtk-4.0
/usr/bin/python3 standalone/desktop/build.py examples/counter --backend wayland --app-id org.example.Counter
/usr/bin/python3 standalone/desktop/build.py examples/counter --backend wayland --app-id org.example.Counter --bundle dist/Counter
dist/Counter/Counter
```

Keep the entire output directory together. The launcher uses the target machine’s `/usr/bin/python3`, PyGObject and GTK 4. It contains the compiled Blood app and host scripts, so its size excludes those system dependencies. Use the same app ID as your installed `.desktop` filename without the suffix.

This backend supports rows, columns, labels, buttons, single-line fields, switches, timers and window configuration. GTK controls use the system theme. Window size requests range from 320 by 260 to 32767 by 32767. File pickers, reveal and drag and drop currently return 503. Use Tk for those calls.

With Weston installed, run `bash standalone/desktop/check_wayland.sh`. It unsets `DISPLAY`, starts a headless compositor, checks the actual Wayland app ID sent by the Counter source and bundle, and exercises Counter and Form through GTK widget signals.

## Give the app a stable identity

Pass the same `--app-id` on each run or build. Use a reverse DNS name up to 128 ASCII characters long. Each part starts with a letter and can contain letters, digits and hyphens. Omitting the flag keeps the host defaults.

```sh
python standalone/desktop/build.py examples/counter --app-id org.example.Counter --smoke
python standalone/desktop/build.py examples/counter --app-id org.example.Counter --bundle dist/Counter.app
```

- macOS bundles use this value as `CFBundleIdentifier`. Running from source keeps Python’s process identity.
- Windows sets the process AppUserModelID before opening a window. Use the same ID for a pinned shortcut.
- On Linux the Tk backend sets the window class on X11 and XWayland. Copy the `StartupWMClass` line printed by the source smoke test into the `[Desktop Entry]` section of your launcher. Tk can change the capitalization. The build leaves launcher and icon installation to you.

## Change the window title or size

Form adds “Notifications paused” to the native title bar when you toggle the switch. Turning the switch off restores the launch title. The window manager keeps its own controls.

```blood
let title = if s.quiet { "[{\"title\":\"Form — Notifications paused\"}]" } else { "[{\"title\":null}]" }
v.call("window", "desktop", "configureWindow", title) { move _ => .Titled }
```

Pass one object with a single-line `title`, a pair of integer `width` and `height` values, or both. A `null` title restores the launch title. Omit the size to preserve a manual resize. For instance, `[{"width":800,"height":500}]` requests an 800 by 500 window without changing the title.

The host validates every option before applying the request. It returns 400 for invalid options or dimensions outside Tk’s window limits, 500 if Tk reports an error, and 200 with an empty body when Tk accepts the request. The operating system controls the final size.

## Package the Tk app for the current system

Install the packager in a virtual environment with `python -m pip install -r standalone/desktop/requirements.txt`. Choose a new output path.

| System | Command | Open |
| --- | --- | --- |
| macOS | `python standalone/desktop/build.py examples/counter --bundle dist/Counter.app` | Counter.app |
| Windows | `python standalone/desktop/build.py examples/counter --bundle dist/Counter` | dist/Counter/Counter.exe |
| Linux | `python standalone/desktop/build.py examples/counter --bundle dist/Counter` | dist/Counter/Counter |

Keep the entire output folder together. It contains Python, Tk and the Blood library. Build on each target OS. Distribution signing, notarization and installers are separate steps.

## Choose a path

The [Form example](form/src/main.blood) opens desktop dialogs from button presses. Set a flag on a user action and clear it when the reply arrives.

```blood
if s.choosing {
    v.call("path", "desktop", "openFile", "[]") { move reply => .Chosen(reply.ok, reply.body.clone()) }
}
```

Use `openFile` for an existing file, `saveFile` for a destination or `chooseFolder` for a directory. Each accepts `[]` or [picker options](#customize-the-system-picker). A successful reply contains the selected path as plain text, or an empty string on cancellation. No file is read or written by these calls. Leaving the view discards its reply even if the system sheet is already open.

For multiple files call `v.call("paths", "desktop", "openFiles", "[]")`. Decode the successful body as a JSON array of paths. Cancel returns `[]`. The picker only returns names.

### Customize the system picker

Pass one options object in the argument array. Each picker accepts a `title` and an `initialDirectory`. Use an absolute path to an existing directory, such as the last folder the user chose. URLs and network share names are rejected. Only `saveFile` accepts a suggested file `name`.

To show a separate filter for each extension, pass `[{"extensions":["md","txt"]}]`. To group related formats under a label, use `filters` instead. Form’s **Save as** button sends this request.

```json
[{"name":"notes.md","filters":[{"label":"Notes","extensions":["md","txt"]}]}]
```

Use plain extensions without a dot or wildcard. The first extension is the default for saving. Filters apply to single and multiple file selection and saving. A folder picker accepts only `title` and `initialDirectory`. Invalid options return status 400 before a picker opens.

Each filter can specify MIME types in place of extensions. For example, this picker has separate entries for photos and videos.

```json
[{"filters":[{"label":"Photos","mimeTypes":["image/jpeg","image/png"]},{"label":"Videos","mimeTypes":["video/*"]}]}]
```

The picker maps MIME types to file extensions using Python’s built-in table. A type with no matching extensions returns 400. Omit filters to show every file. Linux matches mixed case, so an `mp4` filter includes `.MP4` and `.Mp4`. The picker only checks names. Use explicit extensions when a particular save suffix matters.

## Show a file in its folder

In Form, choose **Open file**, then **Show in folder**. To request this from Blood, pass one absolute path in a JSON array. Encode the path so quotes and backslashes survive.

```blood
if s.choosing == "revealFile" {
    v.call("path", "desktop", "revealFile", "[${std.json.encode(s.result)}]") { move reply => .Chosen(reply.ok, reply.body.clone()) }
}
```

The host asks Finder, Explorer or a Linux file manager to select an existing file. Linux needs `gdbus` and a session service implementing `org.freedesktop.FileManager1.ShowItems`. Success returns the path when the request succeeds. It does not confirm that the window became visible. Missing files, folders, relative paths, URLs and network share names return 400. An unavailable file manager returns 503. Canceling the call discards the reply but cannot close a window the system has opened.

## Accept a file drop

Install `tkinterdnd2==0.7.0` in the Python environment that runs or packages the app. It is included in `requirements.txt`. In Form, choose **Drop files** and drag one or more files onto the window. **Cancel drop** stops listening. The picker still works without this optional extension.

```blood
if s.choosing == "dropFiles" {
    v.call("paths", "desktop", "dropFiles", "[]") { move reply => .Chosen(reply.ok, reply.body.clone()) }
}
```

One call waits for one drop. Clear the flag in the reply handler or omit the call to cancel. Only a completed file drop delivers a JSON array of paths. The host checks that every path names an existing file and never reads the contents, moves files or forwards drag previews. It refuses the whole drop for a folder, relative path, network share name or URL and keeps waiting. A second concurrent request gets status 409. Missing TkDND support returns 503. A mounted volume can look like a local file.

## Test

Run `python standalone/desktop/check.py` after installing the packager. On headless Linux use `xvfb-run -a python standalone/desktop/check.py`. The checks build and launch both examples from source and as bundles. They press More twice and Less once, resize the window, type into a field, check selection and focus, submit with Return, toggle a switch and reset the form. The Form check arms and cancels a drop, then passes a test file to the registered Tk callback. It does not simulate a drag from the OS. A stand-in for the system dialogs tests path selection and cancellation without opening modal windows. Each bundle must fit within 48 MiB, counting regular files once and excluding symlinks.

## Scope

This preview supports rows, columns, labels, buttons, single-line fields and switches. Use `cmds.select_text(path, start, end)` on a focused field with UTF-16 offsets. Equal offsets place the caret. Both hosts use the iOS compatibility value for `v.env.platform`. Avoid branches that assume UIKit is available. Scrolling, animation, gestures, other native service calls and full mobile style parity are outside the preview.
