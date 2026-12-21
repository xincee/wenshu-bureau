"""Read-only check of both desktop releases against the QA build and original runtime."""
import hashlib
import base64
import io
import json
import struct
import subprocess
from pathlib import Path, PurePosixPath
from zipfile import ZipFile

base = Path(__file__).resolve().parents[3] / 'wenshu-merge-090'
desktop = Path.home() / 'Desktop'
mac = desktop / '文枢-整合版.app'
win = desktop / '文枢-整合版-win-x64.zip'
guide = base / '文枢实测与上手.html'
kit = base / '文枢演练单据.zip'
prefix = '文枢-整合版/'
digest = lambda data: hashlib.sha256(data).hexdigest()
code = (base / 'merged.asar').read_bytes()
sha = digest(code)
assert sha.encode() in guide.read_bytes()
assert b'data:application/zip;base64,'+base64.b64encode(kit.read_bytes()) in guide.read_bytes()
with ZipFile(kit) as samples:
    assert samples.testzip() is None
    assert len(samples.namelist()) == 4
    assert {PurePosixPath(f).suffix for f in samples.namelist()} == {'.xlsx','.docx','.txt','.csv'}
    for member in samples.namelist():
        assert PurePosixPath(member).name == member and chr(92) not in member
        if member.endswith(('.xlsx','.docx')):
            with ZipFile(io.BytesIO(samples.read(member))) as document:
                assert document.testzip() is None
                for part in document.namelist():
                    assert not part.lower().endswith('vbaproject.bin')
                    if part.endswith(('.xml','.rels')):
                        payload=document.read(part)
                        assert b'TargetMode="External"' not in payload and b'/Users/' not in payload
assert digest((base / 'original.zip').read_bytes()) == '9dee97d5619fcea3ffb5598c1949b2df838f0eb893525430100ebf88391c1abf'
assert (mac / 'Contents/Resources/app.asar').read_bytes() == code
subprocess.run(['codesign', '--verify', '--deep', '--strict', mac], check=True)
architecture = subprocess.check_output(['lipo','-archs',mac / 'Contents/MacOS/Electron'],text=True).strip()
assert 'arm64' in architecture
with ZipFile(win) as z, ZipFile(base / 'original.zip') as orig:
    assert z.testzip() is None
    names = z.namelist()
    assert len(set(names)) == len(names)
    for name in names:
        assert name.startswith(prefix) and '..' not in PurePosixPath(name).parts and chr(92) not in name
    assert len(names) == len(orig.namelist()) + 2
    for original in orig.namelist():
        name = original.replace('文枢-v0.9.0/', prefix, 1)
        if name == prefix + 'resources/app.asar':
            assert z.read(name) == code
        else:
            assert z.read(name) == orig.read(original), name
    assert z.read(prefix + '使用说明.txt').decode('utf-8-sig') == (Path(__file__).parent / '说明.md').read_text(encoding='utf-8')
    assert z.read(prefix + guide.name) == guide.read_bytes()
    exe = z.read(prefix + '文枢.exe')
    assert exe[:2] == b'MZ'
    pe = struct.unpack_from('<I', exe, 0x3c)[0]
    assert exe[pe:pe+4] == b'PE\x00\x00'
    assert struct.unpack_from('<H', exe, pe+4)[0] == 0x8664
maczip = desktop / '文枢-整合版-mac-arm64.zip'
with ZipFile(maczip) as z:
    assert z.testzip() is None
    files = [n for n in z.namelist() if not n.startswith('__MACOSX/')]
    packages = [n for n in files if n.endswith('/Contents/Resources/app.asar')]
    guides = [n for n in files if n.endswith('.html') and '/' not in n.split('/', 1)[1]]
    assert len(packages) == 1 and z.read(packages[0]) == code
    assert len(guides) == 1 and z.read(guides[0]) == guide.read_bytes()
print('Mac ZIP', digest(maczip.read_bytes()))
print(json.dumps({
    'app_sha256':sha,'mac_cpu':architecture,'codesign_deep_strict':True,
    'win_zip_sha256':digest(win.read_bytes()),'win_cpu':'x64','win_zip_entries':len(names),
    'win_crc_ok':True,'runtime_matches_original':True,'same_app_code':True,
    'windows_runtime_tested':False,'guide_sha256':digest(guide.read_bytes()),
    'mac_zip_checked':True,'kit_sha256':digest(kit.read_bytes()),'offline_samples':4
},indent=2))
