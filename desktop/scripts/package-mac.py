"""Assemble unsigned internal macOS builds without extracting a Mac bundle on NTFS."""
import argparse
from mac_runtime_check import audit as runtime_audit
import hashlib
import json
import os
import plistlib
import posixpath
import re
import shutil
import stat
import struct
import subprocess
import tarfile
import zipfile
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parent.parent
BASE = 'Pico.app/Contents/'
RES = BASE + 'Resources/'
APP = RES + 'app/'
PREFIX = 'io.pico.qa.desktop'
MANIFEST = json.loads((ROOT/'scripts/mac-inputs.json').read_text('utf-8'))

def require(ok, msg):
    if not ok:
        raise ValueError(msg)

def hashfile(path):
    with path.open('rb') as f:
        return hashlib.file_digest(f, 'sha256').hexdigest()

def checked(path):
    require(path.is_file() and not path.is_symlink(), str(path))
    require(hashfile(path) == MANIFEST[path.name], 'Digest mismatch: '+path.name)
    return path

def icon(data):
    # Repackage the existing PNG sizes from Pico's own icon, without resampling.
    tags = {16:b'icp4',32:b'icp5',64:b'icp6',128:b'ic07',256:b'ic08'}
    entries = []
    for i in range(struct.unpack_from('<H', data, 4)[0]):
        w,h,_,_,_,_,size,at = struct.unpack_from('<BBBBHHII', data, 6+16*i)
        w = w or 256
        if w not in tags or (h or 256)!=w:
            continue
        content = data[at:at+size]
        require(content.startswith(b'\x89PNG\r\n\x1a\n') and len(content)==size, 'Bad icon')
        entries.append(tags[w]+struct.pack('>I',size+8)+content)
    require(len(entries)==len(tags),'Incomplete icon')
    return b'icns'+struct.pack('>I',sum(map(len,entries))+8)+b''.join(entries)

