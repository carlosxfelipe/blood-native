import plistlib
from pathlib import Path
import sys

root = Path(sys.argv[1])
identifier = 'dev.bloodnative.score'


def bundle(directory, suffix, watch=False, extension=False, **extra):
    path = root / directory
    path.mkdir(parents=True, exist_ok=True)
    info = dict(CFBundleIdentifier=identifier + suffix, CFBundleName=path.stem,
                CFBundleExecutable=path.stem, CFBundleVersion='1',
                CFBundlePackageType='XPC!' if extension else 'APPL',
                CFBundleShortVersionString='1.0', UIDeviceFamily=[4] if watch else [1],
                CFBundleSupportedPlatforms=['WatchSimulator' if watch else 'iPhoneSimulator'],
                MinimumOSVersion='10.4' if watch else '17.4', **extra)
    (path / 'Info.plist').write_bytes(plistlib.dumps(info))


bundle('Score.app', '', UILaunchScreen={}, NSSupportsLiveActivities=True,
       CFBundleURLTypes=[dict(CFBundleURLSchemes=['bloodscore'])])
bundle('Score.app/PlugIns/Matches.appex', '.matches', extension=True,
       NSExtension=dict(NSExtensionPointIdentifier='com.apple.widgetkit-extension'))
bundle('Wrist.app', '.watchkitapp', watch=True, WKApplication=True,
       WKCompanionAppBundleIdentifier=identifier)
