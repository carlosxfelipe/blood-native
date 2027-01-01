import plistlib
import subprocess
import sys
import tempfile
from pathlib import Path


def run(*args):
    subprocess.run(args, check=True, timeout=180)


root = Path(__file__).resolve().parents[2]
build = root / "standalone/desktop/build.py"
run(sys.executable, build.with_name("test_window.py"))
run(sys.executable, build.with_name("test_drop.py"))
run(sys.executable, build.with_name("test_reveal.py"))
for bad_id in ("", "counter", "org..app", "org.3app", "org.a/b", "org.app\n", "org." + "a" * 125):
    invalid = subprocess.run(
        [sys.executable, build, "examples/counter", "--app-id", bad_id, "--smoke"],
        capture_output=True, text=True, timeout=20,
    )
    if invalid.returncode != 2 or "expected a reverse DNS" not in invalid.stderr:
        raise RuntimeError(f"Unexpected app ID validation for {bad_id!r}: {invalid.stderr}")
with tempfile.TemporaryDirectory() as folder:
    for source in ("examples/counter", "standalone/desktop/form"):
        app = root / source
        name = app.name.capitalize()
        bundle = Path(folder) / (name + ".app" if sys.platform == "darwin" else name)
        identity = ["--app-id", "org.example.Counter"] if name == "Counter" else []
        run(sys.executable, build, app, *identity, "--smoke")
        run(sys.executable, build, app, *identity, "--bundle", bundle)
        executable = bundle / (name + ".exe" if sys.platform == "win32" else name)
        if sys.platform == "darwin":
            executable = bundle / "Contents/MacOS" / name
            run("codesign", "--verify", "--deep", "--strict", bundle)
            if identity:
                info = plistlib.loads((bundle / "Contents/Info.plist").read_bytes())
                if info["CFBundleIdentifier"] != identity[1]:
                    raise RuntimeError("Missing bundle identifier")
        run(executable, "--smoke", *(["--expect-app-id", identity[1]] if identity else []))
        size = sum(
            p.stat().st_size
            for p in bundle.rglob("*")
            if not p.is_symlink() and p.is_file()
        )
        print(f"{name} bundle: {size:,} bytes", flush=True)
        if size > 48 * 1024 * 1024:
            raise RuntimeError("Desktop bundle exceeded 48 MiB")
