import argparse
from collections import Counter
import json
from pathlib import Path
import plistlib
from xml.parsers.expat import ExpatError
from zipfile import BadZipFile, ZipFile


def measure(path):
    if path.suffix == '.apk':
        with ZipFile(path) as apk:
            if 'AndroidManifest.xml' not in apk.namelist():
                raise ValueError('Missing AndroidManifest.xml')
            files = [(f.filename, f.file_size) for f in apk.infolist() if not f.is_dir()]
        actual = path.stat().st_size
    elif path.suffix == '.app' and path.is_dir():
        info = plistlib.loads((path / 'Info.plist').read_bytes())
        if not isinstance(info, dict) or not info.get('CFBundleExecutable'):
            raise ValueError('Missing CFBundleExecutable')
        files = [(f.relative_to(path).as_posix(), f.stat().st_size)
                 for f in path.rglob('*') if f.is_file() and not f.is_symlink()]
        actual = sum(size for _, size in files)
    else:
        raise ValueError('Choose an Android .apk or an iOS .app directory')
    sizes = Counter()
    for name, size in files:
        sizes[name] += size
    return actual, sizes


def largest(sizes):
    ordered = sorted(sizes, key=lambda name: (-abs(sizes[name]), name))
    return [dict(name=name, bytes=sizes[name]) for name in ordered[:5]]


def inspect(path, baseline=None):
    actual, sizes = measure(path)
    report = dict(bytes=actual, unpacked=sum(sizes.values()), largest=largest(sizes))
    if baseline is not None:
        if baseline.suffix != path.suffix:
            raise ValueError('Compare two APKs or two app bundles')
        previous, old_sizes = measure(baseline)
        if previous == 0:
            raise ValueError('The baseline must contain at least one regular file with data')
        growth = actual - previous
        sizes.subtract(old_sizes)
        changes = {name: delta for name, delta in sizes.items() if delta}
        report['comparison'] = dict(baselineBytes=previous, bytes=growth,
                                    percent=round(100 * growth / previous, 2),
                                    unpacked=sum(changes.values()), files=largest(changes))
    return report


def main():
    parser = argparse.ArgumentParser(prog='plasma size')
    parser.add_argument('artifact', type=Path)
    parser.add_argument('--max-bytes', type=int)
    parser.add_argument('--baseline', type=Path)
    parser.add_argument('--max-growth-bytes', type=int)
    parser.add_argument('--json', action='store_true')
    args = parser.parse_args()
    if args.max_bytes is not None and args.max_bytes < 0:
        parser.error('Set a nonnegative byte budget')
    if args.max_growth_bytes is not None and (args.baseline is None or args.max_growth_bytes < 0):
        parser.error('Use --baseline and a nonnegative growth budget')
    try:
        report = inspect(args.artifact, args.baseline)
    except (ValueError, OSError, ExpatError, BadZipFile, plistlib.InvalidFileException) as error:
        parser.error(str(error))
    if args.json:
        print(json.dumps(report))
    else:
        print(f"{report['bytes']:,} bytes   {args.artifact.name}")
        print(f"{report['unpacked']:,} bytes unpacked")
        for item in report['largest']:
            print(f"{item['bytes']:>12,}   {item['name']}")
        if args.baseline is not None:
            change = report['comparison']
            print(f"{change['bytes']:+,} bytes ({change['percent']:+.2f}%) against {args.baseline.name}")
            print(f"{change['unpacked']:+,} bytes unpacked, largest file changes")
            for item in change['files']:
                print(f"{item['bytes']:>+12,}   {item['name']}")
    budget = args.max_bytes
    if args.max_growth_bytes is not None:
        limit = report['comparison']['baselineBytes'] + args.max_growth_bytes
        budget = min(budget, limit) if budget is not None else limit
    if budget is not None and report['bytes'] > budget:
        delta = report['bytes'] - budget
        unit = 'byte' if delta == 1 else 'bytes'
        parser.exit(1, f"Over budget by {delta:,} {unit}\n")


if __name__ == '__main__':
    main()
