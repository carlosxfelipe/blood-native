import json
import os
import re
import sys
from pathlib import Path

import gi

from runtime import Runtime, pack

os.environ["GDK_BACKEND"] = "wayland"
gi.require_version("Gtk", "4.0")
from gi.repository import Gio, GLib, Gtk


class Window:
    def __init__(self, app, title, runtime):
        self.title = title
        self.runtime = runtime
        self.widgets = {}
        self.timers = {}
        self.updating = False
        self.pending = False
        self.size = None
        self.root = Gtk.ApplicationWindow(application=app, title=title)
        self.root.set_default_size(680, 500)
        self.root.connect("realize", self.realize)
        self.event(self.runtime.resize, 680, 500)
        self.root.present()

    def realize(self, root):
        root.get_surface().connect("layout", self.layout)

    def layout(self, surface, width, height):
        size = width, height, surface.get_scale_factor()
        if self.size != size and width > 0 and height > 0:
            self.size = size
            self.event(self.runtime.resize, *size)

    def event(self, action, *args):
        if not self.updating:
            action(*args)
            if not self.pending:
                self.pending = True
                GLib.idle_add(self.render)

    def text(self, slot):
        node = self.runtime.nodes[slot]
        return node["props"].get("text", "") + "".join(self.text(child) for child in node["children"])

    def create(self, kind, slot):
        widget = kind()
        if kind == Gtk.Button:
            widget.connect("clicked", lambda w: self.event(self.runtime.tap, slot, 0, 0, w.get_width(), w.get_height()))
        elif kind == Gtk.Entry:
            widget.connect("changed", lambda w: self.event(self.runtime.change, slot, w.get_text()))
            widget.connect("activate", lambda w: self.event(self.runtime.field_event, slot, "topSubmitEditing"))
            focus = Gtk.EventControllerFocus()
            focus.connect("enter", lambda _: self.event(self.runtime.field_event, slot, "topFocus"))
            focus.connect("leave", lambda _: self.event(self.runtime.field_event, slot, "topBlur"))
            widget.add_controller(focus)
        elif kind == Gtk.Switch:
            widget.connect("notify::active", lambda w, _: self.event(self.runtime.change, slot, w.get_active()))
            widget.set_valign(Gtk.Align.CENTER)
        return widget

    def build(self, slot, widgets):
        node = self.runtime.nodes[slot]
        props = node["props"]
        kind = Gtk.Button if props.get("accessibilityRole") == "button" else {
            "Paragraph": Gtk.Label, "TextInput": Gtk.Entry, "Switch": Gtk.Switch,
            "View": Gtk.Box, "RNCSafeAreaProvider": Gtk.Box,
        }[node["kind"]]
        widget = self.widgets.get(slot)
        if not isinstance(widget, kind):
            widget = self.create(kind, slot)
        widgets[slot] = widget
        widget.set_sensitive(not props.get("disabled", False))
        widget.set_size_request(int(props.get("width", -1)) if isinstance(props.get("width"), (float, int)) else -1,
                                int(props.get("height", -1)) if isinstance(props.get("height"), (float, int)) else -1)
        if kind in (Gtk.Button, Gtk.Label):
            widget.set_label(self.text(slot))
        elif kind == Gtk.Entry:
            value = props.get("text", "")
            if widget.get_text() != value:
                widget.set_text(value)
            widget.set_editable(props.get("editable", True))
            widget.set_visibility(not props.get("secureTextEntry", False))
            widget.set_placeholder_text(props.get("placeholder", ""))
            if "selection" in node:
                widget.select_region(*(len(value.encode("utf-16-le")[:n * 2].decode("utf-16-le", "ignore"))
                                       for n in node.pop("selection")))
        elif kind == Gtk.Switch:
            widget.set_active(props.get("value", False))
        else:
            row = props.get("flexDirection") == "row"
            widget.set_orientation(Gtk.Orientation.HORIZONTAL if row else Gtk.Orientation.VERTICAL)
            widget.set_spacing(int(props.get("gap", 0)))
            widget.set_halign(Gtk.Align.CENTER if props.get("alignItems" if not row else "justifyContent") == "center" else Gtk.Align.FILL)
            widget.set_valign(Gtk.Align.CENTER if props.get("alignItems" if row else "justifyContent") == "center" else Gtk.Align.FILL)
            for edge, axis in (("start", "Horizontal"), ("end", "Horizontal"), ("top", "Vertical"), ("bottom", "Vertical")):
                getattr(widget, "set_margin_" + edge)(int(props.get("padding" + axis, props.get("padding", 0))))
            items = [self.build(child, widgets) for child in node["children"]]
            old = widget.get_first_child()
            while old:
                following = old.get_next_sibling()
                if old not in items:
                    widget.remove(old)
                old = following
            previous = None
            for child, item in zip(node["children"], items):
                flex = bool(self.runtime.nodes[child]["props"].get("flex"))
                item.set_hexpand(row and flex)
                item.set_vexpand(not row and flex)
                if item.get_parent() is not widget:
                    if item.get_parent():
                        item.get_parent().remove(item)
                    widget.insert_child_after(item, previous)
                elif item.get_prev_sibling() is not previous:
                    widget.reorder_child_after(item, previous)
                previous = item
        return widget

    def configure(self, args):
        try:
            options, = json.loads(args)
            if not isinstance(options, dict) or not options or options.keys() - {"title", "width", "height"}:
                raise ValueError
            title = options.get("title", self.root.get_title())
            if title is None:
                title = self.title
            if not isinstance(title, str) or not title.strip() or title.splitlines() != [title] or "\0" in title:
                raise ValueError
            title.encode()
            if "width" in options or "height" in options:
                width, height = options.get("width"), options.get("height")
                if type(width) is not int or type(height) is not int or not (320 <= width <= 32767 and 260 <= height <= 32767):
                    raise ValueError
                self.root.set_default_size(width, height)
            self.root.set_title(title)
            return 200, ""
        except (TypeError, ValueError, RecursionError):
            return 400, "Invalid window options"

    def fire(self, token):
        self.timers.pop(token)
        self.event(self.runtime.step, pack(4, token))

    def render(self):
        self.pending = False
        self.updating = True
        if self.runtime.dirty:
            self.runtime.dirty = False
            widgets = {}
            content = self.build(self.runtime.root, widgets)
            if self.root.get_child() is not content:
                self.root.set_child(content)
            self.widgets = widgets
        self.updating = False
        focus, self.runtime.focus_requests = self.runtime.focus_requests, []
        for command, slot in focus:
            widget = self.widgets.get(slot)
            if command == "focus" and widget:
                widget.grab_focus()
            elif command == "blur" and widget:
                focused = self.root.get_focus()
                if focused and (focused is widget or focused.is_ancestor(widget)):
                    self.root.set_focus(None)
        for token, delay in self.runtime.timer_requests:
            if token in self.timers:
                GLib.source_remove(self.timers.pop(token))
            if delay is not None:
                self.timers[token] = GLib.timeout_add(max(1, round(delay)), self.fire, token)
        self.runtime.timer_requests.clear()
        if self.runtime.dialogs:
            token, (method, args) = next(iter(self.runtime.dialogs.items()))
            reply = self.configure(args) if method == "configureWindow" else (503, "Service unavailable on Wayland")
            self.event(self.runtime.answer_dialog, token, *reply)


