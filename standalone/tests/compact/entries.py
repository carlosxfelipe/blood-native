import os
from pathlib import Path
import re
import subprocess
import sys

tools = Path(os.environ['ANDROID_HOME']) / 'build-tools' / os.getenv('BUILD_TOOLS', '36.0.0')
dump = subprocess.check_output([tools / 'dexdump', sys.argv[1]], text=True)
members = {}
for block in dump.split('Class descriptor')[1:]:
    name = block.split("'")[1]
    members[name] = set(re.findall(r"name\s+: '([^']+)'\s+type\s+: '([^']+)'", block))

def methods(name):
    return members['Ldev/bloodnative/tour/' + name + ';']

for entry in ('MainActivity', 'DeviceServices$Alarm', 'PlasmaWidget'):
    assert ('<init>', '()V') in methods(entry), entry
assert ('onReceive', '(Landroid/content/Context;Landroid/content/Intent;)V') in methods('DeviceServices$Alarm')
assert ('onUpdate', '(Landroid/content/Context;Landroid/appwidget/AppWidgetManager;[I)V') in methods('PlasmaWidget')
assert ('size', '(Landroid/view/View;FIFI)[F') in methods('BloodLayout')
assert ('<init>', '()V') not in methods('BloodLayout'), 'Unused layout constructor survived shrinking'
