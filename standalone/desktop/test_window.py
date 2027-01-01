import unittest
from unittest.mock import Mock

from window import Window


class DialogTests(unittest.TestCase):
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
