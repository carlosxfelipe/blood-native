import argparse
import importlib.util
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

root = Path(__file__).resolve().parents[2]
parser = argparse.ArgumentParser(description="Run a Blood app in a desktop window")
parser.add_argument("app", type=Path)
parser.add_argument("--backend", choices=("auto", "tk", "wayland"), default="auto")
parser.add_argument("--app-id", help="Stable desktop identifier, for example org.example.Notes")
mode = parser.add_mutually_exclusive_group()
mode.add_argument("--smoke", action="store_true")
mode.add_argument("--bundle", type=Path, metavar="OUTPUT")
args = parser.parse_args()
if args.app_id is not None and (
    len(args.app_id) > 128
    or not re.fullmatch(r"[A-Za-z][A-Za-z0-9-]*(?:\.[A-Za-z][A-Za-z0-9-]*)+", args.app_id)
):
    parser.error("expected a reverse DNS app ID of at most 128 characters, such as org.example.Notes")
wayland = args.backend == "wayland" or (
    args.backend == "auto" and sys.platform == "linux"
    and os.environ.get("WAYLAND_DISPLAY") and not os.environ.get("DISPLAY")
)
if wayland:
    if sys.platform != "linux":
        parser.error("The native Wayland backend requires Linux")
    if importlib.util.find_spec("gi") is None:
        parser.error("Use /usr/bin/python3 with python3-gi and gir1.2-gtk-4.0 for Wayland")
elif importlib.util.find_spec("_tkinter") is None:
    parser.error("Install Python with Tk support (see standalone/desktop/README.md)")
if not shutil.which("blood"):
    parser.error("Install Blood 0.0.30 and put blood on PATH")
source = args.app.resolve() / "src"
if not (source / "package.blood").is_file():
    parser.error("Expected an app with src/package.blood")
out = root / ".build" / "desktop"
out.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory(dir=out) as tmp:
    project = Path(tmp)
    shutil.copytree(source, project / "src")
    shutil.copytree(root / "blood/native", project / ".blood-native/native")
    shutil.copytree(root / "standalone/host", project / ".blood-native/host")
    (project / "workspace.blood").write_text(
        'Workspace { members: ["src", ".blood-native/native", ".blood-native/host"], toolchain: "0.0.30" }'
    )
    ext = {"win32": ".dll", "darwin": ".dylib"}.get(sys.platform, ".so")
    library = project / ("app" + ext)
    build = subprocess.run(
        [
            "blood",
            "build",
            "bn_host",
            "--release",
            "--emit",
            "cdylib",
            "-o",
            str(library),
        ],
        cwd=project,
        check=False,
    )
    if build.returncode:
        sys.exit(build.returncode)
    identity = []
    if args.app_id:
        app_file = project / "desktop-id.txt"
        app_file.write_text(args.app_id, encoding="ascii")
        identity = ["--add-data", str(app_file) + ":."]
        if sys.platform == "darwin":
            identity += ["--osx-bundle-identifier", args.app_id]
    if args.bundle:
        if not wayland and importlib.util.find_spec("PyInstaller") is None:
            parser.error("Install PyInstaller 6.22.3 to bundle an app")
        name = args.app.resolve().name
        if not re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_-]{0,63}", name):
            parser.error(
                "Use a short project directory name with letters, digits, underscores or hyphens"
            )
        target = args.bundle.absolute()
        if target.exists() or target.is_symlink():
            parser.error("Choose a new output path")
        folder = project / "dist"
        program = name.capitalize()
    if wayland:
        folder = project / "wayland"
        folder.mkdir()
        desktop = Path(__file__).resolve().parent
        shutil.copy2(desktop / "runtime.py", folder)
        shutil.copy2(library, folder)
        if args.app_id:
            shutil.copy2(app_file, folder)
        launcher = folder / (program if args.bundle else "Preview")
        launcher.write_text("#!/usr/bin/python3 -B\n" + (desktop / "wayland.py").read_text(encoding="utf8"), encoding="utf8")
        launcher.chmod(0o755)
        (folder / "title.txt").write_text(args.app.resolve().name, encoding="utf8")
        if args.bundle:
            shutil.copytree(folder, target)
            print(target)
            sys.exit(0)
        sys.exit(subprocess.run([sys.executable, "-B", launcher] + (["--smoke"] if args.smoke else [])).returncode)
    if args.bundle:
        result = subprocess.run(
            [
                sys.executable,
                "-m",
                "PyInstaller",
                "--windowed",
                "--onedir",
                *identity,
                *(["--strip"] if sys.platform == "linux" else []),
                "--name",
                program,
                "--distpath",
                str(folder),
                "--workpath",
                str(project / "build"),
                "--specpath",
                str(project),
                "--add-binary",
                str(library) + ":.",
                str(root / "standalone/desktop/window.py"),
            ],
            cwd=project,
            check=False,
        )
        if result.returncode:
            sys.exit(result.returncode)
        bundle = folder / (program + ".app" if sys.platform == "darwin" else program)
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copytree(bundle, target, symlinks=True)
        print(target)
        sys.exit(0)
    process = subprocess.run(
        [
            sys.executable,
            "-B",
            str(root / "standalone/desktop/window.py"),
            str(library),
            args.app.resolve().name,
        ]
        + (["--smoke"] if args.smoke else []),
        check=False,
    )
    sys.exit(process.returncode)
