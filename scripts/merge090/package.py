from pathlib import Path
import zipfile,hashlib
d=Path('../wenshu-merge-090')
dest=Path.home()/'Desktop'/'文枢-整合版-win-x64.zip'
def digest(data):
    return hashlib.sha256(data).hexdigest()
previous=digest(dest.read_bytes()) if dest.exists() else None
assert digest((d/'original.zip').read_bytes())=='9dee97d5619fcea3ffb5598c1949b2df838f0eb893525430100ebf88391c1abf'
app=(d/'merged.asar').read_bytes()
guide=d/'文枢实测与上手.html'
guide_bytes=guide.read_bytes() if guide.is_file() else None
if guide_bytes:
    assert digest(app).encode() in guide_bytes, '请用当前整合包重建上手指南'
tmp=d/'windows-new.zip'
with zipfile.ZipFile(d/'original.zip') as orig,zipfile.ZipFile(tmp,'w',compression=8,compresslevel=5) as z:
    for name in orig.namelist():
        out=name.replace('文枢-v0.9.0/','文枢-整合版/',1)
        z.writestr(out,app if name.endswith('/resources/app.asar') else orig.read(name))
    z.writestr('文枢-整合版/使用说明.txt',Path('scripts/merge090/说明.md').read_text(encoding='utf8').encode('utf-8-sig'))
    if guide_bytes:
        z.writestr('文枢-整合版/文枢实测与上手.html',guide_bytes)
with zipfile.ZipFile(tmp) as z:
    assert z.testzip() is None
    assert z.read('文枢-整合版/resources/app.asar')==app
    assert '文枢-整合版/文枢.exe' in z.namelist()
    if guide_bytes:
        assert z.read('文枢-整合版/文枢实测与上手.html')==guide_bytes
assert previous==(digest(dest.read_bytes()) if dest.exists() else None), '打包期间桌面文件发生变化，已保留本次输出'
tmp.replace(dest)
print(dest,digest(dest.read_bytes()))
