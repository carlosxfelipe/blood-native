import json
import tempfile
import tkinter as tk
import unittest
from unittest.mock import Mock, patch

from runtime import Runtime
from window import Window, dialog_options, entry_index


class FieldTests(unittest.TestCase):
    def test_stale_selection_does_not_replace_text_or_caret(self):
        runtime = Runtime.__new__(Runtime)
        field = {"props": {}}
        runtime.nodes = {1: field}
        runtime.listeners = {"topChange": (7, [])}
        runtime.step = Mock()
        runtime.change(1, "bload")
        runtime.set_text_and_selection(1, [1, None, 1, 3])
        self.assertEqual(field["props"]["text"], "bload")
        self.assertEqual(field["selection"], (1, 3))
        runtime.change(1, "blooad")
        self.assertNotIn("selection", field)
        runtime.set_text_and_selection(1, [2, None, 4, 4])
        runtime.set_text_and_selection(1, [1, "BLOAD", 1, 3])
        self.assertEqual(field["props"]["text"], "blooad")
        self.assertEqual(field["selection"], (4, 4))
        self.assertEqual(runtime.step.call_count, 2)

    def test_utf16_offsets(self):
        field = Mock()
        field.get.return_value = "a🩸b"
        field.tk.call.side_effect = lambda _, __, prefix: len(prefix)
        self.assertEqual(entry_index(field, 2), 1)
        self.assertEqual(entry_index(field, 3), 2)
        self.assertEqual(entry_index(field, 10), 3)


class WindowOptionsTests(unittest.TestCase):
    def setUp(self):
        self.root = Mock()
        self.root.title.return_value = "Notes"
        self.root.minsize.return_value = (320, 260)
        self.root.maxsize.return_value = (1920, 1080)
        self.runtime = Mock(dialogs={}, timer_requests=[], dirty=False, focus_requests=[])
        self.window = Window(self.root, self.runtime)
        self.runtime.answer_dialog.side_effect = lambda token, *_: self.runtime.dialogs.pop(token)
        self.root.reset_mock()

    def request(self, args, status):
        self.runtime.dialogs[5] = ("configureWindow", json.dumps(args))
        self.window.prompt()
        self.assertEqual(self.runtime.answer_dialog.call_args.args[:2], (5, status))

    def test_title_and_restore_without_resizing(self):
        self.request([{"title": "café — 文"}], 200)
        self.root.title.assert_called_once_with("café — 文")
        self.request([{"title": None}], 200)
        self.root.title.assert_called_with("Notes")
        self.root.geometry.assert_not_called()

    def test_size_without_renaming(self):
        self.request([{"width": 800, "height": 500}], 200)
        self.root.geometry.assert_called_once_with("800x500")
        self.root.title.assert_not_called()

    def test_reject_before_changing_window(self):
        for values in [[], [{}], [{"title": "Notes"}, {}], [{"title": " "}], [{"title": "a\nb"}],
                       [{"title": "\udcff"}], [{"width": 800}], [{"height": 400}], [{"width": True, "height": 500}],
                       [{"title": "Changed", "width": 2500, "height": 500}], [{"width": 500, "height": 0}],
                       [{"width": 500.0, "height": 500}], [{"other": "value"}]]:
            self.request(values, 400)
        self.root.title.assert_not_called()
        self.root.geometry.assert_not_called()