class Bundle:
    def __init__(self,z):
        self.z = z
        self.seen = set()
    def put(self,name,data,mode=0o644):
        require(name.startswith('Pico.app/') and '..' not in PurePosixPath(name).parts and '\\' not in name and
                not name.endswith(('.exe','.bat','.key','.sqlite','.bin.bak')) and
                (not name.lower().endswith(('.dll','.ps1')) or name.startswith(RES+'rt/pwsh/')),'Invalid member '+name)
        require(name.casefold() not in self.seen,'Duplicate '+name)
        self.seen.add(name.casefold())
        item=zipfile.ZipInfo(name,(2026,12,21,0,0,0))
        item.create_system=3
        item.external_attr=((mode if stat.S_IFMT(mode) else mode|stat.S_IFREG)<<16)
        item.compress_type=zipfile.ZIP_DEFLATED
        item._compresslevel=2
        with self.z.open(item,'w') as stream:
            if isinstance(data,bytes):
                stream.write(data)
            else:
                shutil.copyfileobj(data,stream,length=1024*1024)
    def file(self,target,path):
        require(path.is_file() and not path.is_symlink(),'Non-file '+str(path))
        with path.open('rb') as f:
            self.put(target,f)
    def add_electron(self,path,version):
        with zipfile.ZipFile(path) as mac:
            for entry in mac.infolist():
                if entry.is_dir():
                    continue
                source=entry.filename
                if source in ('LICENSE','LICENSES.chromium.html','version'):
                    self.put(RES+'rt/licenses/electron/'+source,mac.read(entry))
                    continue
                require(source.startswith('Electron.app/Contents/'),source)
                rel=source[len('Electron.app/Contents/'):]
                if rel in ('Resources/default_app.asar','Resources/electron.icns','CodeResources') or rel.startswith('_CodeSignature/'):
                    continue
                if rel=='MacOS/Electron':
                    rel='MacOS/Pico'
                elif rel.startswith('Frameworks/Electron Helper'):
                    if '/_CodeSignature/' in rel or rel.endswith('/CodeResources'):
                        continue
                    rel=rel.replace('Electron Helper','Pico Helper')
                name=BASE+rel
                mode=entry.external_attr>>16
                if rel=='Info.plist' or (rel.startswith('Frameworks/Pico Helper') and rel.endswith('/Contents/Info.plist')):
                    meta=plistlib.loads(mac.read(entry))
                    if rel=='Info.plist':
                        meta.update(CFBundleName='Pico',CFBundleExecutable='Pico',CFBundleDisplayName='Pico',
                                    CFBundleIdentifier=PREFIX,CFBundleIconFile='Pico.icns',LSMinimumSystemVersion='13.5',
                                    LSApplicationCategoryType='public.app-category.developer-tools',
                                    CFBundleDevelopmentRegion='zh_CN',
                                    CFBundleLocalizations=['zh_CN','en'],
                                    CFBundleDocumentTypes=[dict(CFBundleTypeName='Pico 需求材料',
                                      CFBundleTypeRole='Viewer',LSHandlerRank='Alternate',
                                      CFBundleTypeExtensions='txt md markdown csv tsv json yaml yml html htm xml log rst adoc tex org sql ini toml rtf doc docx docm xls xlsx xlsm ppt pps pptx pptm ppsx pdf odt ods odp xmind eml jpg jpeg png gif bmp tiff tif webp'.split())],
                                    NSLocalNetworkUsageDescription='连接已授权的测试服务和本地设备。')
                    else:
                        label=rel.split('/')[1][:-4]
                        suffix=re.sub('[^a-z]','',label[11:].lower())
                        meta.update(CFBundleName=label,CFBundleExecutable=label,CFBundleDisplayName=label,
                                    CFBundleIdentifier=PREFIX+'.helper'+('.'+suffix if suffix else ''))
                    meta.update(CFBundleShortVersionString=version,CFBundleVersion=version,PicoEdition='26')
                    self.put(name,plistlib.dumps(meta))
                elif stat.S_ISLNK(mode):
                    target=mac.read(entry)
                    link=target.decode('utf-8')
                    require(not posixpath.isabs(link) and posixpath.normpath(posixpath.join(posixpath.dirname(name),link)).startswith(BASE),link)
                    self.put(name,target,stat.S_IFLNK|0o777)
                else:
                    with mac.open(entry) as f:
                        self.put(name,f,0o755 if mode & 0o111 else 0o644)
    def add_runtime(self,dep,arch):
        system='aarch64' if arch=='arm64' else 'x86_64'
        node='node-v24.24.0-darwin-'+arch
        with tarfile.open(checked(dep/(node+'.tar.gz')),'r|gz') as tar:
            for part in tar:
                if part.name in (node+'/bin/node',node+'/LICENSE'):
                    executable=part.name.endswith('/node')
                    self.put(RES+'rt/node/'+('node' if executable else 'LICENSE'),tar.extractfile(part),0o755 if executable else 0o644)
                # Intel iOS add-ons are built on the signing Mac using this Node's exact headers.
                elif arch=='x64' and part.isfile() and part.name.startswith(node+'/include/node/'):
                    header=part.name[len(node+'/include/node/'):]
                    if header.startswith('openssl/archs/') and not header.startswith('openssl/archs/darwin64-x86_64-cc/'):
                        continue
                    if header.startswith(('openssl/','uv/')) or header in ('node_version.h','node_api.h','node_api_types.h',
                                                                          'js_native_api.h','js_native_api_types.h','uv.h','zlib.h','zconf.h'):
                        self.put(RES+'rt/node/include/node/'+header,tar.extractfile(part))
        for lib in ['keyring','keyring-darwin-'+arch,'codex']:
            src='codex-0.177.4-darwin-'+arch if lib=='codex' else lib+'-2.1.3'
            with tarfile.open(checked(dep/(src+'.tgz')),'r|gz') as tar:
                for part in tar:
                    if not part.isfile():
                        continue
                    rel=part.name.removeprefix('package/')
                    require(part.name.startswith('package/'),part.name)
                    executable=False
                    if lib=='codex':
                        vendor='vendor/'+system+'-apple-darwin/'
                        executable=rel in [vendor+'bin/codex',vendor+'bin/codex-code-mode-host',vendor+'codex-path/rg']
                        if not executable and rel not in ('README.md','package.json'):
                            continue
                        dest=RES+'rt/codex/package/'+rel
                    else:
                        dest=APP+'node_modules/@napi-rs/'+lib+'/'+rel
                        executable=rel.endswith('.node')
                    self.put(dest,tar.extractfile(part),0o755 if executable else 0o644)
    def put_runtime(self,target,data,arch,mode=0o644):
        # Retain exactly the requested slice of a universal macOS library.
        cpu={'arm64':0x100000c,'x64':0x1000007}[arch]
        if data[:4]==b'\xca\xfe\xba\xbe' and len(data)>=8:
            count=struct.unpack_from('>I',data,4)[0]
            if 0<count<20 and not target.endswith('.class'):
                entries=[struct.unpack_from('>IIIII',data,8+20*i) for i in range(count)]
                sl=next((v for v in entries if v[0]==cpu),None)
                require(sl and sl[2]+sl[3]<=len(data),'No native slice: '+target)
                data=data[sl[2]:sl[2]+sl[3]]
                require(data[:4]==b'\xcf\xfa\xed\xfe',target)
        if data[:4]==b'\xcf\xfa\xed\xfe':
            require(struct.unpack_from('<I',data,4)[0]==cpu,'Incorrect native library '+target)
            mode=0o755
        require(not data.startswith(b'\x7fELF'),'Incorrect target '+target)
        if data.startswith(b'MZ\x90\x00'):
            # PowerShell on macOS includes managed CLR assemblies, not Win32 executables.
            require(target.startswith('pwsh/') and target.lower().endswith('.dll') and b'BSJB' in data,'Unexpected PE image '+target)
        self.put(RES+'rt/'+target,data,mode)
    def add_tools(self,dep,arch):
        with checked(dep/'portable.rt').open('rb') as f:
            while True:
                line=f.readline(4096)
                if not line:
                    break
                name,mode,size=json.loads(line)
                require(name.startswith('rt/') and size>=0 and mode in [0o644,0o755],name)
                data=f.read(size)
                require(len(data)==size,name)
                if '/prebuilds/' in name and ('/prebuilds/darwin-'+arch+'/') not in name:
                    continue
                self.put_runtime(name[3:],data,arch,mode)
        # go-ios v1.3.2 ARM requires macOS 26, v1.2.0 requires 15. Keep Ventura support.
        ios='go-ios-mac-v1.1.0.zip' if arch=='arm64' else 'go-ios-mac.zip'
        with zipfile.ZipFile(checked(dep/ios)) as z:
            self.put_runtime('ios/ios',z.read('ios'),arch,0o755)
        self.file(RES+'rt/ios/LICENSE',ROOT/'runtime/go-ios-LICENSE.txt')
        # Only signed release inputs recorded in the runtime lock are accepted.
        for lib in ['sharp-darwin-'+arch,'sharp-libvips-darwin-'+arch,'fsevents']:
            target='node_modules/'+('' if lib=='fsevents' else '@img/')+lib+'/'
            with tarfile.open(checked(dep/(lib+'.tgz')),'r|gz') as tar:
                for part in tar:
                    if part.isfile():
                        require(part.name.startswith('package/'),part.name)
                        rel=part.name.removeprefix('package/')
                        data=tar.extractfile(part).read()
                        self.put_runtime(target+rel,data,arch)
                        if lib=='fsevents':
                            self.put_runtime('frontend/'+target+rel,data,arch)
        jre='OpenJDK17U-jdk_'+('aarch64' if arch=='arm64' else 'x64')+'_mac_hotspot_17.0.21.1_2.tar.gz'
        with tarfile.open(checked(dep/jre),'r|gz') as tar:
            for part in tar:
                if not part.isfile() or '/Contents/Home/' not in part.name:
                    continue
                name=part.name.split('/Contents/Home/',1)[1]
                self.put_runtime('jdk/'+name,tar.extractfile(part).read(),arch,0o755 if part.mode&0o111 else 0o644)
        jdk8='amazon-corretto-8.514.01.1-macosx-'+('aarch64' if arch=='arm64' else 'x64')+'.tar.gz'
        with tarfile.open(checked(dep/jdk8),'r|gz') as tar:
            for part in tar:
                if part.isfile() and '/Contents/Home/' in part.name:
                    name=part.name.split('/Contents/Home/',1)[1]
                    self.put_runtime('jdk8/'+name,tar.extractfile(part).read(),arch,0o755 if part.mode&0o111 else 0o644)
        with tarfile.open(checked(dep/('powershell-7.6.11-osx-'+arch+'.tar.gz')),'r|gz') as tar:
            for part in tar:
                if part.isfile():
                    self.put_runtime('pwsh/'+part.name.removeprefix('./'),tar.extractfile(part).read(),arch,0o755 if part.mode&0o111 else 0o644)
        self.add_python(dep/'macpy',arch)
    def add_python(self,dep,arch):
        doc=json.loads((ROOT/'scripts/mac-python.json').read_text('utf8'))
        machine='aarch64' if arch=='arm64' else 'x86_64'
        def source(entry):
            name,url,sha=entry
            require(Path(name).name==name and url.startswith('https://') and hashfile(dep/name)==sha,name)
            return dep/name
        python=next(entry for entry in doc['python'] if machine+'-apple-darwin' in entry[0])
        site='python/lib/python3.13/site-packages/'
        with tarfile.open(source(python),'r|gz') as tar:
            for part in tar:
                rel=part.name
                if rel.lower().endswith(('.exe','.bat','.ps1','.cmd','.pyd','.dll','.key','.sqlite')) or '/test/' in rel or '/tests/' in rel:
                    continue
                if not rel.startswith(('python/bin/','python/lib/','python/licenses/')) or '/site-packages/pip' in rel:
                    continue
                if rel.startswith('python/bin/') and rel.split('/')[-1] not in ('python','python3','python3.13'):
                    continue
                if part.issym():
                    require('/' not in part.linkname and '..' not in part.linkname,part.name)
                    self.put(RES+'rt/'+rel,part.linkname.encode(),stat.S_IFLNK|0o777)
                elif part.isfile():
                    self.put_runtime(rel,tar.extractfile(part).read(),arch,0o755 if part.mode&0o111 else 0o644)
        versions=[]
        for spec,files in sorted(doc['wheels'].items()):
            entry=files.get('arm64' if arch=='arm64' else 'x86_64')
            if not entry:
                continue
            versions.append(spec)
            with zipfile.ZipFile(source(entry)) as z:
                for info in z.infolist():
                    n=info.filename
                    if info.is_dir() or n.endswith(('.dll','.exe','.pdb','.ps1','.bat')) or n.startswith('overrides/') or '.data/data/share/' in n:
                        continue
                    require(not stat.S_ISLNK(info.external_attr>>16) and '.data/' not in n,n)
                    self.put_runtime(site+n,z.read(info),arch)
        with tarfile.open(source(doc['minium']),'r|gz') as tar:
            for part in tar:
                if not part.isfile():
                    continue
                name=part.name.removeprefix('minium-1.6.1/')
                if name.startswith(('minium/','minium.egg-info/')):
                    self.put_runtime(site+name,tar.extractfile(part).read(),arch)
        self.put(RES+'rt/python/pico-requirements.txt',('\n'.join(versions+['minium==1.6.1'])+'\n').encode())
    def add_pico(self,image,source):
        main=image/'resources/app'
        self.put(RES+'Pico.icns',icon((main/'assets/icon.ico').read_bytes()))
        for rel in ['package.json','ui/index.html','ui/ui.js','ui/ui.css','assets/tray.png','assets/mark.svg','upstream/pico.config.example.json']:
            self.file(APP+rel,main/rel)
        for sub,pattern in [('main',r'[\w-]+\.(?:mjs|cjs)'),('shared',r'(?:[\w-]+\.mjs|update-key\.json)'),('upstream/lib',r'[\w-]+\.mjs'),
                            ('assets/providers',r'[\w.-]+'),('node_modules/smol-toml',r'[\w./-]+')]:
            for file in sorted((main/sub).rglob('*')):
                if not file.is_file():
                    continue
                local=file.relative_to(main/sub).as_posix()
                require(re.fullmatch(pattern,local) and local not in ['web-form.mjs','browser-tabs.mjs'],local)
                self.file(APP+file.relative_to(main).as_posix(),file)
        # The clean public starter is the only bundled project. Never copy a personal workspace.
        manifest=json.loads((main/'template/manifest.json').read_text('utf-8'))
        require(manifest.get('publicStarter') and not manifest.get('team'),'Non-public project')
        for rel in sorted(manifest['files']):
            require(re.fullmatch(r'(?:work/)?[\w.-]+\.(?:mjs|md|py)',rel),rel)
            original=main/'template'/rel
            require(hashfile(original)==manifest['files'][rel],rel)
            file=source/'starter'/rel if rel=='work/runtime-paths.mjs' else original
            manifest['files'][rel]=hashfile(file)
            self.file(APP+'template/'+rel,file)
        self.put(APP+'template/manifest.json',json.dumps(manifest,ensure_ascii=False,separators=(',',':')).encode())
        for file in sorted((image/'office').iterdir()):
            if file.suffix=='.jar' or file.name in ('PicoOffice.class','THIRD-PARTY.txt'):
                self.file(RES+'office/'+file.name,file)
        for name in ['LICENSE.txt','NOTICE.txt']:
            self.file(RES+'rt/codex/'+name,image/'codex'/name)
        for file in sorted((image/'rt/licenses').glob('*-LICENSE')):
            self.file(RES+'rt/licenses/'+file.name,file)
        self.put(RES+'rt/THIRD-PARTY.txt',b'Pico desktop for macOS\nSee licenses/, node/LICENSE, codex/NOTICE.txt, ios/LICENSE, jdk/legal/, jdk8/LICENSE, pwsh/, python/licenses/, python/lib/python3.13/site-packages/, node_modules/, frontend/node_modules/, maven/, ../office/THIRD-PARTY.txt and ../app/node_modules/@napi-rs/.\n')

