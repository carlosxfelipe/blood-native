import json
import os
import subprocess
import sys
import tkinter as tk
from pathlib import Path
from tkinter import filedialog

from runtime import Runtime, pack


def px(props, key, default=0):
    n = props.get(key, default)
    return max(0, int(n)) if isinstance(n, (int, float)) else default


def color(value, fallback):
    return (
        f"#{value & 0xFFFFFF:06x}"
        if isinstance(value, int) and value >> 24
        else fallback
    )


def dialog_text(text):
    if not isinstance(text, str) or not text.strip() or "\0" in text:
        raise ValueError
    text.encode()
    return text


def extensions(values):
    if not isinstance(values, list) or not values:
        raise ValueError
    if not all(isinstance(ext, str) and ext.isascii() and ext.isalnum() for ext in values):
        raise ValueError
    return values


def mime_extensions(values):
    import mimetypes

    if not isinstance(values, list) or not values:
        raise ValueError
    registry = mimetypes.MimeTypes()
    result = {}
    for value in values:
        mime = dialog_text(value).lower()
        if mime.endswith("/*"):
            matches = [ext for ext, kind in registry.types_map[1].items() if kind.startswith(mime[:-1])]
        else:
            matches = registry.guess_all_extensions(mime)
        names = extensions([ext[1:] for ext in matches if ext[1:].isascii() and ext[1:].isalnum()])
        result.update(dict.fromkeys(names))
    return list(result)


def file_pattern(ext):
    if sys.platform.startswith("linux"):
        ext = "".join(f"[{c.lower()}{c.upper()}]" if c.isalpha() else c for c in ext)
    return "*." + ext


def file_patterns(types, method):
    patterns = []
    for ext in types:
        pattern = file_pattern(ext)
        if method != "saveFile" and pattern != "*." + ext:
            patterns.append("*." + ext)
        patterns.append(pattern)
    return tuple(patterns)


def dialog_options(method, args):
    values = json.loads(args)
    if values == []:
        return {}
    if not isinstance(values, list) or len(values) != 1 or not isinstance(values[0], dict):
        raise ValueError
    fields = values[0]
    if fields.keys() - {"title", "name", "extensions", "filters", "initialDirectory"}:
        raise ValueError
    options = {}
    for key, option in (("title", "title"), ("name", "initialfile")):
        if key not in fields:
            continue
        text = dialog_text(fields[key])
        if key == "name" and (method != "saveFile" or text in (".", "..") or any(c in text for c in "/\\:")):
            raise ValueError
        options[option] = text
    if "initialDirectory" in fields:
        folder = dialog_text(fields["initialDirectory"])
        path = Path(folder)
        if folder.replace("\\", "/").startswith("//") or not path.is_absolute() or not path.is_dir():
            raise ValueError
        options["initialdir"] = folder
    if "extensions" in fields or "filters" in fields:
        if method == "chooseFolder":
            raise ValueError
        if "extensions" in fields:
            if "filters" in fields:
                raise ValueError
            types = extensions(fields["extensions"])
            options["filetypes"] = []
            for ext in types:
                patterns = file_patterns([ext], method)
                options["filetypes"].append((ext.upper(), patterns[0] if len(patterns) == 1 else patterns))
            first = types[0]
        else:
            filters = fields["filters"]
            if not isinstance(filters, list) or not filters:
                raise ValueError
            groups = []
            for group in filters:
                if not isinstance(group, dict):
                    raise ValueError
                if group.keys() == {"label", "extensions"}:
                    types = extensions(group["extensions"])
                elif group.keys() == {"label", "mimeTypes"}:
                    types = mime_extensions(group["mimeTypes"])
                else:
                    raise ValueError
                if not groups:
                    first = types[0]
                groups.append((dialog_text(group["label"]), file_patterns(types, method)))
            options["filetypes"] = groups
        if method == "saveFile":
            options["defaultextension"] = "." + first
    return options


def entry_index(field, offset):
    prefix = field.get().encode("utf-16-le")[:offset * 2].decode("utf-16-le", "ignore")
    return int(field.tk.call("string", "length", prefix))


