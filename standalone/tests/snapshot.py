import ctypes as c
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


class Snapshot(unittest.TestCase):
    def test_counter_round_trip(self):
        root = Path(__file__).resolve().parents[2]
        with tempfile.TemporaryDirectory() as tmp:
            tree = Path(tmp).resolve()
            for name in ["blood/native", "standalone/host", "standalone/layout"]:
                shutil.copytree(root / name, tree / name)
            for name in ["standalone/prepare.sh", "standalone/watch.blood.inc"]:
                shutil.copy2(root / name, tree / name)
            project = tree / ".build/standalone/project"
            env = dict(os.environ, BLOOD_APP=str(root / "examples/counter"), PLASMA_WATCH_SESSION="a" * 32)
            subprocess.run(["bash", tree / "standalone/prepare.sh", project], env=env, check=True)
            library = project / ("app.dylib" if sys.platform == "darwin" else "app.so")
            subprocess.run(["blood", "build", "bn_host", "--release", "--emit", "cdylib", "-o", library],
                           cwd=project, check=True)
            lib = c.CDLL(str(library))
            handle = (c.c_uint32 * 2)()
            self.assertEqual(lib.bn_open(handle, c.c_size_t(8)), 1)
            try:
                payload = b'[]\n{"count":41}'
                self.assertEqual(lib.bn_load(*handle, payload, c.c_size_t(len(payload))), 1)
                for invalid in (b'{}', b'[]\n{"count":"wrong"}', b'[]\n\xff'):
                    self.assertEqual(lib.bn_load(*handle, invalid, c.c_size_t(len(invalid))), 2)
                buf = c.create_string_buffer(128)
                needed = lib.bn_save(*handle, buf, c.c_size_t(1))
                self.assertGreater(needed, 1)
                self.assertEqual(buf.raw, bytes(128))
                self.assertEqual(lib.bn_save(*handle, buf, c.c_size_t(len(buf))), needed)
                spots, state = buf.raw[:needed].split(b'\n', 1)
                self.assertEqual(json.loads(spots), [])
                self.assertEqual(json.loads(state), {"count": 41})
            finally:
                self.assertEqual(lib.bn_close(*handle), 1)
            env.pop("PLASMA_WATCH_SESSION")
            subprocess.run(["bash", tree / "standalone/prepare.sh", project], env=env, check=True)
            for name in ["host.blood", "package.blood"]:
                self.assertEqual((project / ".blood-native/host" / name).read_bytes(),
                                 (tree / "standalone/host" / name).read_bytes())


if __name__ == "__main__":
    unittest.main()