def smoke(window):
    def find(kind, label=None):
        for widget in window.widgets.values():
            if isinstance(widget, kind) and (label is None or widget.get_label() == label):
                return widget
        raise RuntimeError(f"Missing {kind} {label}")

    if not window.root.get_mapped():
        raise RuntimeError("The Wayland surface did not map")
    if window.title.lower() == "form":
        entry = find(Gtk.Entry)
        entry.grab_focus()
        window.runtime.focus_requests.append(("blur", -1))
        entry.set_text("Ada")
        yield
        focused = window.root.get_focus()
        if not focused or not (focused is entry or focused.is_ancestor(entry)):
            raise RuntimeError("A stale blur cleared the focused entry")
        find(Gtk.Label, "Welcome, Ada")
        find(Gtk.Switch).set_active(True)
        yield
        find(Gtk.Label, "Notifications paused")
        if window.root.get_title() != "Form — Notifications paused":
            raise RuntimeError("The form title did not change")
        find(Gtk.Button, "Reset").emit("clicked")
        yield
        find(Gtk.Label, "Welcome")
        if window.root.get_title() != window.title or find(Gtk.Switch).get_active():
            raise RuntimeError("The form did not reset")
    else:
        for button, label in (("More", "1"), ("More", "2"), ("Less", "1")):
            find(Gtk.Button, button).emit("clicked")
            yield
            find(Gtk.Label, label)
    print("Wayland smoke passed", window.title)
    window.root.close()


def main():
    folder = Path(__file__).resolve().parent
    title = (folder / "title.txt").read_text(encoding="utf8")
    identity = folder / "desktop-id.txt"
    app_id = identity.read_text(encoding="ascii") if identity.exists() else "dev.bloodnative.App" + re.sub("[^A-Za-z0-9]", "", title)[:90]
    GLib.set_prgname(app_id)
    app = Gtk.Application(application_id=app_id, flags=Gio.ApplicationFlags.NON_UNIQUE)
    runtime = Runtime(str(folder / "app.so"))
    errors = []

    def failed(kind, error, trace):
        errors.append(error)
        app.quit()

    def activate(application):
        window = Window(application, title, runtime)
        if "--smoke" in sys.argv:
            actions = smoke(window)
            def advance():
                if not window.widgets or window.pending or not window.root.get_mapped():
                    return True
                return next(actions, False) is not False

            GLib.timeout_add(120, advance)

    sys.excepthook = failed
    app.connect("activate", activate)
    try:
        result = app.run([sys.argv[0]])
    finally:
        runtime.close()
        sys.excepthook = sys.__excepthook__
    if errors:
        raise errors[0]
    return result


if __name__ == "__main__":
    sys.exit(main())
