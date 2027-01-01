import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import window
from runtime import Runtime


class RevealTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.file = Path(folder.name) / "café's 100% #1.txt"
        self.file.touch()
        self.root = Mock()
        self.runtime = Runtime.__new__(Runtime)
        self.runtime.dialogs = {}
        self.runtime.step = Mock()
        self.runtime.timer_requests = []
        self.runtime.dirty = False
        self.runtime.focus_requests = []
        self.host = window.Window(self.root, self.runtime)
        self.runtime.answer_dialog = Mock(wraps=self.runtime.answer_dialog)

    def request(self, args):
        self.runtime.dialogs[3] = ("revealFile", json.dumps(args))
        self.host.prompt()

    @patch("window.start_reveal")
    def test_invalid_path(self, launch):
        for args in [[], [42], ["x", "y"], ["./name"], ["//network/share"], ["file:///tmp/a"], ["a\0b"],
                     [str(self.file.parent)], [str(self.file) + ".missing"]]:
            self.request(args)
            self.assertEqual(self.runtime.answer_dialog.call_args.args[:2], (3, 400))
        with patch.object(Path, "is_file", return_value=True):
            self.request([str(self.file) + "\udcff"])
            self.assertEqual(self.runtime.answer_dialog.call_args.args[:2], (3, 400))
        launch.assert_not_called()

    @patch("window.start_reveal")
    def test_wait_and_cancel(self, launch):
        launch.return_value.poll.side_effect = [None, 0]
        self.request([str(self.file)])
        launch.assert_called_once_with(self.file)
        self.runtime.answer_dialog.assert_not_called()
        self.runtime.dialogs.clear()
        self.root.after.call_args.args[1]()
        self.runtime.step.assert_not_called()
        self.assertFalse(self.host.dialog_pending)

    @patch("window.start_reveal")
    def test_reply(self, launch):
        for code, status in [(0, 200), (1, 503)]:
            launch.return_value.poll.return_value = code
            self.request([str(self.file)])
            self.assertEqual(self.runtime.answer_dialog.call_args.args[:2], (3, status))
        launch.side_effect = FileNotFoundError
        self.request([str(self.file)])
        self.assertEqual(self.runtime.answer_dialog.call_args.args[:2], (3, 503))

    @patch("ctypes.windll", create=True)
    def test_explorer_releases_the_shell_item_on_success_and_failure(self, api):
        shell = api.shell32
        api.ole32.CoInitialize.return_value = 0
        shell.ILCreateFromPathW.return_value = 0x100000001
        shell.SHOpenFolderAndSelectItems.return_value = 0
        with patch.object(window.sys, "platform", "win32"):
            self.request([str(self.file)])
            self.assertEqual(self.runtime.answer_dialog.call_args.args[:2], (3, 200))
            item, count, children, flags = shell.SHOpenFolderAndSelectItems.call_args.args
            self.assertEqual((item.value, count, children, flags), (0x100000001, 0, None, 0))
            shell.ILFree.assert_called_once_with(item)
            shell.SHOpenFolderAndSelectItems.return_value = -1
            self.request([str(self.file)])
            self.assertEqual(self.runtime.answer_dialog.call_args.args[:2], (3, 503))
            self.assertEqual(shell.ILFree.call_count, 2)
            self.assertEqual(api.ole32.CoUninitialize.call_count, 2)

    @patch("window.subprocess.Popen")
    def test_file_manager_arguments(self, spawn):
        with patch.object(window.sys, "platform", "darwin"):
            window.start_reveal(self.file)
            self.assertEqual(spawn.call_args.args[0], ["/usr/bin/open", "-R", str(self.file)])
        with patch.object(window.sys, "platform", "linux"):
            window.start_reveal(self.file)
            command = spawn.call_args.args[0]
            self.assertIn("org.freedesktop.FileManager1.ShowItems", command)
            self.assertEqual(command[-2], "['" + self.file.as_uri() + "']")
            self.assertNotIn("café", command[-2])


if __name__ == "__main__":
    unittest.main()
