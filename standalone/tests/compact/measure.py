from pathlib import Path
from zipfile import ZipFile
import sys

def size(path):
    if path.is_dir():
        return sum(f.stat().st_size for f in path.rglob('*') if f.is_file())
    return path.stat().st_size

def measure(path):
    if path.suffix == '.apk':
        with ZipFile(path) as package:
            names = set(package.namelist())
            for library in ('bloodapp', 'bloodnative', 'layout'):
                assert f'lib/arm64-v8a/lib{library}.so' in names, library
            assert 'assets/ZXing-LICENSE.txt' in names
            assert b'QRCodeReader;' in package.read('classes.dex')
            return size(path), sum(f.file_size for f in package.infolist())
    assert (path / 'Tour').is_file()
    assert (path / 'Info.plist').is_file()
    return (size(path),)

if __name__ == '__main__':
    before, after = map(lambda p: measure(Path(p)), sys.argv[1:])
    assert len(before) == len(after)
    for base, compact in zip(before, after):
        print(f'{base} to {compact} bytes ({100 * (1 - compact / base):.1f}% smaller)')
        assert compact < base * 0.85, 'Expected at least 15% less than the default Counter build'