def main():
    p=argparse.ArgumentParser()
    p.add_argument('--image',required=True,type=Path)
    p.add_argument('--assets',required=True,type=Path)
    p.add_argument('--out',required=True,type=Path)
    p.add_argument('--arch',choices=['arm64','x64'],required=True)
    a=p.parse_args()
    info=json.loads((a.image/'resources/app/package.json').read_text('utf-8'))
    require(info['name']=='pico-qa-desktop' and re.fullmatch(r'\d+\.\d+\.\d+',info['version']) and info['main']=='main/index.mjs','Unknown desktop build')
    require(not a.out.exists(),'Refusing to overwrite an existing package')
    # Check the actual Windows image used by add_pico, not just this checkout.
    subprocess.run(['node', str(ROOT/'scripts/fix-guard.mjs'), 'public',
                    str(a.image/'resources/app')], check=True)
    work=a.out.with_suffix('.building')
    with zipfile.ZipFile(work,'x',allowZip64=True) as z:
        pkg=Bundle(z)
        pkg.add_electron(checked(a.assets/('electron-v45.7.0-darwin-'+a.arch+'.zip')),info['version'])
        pkg.add_runtime(a.assets,a.arch)
        pkg.add_tools(a.assets,a.arch)
        pkg.add_pico(a.image,ROOT)
    print('Runtime:',json.dumps(runtime_audit(work,a.arch)),flush=True)
    os.rename(work,a.out)
    print(a.arch,len(pkg.seen),a.out.stat().st_size,hashfile(a.out),flush=True)

if __name__=='__main__':
    main()
