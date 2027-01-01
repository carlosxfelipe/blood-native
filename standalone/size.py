import argparse
from collections import Counter
import json
from pathlib import Path
import plistlib
import re
from xml.parsers.expat import ExpatError
from zipfile import BadZipFile, ZipFile


def measure(path):
    payload = None
    if path.suffix == '.apk':
        with ZipFile(path) as apk:
            if 'AndroidManifest.xml' not in apk.namelist():
                raise ValueError('Missing AndroidManifest.xml')
            files = [(f.filename, f.file_size) for f in apk.infolist() if not f.is_dir()]
            payload = sum(f.compress_size for f in apk.infolist() if not f.is_dir())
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
    return actual, sizes, payload


def largest(sizes):
    ordered = sorted(sizes, key=lambda name: (-abs(sizes[name]), name))
    return [dict(name=name, bytes=sizes[name]) for name in ordered[:5]]


def inspect(path, baseline=None):
    actual, sizes, payload = measure(path)
    report = dict(bytes=actual, unpacked=sum(sizes.values()), largest=largest(sizes))
    if payload is not None:
        report['apk'] = dict(payloadBytes=payload, overheadBytes=actual - payload)
    if baseline is not None:
        if baseline.suffix != path.suffix:
            raise ValueError('Compare two APKs or two app bundles')
        previous, old_sizes, old_payload = measure(baseline)
        if previous == 0:
            raise ValueError('The baseline must contain at least one regular file with data')
        growth = actual - previous
        sizes.subtract(old_sizes)
        changes = {name: delta for name, delta in sizes.items() if delta}
        report['comparison'] = dict(baselineBytes=previous, bytes=growth,
                                    percent=round(100 * growth / previous, 2),
                                    unpacked=sum(changes.values()), files=largest(changes))
        if payload is not None:
            delta = payload - old_payload
            report['comparison']['apk'] = dict(payloadBytes=delta, overheadBytes=growth - delta)
    return report


def basis_points(value):
    if not re.fullmatch(r'[0-9]+(?:\.[0-9]{1,2})?', value):
        raise argparse.ArgumentTypeError('Use a nonnegative percentage with up to two decimal places')
    whole, _, fraction = value.partition('.')
    return int(whole + fraction.ljust(2, '0'))


def set_budget(report, args):
    limits = []
    if args.max_bytes is not None:
        limits.append(args.max_bytes)
    if args.baseline is not None:
        previous = report['comparison']['baselineBytes']
        if args.max_growth_bytes is not None:
            limits.append(previous + args.max_growth_bytes)
        if args.max_growth_percent is not None:
            limits.append(previous + previous * args.max_growth_percent // 10000)
    if limits:
        limit = min(limits)
        report['budget'] = dict(limitBytes=limit, remainingBytes=limit - report['bytes'])


def show_apk(report, signed=False):
    if 'apk' in report:
        apk = report['apk']
        spec = '+,' if signed else ','
        print(f"{apk['payloadBytes']:{spec}} bytes APK payload, {apk['overheadBytes']:{spec}} bytes overhead")


def main():
    parser = argparse.ArgumentParser(prog='plasma size')
    parser.add_argument('artifact', type=Path)
    parser.add_argument('--max-bytes', type=int)
    parser.add_argument('--baseline', type=Path)
    parser.add_argument('--max-growth-bytes', type=int)
    parser.add_argument('--max-growth-percent', type=basis_points, metavar='PERCENT')
    parser.add_argument('--json', action='store_true')
    args = parser.parse_args()
    if args.max_bytes is not None and args.max_bytes < 0:
        parser.error('Set a nonnegative byte budget')
    if args.max_growth_bytes is not None and (args.baseline is None or args.max_growth_bytes < 0):
        parser.error('Use --baseline and a nonnegative growth budget')
    if args.max_growth_percent is not None and args.baseline is None:
        parser.error('Use --baseline with --max-growth-percent')
    try:
        report = inspect(args.artifact, args.baseline)
    except (ValueError, OSError, ExpatError, BadZipFile, plistlib.InvalidFileException) as error:
        parser.error(str(error))
    set_budget(report, args)
    if args.json:
        print(json.dumps(report))
    else:
        print(f"{report['bytes']:,} bytes   {args.artifact.name}")
        print(f"{report['unpacked']:,} bytes unpacked")
        show_apk(report)
        for item in report['largest']:
            print(f"{item['bytes']:>12,}   {item['name']}")
        if args.baseline is not None:
            change = report['comparison']
            print(f"{change['bytes']:+,} bytes ({change['percent']:+.2f}%) against {args.baseline.name}")
            show_apk(change, signed=True)
            print(f"{change['unpacked']:+,} bytes unpacked, largest file changes")
            for item in change['files']:
                print(f"{item['bytes']:>+12,}   {item['name']}")
        if 'budget' in report:
            print(f"{report['budget']['remainingBytes']:,} bytes remaining in budget")
    if 'budget' in report and report['budget']['remainingBytes'] < 0:
        delta = -report['budget']['remainingBytes']
        unit = 'byte' if delta == 1 else 'bytes'
        parser.exit(1, f"Over budget by {delta:,} {unit}\n")


if __name__ == '__main__':
    main()
