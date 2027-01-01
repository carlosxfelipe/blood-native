import unittest
from unittest.mock import Mock, patch

from window import Window


class DialogTests(unittest.TestCase):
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