def enable_drops(root, callback):
    from tkinterdnd2 import TkinterDnD
    TkinterDnD.require(root)
    root.tk.call("tkdnd::drop_target", "register", ".", ("DND_Files",))
    return root.register(callback)


def local_file(path):
    if not isinstance(path, str) or path.replace("\\", "/").startswith("//") or "\0" in path:
        return False
    try:
        path.encode("utf-8")
    except UnicodeEncodeError:
        return False
    item = Path(path)
    return item.is_absolute() and item.is_file()


def reveal_in_explorer(path):
    import ctypes

    shell = ctypes.windll.shell32
    ole = ctypes.windll.ole32
    initialized = ole.CoInitialize(None)
    try:
        shell.ILCreateFromPathW.restype = ctypes.c_void_p
        item = ctypes.c_void_p(shell.ILCreateFromPathW(str(path)))
        if not item:
            raise OSError
        try:
            if shell.SHOpenFolderAndSelectItems(item, 0, None, 0) < 0:
                raise OSError
        finally:
            shell.ILFree(item)
    finally:
        if initialized >= 0:
            ole.CoUninitialize()


def start_reveal(path):
    if sys.platform == "win32":
        reveal_in_explorer(path)
        return None
    if sys.platform == "darwin":
        return subprocess.Popen(["/usr/bin/open", "-R", str(path)])
    env = os.environ.copy()
    if getattr(sys, "frozen", False):
        env.pop("LD_LIBRARY_PATH", None)
        if "LD_LIBRARY_PATH_ORIG" in env:
            env["LD_LIBRARY_PATH"] = env["LD_LIBRARY_PATH_ORIG"]
    return subprocess.Popen([
        "gdbus", "call", "--session", "--timeout", "5", "--dest", "org.freedesktop.FileManager1",
        "--object-path", "/org/freedesktop/FileManager1", "--method", "org.freedesktop.FileManager1.ShowItems",
        "['" + path.as_uri() + "']", "''",
    ], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


class Window:
    def __init__(self, root, runtime):
        self.root = root
        self.runtime = runtime
        self.original_title = root.title()
        self.widgets = {}
        self.pending = None
        self.field = None
        self.size = None
        self.timers = {}
        self.dialog_pending = False
        self.drop_token = None
        self.drop_handler = None
        self.error = None
        root.geometry("680x500")
        root.minsize(320, 260)
        root.bind("<Configure>", self.resize)
        root.report_callback_exception = self.failed

    def failed(self, kind, error, trace):
        self.error = error
        self.root.quit()

    def resize(self, event):
        if event.widget is self.root and self.size != (event.width, event.height):
            self.size = event.width, event.height
            self.runtime.resize(*self.size)
            self.schedule()

    def fire(self, token):
        self.timers.pop(token)
        self.runtime.step(pack(4, token))
        self.schedule()

    def choose_path(self, method, **options):
        picker = {
            "openFile": filedialog.askopenfilename,
            "openFiles": filedialog.askopenfilenames,
            "saveFile": filedialog.asksaveasfilename,
            "chooseFolder": filedialog.askdirectory,
        }[method]
        selection = picker(parent=self.root, **options)
        if method == "openFiles":
            paths = self.root.tk.splitlist(selection) if isinstance(selection, str) else selection
            return json.dumps(list(paths or ()), ensure_ascii=False)
        return selection

    def configure_window(self, args):
        try:
            values = json.loads(args)
            if not isinstance(values, list) or len(values) != 1:
                raise ValueError
            options = values[0]
            if not isinstance(options, dict) or not options or options.keys() - {"title", "width", "height"}:
                raise ValueError
            if "title" in options:
                title = self.original_title if options["title"] is None else dialog_text(options["title"])
                if title.splitlines() != [title]:
                    raise ValueError
            if "width" in options or "height" in options:
                size = options.get("width"), options.get("height")
                for number, low, high in zip(size, self.root.minsize(), self.root.maxsize()):
                    if type(number) is not int or not low <= number <= high:
                        raise ValueError
                self.root.geometry(f"{size[0]}x{size[1]}")
            if "title" in options:
                self.root.title(title)
            return 200, ""
        except (ValueError, RecursionError):
            return 400, "Invalid window options"
        except tk.TclError:
            return 500, "Window unavailable"

    def prompt(self):
        token = next((t for t in self.runtime.dialogs if t != self.drop_token), None)
        if token is not None:
            method, args = self.runtime.dialogs[token]
            if method == "configureWindow":
                self.runtime.answer_dialog(token, *self.configure_window(args))
                self.dialog_pending = False
                self.schedule()
                return
            if method == "revealFile":
                self.reveal(token, args)
                return
            if method == "dropFiles":
                self.wait_for_drop(token, args)
                self.dialog_pending = False
                self.schedule()
                return
            try:
                arguments = dialog_options(method, args)
            except (OSError, ValueError, RecursionError):
                arguments = None
            if method not in ("openFile", "openFiles", "saveFile", "chooseFolder"):
                status, path = 404, "Unknown desktop dialog"
            elif arguments is None:
                status, path = 400, "Invalid dialog options"
            else:
                try:
                    status, path = 200, self.choose_path(method, **arguments) or ""
                    path.encode()
                except (tk.TclError, OSError, UnicodeError):
                    status, path = 500, "Dialog unavailable"
            self.runtime.answer_dialog(token, status, path)
        self.dialog_pending = False
        self.schedule()

    def reveal(self, token, args):
        def finish(status, text):
            self.runtime.answer_dialog(token, status, text)
            self.dialog_pending = False
            self.schedule()

        try:
            paths = json.loads(args)
            if not isinstance(paths, list) or len(paths) != 1 or not local_file(paths[0]):
                raise ValueError
            process = start_reveal(Path(paths[0]))
        except (ValueError, RecursionError):
            finish(400, "Expected one existing local file")
            return
        except OSError:
            finish(503, "File manager unavailable")
            return

        def check():
            code = process.poll() if process is not None else 0
            if code is None:
                self.root.after(50, check)
            elif code == 0:
                finish(200, paths[0])
            else:
                finish(503, "File manager unavailable")

        check()

    def wait_for_drop(self, token, args):
        try:
            if json.loads(args) != []:
                raise ValueError
            if self.drop_token is not None:
                self.runtime.answer_dialog(token, 409, "Already waiting for files")
                return
            if self.drop_handler is None:
                self.drop_handler = enable_drops(self.root, self.drop)
            self.root.tk.call("bind", ".", "<<Drop>>", self.drop_handler + " %D")
            self.drop_token = token
        except (ValueError, RecursionError):
            self.runtime.answer_dialog(token, 400, "Invalid drop options")
        except (ImportError, RuntimeError, tk.TclError, OSError):
            self.runtime.answer_dialog(token, 503, "File drops unavailable")

    def drop(self, data):
        if self.drop_token is None or self.drop_token not in self.runtime.dialogs:
            return "refuse_drop"
        try:
            paths = self.root.tk.splitlist(data)
            if not paths or not all(local_file(p) for p in paths):
                return "refuse_drop"
            body = json.dumps(paths, ensure_ascii=False)
            body.encode()
        except (tk.TclError, OSError, ValueError):
            return "refuse_drop"
        self.runtime.answer_dialog(self.drop_token, 200, body)
        self.schedule()
        return "copy"

    def schedule(self):
        if self.drop_token is not None and self.drop_token not in self.runtime.dialogs:
            self.root.tk.call("bind", ".", "<<Drop>>", "list refuse_drop")
            self.drop_token = None
        if not self.dialog_pending and any(t != self.drop_token for t in self.runtime.dialogs):
            self.dialog_pending = True
            self.root.after_idle(self.prompt)
        for token, delay in self.runtime.timer_requests:
            if token in self.timers:
                self.root.after_cancel(self.timers.pop(token))
            if delay is not None:
                self.timers[token] = self.root.after(
                    max(0, round(delay)), self.fire, token
                )
        self.runtime.timer_requests.clear()
        if self.pending is None and (self.runtime.dirty or self.runtime.focus_requests):
            self.pending = self.root.after_idle(self.render)

    def tap(self, i):
        button = self.widgets[i]
        self.runtime.tap(
            i,
            button.winfo_rootx() - self.root.winfo_rootx(),
            button.winfo_rooty() - self.root.winfo_rooty(),
            button.winfo_width(),
            button.winfo_height(),
        )
        self.schedule()

    def change(self, i, value):
        self.runtime.change(i, value)
        self.schedule()

    def field_event(self, i, name):
        if name == "topFocus":
            if self.field == i:
                return
            self.field = i
        elif name == "topBlur":
            if self.field != i:
                return
            self.field = None
        self.runtime.field_event(i, name)
        self.schedule()

    def text(self, i):
        node = self.runtime.nodes[i]
        return node["props"].get("text", "") + "".join(
            self.text(child) for child in node["children"]
        )

    def build(self, parent, i):
        node = self.runtime.nodes[i]
        props, children = node["props"], node["children"]
        style = dict(props)
        button = props.get("accessibilityRole") == "button"
        if button and children:
            style.update(self.runtime.nodes[children[0]]["props"])
        bg = color(props.get("backgroundColor"), parent.cget("bg"))
        fg = color(style.get("color"), "#202125")
        weight = (
            "bold"
            if str(style.get("fontWeight")) in ("600", "700", "800", "900", "bold")
            else "normal"
        )
        font = ("Helvetica", -max(1, px(style, "fontSize", 16)), weight)
        state = "disabled" if props.get("disabled") else "normal"
        frame = tk.Frame(parent, bg=bg)
        if button:
            w = tk.Button(
                frame,
                text=self.text(i),
                command=lambda: self.tap(i),
                font=font,
                state=state,
                bg=bg,
                fg=fg,
                relief="flat",
                borderwidth=0,
                padx=px(props, "paddingHorizontal"),
                pady=px(props, "paddingVertical"),
            )
            if sys.platform == "darwin":
                w.configure(fg="#202125")
        elif node["kind"] == "Paragraph":
            w = tk.Label(
                frame, text=self.text(i), bg=bg, fg=fg, font=font, padx=0, pady=0
            )
        elif node["kind"] == "TextInput":
            value = tk.StringVar(frame, props.get("text", ""))
            w = tk.Entry(
                frame,
                textvariable=value,
                font=font,
                show="*" if props.get("secureTextEntry") else "",
                state="normal" if props.get("editable", True) else "disabled",
            )
            w.value = value
            w.requested_selection = node.pop("selection", None)
            w.bind("<FocusIn>", lambda _: self.field_event(i, "topFocus"))
            w.bind("<FocusOut>", lambda _: self.field_event(i, "topBlur"))
            w.bind("<Return>", lambda _: self.field_event(i, "topSubmitEditing"))
            value.trace_add(
                "write", lambda name, *_: self.change(i, self.root.getvar(name))
            )
        elif node["kind"] == "Switch":
            value = tk.BooleanVar(frame, props.get("value", False))
            w = tk.Checkbutton(
                frame,
                variable=value,
                bg=bg,
                state=state,
                command=lambda: self.change(i, value.get()),
            )
            w.value = value
        elif node["kind"] in ("View", "RNCSafeAreaProvider"):
            w = tk.Frame(frame, bg=bg)
            row = props.get("flexDirection") == "row"
            h = px(props, "paddingHorizontal", px(props, "padding"))
            v = px(props, "paddingVertical", px(props, "padding"))
            box = tk.Frame(w, bg=bg)
            center = props.get("justifyContent") == "center"
            box.pack(
                expand=True,
                anchor="center" if center else ("w" if row else "n"),
                fill=("y" if row else "x") if center else "both",
                padx=(px(props, "paddingLeft", h), px(props, "paddingRight", h)),
                pady=(px(props, "paddingTop", v), px(props, "paddingBottom", v)),
            )
            for index, child in enumerate(children):
                item = self.build(box, child)
                gap = (px(props, "gap") if index else 0, 0)
                flex = px(self.runtime.nodes[child]["props"], "flex")
                fill = (
                    "none"
                    if props.get("alignItems") == "center"
                    else ("y" if row else "x")
                )
                item.pack(
                    side="left" if row else "top",
                    expand=bool(flex),
                    fill="both" if flex else fill,
                    padx=gap if row else 0,
                    pady=0 if row else gap,
                )
        else:
            raise ValueError("Unsupported desktop view " + node["kind"])
        self.widgets[i] = w
        w.pack(fill="both", expand=True)
        if px(props, "width") or px(props, "height"):
            frame.pack_propagate(False)
            frame.configure(
                width=px(props, "width", w.winfo_reqwidth()),
                height=px(props, "height", w.winfo_reqheight()),
            )
        return frame

    def render(self):
        self.pending = None
        self.runtime.dirty = False
        try:
            focused = self.root.focus_get() or self.root.focus_lastfor()
        except KeyError:
            focused = None
        key = next((i for i, w in self.widgets.items() if focused is w), None)
        cursor = focused.index("insert") if isinstance(focused, tk.Entry) else None
        selection = None
        if isinstance(focused, tk.Entry):
            if focused.selection_present():
                selection = focused.index("sel.first"), focused.index("sel.last")
            focused.unbind("<FocusOut>")
        for child in self.root.winfo_children():
            child.destroy()
        self.widgets.clear()
        self.build(self.root, self.runtime.root).pack(fill="both", expand=True)
        target = key
        for command, slot in self.runtime.focus_requests:
            if command == "focus" and isinstance(self.widgets.get(slot), tk.Entry):
                target = slot
            elif command == "blur" and target == slot:
                target = None
        self.runtime.focus_requests.clear()
        if self.field is not None and self.field != target:
            self.field_event(self.field, "topBlur")
        entry = self.widgets.get(target)
        if isinstance(entry, tk.Entry) and entry.requested_selection is not None:
            start, end = (entry_index(entry, offset) for offset in entry.requested_selection)
            entry.selection_range(start, end)
            entry.icursor(end)
            cursor = None
        if target != key:
            if target in self.widgets:
                self.widgets[target].bind(
                    "<Map>", lambda event: event.widget.focus_set()
                )
            else:
                self.root.focus_set()
            return
        if key in self.widgets:
            widget = self.widgets[key]
            widget.focus_set()
            if cursor is not None and isinstance(widget, tk.Entry):
                widget.icursor(cursor)
                if selection:
                    widget.selection_range(*selection)
        if self.field not in self.widgets:
            self.field = None


def smoke(window, title):
    def find(kind, text=None):
        window.root.update()
        if window.error:
            raise window.error
        return next(
            w
            for w in window.widgets.values()
            if isinstance(w, kind)
            and w.winfo_ismapped()
            and (text is None or w.cget("text") == text)
        )

    if title.lower() == "form":
        choices = iter([("openFile", "café.txt"), ("openFiles", '["a", "b"]'), ("saveFile", ""), ("chooseFolder", "Notes")])

        def select(method, **options):
            expected, path = next(choices)
            if method != expected:
                raise RuntimeError("Wrong dialog")
            patterns = ("*.[mM][dD]", "*.[tT][xX][tT]") if sys.platform.startswith("linux") else ("*.md", "*.txt")
            if method == "saveFile" and options != {
                "initialfile": "notes.md", "defaultextension": ".md", "filetypes": [("Notes", patterns)]
            }:
                raise RuntimeError("Missing save options")
            return path

        window.choose_path = select
        window.root.after(500, window.root.quit)
        window.root.mainloop()
        for button, label in [("Open file", "café.txt"), ("Multiple", '["a", "b"]'), ("Save as", "Canceled"), ("Folder", "Notes")]:
            find(tk.Button, button).invoke()
            find(tk.Label, label)
            if button == "Open file":
                find(tk.Button, "Show in folder").invoke()
                find(tk.Label, "Dialog unavailable")
        find(tk.Button, "Drop files").invoke()
        find(tk.Button, "Cancel drop").invoke()
        window.root.update()
        if window.drop_token is not None:
            raise RuntimeError("Drop listener survived cancellation")
        find(tk.Button, "Drop files").invoke()
        find(tk.Button, "Cancel drop")
        if window.drop_token is None:
            raise RuntimeError("Drop target unavailable")
        paths = [sys.executable]
        if window.root.tk.call(window.drop_handler, tuple(paths)) != "copy":
            raise RuntimeError("Registered drop handler refused an existing file")
        find(tk.Label, json.dumps(paths, ensure_ascii=False))
        for letter in "Ada":
            find(tk.Entry).insert("end", letter)
        find(tk.Label, "Welcome, Ada")
        field = find(tk.Entry)
        for _ in range(40):
            field.focus_force()
            window.root.after(50, window.root.quit)
            window.root.mainloop()
            field = find(tk.Entry)
            if window.root.focus_get() is field and window.field is not None:
                break
        else:
            raise RuntimeError("Field never received focus")
        slot = window.field
        count = window.runtime.nodes[slot]["typed"]
        window.runtime.set_text_and_selection(slot, [count, None, 0, 2])
        window.runtime.dirty = True
        window.schedule()
        field = find(tk.Entry)
        if field.get() != "Ada" or not field.selection_present() or field.index("sel.last") != 2:
            raise RuntimeError("Selection command lost the typed name or range")
        window.root.geometry("740x530")
        window.root.after(200, window.root.quit)
        window.root.mainloop()
        field = find(tk.Entry)
        if not field.selection_present() or field.index("sel.last") != 2:
            raise RuntimeError("Resize lost text selection")
        field.focus_force()
        field.event_generate("<Return>")
        find(tk.Label, "Welcome, Ada")
        if window.field is not None:
            raise RuntimeError("Submit did not dismiss focus")
        find(tk.Label, "Notifications paused")
        if window.root.title() != "Form — Notifications paused":
            raise RuntimeError("Window title did not reflect the form")
        find(tk.Checkbutton).invoke()
        find(tk.Label, "Pause notifications")
        if window.root.title() != title:
            raise RuntimeError("Window title did not reset")
        find(tk.Checkbutton).invoke()
        find(tk.Label, "Notifications paused")
        find(tk.Button, "Reset").invoke()
        find(tk.Label, "Welcome")
        window.root.after(150, window.root.quit)
        window.root.mainloop()
        field = find(tk.Entry)
        if window.root.focus_lastfor() is not field:
            raise RuntimeError("Reset did not focus name")
        if find(tk.Checkbutton).value.get() or find(tk.Entry).get():
            raise RuntimeError("Reset did not clear the form")
    else:
        for label, value in [("More", "1"), ("More", "2"), ("Less", "1")]:
            find(tk.Button, label).invoke()
            find(tk.Label, value)
        window.root.geometry("840x560")
        window.root.after(200, window.root.quit)
        window.root.mainloop()
        find(tk.Label, "1")
        if window.size != (840, 560):
            raise RuntimeError(f"Resize failed: {window.size}")
    print("Desktop smoke passed", title)


def main():
    if getattr(sys, "frozen", False):
        ext = {"win32": ".dll", "darwin": ".dylib"}.get(sys.platform, ".so")
        library = str(Path(sys._MEIPASS) / ("app" + ext))
        title = Path(sys.executable).stem
    else:
        library, title = sys.argv[1:3]
    app_file = Path(library).with_name("desktop-id.txt")
    app_id = app_file.read_text(encoding="ascii") if app_file.is_file() else None
    if app_id and sys.platform == "win32":
        import ctypes

        result = ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(app_id)
        if result != 0:
            raise OSError(f"Cannot set desktop app ID: {result}")
    root = tk.Tk(className=app_id) if app_id and sys.platform.startswith("linux") else tk.Tk()
    root.title(title)
    root.configure(bg="#fafafa")
    runtime = Runtime(library)
    try:
        window = Window(root, runtime)
        if "--smoke" in sys.argv:
            if "--expect-app-id" in sys.argv:
                pos = sys.argv.index("--expect-app-id") + 1
                if sys.argv[pos:pos + 1] != [app_id]:
                    raise RuntimeError("Desktop app ID missing from bundle")
            if app_id and sys.platform.startswith("linux"):
                if root.winfo_class().lower() != app_id.lower():
                    raise RuntimeError("Unexpected desktop window class")
                print("StartupWMClass=" + root.winfo_class())
            smoke(window, title)
        else:
            root.mainloop()
        if window.error:
            raise window.error
    finally:
        runtime.close()


if __name__ == "__main__":
    main()
