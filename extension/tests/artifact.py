from pathlib import Path
import json
import zipfile

ROOT = Path(__file__).resolve().parents[1]
APP = ROOT / 'app'
version = json.loads((APP / 'manifest.json').read_bytes())['version']
archive = ROOT / 'dist' / f'discord-thread-activity-{version}.zip'
assert archive.is_file(), 'runtime ZIP not built'
with zipfile.ZipFile(archive) as z:
    expected = {'manifest.json','wire.mjs','worker.mjs','settings.mjs','options.html',
                'options.mjs','content.js','activity.css'}
    assert sorted(z.namelist()) == sorted(expected)
    assert all(z.read(name) == (APP / name).read_bytes() for name in expected)
    manifest = json.loads(z.read('manifest.json'))
    assert manifest['manifest_version'] == 3
    assert [s['matches'] for s in manifest['content_scripts']] == [['https://discord.com/*']]
    assert not any(k in manifest for k in ('permissions','host_permissions','externally_connectable','web_accessible_resources'))
print(f'PASS: {archive.name}, {len(expected)} runtime files match source')
