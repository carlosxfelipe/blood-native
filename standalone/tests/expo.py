import json
from pathlib import Path
import subprocess
import tempfile

plasma = Path(__file__).resolve().parents[1] / 'plasma'
with tempfile.TemporaryDirectory() as tmp:
    manifest = Path(tmp) / 'package.json'
    command = [plasma, 'expo', tmp, '--json']
    manifest.write_text(json.dumps({
        'dependencies': {'expo-sensors': '*', 'expo-unknown': '*', 'react': '*'},
        'devDependencies': {'expo-sensors': '*', '@expo/cli': '*'},
        'optionalDependencies': {'expo-sqlite': '*'},
        'peerDependencies': {'expo-widgets': '*'},
    }))
    original = manifest.read_bytes()
    report = json.loads(subprocess.check_output(command))
    assert manifest.read_bytes() == original
    assert report['kits'] == ['database', 'devices', 'services']
    assert [item['package'] for item in report['packages']] == [
        '@expo/cli', 'expo-sensors', 'expo-sqlite', 'expo-unknown', 'expo-widgets']
    assert [item['status'] for item in report['packages']] == [
        'unmapped', 'partial', 'partial', 'unmapped', 'partial']
    assert report['reviewPermissions'] == ['motion']
    manifest.write_text(json.dumps({'dependencies': {key: '*' for key in (
        'expo-calendar', 'expo-linking', 'expo-print', 'expo-web-browser', 'expo-camera', 'expo-audio')}}))
    report = json.loads(subprocess.check_output(command))
    assert report['kits'] == ['audio', 'camera', 'compose']
    assert report['reviewPermissions'] == ['camera', 'microphone']
    assert all(row['status'] == 'partial' for row in report['packages'])
    for invalid in ('{', '[]', '{"dependencies":[]}'):
        manifest.write_text(invalid)
        assert subprocess.run(command, capture_output=True).returncode == 2
    manifest.write_text(json.dumps({'dependencies': {key: '*' for key in (
        'expo-sensors', 'expo-camera', 'expo-sqlite', 'expo-widgets', 'expo-unknown')}}))
    profile = Path(tmp) / 'target profile.json'
    compare = [*command, '--profile', profile]
    assert subprocess.run(compare, capture_output=True).returncode == 2
    profile.write_text('{"kits":[],"permissions":{"motion":"Only for a game"}}')
    before = profile.read_bytes()
    result = subprocess.check_output(compare)
    assert json.loads(result)['profile'] == {
        'missingKits': ['camera', 'database'],
        'undeclaredPermissions': ['camera', 'microphone'],
        'widgetDisabled': True,
    }
    assert b'Only for a game' not in result and profile.read_bytes() == before
    summary = [plasma, 'expo', tmp, '--profile', profile]
    lines = subprocess.check_output(summary, text=True).splitlines()
    assert 'Suggested kits absent from profile: camera, database' in lines
    assert 'Undeclared permissions to review: camera, microphone' in lines
    warning = 'Review expo-widgets usage. The target widget is disabled.'
    assert warning in lines
    profile.write_text(json.dumps({'permissions': dict.fromkeys(['motion', 'camera', 'microphone'], 'Needed'), 'widget': True}))
    assert json.loads(subprocess.check_output(compare))['profile'] == {
        'missingKits': [], 'undeclaredPermissions': [], 'widgetDisabled': False,
    }
    assert warning not in subprocess.check_output(summary, text=True)
    profile.write_text('{"kits":["unknown"]}')
    assert subprocess.run(compare, capture_output=True).returncode == 2
    assert 'profile' not in json.loads(subprocess.check_output(command))
