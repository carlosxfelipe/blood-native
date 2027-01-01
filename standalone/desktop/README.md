# Plasma desktop

Run the same Blood app on macOS, Windows and Linux. Blood handles state and events in a native shared library. Python renders the controls with Tk. Only open trusted projects because the build runs local native code.

## Run from the repository root

Install Blood 0.0.30 and Python 3.13 with Tk. Check that `blood --version` works and `python -m tkinter` opens a window. On Windows install LLVM and Visual Studio Build Tools with the C++ workload and Windows SDK. On Linux install clang and the Tk package for your Python version, and use a graphical session. On macOS install Xcode command line tools and a Tk-enabled Python.

```sh
python standalone/desktop/build.py examples/counter
python standalone/desktop/build.py standalone/desktop/form
```

Use python3 if needed. With Bash you can also run `standalone/plasma desktop examples/counter`. Close the first window before starting the next app.

## Package for the current system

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

Use `openFile` for an existing file, `saveFile` for a destination or `chooseFolder` for a directory. Each takes an empty argument array. A successful reply contains the selected path as plain text, or an empty string on cancellation. No file is read or written by these calls. Leaving the view discards its reply even if the system sheet is already open.

## Test

Run `python standalone/desktop/check.py` after installing the packager. On headless Linux use `xvfb-run -a python standalone/desktop/check.py`. The checks build and launch both examples from source and as bundles. They press More twice and Less once, resize the window, type into a field, check selection and focus, submit with Return, toggle a switch and reset the form. A stand-in for the system dialogs tests path selection and cancellation without opening modal windows. Each bundle must fit within 48 MiB, counting regular files once and excluding symlinks.

## Scope

This preview supports rows, columns, labels, buttons, single-line fields and switches. It uses Tk layout and the iOS compatibility value for `v.env.platform`. Avoid branches that assume UIKit is available. Scrolling, animation, gestures, other native service calls and full mobile style parity are outside the preview.

For multiple files call `v.call("paths", "desktop", "openFiles", "[]")`. Decode the successful body as a JSON array of paths. Cancel returns `[]`. The picker only returns names.

### Customize the system picker

Keep `[]` for the default dialog or pass a single options object inside the argument array. For example, pass `[{"title":"Export notes","name":"notes.txt","extensions":["txt","md"]}]` to `saveFile`. The first extension is the default for saving. Use plain extensions without a dot or wildcard. Only `saveFile` takes a suggested file name. The two open dialogs also accept extension filters. A folder picker accepts just a title. Unsupported options return status 400 before a picker opens.
