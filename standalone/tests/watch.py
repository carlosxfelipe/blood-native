from io import StringIO
from pathlib import Path
import runpy
import subprocess
from threading import Barrier
import tempfile
import unittest
from unittest.mock import patch

module = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'watch.py'))


class WatchTest(unittest.TestCase):
    def test_keep_state_session_ends_with_watch(self):
        app = Path(__file__).resolve().parents[2] / 'examples' / 'counter'

        def repeat(_, build):
            build()
            build()

        def sessions(*arguments):
            argv = ['watch', 'both', str(app), '--ios-device', 'air', '--android-device', 'emulator-5586', *arguments]
            with patch('sys.argv', argv), patch.dict(module['main'].__globals__, {'watch': repeat}), patch('subprocess.run') as run:
                run.return_value.returncode = 0
                module['main']()
                self.assertEqual(run.call_count, 4)
                return {call.kwargs['env'].get('PLASMA_WATCH_SESSION') for call in run.call_args_list}

        with patch.dict('os.environ', {'PLASMA_WATCH_SESSION': 'inherited'}), patch('sys.stdout', StringIO()):
            self.assertEqual(sessions(), {None})
            first = sessions('--keep-state')
            self.assertEqual(len(first), 1)
            self.assertRegex(next(iter(first)), r'^[a-f0-9]{32}$')
            self.assertNotEqual(sessions('--keep-state'), first)

    def test_keep_state_rejects_android_hardware_before_build(self):
        app = Path(__file__).resolve().parents[2] / 'examples' / 'counter'
        argv = ['watch', 'android', str(app), 'usb-phone', '--keep-state']
        with patch('sys.argv', argv), patch('subprocess.run') as run, patch('sys.stderr', StringIO()) as log, self.assertRaises(SystemExit) as error:
            module['main']()
        self.assertEqual(error.exception.code, 2)
        self.assertIn('requires an Android emulator', log.getvalue())
        run.assert_not_called()

    def test_both_pin_one_device_per_platform_and_retry_after_failure(self):
        discovery = ['[{"id":"air"}]', '[{"id":"emulator-5586"}]']
        with patch('subprocess.check_output', side_effect=discovery) as query, patch.dict('os.environ', {'ANDROID_SERIAL': ''}):
            commands = module['commands'](Path('/my app'), 'both')
            launches = []
            together = Barrier(2, timeout=5)

            def run(command, *, env):
                together.wait()
                launches.append(command[2:])
                return subprocess.CompletedProcess(command, int(command[2] == 'ios' and len(launches) <= 2))

            with patch('subprocess.run', side_effect=run):
                self.assertEqual(module['rebuild'](commands), ['ios'])
                self.assertEqual(module['rebuild'](commands), [])
            self.assertEqual(query.call_count, 2)
            self.assertCountEqual(launches, [['ios', Path('/my app'), 'air'], ['android', Path('/my app'), 'emulator-5586']] * 2)

    def test_explicit_ids_and_serial_override_discovery(self):
        with patch('subprocess.check_output', side_effect=AssertionError), patch.dict('os.environ', {'ANDROID_SERIAL': 'env'}):
            commands = module['commands'](Path('/app'), 'both', 'air', 'serial')
            self.assertEqual([c[-1] for c in commands], ['air', 'serial'])
            self.assertEqual(module['commands'](Path('/app'), 'android')[0][-1], 'env')

    def test_ambiguous_target_stops_before_first_build(self):
        for targets in ('[]', '[{"id":"one"},{"id":"two"}]'):
            with patch('subprocess.check_output', return_value=targets), self.assertRaisesRegex(ValueError, 'plasma devices ios'):
                module['commands'](Path('/app'), 'both')

    def test_removing_invalid_config_retries_build(self):
        for kind in ('directory', 'dangling link'):
            with self.subTest(kind=kind), tempfile.TemporaryDirectory() as directory:
                app = Path(directory)
                config = app / 'plasma.json'
                if kind == 'directory':
                    config.mkdir()
                else:
                    config.symlink_to('missing')
                builds = []

                def run():
                    invalid = config.is_dir() or config.is_symlink()
                    builds.append(invalid)
                    return 2 if invalid else 0

                def edits():
                    if config.is_symlink():
                        config.unlink()
                    else:
                        config.rmdir()
                    yield
                    yield
                    yield

                steps = edits()
                with self.assertRaises(StopIteration):
                    module['watch'](app, run, lambda _: next(steps))
                self.assertEqual(builds, [True, False])

    def test_config_link_tracks_target(self):
        with tempfile.TemporaryDirectory() as directory:
            app = Path(directory)
            target = app / 'config'
            target.write_text('{}')
            (app / 'plasma.json').symlink_to(target)
            before = module['snapshot'](app)
            target.write_text('{"name":"new"}')
            self.assertNotEqual(before, module['snapshot'](app))

    def test_batch_and_retry(self):
        with tempfile.TemporaryDirectory() as directory:
            app = Path(directory)
            src = app / 'src'
            src.mkdir()
            source = src / 'main.blood'
            source.write_text('a')
            builds = []

            def run():
                builds.append(source.read_text())
                if len(builds) == 1:
                    source.write_text('bad edit')
                return 1 if len(builds) == 1 else 0

            def edits():
                yield
                source.write_text('fixed')
                yield
                yield
                yield
                (app / 'unrelated').touch()
                yield
                (app / 'plasma.json').write_text('{}')
                yield
                yield
                source.rename(src / 'other.blood')
                source.write_text('new')
                yield
                yield

            steps = edits()
            with self.assertRaises(StopIteration):
                module['watch'](app, run, lambda _: next(steps))
            self.assertEqual(builds, ['a', 'fixed', 'fixed', 'new'])


if __name__ == '__main__':
    unittest.main()
