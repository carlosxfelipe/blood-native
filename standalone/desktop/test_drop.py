import json
import tempfile
import tkinter as tk
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from window import Window


class DropTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.paths = [str(Path(self.folder.name, name)) for name in ("one two", "café {3}.txt")]
        for path in self.paths:
            Path(path).touch()
        self.root = Mock()
        self.root.tk.splitlist = tk.Tcl().splitlist
        self.runtime = Mock(dialogs={}, timer_requests=[], dirty=False, focus_requests=[])
        self.window = Window(self.root, self.runtime)
        self.runtime.answer_dialog.side_effect = lambda token, *_: self.runtime.dialogs.pop(token)

    def arm(self):
        self.runtime.dialogs[5] = ("dropFiles", "[]")
        with patch("window.enable_drops", return_value="handler"):
            self.window.prompt()

    def test_one_shot(self):
        data = tk._join(self.paths)
        self.assertEqual(self.window.drop(data), "refuse_drop")
        self.arm()
        self.runtime.answer_dialog.assert_not_called()
        self.assertEqual(self.window.drop(data), "copy")
        self.runtime.answer_dialog.assert_called_once_with(5, 200, json.dumps(self.paths, ensure_ascii=False))
        self.assertEqual(self.window.drop(data), "refuse_drop")

    def test_invalid_or_cancelled(self):
        self.arm()
        for item in ("", "{", "../file", "file:///tmp/example", self.folder.name, "//server/share"):
            self.assertEqual(self.window.drop(item), "refuse_drop")
        self.runtime.dialogs.clear()
        self.window.schedule()
        self.assertEqual(self.window.drop(tk._join(self.paths)), "refuse_drop")
        self.runtime.answer_dialog.assert_not_called()

    def test_concurrent_drop_does_not_steal_the_first(self):
        self.arm()
        self.runtime.dialogs[6] = ("dropFiles", "[]")
        self.window.prompt()
        self.assertEqual(self.runtime.answer_dialog.call_args.args[:2], (6, 409))
        self.assertEqual(self.window.drop(tk._join(self.paths)), "copy")
        self.assertEqual(self.runtime.answer_dialog.call_args.args[:2], (5, 200))

    def test_unavailable_or_invalid(self):
        with patch("window.enable_drops", side_effect=ImportError):
            self.runtime.dialogs[6] = ("dropFiles", "[]")
            self.window.prompt()
            self.assertEqual(self.runtime.answer_dialog.call_args.args[:2], (6, 503))
            self.runtime.dialogs[7] = ("dropFiles", "[{}]")
            self.window.prompt()
            self.assertEqual(self.runtime.answer_dialog.call_args.args[:2], (7, 400))


if __name__ == "__main__":
    unittest.main()