class DialogTests(unittest.TestCase):
    @patch("window.sys.platform", "linux")
    def test_linux_extension_matches_mixed_case(self):
        interp = tk.Tcl()
        for method in ("saveFile", "openFile", "openFiles"):
            options = dialog_options(method, '[{"extensions":["mp4"]}]')
            patterns = options["filetypes"][0][1]
            if method == "saveFile":
                pattern = patterns
            else:
                literal, pattern = patterns
                self.assertEqual(literal, "*.mp4")
            for name in ("clip.mp4", "clip.MP4", "clip.Mp4"):
                self.assertTrue(interp.call("string", "match", pattern, name))
            self.assertFalse(interp.call("string", "match", pattern, "clip.mp4x"))
        self.assertEqual(dialog_options("saveFile", '[{"extensions":["mp4"]}]')["defaultextension"], ".mp4")

    @patch("window.sys.platform", "darwin")
    def test_mime_groups(self):
        args = '[{"filters":[{"label":"Photos","mimeTypes":["image/png","IMAGE/JPEG","image/png"]}]}]'
        options = dialog_options("saveFile", args)
        label, types = options["filetypes"][0]
        self.assertEqual(label, "Photos")
        self.assertEqual(options["defaultextension"], ".png")
        self.assertEqual(types.count("*.png"), 1)
        self.assertTrue({"*.jpg", "*.jpeg"}.issubset(types))
        images = dialog_options("openFiles", '[{"filters":[{"label":"Images","mimeTypes":["image/*"]}]}]')
        patterns = images["filetypes"][0][1]
        self.assertIn("*.png", patterns)
        self.assertNotIn("*.txt", patterns)
        self.assertEqual(dialog_options("openFile", "[]"), {})

    @patch("window.filedialog.askopenfilenames")
    def test_multiple(self, picker):
        window = Mock()
        picker.return_value = ("a b", "café")
        self.assertEqual(Window.choose_path(window, "openFiles"), '["a b", "café"]')
        picker.return_value = ()
        self.assertEqual(Window.choose_path(window, "openFiles"), "[]")
        picker.return_value = "{a b} c"
        window.root.tk.splitlist.return_value = ("a b", "c")
        self.assertEqual(Window.choose_path(window, "openFiles"), '["a b", "c"]')

    @patch("window.sys.platform", "win32")
    @patch("window.filedialog.asksaveasfilename")
    def test_save_options(self, picker):
        window = Mock()
        window.choose_path = Window.choose_path.__get__(window)
        args = '[{"title":"Export","name":"café.txt","extensions":["txt","md"]}]'
        window.runtime.dialogs = {2: ("saveFile", args)}
        picker.return_value = "report.txt"
        Window.prompt(window)
        picker.assert_called_once_with(parent=window.root, title="Export", initialfile="café.txt",
            defaultextension=".txt", filetypes=[("TXT", "*.txt"), ("MD", "*.md")])
        window.runtime.answer_dialog.assert_called_once_with(2, 200, "report.txt")

    @patch("window.sys.platform", "win32")
    @patch("window.filedialog.asksaveasfilename")
    def test_grouped_save_and_cancel(self, picker):
        window = Mock()
        window.choose_path = Window.choose_path.__get__(window)
        groups = [{"label": "Notes", "extensions": ["md", "txt"]}, {"label": "Data", "extensions": ["csv"]}]
        with tempfile.TemporaryDirectory(prefix="café ") as folder:
            window.runtime.dialogs = {4: ("saveFile", json.dumps([{"filters": groups, "initialDirectory": folder}]))}
            picker.return_value = ""
            Window.prompt(window)
            picker.assert_called_once_with(parent=window.root, initialdir=folder, defaultextension=".md",
                filetypes=[("Notes", ("*.md", "*.txt")), ("Data", ("*.csv",))])
            window.runtime.answer_dialog.assert_called_once_with(4, 200, "")

    def test_starting_directory(self):
        with tempfile.TemporaryDirectory() as folder:
            for method in ("openFile", "openFiles", "chooseFolder"):
                window = Mock()
                window.runtime.dialogs = {5: (method, json.dumps([{"initialDirectory": folder}]))}
                window.choose_path.return_value = ""
                Window.prompt(window)
                window.choose_path.assert_called_once_with(method, initialdir=folder)
        for invalid in (folder, __file__, ".", "//server/share", 5, "file:///somewhere"):
            window = Mock()
            window.runtime.dialogs = {6: ("chooseFolder", json.dumps([{"initialDirectory": invalid}]))}
            Window.prompt(window)
            window.choose_path.assert_not_called()
            self.assertEqual(window.runtime.answer_dialog.call_args.args[1], 400)

    def test_reject_invalid_options(self):
        for method, args in [
            ("openFile", '[{"name":"out"}]'),
            ("saveFile", '[{"name":"../out"}]'),
            ("openFiles", '[{"extensions":["*"]}]'),
            ("chooseFolder", '[{"extensions":["txt"]}]'),
            ("saveFile", '[{"title":2}]'),
            ("openFile", '[{"filters":[]}]'),
            ("openFiles", '[{"filters":[null]}]'),
            ("openFiles", '[{"filters":[{"label":"Photos","mimeTypes":[]}]}]'),
            ("openFiles", '[{"filters":[{"label":"Photos","mimeTypes":["image/png",null]}]}]'),
            ("saveFile", '[{"filters":[{"label":"Photos","mimeTypes":["image/unknown"]}]}]'),
            ("openFile", '[{"filters":[{"label":"Photos","mimeTypes":["image/png"],"extensions":["png"]}]}]'),
            ("openFile", '[{"filters":[{"label":" ","extensions":["jpg"]}]}]'),
            ("saveFile", '[{"filters":[{"label":"Text","extensions":["*.txt"]}]}]'),
            ("chooseFolder", '[{"filters":[{"label":"Text","extensions":["txt"]}]}]'),
            ("openFile", '[{"extensions":["md"],"filters":[{"label":"Text","extensions":["txt"]}]}]'),
            ("openFile", '[{},{}]'),
            ("openFile", '[{"unknown":0}]'),
        ]:
            window = Mock()
            window.runtime.dialogs = {3: (method, args)}
            Window.prompt(window)
            self.assertEqual(window.runtime.answer_dialog.call_args.args[1], 400)
            window.choose_path.assert_not_called()

    def test_arguments(self):
        for args, status in [("[ ]", 200), ("[1]", 400), ("{", 400), ("null", 400)]:
            window = Mock()
            window.runtime.dialogs = {1: ("openFile", args)}
            window.choose_path.return_value = ""
            Window.prompt(window)
            self.assertEqual(window.runtime.answer_dialog.call_args.args[1], status)
            self.assertEqual(window.choose_path.called, status == 200)

    def test_redraw_with_tcl_focus(self):
        window = Mock()
        window.root.focus_get.side_effect = KeyError("tk_filedialog")
        window.root.winfo_children.return_value = []
        window.runtime.focus_requests = []
        window.widgets = {}
        window.field = None
        Window.render(window)
        window.build.assert_called_once_with(window.root, window.runtime.root)


if __name__ == "__main__":
    unittest.main()
