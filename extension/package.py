"""Build the runtime-only ZIP with no package manager or network access."""
from pathlib import Path
import json
import zipfile

root = Path(__file__).resolve().parent
app = root / 'app'
version = json.loads((app / 'manifest.json').read_bytes())['version']
out = root / 'dist' / f'discord-thread-activity-{version}.zip'
out.parent.mkdir(exist_ok=True)
with zipfile.ZipFile(out, 'w') as archive:
    for name in ('manifest.json', 'worker.mjs', 'wire.mjs', 'settings.mjs',
                 'options.html', 'options.mjs', 'content.js', 'activity.css'):
        entry = zipfile.ZipInfo(name)  # fixed timestamp, independent of checkout mtime
        entry.external_attr = 0o100644 << 16
        archive.writestr(entry, (app / name).read_bytes(), zipfile.ZIP_DEFLATED)
print(out)
